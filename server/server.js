// yt-remote server
// - Serves the phone remote page (../remote) on http://<laptop-ip>:8787
// - Relays commands phone <-> Chrome extension over WebSockets
// - Runs the sleep timer, the play queue and Windows actions (volume / monitor off / sleep)

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dgram = require('dgram');
const os = require('os');
const { WebSocketServer } = require('ws');
const { monitorOff, sleepPC, SystemVolume } = require('./windows');
const { extractVideoId, collectVideos, relatedVideos, ytSearch, ytRelated } = require('./youtube');
const { isNearby, isHomeHost, pairInfo, printPairInfo, qrMatrix, stableOrigin } = require('./lan');
const { Pairing } = require('./pairing');

const PORT = Number(process.env.PORT) || 8787;
const CONFIG_PATH = process.env.YT_REMOTE_CONFIG || path.join(__dirname, 'config.json');
const PUBLIC_DIR = path.join(__dirname, '..', 'remote');
const ERROR_LOG = path.join(path.dirname(CONFIG_PATH), 'error.log');
// The browser extension's ID, fixed by the "key" in its manifest. Other extensions are turned away.
const EXTENSIONS = ['miihjnihjfcojjfdgebgfdikkoiciald'];

// One bad moment shouldn't leave you without a remote at night: note it down and carry on
process.on('uncaughtException', (e) => {
  console.error(e);
  try {
    const full = fs.existsSync(ERROR_LOG) && fs.statSync(ERROR_LOG).size > 200_000; // start over rather than grow forever
    fs[full ? 'writeFileSync' : 'appendFileSync'](ERROR_LOG, `${new Date().toISOString()} ${e && e.stack || e}\n\n`);
  } catch {}
});
function parse(raw) {
  try { const m = JSON.parse(raw); return m && typeof m === 'object' ? m : null; } catch { return null; }
}

// ---------- config + paired phones ----------
function loadConfig() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) || {}; } catch { /* first run */ }
  const before = JSON.stringify(cfg);
  if (!cfg.id) cfg.id = crypto.randomUUID();
  if (!Array.isArray(cfg.devices)) cfg.devices = [];
  delete cfg.pin; // before 1.4 one fixed PIN let every phone in
  if (JSON.stringify(cfg) !== before) saveConfig(cfg);
  return cfg;
}
function saveConfig(cfg) {
  // written next to it first, so a crash halfway can't lose the paired phones
  fs.writeFileSync(CONFIG_PATH + '.new', JSON.stringify(cfg, null, 2));
  fs.renameSync(CONFIG_PATH + '.new', CONFIG_PATH);
}
const config = loadConfig();
const pairing = new Pairing(config, () => saveConfig(config));

// ---------- static files ----------
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};

