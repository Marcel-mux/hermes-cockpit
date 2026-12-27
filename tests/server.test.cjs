const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-test-'));
const headers = { cookie: 'dashboard=fixture' };
let proxy, baseUrl;

const dashboard = http.createServer(async (req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.url === '/api/auth/me') {
    res.writeHead(req.headers.cookie === headers.cookie ? 200 : 401);
    res.end('{}');
    return;
  }
  let body = '';
  for await (const chunk of req) body += chunk;
  res.end(JSON.stringify({ body: JSON.parse(body || '{}'), url: req.url }));
});

function createProfile(dir, model) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'state.db'));
  db.exec(`
    CREATE TABLE sessions (id, session_key, model, model_config);
    CREATE TABLE session_turn_leases (conversation_id, acquired_at, expires_at);
  `);
  db.prepare("INSERT INTO sessions VALUES ('shared', NULL, ?, '{}')").run(model);
  db.prepare('INSERT INTO session_turn_leases VALUES (?, 1, ?)').run(model, Date.now() / 1000 + 60);
  db.close();
}

before(async () => {
  createProfile(home, 'root-model');
  createProfile(path.join(home, 'profiles', 'work'), 'work-model');
  // No dependency on the user's server, dashboard, real database or web build.
  fs.copyFileSync(path.resolve(__dirname, '../server.mjs'), path.join(home, 'server.mjs'));
  dashboard.listen(0, '127.0.0.1');
  await once(dashboard, 'listening');
  proxy = spawn(process.execPath, [path.join(home, 'server.mjs')], {
    env: {
      HOST: '127.0.0.1', PORT: '0', HERMES_HOST: '127.0.0.1',
      HERMES_PORT: String(dashboard.address().port), HERMES_HOME: home,
      HERMES_PROFILE: 'work', NINEROUTER_HOME: home,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [line] = await once(proxy.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  baseUrl = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
});

after(async () => {
  if (proxy && proxy.exitCode === null) {
    const stopped = once(proxy, 'exit');
    proxy.kill();
    await stopped;
  }
  dashboard.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test('local telemetry requires an authenticated dashboard session', async () => {
  for (const path of ['/api/active-sessions', '/api/session-context', '/api/9router/telemetry']) {
    assert.equal((await fetch(baseUrl + path)).status, 401);
    assert.equal((await fetch(baseUrl + path, { headers: { cookie: 'expired' } })).status, 401);
  }
});

test('local context and leases use one profile, including when a database is missing', async () => {
  for (const [profile, model] of [['work', 'work-model'], ['default', 'root-model'], ['missing', ''], ['Work', 'work-model']]) {
    const context = await fetch(`${baseUrl}/api/session-context?session_id=shared&profile=${profile}`, { headers });
    const result = await context.json();
    assert.equal(result.model, model);
    assert.equal(result.available, Boolean(model));
    const sessions = await fetch(`${baseUrl}/api/active-sessions?profile=${profile}`, { headers });
    assert.deepEqual((await sessions.json()).active, model ? [model] : []);
  }
  const missing = await fetch(baseUrl + '/api/session-context?session_id=unknown&profile=work', { headers });
  assert.equal((await missing.json()).available, false);
});

test('the proxy copies the query profile into a rename body and keeps the configured default', async () => {
  for (const [suffix, profile] of [['?profile=custom', 'custom'], ['', 'work']]) {
    const response = await fetch(baseUrl + '/api/sessions/42' + suffix, {
      method: 'PATCH', headers, body: JSON.stringify({ title: 'Fresh title' }),
    });
    const reply = await response.json();
    assert.equal(reply.url, '/api/sessions/42?profile=' + profile);
    assert.deepEqual(reply.body, { title: 'Fresh title', profile });
  }
});

test('the proxy limits the amount of session metadata it buffers for a rename', async () => {
  const response = await fetch(baseUrl + '/api/sessions/42', {
    method: 'PATCH', headers, body: JSON.stringify({ title: 'x'.repeat(1024 * 1024) }),
  });
  assert.equal(response.status, 413);
});
