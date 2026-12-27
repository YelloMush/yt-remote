// YT Remote extension: connects to the local yt-remote server and drives the YouTube tab.
const SERVER_URL = 'ws://127.0.0.1:8787/ext';

let ws = null;
let busy = false;          // the server is already working with another browser
let watchEvery = 0;        // how often the server wants the status (ms), 0 = not now
let statusLoop = null;
let reconnectTimer = null;
let lastTabId = null;

// ---------- connection ----------
// "take" replaces another browser that's connected. Without it, this one waits its turn.
function connect(take) {
  if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;
  try {
    ws = new WebSocket(SERVER_URL + (take === true ? '?take' : ''));
  } catch {
    return scheduleReconnect();
  }
  const mine = ws;
  ws.onmessage = (e) => {
    if (ws !== mine) return;
    // the server says something right away, unless it's about to turn this browser away
    if (busy || !greeted) { busy = false; greeted = true; setBadge(true); tellPopup(); }
    let msg; try { msg = JSON.parse(e.data); } catch { return; }
    handle(msg).catch((err) => console.warn('[yt-remote]', err));
  };
  ws.onclose = (e) => {
    if (ws !== mine) return;
    ws = null;
    greeted = false;
    busy = e.code === 4000;
    setBadge(false);
    setWatching(0);
    tellPopup();
    scheduleReconnect();
  };
  ws.onerror = () => { /* onclose follows */ };
}
let greeted = false;
function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, busy ? 20_000 : 3000);
}
function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function setBadge(on) {
  chrome.action.setBadgeText({ text: on ? '' : 'off' });
  chrome.action.setBadgeBackgroundColor({ color: '#666' });
}

// Keep the service worker alive: WebSocket traffic every <30s keeps it running (Chrome 116+),
// and the alarm revives it and reconnects if Chrome stopped it anyway.
setInterval(() => send({ type: 'ping' }), 20_000);
chrome.alarms.create('yt-remote-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => connect());
chrome.runtime.onStartup.addListener(() => connect());
chrome.runtime.onInstalled.addListener(() => connect());
connect();

// ---------- popup ----------
// The popup keeps a line open while it's showing, and passes its buttons on to the server.
const popups = new Set();
const FROM_POPUP = ['pair', 'devices', 'forget', 'forgetAll'];
chrome.runtime.onConnect.addListener((port) => {
  popups.add(port);
  port.onDisconnect.addListener(() => popups.delete(port));
  port.onMessage.addListener((msg) => {
    if (msg.type === 'take') { clearTimeout(reconnectTimer); connect(true); }
    else if (FROM_POPUP.includes(msg.type)) send(msg);
  });
  connect();
  tellPopup();
  send({ type: 'devices' });
});
function tellPopup(msg) {
  const connected = greeted && !!ws && ws.readyState === WebSocket.OPEN;
  for (const p of popups) p.postMessage(msg || { type: 'state', connected, busy });
}

// Esc in the page leaves fullscreen
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.q === 'exitFull') setFull(false).then(pushStatus);
});

// ---------- finding the YouTube tab ----------
async function findTab() {
  const tabs = await chrome.tabs.query({ url: '*://www.youtube.com/*' });
  if (!tabs.length) return null;
  const score = (t) =>
    (t.audible ? 8 : 0) + (/\/watch/.test(t.url || '') ? 4 : 0) + (t.id === lastTabId ? 2 : 0) + (t.active ? 1 : 0);
  tabs.sort((a, b) => score(b) - score(a));
  lastTabId = tabs[0].id;
  return tabs[0];
}

async function runInTab(cmd, value) {
  const tab = await findTab();
  if (!tab) return { page: 'none' };
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: ytPlayer,
      args: [cmd, value ?? null],
    });
    return res ? res.result : null;
  } catch (e) {
    return { page: 'loading', error: String(e) };
  }
}

