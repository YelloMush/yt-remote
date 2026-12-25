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
const { pairInfo, printPairInfo, qrMatrix, stableOrigin } = require('./lan');

const PORT = Number(process.env.PORT) || 8787;
const CONFIG_PATH = process.env.YT_REMOTE_CONFIG || path.join(__dirname, 'config.json');
const PUBLIC_DIR = path.join(__dirname, '..', 'remote');

// One bad moment shouldn't leave you without a remote at night: note it down and carry on
process.on('uncaughtException', (e) => {
  console.error(e);
  try { fs.appendFileSync(path.join(__dirname, 'error.log'), `${new Date().toISOString()} ${e && e.stack || e}\n\n`); } catch {}
});
function parse(raw) {
  try { const m = JSON.parse(raw); return m && typeof m === 'object' ? m : null; } catch { return null; }
}

// ---------- config / PIN ----------
function loadConfig() {
  let cfg = {};
  let changed = false;
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch { /* first run */ }
  if (!cfg.pin || !/^\d{6}$/.test(cfg.pin)) {
    cfg.pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    changed = true;
  }
  // lets the phone app recognise this laptop again after its address changes
  if (!cfg.id) { cfg.id = crypto.randomUUID(); changed = true; }
  if (changed) fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  return cfg;
}
const config = loadConfig();

function pinOk(pin) {
  const a = Buffer.from(String(pin || ''));
  const b = Buffer.from(config.pin);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Simple brute-force guard: 10 wrong PINs per IP -> locked for 5 minutes
const failures = new Map(); // ip -> { count, until }
function isLocked(ip) {
  const f = failures.get(ip);
  return f && f.until > Date.now();
}
function recordFailure(ip) {
  const f = failures.get(ip) || { count: 0, until: 0 };
  f.count += 1;
  if (f.count >= 10) { f.until = Date.now() + 5 * 60_000; f.count = 0; }
  failures.set(ip, f);
}

// ---------- static files ----------
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/ping') {
    // lets the phone page test whether the permanent address works before offering it
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    return res.end('yt-remote');
  }
  const entry = STATIC[url.pathname];
  if (!entry || req.method !== 'GET') {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  fs.readFile(path.join(PUBLIC_DIR, entry[0]), (err, data) => {
    if (err) { res.writeHead(500); return res.end('Missing file'); }
    res.writeHead(200, { 'Content-Type': entry[1], 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---------- WebSockets ----------
const wss = new WebSocketServer({ noServer: true });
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

// Ask the extension to stream status only when someone needs it
function updateWatch() {
  sendExt({ type: 'watch', on: remotes.size > 0 || !!timer || queue.length > 0 });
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

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  const ip = req.socket.remoteAddress;

  if (url.pathname === '/ext') {
    const origin = req.headers.origin || '';
    // Only the extension, only from this machine (web pages can't fake the Origin header)
    if (!isLoopback(ip) || !origin.startsWith('chrome-extension://')) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      return socket.destroy();
    }
    return wss.handleUpgrade(req, socket, head, (ws) => onExt(ws));
  }

  if (url.pathname === '/remote') {
    return wss.handleUpgrade(req, socket, head, (ws) => {
      if (isLocked(ip)) {
        send(ws, { type: 'auth', ok: false, reason: 'Too many wrong PINs. Try again in a few minutes.' });
        return ws.close(4001);
      }
      if (!pinOk(url.searchParams.get('pin'))) {
        recordFailure(ip);
        send(ws, { type: 'auth', ok: false, reason: 'Wrong PIN' });
        return ws.close(4001);
      }
      failures.delete(ip);
      onRemote(ws);
    });
  }

  socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
  socket.destroy();
});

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
  if (ext && ext !== ws) ext.terminate();
  ext = ws;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  console.log('[ext] connected');
  broadcast({ type: 'ext', connected: true });
  updateWatch();

  ws.on('message', (raw) => {
    const msg = parse(raw); if (!msg) return;
    if (msg.type === 'status') {
      const news = isNews(lastStatus, msg.status);
      lastStatus = msg.status;
      const data = JSON.stringify({ type: 'status', status: lastStatus });
      for (const r of remotes) if (r.readyState === 1 && (news || !r.quiet)) r.send(data);
      onStatusForTimer(lastStatus);
      onStatusForQueue(lastStatus);
    } else if (msg.type === 'page') {
      onPage(msg);
    } else if (msg.type === 'pair') {
      const info = pairInfo(PORT, config.pin);
      send(ws, { type: 'pair', ...info, matrix: qrMatrix(info.url) });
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
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  send(ws, { type: 'auth', ok: true, id: config.id, name: config.name || os.hostname() });
  sendState(ws);
  winVolume.start();
  updateWatch();

  ws.on('message', async (raw) => {
    const msg = parse(raw); if (!msg) return;
    switch (msg.type) {
      case 'hello': // the app's screen just opened and needs everything again
        sendState(ws);
        break;
      case 'quiet':
        ws.quiet = !!msg.on;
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
  for (const ws of wss.clients) {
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
  timer.endsAt = Math.max(timer.endsAt, Date.now()) + minutes * 60_000;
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
// The phone app asks the whole Wi-Fi "yt-remote?", and this answers with where to connect.
const finder = dgram.createSocket('udp4');
finder.on('message', (data, from) => {
  if (data.toString() !== 'yt-remote?') return;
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
  printPairInfo(PORT, config.pin);
});
