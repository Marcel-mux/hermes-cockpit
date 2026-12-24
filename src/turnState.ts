/**
 * Satu sumber kebenaran untuk "turn sedang apa?".
 *
 * Sebelumnya status chat diturunkan dari 6 sinyal yang saling tumpang tindih
 * (busy, isTerminated, liveActivity, isHoldingLease, polledActivity, allClear).
 * Setiap bug status (processing→allclear→processing, thinking box nyangkut,
 * auto-scroll mati, jawaban tidak muncul) lahir dari kombinasi sinyal itu.
 *
 * Modul ini murni (tanpa React, tanpa I/O) supaya bisa diuji langsung:
 *   node --test tests/turnState.test.cjs
 *
 * Aturan yang dijaga:
 *  - `message.complete` (terminal event) SELALU menang atas lease backend.
 *  - Lease backend yang nempel (sesi TUI) tidak boleh menahan thinking box
 *    setelah turn dibuktikan selesai (WS atau bukti transcript/REST).
 *  - Delta yang masih mengalir (<3s) berarti streaming, bukan idle.
 */

export type TurnPhase = 'idle' | 'thinking' | 'streaming' | 'done';

export type TurnInputs = {
  /** WebSocket siap dipakai. */
  connected: boolean;
  /** Turn yang kita submit masih dianggap berjalan (state lokal). */
  busy: boolean;
  /** Turn ini sudah dibuktikan selesai (WS message.complete atau bukti transcript). */
  turnDone: boolean;
  /** Backend masih memegang turn lease untuk sesi ini. */
  leaseActive: boolean;
  /** Ada aktivitas live (tool/progress) dari event atau transcript tail. */
  liveActive: boolean;
  /** Jendela "all clear" 3 detik setelah turn selesai. */
  allClear: boolean;
  /** Waktu delta terakhir (ms epoch), 0 kalau tidak ada. */
  lastDeltaAt: number;
  /** Waktu terminal event terakhir (ms epoch), 0 kalau tidak ada. */
  terminalAt: number;
  /** Waktu turn ini dimulai (ms epoch), 0 kalau belum ada turn. */
  turnStart: number;
  /** Sekarang (ms epoch) — diinjeksi supaya fungsi tetap murni. */
  now: number;
  /** Delta dianggap "masih menulis" selama ini (ms). */
  streamWindowMs?: number;
};

export type TurnState = {
  phase: TurnPhase;
  /** Ada terminal event untuk turn ini. */
  terminated: boolean;
  /** Delta masih mengalir dan turn belum ditutup. */
  streaming: boolean;
  /** Masih ada kerja berjalan (lokal, lease, atau aktivitas live). */
  working: boolean;
  /** Tampilkan thinking box. */
  thinking: boolean;
  /** Tampilkan status processing di composer. */
  processing: boolean;
  /** Union yang dipakai untuk badge/token/auto-scroll. */
  busyOrActive: boolean;
  /** Kerja berjalan tapi BUKAN dari client ini (mis. sesi sama dibuka di TUI/HP lain). */
  remote: boolean;
  /** Label singkat untuk UI. */
  label: string;
};

const DEFAULT_STREAM_WINDOW_MS = 3000;

export function deriveTurnState(input: TurnInputs): TurnState {
  const windowMs = input.streamWindowMs ?? DEFAULT_STREAM_WINDOW_MS;
  const { connected, busy, turnDone, leaseActive, liveActive, allClear, now } = input;

  // Terminal event hanya dihitung kalau terjadi SETELAH turn ini mulai.
  // Tanpa cek ini, `message.complete` dari turn sebelumnya langsung menutup turn baru.
  const terminalAt = Number.isFinite(input.terminalAt) ? input.terminalAt : 0;
  const turnStart = Number.isFinite(input.turnStart) ? input.turnStart : 0;
  const terminalForThisTurn = terminalAt > 0 && (turnStart === 0 || terminalAt > turnStart);
  const terminated = terminalForThisTurn || turnDone;

  // Delta baru = sedang menulis. Ditutup oleh allClear/terminal.
  const lastDeltaAt = Number.isFinite(input.lastDeltaAt) ? input.lastDeltaAt : 0;
  const deltaFresh = lastDeltaAt > 0 && now - lastDeltaAt < windowMs;
  const streaming = connected && !allClear && !terminated && deltaFresh;

  // Kerja berjalan: state lokal menang; lease/live hanya boleh menahan box
  // SELAMA turn belum dibuktikan selesai.
  const working = busy || (!terminated && (leaseActive || liveActive));

  // Jendela "all clear" menyembunyikan status turn yang BARU selesai, tapi tidak
  // boleh menahan turn yang benar-benar sedang dikerjakan (busy selalu menang).
  const visible = !allClear || busy;

  const thinking = connected && !terminated && working && visible;
  const processing = connected && !terminated && working && visible;
  const busyOrActive = processing || streaming;
  // Kerja ada, tapi bukan turn yang kita submit → indikasikan sebagai "perangkat lain".
  const remote = !busy && working;

  let phase: TurnPhase = 'idle';
  if (!connected) phase = 'idle';
  else if (streaming) phase = 'streaming';
  else if (thinking) phase = 'thinking';
  else if (terminated) phase = 'done';

  let label = '';
  if (remote) label = 'Dikerjakan di perangkat lain…';
  else if (phase === 'streaming') label = 'Menulis balasan…';
  else if (phase === 'thinking') label = 'Processing…';

  return { phase, terminated, streaming, working, thinking, processing, busyOrActive, remote, label };
}