// ---------- messages from server ----------
async function handle(msg) {
  if (msg.type === 'watch') {
    setWatching(msg.on ? msg.every || 1000 : 0);
  } else if (msg.type === 'pair' || msg.type === 'devices' || msg.type === 'paired') {
    tellPopup(msg);
  } else if (msg.type === 'page') {
    await sendPage(msg);
  } else if (msg.type === 'cmd' && msg.cmd === 'fullscreen') {
    await toggleFull();
    setTimeout(pushStatus, 150);
  } else if (msg.type === 'cmd') {
    const res = await runInTab(msg.cmd, msg.value);
    if (res && res.toast) send({ type: 'toast', text: res.toast });
    if (res && res.page === 'none') send({ type: 'toast', text: 'No YouTube tab open on the laptop' });
    setTimeout(pushStatus, 150);
  } else if (msg.type === 'load') {
    await loadVideo(msg.videoId);
    setTimeout(pushStatus, 150);
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Switch video the way YouTube's own links do (no page reload, keeps fullscreen).
// If that doesn't take, fall back to a normal page load.
let loadSeq = 0;
async function loadVideo(videoId) {
  const seq = ++loadSeq;
  const url = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  const tab = await findTab();
  if (!tab) {
    lastTabId = (await chrome.tabs.create({ url })).id;
    return;
  }
  const res = await runInTab('load', videoId);
  if (res && res.ok) {
    for (let i = 0; i < 20; i++) {
      await wait(300);
      if (seq !== loadSeq) return; // a newer pick replaced this one
      const now = await runInTab('status');
      // the address changes first; the player can take a few seconds more on slow internet
      if (now && (now.urlId === videoId || now.videoId === videoId)) return;
    }
  }
  await chrome.tabs.update(tab.id, { url });
}

// ---------- the user's own lists (home, subscriptions, up next) ----------
const PAGE_OK = /^\/(feed\/subscriptions|watch\?v=[\w-]{11})?$/;
async function sendPage({ id, path }) {
  try {
    if (!PAGE_OK.test(path)) throw new Error('Page not allowed');
    const res = await fetch('https://www.youtube.com' + path, { credentials: 'include' });
    const html = await res.text();
    const m = html.match(/var ytInitialData\s*=\s*(\{.*?\});\s*<\/script>/s);
    if (!m) throw new Error("Couldn't read YouTube's page");
    send({ type: 'page', id, json: m[1] });
  } catch (e) {
    send({ type: 'page', id, error: String(e.message || e) });
  }
}

// ---------- fullscreen ----------
// Browsers only allow real video fullscreen after a click on the laptop itself, so instead:
// make the browser window fullscreen (like F11) and stretch the player over the whole page.
const FULL_CSS = `
  html.yt-remote-full, html.yt-remote-full body { overflow: hidden !important; }
  html.yt-remote-full ytd-app { --ytd-masthead-height: 0px !important; }
  html.yt-remote-full #masthead-container, html.yt-remote-full #secondary,
  html.yt-remote-full #below, html.yt-remote-full #guide { visibility: hidden !important; }
  html.yt-remote-full #movie_player {
    position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important;
    z-index: 2147483647 !important; background: #000 !important; border-radius: 0 !important;
  }
  html.yt-remote-full #movie_player .html5-video-container { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; }
  html.yt-remote-full #movie_player video {
    position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; object-fit: contain !important;
  }`;
let full = null; // { tabId, windowId, prevState }

async function toggleFull() {
  const tab = await findTab();
  if (!tab) return send({ type: 'toast', text: 'No YouTube tab open on the laptop' });
  const st = await runInTab('status');
  if (st && st.nativeFull) await runInTab('exitNativeFull');
  else if (full || (st && st.full)) await setFull(false);
  else if (!st || st.page !== 'watch') send({ type: 'toast', text: 'Play a video first' });
  else await setFull(true, tab);
}
async function setFull(on, tab) {
  if (on) {
    const win = await chrome.windows.get(tab.windowId);
    full = { tabId: tab.id, windowId: win.id, prevState: win.state === 'fullscreen' ? 'maximized' : win.state };
    await chrome.tabs.update(tab.id, { active: true });
    await applyFullPage(tab.id);
    await chrome.windows.update(win.id, { state: 'fullscreen', focused: true });
    return;
  }
  const target = full || {};
  full = null;
  const tabId = target.tabId ?? (await findTab())?.id;
  if (tabId == null) return;
  await runInTab('clearFull');
  const windowId = target.windowId ?? (await chrome.tabs.get(tabId)).windowId;
  const win = await chrome.windows.get(windowId).catch(() => null);
  if (win && win.state === 'fullscreen') {
    const state = target.prevState && target.prevState !== 'minimized' ? target.prevState : 'maximized';
    await chrome.windows.update(windowId, { state });
  }
}
async function applyFullPage(tabId) {
  await chrome.scripting.insertCSS({ target: { tabId }, css: FULL_CSS });
  await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      document.documentElement.classList.add('yt-remote-full');
      window.dispatchEvent(new Event('resize'));
      if (window.ytRemoteEsc) return;
      window.ytRemoteEsc = true;
      // Esc on the laptop leaves fullscreen too
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && document.documentElement.classList.contains('yt-remote-full')) {
          chrome.runtime.sendMessage({ q: 'exitFull' });
        }
      }, true);
    },
  });
}
// F11 on the laptop leaves it as well
chrome.windows.onBoundsChanged.addListener(async (win) => {
  if (!full || win.id !== full.windowId || win.state === 'fullscreen') return;
  await wait(500); // ignore the moment while the window is still switching into fullscreen
  const now = await chrome.windows.get(win.id).catch(() => null);
  if (full && now && now.state !== 'fullscreen') await setFull(false);
});
// a full page load drops the stretched player: put it back
chrome.tabs.onUpdated.addListener((tabId, info) => {
  // once as soon as the new page starts, and again when it's done
  if (full && tabId === full.tabId && info.status) applyFullPage(tabId).catch(() => {});
});
chrome.tabs.onRemoved.addListener((tabId) => {
  if (!full || tabId !== full.tabId) return;
  const { windowId, prevState } = full;
  full = null;
  chrome.windows.update(windowId, { state: prevState }).catch(() => {});
});

