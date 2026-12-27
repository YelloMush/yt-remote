const $ = (id) => document.getElementById(id);
const port = chrome.runtime.connect({ name: 'popup' });
const say = (msg) => port.postMessage(msg);

let connected = false, devices = null, pairing = false, justPaired = '';

port.onMessage.addListener((m) => {
  if (m.type === 'state') {
    if (m.connected && !connected) setTimeout(() => { if (connected && !devices) note('The server is an older version. Update it, then restart it.'); }, 2500);
    connected = m.connected;
    if (!connected) { devices = null; pairing = false; }
    $('dot').className = 'dot ' + (connected ? 'on' : 'off');
    $('label').textContent = connected ? 'Ready' : m.busy ? 'Waiting' : 'Server not running';
    $('take').hidden = !m.busy;
    if (connected) note('');
    else if (m.busy) note('YT Remote is controlling YouTube in another browser.');
    else note('Double-click start-hidden.vbs in the yt-remote folder. This connects by itself.');
    draw();
  } else if (m.type === 'devices') {
    const first = !devices;
    devices = m.devices;
    note('');
    if (first && !devices.length) startPairing(); // nothing to show yet: straight to the PIN
    draw();
  } else if (m.type === 'pair') {
    if (!pairing) return;
    $('pin').textContent = m.pin;
    $('url').textContent = m.url.split('#')[0];
    drawQr($('qr'), m.matrix);
    draw(true);
  } else if (m.type === 'paired') {
    pairing = false;
    justPaired = m.name;
    draw();
  }
});

function note(text) {
  $('noteText').textContent = text;
  $('note').hidden = !text;
}

function startPairing(fresh) {
  pairing = true;
  justPaired = '';
  say({ type: 'pair', fresh: !!fresh });
}
setInterval(() => { if (pairing) say({ type: 'pair' }); }, 60_000); // the PIN stays good while it's on screen

function draw(ready) {
  if (!pairing) $('pair').hidden = true;
  else if (ready) $('pair').hidden = false;
  $('phones').hidden = pairing || !devices || !connected;
  if (!devices) return;
  if (connected) {
    const on = devices.filter((d) => d.online).length;
    $('label').textContent = justPaired ? `${justPaired} is paired` : on ? `${on} phone${on > 1 ? 's' : ''} connected` : 'Ready';
  }
  $('phonesTitle').textContent = devices.length ? 'Paired phones' : 'No phones paired yet';
  $('add').textContent = devices.length ? 'Pair another phone' : 'Pair a phone';
  $('all').hidden = devices.length < 2;
  $('all').textContent = 'Disconnect all phones';
  $('list').replaceChildren(...devices.map((d) => {
    const li = document.createElement('li'), dot = document.createElement('span'), box = document.createElement('div');
    const name = document.createElement('b'), when = document.createElement('small'), off = document.createElement('button');
    dot.className = 'dot' + (d.online ? ' on' : '');
    name.textContent = d.name;
    when.textContent = d.online ? 'Connected' : 'Last used ' + ago(d.seen);
    off.textContent = 'Disconnect';
    off.setAttribute('aria-label', 'Disconnect ' + d.name);
    off.addEventListener('click', () => { justPaired = ''; say({ type: 'forget', id: d.id }); });
    box.append(name, when);
    li.append(dot, box, off);
    return li;
  }));
}
function ago(t) {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
  return days < 1 ? 'today' : days === 1 ? 'yesterday' : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

$('add').addEventListener('click', () => startPairing());
$('fresh').addEventListener('click', () => startPairing(true));
$('done').addEventListener('click', () => { pairing = false; draw(); });
$('take').addEventListener('click', () => say({ type: 'take' }));
$('all').addEventListener('click', () => {
  if ($('all').textContent !== 'Tap again to disconnect all') { $('all').textContent = 'Tap again to disconnect all'; return; }
  justPaired = '';
  say({ type: 'forgetAll' });
});

function drawQr(canvas, rows) {
  const quiet = 3, scale = 6;
  canvas.width = canvas.height = (rows.length + quiet * 2) * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  rows.forEach((row, y) => row.forEach((on, x) => {
    if (on) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
  }));
}
