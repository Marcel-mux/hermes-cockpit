const test = require('node:test');
const assert = require('node:assert/strict');
const { HermesRestClient, HermesRpcClient, buildWsUrlForProfile, prepareConnectionProfile, SignInRequired } = require('../.tmp-tests/api/hermes.js');
const { hostSummary, percent } = require('../.tmp-tests/telemetry.js');

const backend = { baseUrl: 'https://dashboard.example', token: 'test', activeProfileName: 'old' };

function recordRequests(t) {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    const target = new URL(url);
    calls.push({ target, options });
    return Response.json({ runtime_revision: 5, runtime_generation: 0 });
  });
  return calls;
}

test('an expired login prompts for credentials, a dashboard outage remains retryable', async t => {
  let status = 401;
  t.mock.method(global, 'fetch', async url => {
    switch (new URL(url).pathname) {
      case '/api/status': return Response.json({ auth_required: true });
      case '/api/auth/providers': return Response.json({ providers: [{ name: 'internal', supports_password: true }] });
      case '/api/auth/me': return Response.json({ detail: 'Dashboard unavailable' }, { status });
      case '/api/auth/ws-ticket': return Response.json({ ticket: 'test-ticket' });
      default: throw new Error('Unexpected request');
    }
  });
  await assert.rejects(prepareConnectionProfile(backend), SignInRequired);
  status = 503;
  await assert.rejects(prepareConnectionProfile(backend), /Dashboard unavailable/);
  status = 200;
  const session = await prepareConnectionProfile(backend);
  assert.equal(session.profile.wsTicket, 'test-ticket');
});

test('structured dashboard errors show validation messages without submitted values', async t => {
  t.mock.method(global, 'fetch', async () => Response.json({
    detail: [{ msg: 'Invalid setting', input: 'private value' }],
  }, { status: 422 }));
  await assert.rejects(new HermesRestClient(backend).updateConfig({}), { message: 'Invalid setting' });
});

test('rename and delete use the selected profile for the snapshot and the write', async t => {
  const calls = recordRequests(t);
  const rest = new HermesRestClient(backend, 'design');
  await rest.renameSession('foo/bar', 'A new title');
  await rest.deleteSession('foo/bar');
  assert.deepEqual(calls.map(c => c.options.method || 'GET'), ['GET', 'PATCH', 'GET', 'DELETE']);
  for (const { target } of calls) {
    assert.deepEqual(target.searchParams.getAll('profile'), ['design']);
    assert.equal(target.pathname.startsWith('/api/sessions/foo%2Fbar'), true);
  }
  const patch = JSON.parse(calls[1].options.body);
  assert.equal(patch.profile, 'design');
  assert.equal(patch.expected_revision, 5);
  assert.equal(patch.expected_generation, 0);
  const params = calls[3].target.searchParams;
  assert.equal(params.get('expected_revision'), '5');
  assert.equal(params.get('expected_generation'), '0');
  assert.ok(params.get('request_id'));
});

test('session telemetry and module actions target the connected backend and profile', async t => {
  const calls = recordRequests(t);
  const rest = new HermesRestClient(backend, 'work');
  await Promise.all([
    rest.activeSessions(), rest.sessionContext('a/b'), rest.logs(), rest.skills(),
    rest.toggleSkill('test', false), rest.toolsets(), rest.toggleToolset('test', false),
    rest.cronJobs(), rest.createCronJob({}), rest.pauseCronJob('id'), rest.resumeCronJob('id'),
    rest.triggerCronJob('id'), rest.deleteCronJob('id'), rest.mcpServers(), rest.installMcp({}),
    rest.setMcpEnabled('demo', false), rest.deleteMcpServer('demo'), rest.modelOptions(),
  ]);
  for (const { target, options } of calls) {
    assert.equal(target.origin, backend.baseUrl);
    assert.deepEqual(target.searchParams.getAll('profile'), ['work']);
    assert.equal(options.headers['X-Hermes-Session-Token'], 'test');
  }
});