export type PendingAdmissionLike = {
  admission_id?: string | null;
  status?: string | null;
  steering?: boolean | null;
  text?: string | null;
};

export type SubmitReceiptDecision = {
  /** Perlu dipantau sebagai kandidat antrean (karena Hermes selalu insert 'queued' dulu). */
  isCandidate: boolean;
  /** True hanya kalau dikirim saat turn lain memang sudah berjalan. */
  showImmediately: boolean;
};

/**
 * Klasifikasikan receipt dari `prompt.submit`.
 *
 * Di Hermes unified runtime, AdmissionRepository.admit() SELALU memasukkan
 * baris baru dengan status 'queued' sebelum worker `_schedule_admitted`
 * meng-claim-nya ~20-40ms kemudian — bahkan saat sesi sedang idle. Jadi
 * `status === 'queued'` saja bukan bukti antrean nyata.
 */
export function classifySubmitReceipt(input: {
  status?: string | null;
  admission_id?: string | null;
  wasBusyBeforeSubmit: boolean;
}): SubmitReceiptDecision {
  const id = input.admission_id ? String(input.admission_id) : '';
  if (input.status !== 'queued' || !id) {
    return { isCandidate: false, showImmediately: false };
  }
  return {
    isCandidate: true,
    showImmediately: Boolean(input.wasBusyBeforeSubmit),
  };
}

export type QueueEvaluation = {
  /**
   * 'show'  = benar-benar mengantre di belakang turn lain / ditahan → tampilkan pil.
   * 'defer' = cuma 1 baris 'queued' di sesi tampak idle → tunggu konfirmasi / claim.
   * 'clear' = tidak ada baris 'queued' non-steering → sembunyikan pil.
   */
  action: 'show' | 'defer' | 'clear';
  admission: { admission_id: string; text: string } | null;
  behindActiveTurn: boolean;
};

/**
 * Evaluasi `payload.pending` dari event `session.info` untuk menentukan apakah
 * pil `Queued:` layak tampil, ditahan sebentar, atau disembunyikan.
 */
export function evaluatePendingQueue(input: {
  pending: PendingAdmissionLike[] | null | undefined;
  queueHeld?: boolean;
  running?: boolean;
  wasBusyBeforeSubmit?: boolean;
  fallbackText?: string;
}): QueueEvaluation {
  const list = Array.isArray(input.pending) ? input.pending : [];
  const queuedRows = list.filter(
    (p): p is PendingAdmissionLike & { admission_id: string } =>
      p?.status === 'queued' && !p?.steering && Boolean(p?.admission_id)
  );
  if (queuedRows.length === 0) {
    return { action: 'clear', admission: null, behindActiveTurn: false };
  }
  const head = queuedRows[0];
  const admission = {
    admission_id: String(head.admission_id),
    text: String(head.text || input.fallbackText || ''),
  };
  const otherActive = list.some(
    (p) =>
      p?.admission_id &&
      String(p.admission_id) !== admission.admission_id &&
      (p.status === 'started' || p.status === 'unknown')
  );
  const multipleQueued = queuedRows.length > 1;
  const behindActiveTurn = Boolean(
    otherActive ||
      multipleQueued ||
      input.queueHeld ||
      input.running ||
      input.wasBusyBeforeSubmit
  );
  return {
    action: behindActiveTurn ? 'show' : 'defer',
    admission,
    behindActiveTurn,
  };
}