function setWatching(every) {
  watchEvery = every;
  clearTimeout(statusLoop);
  if (every) pushStatusLoop();
}
async function pushStatus() {
  const status = await runInTab('status');
  send({ type: 'status', status: status || { page: 'loading' } });
}
let round = 0;
async function pushStatusLoop() {
  const mine = ++round; // a newer loop replaces this one
  await pushStatus();
  if (watchEvery && mine === round) statusLoop = setTimeout(pushStatusLoop, watchEvery);
}

// ---------- runs INSIDE the YouTube page (main world) ----------
// Must be self-contained: Chrome serializes this function into the page.
function ytPlayer(cmd, value) {
  const p = document.getElementById('movie_player');
  const onWatch = location.pathname === '/watch';
  const root = document.documentElement;
  if (cmd === 'load') {
    const app = document.querySelector('ytd-app');
    if (!app) return { ok: false };
    // stop YouTube's autoplay countdown, or it could jump to its own pick right after
    const cancel = document.querySelector('.ytp-autonav-endscreen-upnext-cancel-button');
    if (cancel && cancel.offsetParent) cancel.click();
    app.dispatchEvent(new CustomEvent('yt-navigate', {
      bubbles: true,
      composed: true,
      detail: {
        endpoint: {
          commandMetadata: { webCommandMetadata: { url: '/watch?v=' + value, webPageType: 'WEB_PAGE_TYPE_WATCH', rootVe: 3832 } },
          watchEndpoint: { videoId: value },
        },
      },
    }));
    return { ok: true };
  }
  if (cmd === 'clearFull') {
    root.classList.remove('yt-remote-full');
    window.dispatchEvent(new Event('resize'));
    return { ok: true };
  }
  if (cmd === 'exitNativeFull') {
    if (document.fullscreenElement) document.exitFullscreen();
    return { ok: true };
  }
  if (!p || typeof p.getPlayerState !== 'function' || !onWatch) {
    return cmd === 'status'
      ? { page: onWatch ? 'loading' : 'other' }
      : { toast: 'Open a video on the laptop first' };
  }
  const click = (sel) => {
    const el = document.querySelector(sel);
    if (el) el.click();
    return !!el;
  };
  const state = p.getPlayerState();

  switch (cmd) {
    case 'status': {
      const d = p.getVideoData() || {};
      const names = { '-1': 'unstarted', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering', 5: 'cued' };
      return {
        page: 'watch',
        videoId: d.video_id,
        title: d.title,
        channel: d.author,
        isLive: !!d.isLive,
        state: names[state] || 'unknown',
        ended: state === 0,
        currentTime: p.getCurrentTime(),
        duration: p.getDuration(),
        volume: p.getVolume(),
        muted: p.isMuted(),
        rate: p.getPlaybackRate(),
        ad: p.classList.contains('ad-showing'),
        captions: !!document.querySelector('.ytp-subtitles-button[aria-pressed="true"]'),
        theater: !!document.querySelector('ytd-watch-flexy[theater], .ytp-size-button[aria-label^="Default"]'),
        urlId: new URLSearchParams(location.search).get('v'),
        nativeFull: !!document.fullscreenElement,
        full: !!document.fullscreenElement || root.classList.contains('yt-remote-full'),
      };
    }
    case 'toggle': state === 1 || state === 3 ? p.pauseVideo() : p.playVideo(); break;
    case 'play': p.playVideo(); break;
    case 'pause': p.pauseVideo(); break;
    case 'seekBy': p.seekTo(Math.max(0, p.getCurrentTime() + (value || 0)), true); break;
    case 'seekTo': p.seekTo(Math.max(0, value || 0), true); break;
    case 'setVolume': {
      const v = Math.round(Math.min(100, Math.max(0, value || 0)));
      if (v > 0 && p.isMuted()) p.unMute();
      p.setVolume(v);
      break;
    }
    case 'volumeBy': {
      const v = Math.round(Math.min(100, Math.max(0, p.getVolume() + (value || 0))));
      if (v > 0 && p.isMuted()) p.unMute();
      p.setVolume(v);
      break;
    }
    case 'mute': p.isMuted() ? p.unMute() : p.mute(); break;
    case 'next': p.nextVideo(); break;
    case 'prev': {
      const inPlaylist = typeof p.getPlaylist === 'function' && (p.getPlaylist() || []).length > 0;
      if (p.getCurrentTime() > 5) p.seekTo(0, true);
      else if (inPlaylist) p.previousVideo();
      else history.back();
      break;
    }
    case 'speed': if (value) p.setPlaybackRate(value); break;
    case 'captions':
      if (!click('.ytp-subtitles-button')) return { toast: 'No captions for this video' };
      break;
    case 'theater': click('.ytp-size-button'); break;
    case 'skipAd':
      if (!click('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern')) {
        return { toast: "Can't skip this ad yet" };
      }
      break;
  }
  return { ok: true };
}
