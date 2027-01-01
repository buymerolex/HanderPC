// Discord Rich Presence for Hander — talks to the Discord *desktop* app over its local IPC
// socket (named pipe on Windows, unix socket elsewhere). No npm dependencies and no internet
// requests are made from here: Hander only writes small JSON frames to the local Discord
// client, and Discord displays them on the user's profile.
//
// Requirements on the user's machine:
//   - Discord desktop app running and logged in (the browser version has no local socket)
//   - an Application ID from https://discord.com/developers/applications (public, not a secret)
//   - Hander and Discord running at the same privilege level (if Discord runs as administrator
//     and Hander does not, Windows blocks the pipe)
// The app's name in the Discord Developer Portal is what shows as "Playing <name>".

const net = require('net');
const path = require('path');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const MIN_INTERVAL = 5000; // Discord allows 5 activity updates per 20 s; one every 5 s stays under it.
const RETRY_MS = 15000;    // how often to look for Discord again while a book is open.

function socketPaths() {
  const out = [];
  if (process.platform === 'win32') {
    for (let i = 0; i < 10; i++) out.push('\\\\?\\pipe\\discord-ipc-' + i);
    return out;
  }
  const first = process.platform === 'darwin'
    ? (process.env.TMPDIR || '/tmp')
    : (process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp');
  const bases = first === '/tmp' ? ['/tmp'] : [first, '/tmp'];
  for (const base of bases) for (let i = 0; i < 10; i++) out.push(path.join(base, 'discord-ipc-' + i));
  return out;
}

// IPC frame: int32 LE opcode, int32 LE payload length, UTF-8 JSON payload.
function frame(op, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

// Discord limits details/state to 128 bytes of UTF-8.
function clip(s, max) {
  let t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  if (Buffer.byteLength(t, 'utf8') <= max) return t;
  const ell = Buffer.byteLength('…', 'utf8');
  while (t && Buffer.byteLength(t, 'utf8') > max - ell) t = t.slice(0, -1);
  return t + '…';
}

// Build the activity object Discord expects from what the reader is showing:
//   { title, chapter, cover, kind: 'novel' | 'pdf', started (ms) }
// Line 1 (details): "Reading <title>"   Line 2 (state): the chapter / page
// Large image: the novel's cover URL (Discord accepts https image URLs directly in large_image).
function buildActivity(a) {
  a = a || {};
  const title = String(a.title || 'a novel').trim() || 'a novel';
  const activity = { details: clip('Reading ' + title, 128) };
  const state = clip(a.chapter || '', 128);
  if (state) activity.state = state;
  const cover = typeof a.cover === 'string' ? a.cover : '';
  if (/^https:\/\//i.test(cover) && cover.length <= 256) {
    activity.assets = { large_image: cover, large_text: clip(title, 128) };
  }
  const started = Number(a.started);
  if (Number.isFinite(started) && started > 0) activity.timestamps = { start: Math.round(started) };
  return activity;
}

// clientId: Discord Application ID. Status values: 'off' | 'waiting' | 'connected' | 'error'.
function createRpc(clientId, onChange) {
  let sock = null, ready = false, destroyed = false, dialing = false;
  let buf = Buffer.alloc(0);
  let want = null, hasWant = false;   // latest presence we want Discord to show (null = clear)
  let lastSent = 0, sendTimer = null, retryTimer = null, nonce = 0;
  let status = 'waiting';

  function setStatus(s) {
    if (s === status) return;
    status = s;
    try { if (typeof onChange === 'function') onChange(s); } catch { /* ignore */ }
  }

  function scheduleRetry() {
    if (retryTimer || destroyed) return;
    retryTimer = setTimeout(() => { retryTimer = null; if (want) dial(); }, RETRY_MS);
    if (retryTimer.unref) retryTimer.unref();
  }

  function drop() {
    const had = !!sock;
    if (sock) { try { sock.destroy(); } catch { /* ignore */ } }
    sock = null; ready = false; dialing = false; buf = Buffer.alloc(0);
    setStatus(want ? 'waiting' : 'off');
    if (want) scheduleRetry();
    else if (had) setStatus('off');
  }

  // Try each candidate socket in turn until one accepts (Discord usually listens on -0).
  // Dialing with no activity wanted is a probe: it only finds out whether Discord is there.
  function dial() {
    if (destroyed || sock || dialing) return;
    dialing = true;
    const paths = socketPaths();
    let i = 0;
    const next = () => {
      if (destroyed) { dialing = false; return; }
      if (i >= paths.length) { dialing = false; setStatus('waiting'); if (want) scheduleRetry(); return; }
      const s = net.createConnection(paths[i++]);
      let connected = false;
      s.once('connect', () => {
        connected = true; dialing = false;
        if (destroyed) { s.destroy(); return; }
        sock = s; ready = false; buf = Buffer.alloc(0);
        s.write(frame(OP.HANDSHAKE, { v: 1, client_id: String(clientId) }));
      });
      s.on('data', (d) => { if (sock === s) onData(d); });
      s.on('error', () => { /* 'close' follows */ });
      s.once('close', () => {
        try { s.destroy(); } catch { /* ignore */ }
        if (sock === s) drop();
        else if (!connected) next(); // no Discord on that socket; try the next one
      });
    };
    next();
  }

  function onData(chunk) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 8) {
      const op = buf.readInt32LE(0), len = buf.readInt32LE(4);
      if (len < 0 || len > 4 * 1024 * 1024) { drop(); return; }
      if (buf.length < 8 + len) return;
      const raw = buf.subarray(8, 8 + len).toString('utf8');
      buf = buf.subarray(8 + len);
      let msg = null;
      try { msg = JSON.parse(raw); } catch { /* not JSON */ }
      if (op === OP.PING) { try { sock && sock.write(frame(OP.PONG, msg || {})); } catch { /* ignore */ } continue; }
      if (op === OP.CLOSE) { drop(); return; }
      if (op === OP.FRAME && msg) {
        if (msg.evt === 'READY') { ready = true; lastSent = 0; setStatus('connected'); flush(); }
        else if (msg.evt === 'ERROR') setStatus('error');
      }
    }
  }

  // Send the latest wanted presence, waiting out Discord's rate limit when needed.
  function flush() {
    if (sendTimer) { clearTimeout(sendTimer); sendTimer = null; }
    if (destroyed || !sock || !ready || !hasWant) return;
    const wait = MIN_INTERVAL - (Date.now() - lastSent);
    if (wait > 0) { sendTimer = setTimeout(flush, wait); return; }
    const args = { pid: process.pid };
    if (want) args.activity = want;
    try {
      sock.write(frame(OP.FRAME, { cmd: 'SET_ACTIVITY', args, nonce: String(++nonce) }));
    } catch { drop(); return; }
    lastSent = Date.now();
    hasWant = false;
    if (status === 'error') setStatus('connected');
  }

  return {
    get status() { return status; },
    // Check whether the Discord desktop app is reachable, without showing anything.
    connect() {
      if (destroyed || !clientId) return;
      if (!sock) dial();
    },
    setActivity(activity) {
      if (destroyed || !clientId) return;
      want = activity || null; hasWant = !!want;
      if (!sock) dial(); else flush();
    },
    clear() {
      if (destroyed) return;
      want = null; hasWant = true;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      if (sock) flush();
      else { hasWant = false; dialing = false; setStatus('off'); }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(sendTimer); clearTimeout(retryTimer); sendTimer = retryTimer = null;
      const s = sock; sock = null; ready = false;
      try { if (s) { s.end(frame(OP.CLOSE, {})); s.destroy(); } } catch { /* ignore */ }
      status = 'off';
    }
  };
}

module.exports = { createRpc, buildActivity, clip };