// What the phone page may load and do, in case something unexpected ever ends up in it
function pageRules(html) {
  // browsers read Windows line endings as plain ones before they check
  const scripts = [...html.toString().replace(/\r\n/g, '\n').matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`).join(' ');
  return `default-src 'none'; script-src ${scripts}; style-src 'unsafe-inline'; img-src 'self' data: https://i.ytimg.com; `
    + `connect-src 'self' ws: http://*.local:*; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
}
function parseUrl(req) {
  try { return new URL(req.url, 'http://x'); } catch { return null; }
}

const server = http.createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
  const url = parseUrl(req);
  const end = (code, text, headers) => {
    res.writeHead(code, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff', ...headers });
    res.end(text);
  };
  if (!url || !isHomeHost(req.headers.host)) return end(400, 'Bad request');
  if (url.pathname === '/ping') {
    // lets the phone page test whether the permanent address works before offering it
    const origin = req.headers.origin || '';
    const ours = isHomeHost(origin.replace(/^http:\/\//, ''));
    return end(200, 'yt-remote', ours ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {});
  }
  if (url.pathname === '/pair' && req.method === 'POST') {
    // show-qr.cmd on this laptop. Web pages can't send that header here without being allowed to.
    if (!isLoopback(req.socket.remoteAddress) || req.headers.origin || req.headers['x-yt-remote'] !== 'show-qr') return end(403, 'Forbidden');
    return end(200, pairing.open());
  }
  const entry = STATIC[url.pathname];
  if (!entry || req.method !== 'GET') return end(404, 'Not found');
  fs.readFile(path.join(PUBLIC_DIR, entry[0]), (err, data) => {
    if (err) return end(500, 'Missing file');
    end(200, data, {
      'Content-Type': entry[1], 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer',
      ...(entry[0] === 'index.html' ? { 'Content-Security-Policy': pageRules(data) } : {}),
    });
  });
});
server.maxConnections = 200;
server.on('connection', (socket) => { if (!isNearby(socket.remoteAddress)) socket.destroy(); });
server.on('clientError', (_e, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); });

// ---------- WebSockets ----------
const phones = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const browsers = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 }); // whole YouTube pages
let ext = null;              // the Chrome extension socket
const remotes = new Set();   // phone sockets
let lastStatus = null;       // latest player status from the extension

function isLoopback(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}
function send(ws, msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}
function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const ws of remotes) if (ws.readyState === 1) ws.send(data);
}
function toast(ws, text) { send(ws, { type: 'toast', text }); }

function sendExt(msg, replyTo) {
  if (!ext || ext.readyState !== 1) {
    if (replyTo) toast(replyTo, 'Laptop not connected: is Chrome open with the extension?');
    return false;
  }
  ext.send(JSON.stringify(msg));
  return true;
}

// Ask the extension to stream status only when someone needs it, and less often while no phone's screen
// is on. Near the end of a video it matters again, for the queue and the timer.
let watchSent = '';
function updateWatch() {
  const on = remotes.size > 0 || !!timer || queue.length > 0;
  const s = lastStatus || {};
  const ending = s.duration > 0 && (s.duration - s.currentTime) / (s.rate || 1) < 15;
  const every = ending || [...remotes].some((r) => !r.quiet) ? 1000 : 5000;
  const now = on + ' ' + every;
  if (now === watchSent) return;
  if (sendExt({ type: 'watch', on, every })) watchSent = now;
}

// Load a YouTube page through the logged-in browser, so the lists are the user's own
const pageRequests = new Map(); // id -> { resolve, reject, handle }
let nextPageId = 1;
function requestPage(page) {
  return new Promise((resolve, reject) => {
    const id = nextPageId++;
    if (!sendExt({ type: 'page', id, path: page })) return reject(new Error('Laptop not connected'));
    const handle = setTimeout(() => { pageRequests.delete(id); reject(new Error('YouTube took too long')); }, 15_000);
    pageRequests.set(id, { resolve, reject, handle });
  });
}
function onPage(msg) {
  const r = pageRequests.get(msg.id);
  if (!r) return;
  pageRequests.delete(msg.id);
  clearTimeout(r.handle);
  try { r.resolve(JSON.parse(msg.json)); } catch { r.reject(new Error(msg.error || 'Unreadable page')); }
}

// ---------- system volume ----------
const winVolume = new SystemVolume((v) => broadcast({ type: 'winVolume', ...v }));

// ---------- play queue ----------
let queue = [];          // [{ videoId, title, channel, length }]
let lastAdvance = 0;
let holdVideoId = null;  // the sleep timer stopped here: don't let the queue carry on

function setQueue(next) {
  queue = next;
  broadcast({ type: 'queue', queue });
  updateWatch();
}
function loadVideo(videoId, ws) {
  holdVideoId = null;
  return sendExt({ type: 'load', videoId }, ws);
}
function playNextQueued(ws) {
  if (!queue.length || !loadVideo(queue[0].videoId, ws)) return false;
  lastAdvance = Date.now();
  setQueue(queue.slice(1));
  return true;
}
// When the current video finishes, start the next queued one instead of YouTube's autoplay pick
function onStatusForQueue(s) {
  if (!queue.length || !s || s.page !== 'watch' || s.ad || s.isLive || !s.duration) return;
  if (s.videoId === holdVideoId || Date.now() - lastAdvance < 5000) return;
  if (s.ended || (s.state === 'playing' && s.duration - s.currentTime < 1.2 * (s.rate || 1))) playNextQueued();
}
function queueItem(v) {
  if (!v || !/^[\w-]{11}$/.test(v.videoId || '')) return null;
  const text = (t) => String(t || '').slice(0, 200);
  return { videoId: v.videoId, title: text(v.title), channel: text(v.channel), length: text(v.length) };
}

const MAX_WAITING = 20, MAX_WAITING_EACH = 5; // connections that haven't proven who they are
const waiting = new Map(); // ip -> how many

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {});
  const url = parseUrl(req);
  const ip = req.socket.remoteAddress;
  const origin = req.headers.origin;
  const refuse = (what) => socket.end(`HTTP/1.1 ${what}\r\nConnection: close\r\n\r\n`);
  if (!url || !isHomeHost(req.headers.host)) return refuse('400 Bad Request');

  if (url.pathname === '/ext') {
    // Only our extension, only from this machine (web pages and other extensions can't fake the Origin header)
    const known = EXTENSIONS.concat(config.extensions || []).some((id) => origin === 'chrome-extension://' + id);
    if (!isLoopback(ip) || !known) return refuse('403 Forbidden');
    return browsers.handleUpgrade(req, socket, head, (ws) => {
      // With two browsers open, the first one stays until you pick the other in its popup
      if (ext && ext.readyState === 1 && !url.searchParams.has('take')) return ws.close(4000, 'busy');
      onExt(ws);
    });
  }

  if (url.pathname === '/remote') {
    // Browsers say which page is connecting: it has to be ours. The app doesn't send this.
    if (origin && origin !== 'http://' + req.headers.host) return refuse('403 Forbidden');
    const mine = waiting.get(ip) || 0;
    if (mine >= MAX_WAITING_EACH || [...waiting.values()].reduce((a, b) => a + b, 0) >= MAX_WAITING) return refuse('503 Busy');
    return phones.handleUpgrade(req, socket, head, (ws) => greetPhone(ws, ip, url.searchParams.has('pin')));
  }
  refuse('404 Not Found');
});

// Nothing is sent to or accepted from a phone until it has proven itself
function greetPhone(ws, ip, old) {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
  if (old) {
    send(ws, { type: 'auth', ok: false, reason: 'YT Remote was updated on the laptop. Update it on this phone too, then pair again.' });
    return ws.close(4001);
  }
  waiting.set(ip, (waiting.get(ip) || 0) + 1);
  let done = false;
  const settle = () => {
    if (done) return;
    done = true;
    clearTimeout(limit);
    const left = waiting.get(ip) - 1;
    if (left > 0) waiting.set(ip, left); else waiting.delete(ip);
  };
  const limit = setTimeout(() => ws.terminate(), 15_000);
  const visitor = pairing.greet();
  const listen = (raw) => {
    const msg = parse(raw);
    if (!msg) return ws.terminate();
    const { reply, device, fresh, end } = visitor.answer(msg);
    if (!device) {
      send(ws, reply);
      if (end) ws.close(4001);
      return;
    }
    ws.off('message', listen);
    settle();
    ws.device = device;
    send(ws, { ...reply, id: config.id, name: config.name || os.hostname() });
    if (fresh) sendExt({ type: 'paired', name: device.name });
    onRemote(ws);
  };
  ws.on('message', listen);
  ws.on('close', settle);
  send(ws, visitor.hi);
}

// ---------- the popup's list of phones ----------
function sendDevices() {
  const online = new Set([...remotes].map((r) => r.device.id));
  sendExt({
    type: 'devices',
    devices: config.devices.map((d) => ({ id: d.id, name: d.name, seen: d.seen, online: online.has(d.id) })),
  });
}
function forget(ids) {
  for (const id of ids) pairing.forget(id);
  for (const r of remotes) {
    if (!ids.includes(r.device.id)) continue;
    send(r, { type: 'auth', ok: false, reason: 'This phone was disconnected from the laptop. Pair it again.' });
    r.close(4001);
  }
  sendDevices();
}
function sendPairInfo(ws, fresh) {
  const info = pairInfo(PORT, pairing.open(fresh));
  send(ws, { type: 'pair', ...info, matrix: qrMatrix(info.url) });
}

// Phones with the screen off ask for "quiet": only real changes, not the position every second
let statusAt = 0;
function isNews(prev, next) {
  const now = Date.now(), elapsed = (now - statusAt) / 1000;
  statusAt = now;
  if (!prev || !next) return true;
  for (const k of ['page', 'videoId', 'title', 'state', 'volume', 'muted', 'rate', 'ad', 'full', 'duration']) {
    if (prev[k] !== next[k]) return true;
  }
  const expected = prev.currentTime + (next.state === 'playing' ? elapsed * (next.rate || 1) : 0);
  return Math.abs((next.currentTime || 0) - (expected || 0)) > 3; // someone skipped
}

function onExt(ws) {
  if (ext && ext !== ws) ext.close(4000, 'busy');
  ext = ws;
  watchSent = '';
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
  console.log('[ext] connected');
  broadcast({ type: 'ext', connected: true });
  updateWatch();
  sendDevices();

  ws.on('message', (raw) => {
    const msg = parse(raw); if (!msg || ext !== ws) return;
    if (msg.type === 'status') {
      const news = isNews(lastStatus, msg.status);
      lastStatus = msg.status;
      const data = JSON.stringify({ type: 'status', status: lastStatus });
      for (const r of remotes) if (r.readyState === 1 && (news || !r.quiet)) r.send(data);
      onStatusForTimer(lastStatus);
      onStatusForQueue(lastStatus);
      updateWatch();
    } else if (msg.type === 'page') {
      onPage(msg);
    } else if (msg.type === 'pair') {
      sendPairInfo(ws, msg.fresh);
    } else if (msg.type === 'devices') {
      sendDevices();
    } else if (msg.type === 'forget') {
      forget([String(msg.id)]);
    } else if (msg.type === 'forgetAll') {
      pairing.close();
      forget(config.devices.map((d) => d.id));
    } else if (msg.type === 'toast') {
      broadcast({ type: 'toast', text: String(msg.text).slice(0, 200) });
    }
  });
  ws.on('close', () => {
    if (ext !== ws) return;
    ext = null;
    lastStatus = null;
    console.log('[ext] disconnected');
    broadcast({ type: 'ext', connected: false });
  });
}

const ALLOWED_CMDS = new Set([
  'toggle', 'play', 'pause', 'seekBy', 'seekTo', 'setVolume', 'volumeBy', 'mute',
  'next', 'prev', 'speed', 'captions', 'theater', 'skipAd', 'fullscreen',
]);

function sendState(ws) {
  send(ws, { type: 'ext', connected: !!ext });
  if (lastStatus) send(ws, { type: 'status', status: lastStatus });
  send(ws, { type: 'timer', timer: timerPublic() });
  send(ws, { type: 'queue', queue });
  send(ws, { type: 'stable', origin: stableOrigin(PORT) });
  if (winVolume.last) send(ws, { type: 'winVolume', ...winVolume.last });
}

function onRemote(ws) {
  remotes.add(ws);
  sendState(ws);
  winVolume.start();
  updateWatch();
  sendDevices();

  ws.on('message', async (raw) => {
    const msg = parse(raw); if (!msg || !remotes.has(ws)) return;
    switch (msg.type) {
      case 'hello': // the app's screen just opened and needs everything again
        sendState(ws);
        break;
      case 'quiet':
        ws.quiet = !!msg.on;
        updateWatch();
        break;
      case 'code': // moving from the phone's browser to the app: a PIN for the app
        send(ws, pairing.codeFor(ws.device));
        break;
      case 'cmd':
        if (msg.cmd === 'next' && queue.length) { playNextQueued(ws); break; }
        if (msg.cmd === 'toggle' || msg.cmd === 'play') holdVideoId = null;
        if (ALLOWED_CMDS.has(msg.cmd)) {
          sendExt({ type: 'cmd', cmd: msg.cmd, value: typeof msg.value === 'number' ? msg.value : undefined }, ws);
        }
        break;
      case 'load':
        if (/^[\w-]{11}$/.test(msg.videoId || '')) loadVideo(msg.videoId, ws);
        else toast(ws, 'Not a valid video');
        break;
      case 'search':
        try {
          const q = String(msg.q || '').trim().slice(0, 200);
          if (!q) break;
          const id = extractVideoId(q);
          if (id) { loadVideo(id, ws); send(ws, { type: 'loaded' }); break; }
          send(ws, { type: 'results', kind: 'search', results: await ytSearch(q) });
        } catch (e) {
          console.error('[search]', e.message);
          send(ws, { type: 'results', kind: 'search', results: [], error: 'Search failed. Try again.' });
        }
        break;
      case 'feed':
        await sendFeed(ws, msg.kind);
        break;
      case 'queueAdd': {
        const item = queueItem(msg.video);
        if (!item) break;
        if (queue.length >= 50) { toast(ws, 'The queue is full'); break; }
        if (!item.title) Object.assign(item, await lookUp(item.videoId)); // shared links come without one
        setQueue([...queue, item]);
        break;
      }
      case 'queueRemove':
        // videoId is checked too, in case the queue moved on since the phone last drew it
        if (queue[msg.index] && queue[msg.index].videoId === msg.videoId) setQueue(queue.filter((_, i) => i !== msg.index));
        break;
      case 'queueClear':
        setQueue([]);
        break;
      case 'winVolume':
        if (msg.mute) winVolume.mute();
        else if (Number.isFinite(msg.set)) winVolume.set(msg.set);
        else if (Number.isFinite(msg.by)) winVolume.by(msg.by);
        break;
      case 'timer':
        startTimer(msg, ws);
        break;
      case 'timerAdd':
        addToTimer(Number(msg.minutes) || 0, ws);
        break;
      case 'timerCancel':
        cancelTimer();
        break;
      case 'os':
        if (msg.action === 'monitor') monitorOff();
        else if (msg.action === 'sleep') { sendExt({ type: 'cmd', cmd: 'pause' }); setTimeout(sleepPC, 1500); }
        break;
    }
  });
  ws.on('close', () => {
    remotes.delete(ws);
    if (!remotes.size) winVolume.stopSoon();
    updateWatch();
    sendDevices();
  });
}

async function lookUp(videoId) {
  try {
    const url = 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + videoId);
    const info = await (await fetch(url, { signal: AbortSignal.timeout(4000) })).json();
    return { title: String(info.title).slice(0, 200), channel: String(info.author_name).slice(0, 200) };
  } catch {
    return { title: 'YouTube video' };
  }
}

const FEEDS = { home: '/', subs: '/feed/subscriptions' };
async function sendFeed(ws, kind) {
  const reply = (results, error) => send(ws, { type: 'results', kind, results, error });
  try {
    if (kind === 'related') {
      const vid = lastStatus && lastStatus.videoId;
      if (!vid) return reply([], 'Play something first, then suggestions show up here.');
      let results = [];
      try { results = relatedVideos(await requestPage('/watch?v=' + vid), vid); } catch { /* use the anonymous page */ }
      return reply(results.length ? results : await ytRelated(vid));
    }
    if (!Object.hasOwn(FEEDS, kind)) return;
    const results = collectVideos(await requestPage(FEEDS[kind]), 40);
    reply(results, results.length ? undefined : 'Nothing here. Is YouTube signed in on the laptop?');
  } catch (e) {
    console.error('[feed]', kind, e.message);
    reply([], e.message);
  }
}

// heartbeat: drop dead sockets (phone went to sleep etc.)
setInterval(() => {
  for (const ws of [...phones.clients, ...browsers.clients]) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30_000);

// ---------- sleep timer ----------
// timer = { mode: 'minutes'|'end', endsAt, action: 'pause'|'monitor'|'sleep', fade, videoId, handles }
let timer = null;
const FADE_MS = 60_000;

function timerPublic() {
  if (!timer) return null;
  return { mode: timer.mode, endsAt: timer.endsAt, left: Math.max(timer.endsAt - Date.now(), 0), action: timer.action, fade: timer.fade, fading: !!timer.fadeFrom };
}
function clearTimerHandles() {
  if (!timer) return;
  clearTimeout(timer.fireHandle);
  clearTimeout(timer.fadeHandle);
  clearInterval(timer.fadeInterval);
}
function cancelTimer() {
  if (!timer) return;
  clearTimerHandles();
  // put volume back if we were mid-fade
  if (timer.fadeFrom != null) sendExt({ type: 'cmd', cmd: 'setVolume', value: timer.fadeFrom });
  timer = null;
  broadcast({ type: 'timer', timer: null });
  updateWatch();
}

function startTimer(msg, ws) {
  const action = ['pause', 'monitor', 'sleep'].includes(msg.action) ? msg.action : 'pause';
  const fade = msg.fade !== false;
  if (timer) cancelTimer();

  if (msg.mode === 'end') {
    if (!lastStatus || !lastStatus.videoId || !lastStatus.duration) return toast(ws, 'Nothing playing');
    timer = { mode: 'end', action, fade: false, videoId: lastStatus.videoId, endsAt: estimateEnd(lastStatus) };
  } else {
    const minutes = Math.min(Math.max(Number(msg.minutes) || 0, 1), 600);
    timer = { mode: 'minutes', action, fade, endsAt: Date.now() + minutes * 60_000 };
    scheduleMinutesTimer();
  }
  broadcast({ type: 'timer', timer: timerPublic() });
  updateWatch();
}

function addToTimer(minutes, ws) {
  if (!timer) return toast(ws, 'No timer running');
  if (timer.mode === 'end') {
    // convert "end of video" into a fixed timer counting from the estimated end
    timer.mode = 'minutes';
    timer.fade = true;
  }
  clearTimerHandles();
  if (timer.fadeFrom != null) { sendExt({ type: 'cmd', cmd: 'setVolume', value: timer.fadeFrom }); timer.fadeFrom = null; }
  const add = Math.min(Math.max(minutes, 1), 600) * 60_000;
  timer.endsAt = Math.min(Math.max(timer.endsAt, Date.now()) + add, Date.now() + 600 * 60_000);
  scheduleMinutesTimer();
  broadcast({ type: 'timer', timer: timerPublic() });
}

function scheduleMinutesTimer() {
  const t = timer;
  const msLeft = t.endsAt - Date.now();
  t.fireHandle = setTimeout(() => fireTimer(), Math.max(msLeft, 0));
  if (t.fade) {
    t.fadeHandle = setTimeout(() => startFade(), Math.max(msLeft - FADE_MS, 0));
  }
}

function startFade() {
  if (!timer || !lastStatus || lastStatus.volume == null) return;
  const t = timer;
  t.fadeFrom = lastStatus.volume;
  const from = t.fadeFrom;
  const to = Math.min(from, Math.round(from * 0.15));
  broadcast({ type: 'timer', timer: timerPublic() });
  t.fadeInterval = setInterval(() => {
    if (timer !== t) return clearInterval(t.fadeInterval);
    const left = Math.max(t.endsAt - Date.now(), 0);
    const frac = Math.min(left / FADE_MS, 1); // 1 -> 0
    const vol = Math.round(to + (from - to) * frac);
    sendExt({ type: 'cmd', cmd: 'setVolume', value: vol });
  }, 2000);
}

function estimateEnd(s) {
  const rate = s.rate || 1;
  return Date.now() + Math.max(s.duration - s.currentTime, 0) / rate * 1000;
}

// "end of video" mode is driven by live status
function onStatusForTimer(s) {
  if (!timer || timer.mode !== 'end' || !s) return;
  if (s.videoId && s.videoId !== timer.videoId) return fireTimer(); // autoplay already moved on
  if (s.videoId === timer.videoId && s.duration) {
    if (s.ended || s.duration - s.currentTime < 1.2) return fireTimer();
    if (s.state === 'playing') {
      const est = estimateEnd(s);
      if (Math.abs(est - timer.endsAt) > 2000) {
        timer.endsAt = est;
        broadcast({ type: 'timer', timer: timerPublic() });
      }
    }
  }
}

function fireTimer() {
  if (!timer) return;
  const t = timer;
  clearTimerHandles();
  timer = null;
  holdVideoId = lastStatus && lastStatus.videoId;
  console.log(`[timer] fired (${t.action})`);
  sendExt({ type: 'cmd', cmd: 'pause' });
  // restore the volume after pausing so tomorrow isn't silent
  if (t.fadeFrom != null) setTimeout(() => sendExt({ type: 'cmd', cmd: 'setVolume', value: t.fadeFrom }), 1500);
  broadcast({ type: 'timer', timer: null });
  broadcast({ type: 'toast', text: 'Sleep timer finished. Good night!' });
  updateWatch();
  if (t.action === 'monitor') setTimeout(monitorOff, 2500);
  if (t.action === 'sleep') setTimeout(sleepPC, 3000);
}

// ---------- discovery ----------
// The app asks the whole Wi-Fi "yt-remote?", and this answers with where to connect. Strangers get no answer:
// only a phone that's already paired (it adds its device id), or any phone while a PIN is being shown.
const finder = dgram.createSocket('udp4');
finder.on('message', (data, from) => {
  const m = /^yt-remote\?(?: ([0-9a-f]{16}))?$/.exec(data.toString('latin1', 0, 64));
  if (!m || !isNearby(from.address) || !(pairing.isOpen || pairing.knows(m[1]))) return;
  finder.send(JSON.stringify({ app: 'yt-remote', id: config.id, name: config.name || os.hostname(), port: PORT }), from.port, from.address);
});
finder.on('error', (e) => { console.error('[discovery]', e.message); finder.close(); });
finder.bind(PORT);

// ---------- start ----------
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? '\n  yt-remote is already running. Use show-qr.cmd to see the QR code.\n' : e);
  process.exit(1);
});
server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  yt-remote is running\n');
  // started in a window: show how to pair. In the background, the extension's popup and show-qr.cmd do that.
  if (process.stdout.isTTY) printPairInfo(PORT, pairing.open());
});