test('transcript requests deduplicate per client, never between profiles with the same ID', async () => {
  const a = new HermesRestClient(backend, 'a');
  const b = new HermesRestClient(backend, 'b');
  let reads = 0;
  a.sessionMessages = async () => 'A' + ++reads;
  b.sessionMessages = async () => 'B';
  const messages = await Promise.all([a.transcript('42'), b.transcript('42'), a.transcript('42')]);
  assert.deepEqual(messages, ['A1', 'B', 'A1']);
  assert.equal(await a.transcript('42'), 'A1');
  assert.equal(await a.transcript('42', true), 'A2');
  assert.equal(await b.transcript('42'), 'B');
});

test('both token and ticket URLs respect an explicit active profile', () => {
  for (const profile of [backend, { ...backend, wsTicket: 'test-ticket' }]) {
    const url = new URL(buildWsUrlForProfile(profile, 'work'));
    assert.equal(url.protocol, 'wss:');
    assert.equal(url.searchParams.get('profile'), 'work');
    assert.equal(url.searchParams.has('ticket'), Boolean(profile.wsTicket));
    assert.equal(url.searchParams.has('token'), !profile.wsTicket);
  }
});

function mockSockets(t) {
  const original = global.WebSocket;
  const sockets = [];
  global.WebSocket = class {
    static OPEN = 1;
    sent = [];
    constructor(url) { this.url = url; sockets.push(this); }
    open() { this.readyState = 1; this.onopen(); }
    close() { this.readyState = 3; }
    send(data) { this.sent.push(JSON.parse(data)); }
    receive(message) { this.onmessage({ data: JSON.stringify(message) }); }
  };
  const rpc = new HermesRpcClient(backend, 'work');
  t.after(() => { rpc.close(); global.WebSocket = original; });
  return { rpc, sockets };
}

test('a close during handshake rejects the connection without waiting for another event', { timeout: 2000 }, async t => {
  const { rpc, sockets } = mockSockets(t);
  const connecting = rpc.connect();
  sockets[0].onclose({ code: 1006 });
  await assert.rejects(connecting, /closed before connecting/);
  assert.equal(rpc.connected, false);
});

test('events and late close on a replaced socket cannot interrupt a new request', async t => {
  const { rpc, sockets } = mockSockets(t);
  const events = [];
  rpc.onEvent(e => events.push(e));
  const first = rpc.connect();
  sockets[0].open();
  await first;
  const second = rpc.connect();
  sockets[1].open();
  await second;
  assert.equal(new URL(sockets[1].url).searchParams.get('profile'), 'work');
  const result = rpc.mutateSession({ session_id: '42', request_id: '1', expected_revision: 3, operation: 'model', payload: { model: 'demo' } });
  const { id, params } = sockets[1].sent.at(-1);
  assert.equal(params.profile, 'work');
  sockets[0].receive({ method: 'event', params: { type: 'message.delta' } });
  sockets[0].onclose({ code: 1000 });
  sockets[1].receive({ id, result: { status: 'ok' } });
  assert.deepEqual(await result, { status: 'ok' });
  assert.equal(events.length, 0);
});

test('unavailable telemetry stays unknown and real zero readings remain visible', () => {
  assert.equal(hostSummary(null), null);
  assert.equal(hostSummary({}), null);
  assert.equal(percent(null), null);
  assert.equal(percent(NaN), null);
  assert.equal(percent(0), 0);
  const { tiles } = hostSummary({ cpu_percent: 0, uptime_seconds: 0, memory: { used: 0, total: 1024 ** 3, percent: 0 } });
  assert.deepEqual(tiles.map(t => t.value), ['0.0%', '0.0 / 1.0 GB', '—', '0m']);
  assert.equal(tiles[1].pct, 0);
  assert.equal(tiles[2].pct, null);
});
