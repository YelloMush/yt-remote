// Runs the real server on a spare port with a fake extension and a fake phone. Run with: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const dgram = require('dgram');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const { extractVideoId, collectVideos } = require('../youtube');
const { letIn, secure } = require('./phone');

const PORT = 8798;
const OURS = 'chrome-extension://' + /EXTENSIONS = \['(\w+)'/.exec(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'))[1];
const A = 'aaaaaaaaaaa', B = 'bbbbbbbbbbb', C = 'ccccccccccc';
let server, cfg, creds;

function open(route, origin) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}${route}`, { origin });
    ws.log = [];
    ws.on('message', (d) => ws.log.push(JSON.parse(d)));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
    ws.on('close', (code) => { ws.why = code; });
    ws.say = (m) => ws.send(JSON.stringify(m));
    ws.until = async (match) => {
      for (let i = 0; i < 100; i++) {
        const hit = ws.log.find(match);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error('never arrived: ' + match);
    };
  });
}
/** Waits until a socket is closed, and says why. */
const gone = async (ws) => {
  for (let i = 0; i < 150 && ws.readyState !== 3; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(ws.readyState, 3, 'should have been closed');
  return ws.why;
};
const settle = () => new Promise((r) => setTimeout(r, 120));
/** The PIN, the way show-qr.cmd gets it. */
const getPin = async () => (await fetch(`http://127.0.0.1:${PORT}/pair`, { method: 'POST', headers: { 'X-YT-Remote': 'show-qr' } })).text();
async function pairUp() {
  const ext = await open('/ext', OURS);
  const phone = await open('/remote');
  const r = await letIn(phone, creds ? { creds } : { pin: await getPin() });
  assert.ok(r.creds, r.refused);
  creds = r.creds;
  await phone.until((m) => m.type === 'queue');
  ext.status = (s) => ext.say({ type: 'status', status: { page: 'watch', state: 'playing', rate: 1, volume: 50, duration: 100, currentTime: 10, ...s } });
  return { ext, phone, auth: r.auth, close: async () => { phone.say({ type: 'queueClear' }); phone.say({ type: 'timerCancel' }); await settle(); ext.close(); phone.close(); await settle(); } };
}

test.before(async () => {
  cfg = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ytr-')), 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ pin: '123456', id: 'laptop-1' })); // as version 1.3 left it
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, YT_REMOTE_CONFIG: cfg } });
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', () => reject(new Error(`Couldn't start. Is port ${PORT} in use?`)));
  });
});
test.after(() => server.kill());

test('only our extension gets in, one browser at a time', async () => {
  await assert.rejects(open('/ext', 'https://evil.example'), /403/);
  await assert.rejects(open('/ext', 'chrome-extension://someotherextension'), /403/);
  await assert.rejects(open('/ext'), /403/);
  const first = await open('/ext', OURS);
  const second = await open('/ext', OURS);
  assert.equal((await gone(second)), 4000, 'the first browser stays');
  const taker = await open('/ext?take', OURS);
  assert.equal((await gone(first)), 4000, 'until you pick the other one');
  taker.close();
  await settle();
});

test('pairing: a PIN works once, for a short while, and is never sent', async () => {
  const try1 = async (options) => { const ws = await open('/remote'); const r = await letIn(ws, options); ws.close(); return r; };
  assert.match((await try1({ pin: '123456' })).refused, /expired/, 'the old fixed PIN is gone, and none is open');
  const pin = await getPin();
  const wrong = pin === '000000' ? '000001' : '000000';
  assert.equal((await try1({ pin: wrong })).refused, 'Wrong PIN');

  const ws = await open('/remote');
  const wire = [];
  ws.on('message', (d) => wire.push(String(d)));
  const send = ws.send.bind(ws);
  ws.send = (d) => { wire.push(String(d)); send(d); };
  const r = await letIn(ws, { pin, label: '<b>My</b> phone' });
  assert.ok(r.creds);
  assert.ok(!wire.join().includes(r.creds.key), 'the key stays off the Wi-Fi');
  assert.ok(!wire.join().includes('"' + pin), 'so does the PIN');
  assert.match((await try1({ pin })).refused, /expired/, 'used up');

  const saved = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  assert.equal(saved.pin, undefined);
  assert.equal(saved.devices.at(-1).name, 'bMyb phone');

  assert.ok((await try1({ creds: r.creds })).creds, 'comes back with its key');
  assert.match((await try1({ creds: { ...r.creds, key: 'ab'.repeat(32) } })).refused, /disconnected/);
  ws.close();
});

test('guessing the PIN ends the PIN', async () => {
  const pin = await getPin();
  let refused;
  for (let i = 0; i < 10; i++) {
    const ws = await open('/remote');
    ({ refused } = await letIn(ws, { pin: String((Number(pin) + 1 + i) % 1e6).padStart(6, '0') }));
    ws.close();
  }
  assert.match(refused, /Too many/);
  const ws = await open('/remote');
  assert.match((await letIn(ws, { pin })).refused, /expired/, 'even the right one is no use now');
  ws.close();
});

test('nothing gets through before a phone has proven itself', async () => {
  const { ext, close } = await pairUp();
  ext.log.length = 0;
  for (const junk of ['{"type":"cmd","cmd":"pause"}', '{"type":"hello"}', '{"type":"code","mac":"00"}', '{"type":"login","device":"x"}', '{"type":"pair","pub":"04"}', '{"type":"pair"}', 'null']) {
    const ws = await open('/remote');
    ws.send(junk);
    await gone(ws);
    assert.ok(ws.log.every((m) => m.type === 'hi' || m.ok === false), junk);
  }
  assert.ok(!ext.log.some((m) => m.type === 'cmd'));
  await close();
});

test('web pages elsewhere stay out', async () => {
  await assert.rejects(open('/remote', 'https://evil.example'), /403/);
  const raw = (text) => new Promise((resolve) => {
    let out = '';
    const c = net.connect(PORT, '127.0.0.1', () => c.write(text));
    c.on('data', (d) => { out += d; });
    c.on('close', () => resolve(out));
    c.on('error', () => resolve(out));
    setTimeout(() => c.destroy(), 1500);
  });
  const status = async (text) => /^HTTP\/1\.1 (\d+)/.exec(await raw(text))?.[1];
  const ws = 'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n';
  // a domain that points at this laptop
  assert.equal(await status('GET / HTTP/1.1\r\nHost: evil.example:8787\r\nConnection: close\r\n\r\n'), '400');
  assert.equal(await status('GET /remote HTTP/1.1\r\nHost: evil.example\r\nOrigin: http://evil.example\r\n' + ws), '400');
  // malformed addresses used to crash the server
  assert.equal(await status('GET // HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n'), '400');
  assert.equal(await status('GET // HTTP/1.1\r\nHost: localhost\r\n' + ws), '400');
  assert.equal(await status('nonsense\r\n\r\n'), '400');
  assert.ok(!fs.existsSync(path.join(path.dirname(cfg), 'error.log')), 'and are not worth writing down');
  // a page can't ask for a PIN, or see that this laptop runs the server
  const post = (headers) => fetch(`http://127.0.0.1:${PORT}/pair`, { method: 'POST', headers });
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ 'X-YT-Remote': 'show-qr', Origin: 'https://evil.example' })).status, 403);
  const ping = (Origin) => fetch(`http://127.0.0.1:${PORT}/ping`, { headers: { Origin } }).then((r) => r.headers.get('access-control-allow-origin'));
  assert.equal(await ping('https://evil.example'), null);
  assert.equal(await ping('http://192.168.1.5:8787'), 'http://192.168.1.5:8787');
  const page = await fetch(`http://127.0.0.1:${PORT}/`);
  const script = /<script>([\s\S]*?)<\/script>/.exec((await page.text()).replace(/\r\n/g, '\n'))[1]; // as a browser reads it
  const hash = crypto.createHash('sha256').update(script).digest('base64');
  assert.ok(page.headers.get('content-security-policy').includes(`script-src 'sha256-${hash}'`), 'our own script may run');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});

test('a crowd of silent connections is limited', async () => {
  const crowd = [];
  for (let i = 0; i < 5; i++) crowd.push(await open('/remote'));
  await assert.rejects(open('/remote'), /503/);
  for (const ws of crowd) ws.close();
  await settle();
  (await open('/remote')).close();
  await settle();
});

test('the popup lists phones and can disconnect them', async () => {
  const { ext, phone, close } = await pairUp();
  const list = await ext.until((m) => m.type === 'devices' && m.devices.some((d) => d.id === creds.device && d.online));
  assert.ok(!JSON.stringify(list).includes(creds.key), 'without their keys');
  ext.say({ type: 'pair' });
  const pair = await ext.until((m) => m.type === 'pair');
  assert.match(pair.url, /\/#pin=\d{6}$/, 'the PIN goes after the #, which is never sent');

  // the phone's browser hands over to the app
  phone.say({ type: 'code' });
  const hidden = await phone.until((m) => m.type === 'code');
  assert.equal(secure.openCode(creds, hidden), pair.pin);

  ext.say({ type: 'forget', id: creds.device });
  await phone.until((m) => m.type === 'auth' && !m.ok);
  await gone(phone);
  const again = await open('/remote');
  assert.match((await letIn(again, { creds })).refused, /disconnected/);
  again.close();
  creds = null;
  await close().catch(() => {});
});

test('the browser is asked less often while the phone is asleep', async () => {
  const { ext, phone, close } = await pairUp();
  await ext.until((m) => m.type === 'watch' && m.on && m.every === 1000);
  phone.say({ type: 'quiet', on: true });
  await ext.until((m) => m.type === 'watch' && m.every === 5000);
  ext.log.length = 0;
  ext.status({ videoId: A, currentTime: 90 }); // nearly over: the queue needs to know exactly when
  await ext.until((m) => m.type === 'watch' && m.every === 1000);
  await close();
});

test('a timer can be extended, within reason', async () => {
  const { phone, close } = await pairUp();
  phone.say({ type: 'timer', minutes: 30, action: 'pause' });
  await phone.until((m) => m.timer);
  phone.log.length = 0;
  phone.say({ type: 'timerAdd', minutes: 1e12 }); // used to overflow and go off at once
  const { timer } = await phone.until((m) => m.type === 'timer');
  assert.ok(timer && timer.left <= 600 * 60_000 && timer.left > 599 * 60_000);
  await close();
});

test('queue: plays the next video when one ends, and on Next', async () => {
  const { ext, phone, close } = await pairUp();
  phone.say({ type: 'queueAdd', video: { videoId: B, title: 'B' } });
  phone.say({ type: 'queueAdd', video: { videoId: C, title: 'C' } });
  phone.say({ type: 'queueAdd', video: { videoId: 'nope' } });
  await phone.until((m) => m.type === 'queue' && m.queue.length === 2);
  ext.status({ videoId: A, currentTime: 50 });
  await settle();
  assert.ok(!ext.log.some((m) => m.type === 'load'), 'must not skip mid-video');
  ext.status({ videoId: A, currentTime: 99.5 });
  ext.status({ videoId: A, currentTime: 99.9 });
  await ext.until((m) => m.type === 'load' && m.videoId === B);
  await settle();
  assert.equal(ext.log.filter((m) => m.type === 'load').length, 1, 'advances once');
  phone.say({ type: 'cmd', cmd: 'next' });
  await ext.until((m) => m.type === 'load' && m.videoId === C);
  phone.say({ type: 'cmd', cmd: 'next' });
  await ext.until((m) => m.type === 'cmd' && m.cmd === 'next');
  await close();
});

test('sleep timer at end of video wins over the queue', async () => {
  const { ext, phone, close } = await pairUp();
  await new Promise((r) => setTimeout(r, 5100)); // let the queue's "just advanced" guard expire
  ext.status({ videoId: A });
  await phone.until((m) => m.type === 'status');
  phone.say({ type: 'queueAdd', video: { videoId: B } });
  phone.say({ type: 'timer', mode: 'end', action: 'pause' });
  await phone.until((m) => m.type === 'timer' && m.timer);
  ext.status({ videoId: A, currentTime: 99.5 });
  await ext.until((m) => m.cmd === 'pause');
  ext.status({ videoId: A, currentTime: 100, state: 'ended', ended: true });
  await settle();
  assert.ok(!ext.log.some((m) => m.type === 'load'), 'stays asleep');
  await close();
});

test('feeds come from the browser, and errors reach the phone', async () => {
  const { ext, phone, close } = await pairUp();
  phone.say({ type: 'feed', kind: 'subs' });
  const req = await ext.until((m) => m.type === 'page');
  assert.equal(req.path, '/feed/subscriptions');
  ext.say({ type: 'page', id: req.id, json: JSON.stringify({ x: [{ videoRenderer: { videoId: A, title: { simpleText: 'Hi' } } }] }) });
  const res = await phone.until((m) => m.type === 'results' && m.kind === 'subs');
  assert.equal(res.results[0].title, 'Hi');
  phone.say({ type: 'feed', kind: 'home' });
  const req2 = await ext.until((m) => m.type === 'page' && m.path === '/');
  ext.say({ type: 'page', id: req2.id, error: 'Boom' });
  assert.equal((await phone.until((m) => m.kind === 'home')).error, 'Boom');
  await close();
});

test('the app can find the laptop, and strangers cannot', async () => {
  const ask = async (question, ms = 2000) => {
    const socket = dgram.createSocket('udp4');
    let answer = null;
    socket.on('message', (d) => { answer = JSON.parse(d); });
    socket.send(question, PORT, '127.0.0.1');
    for (let t = 0; t < ms && !answer; t += 20) await new Promise((r) => setTimeout(r, 20));
    socket.close();
    return answer;
  };
  const { ext, auth, close } = await pairUp();
  ext.say({ type: 'forget', id: 'nobody' });
  // using up a PIN closes it again, so nothing is open now
  const pin = await getPin();
  const other = await open('/remote');
  assert.ok((await letIn(other, { pin })).creds);
  other.close();
  assert.equal(await ask('yt-remote?', 300), null, 'a stranger hears nothing');
  assert.equal(await ask('yt-remote? 0123456789abcdef', 300), null);
  assert.equal((await ask('yt-remote? ' + creds.device)).id, auth.id, 'a paired phone finds it again');
  await getPin();
  const answer = await ask('yt-remote?');
  assert.equal(answer.port, PORT, 'anyone can while a PIN is showing');
  assert.equal(await ask('something else', 300), null);
  await close();
});

test('a phone with its screen off only hears about real changes', async () => {
  const { ext, phone, close } = await pairUp();
  ext.status({ videoId: A, currentTime: 10 });
  await phone.until((m) => m.status?.currentTime === 10);
  phone.log.length = 0;
  phone.say({ type: 'quiet', on: true });
  phone.say({ type: 'hello' }); // its answer means "quiet" has arrived too
  await phone.until((m) => m.type === 'queue');
  phone.log.length = 0;
  ext.status({ videoId: A, currentTime: 10.1 });
  ext.status({ videoId: A, currentTime: 60 });
  await phone.until((m) => m.status?.currentTime === 60);
  assert.deepEqual(phone.log.filter((m) => m.type === 'status').map((m) => m.status.currentTime), [60], 'just playing along is not news');
  ext.status({ videoId: A, currentTime: 60, state: 'paused' });
  await phone.until((m) => m.status?.state === 'paused');
  phone.log.length = 0;
  phone.say({ type: 'hello' });
  await phone.until((m) => m.type === 'status');
  await phone.until((m) => m.type === 'queue');
  await close();
});

test('nonsense from a phone or the browser is ignored', async () => {
  const { ext, phone, close } = await pairUp();
  for (const junk of ['null', '5', '"hi"', '[]', '{', '{}', '{"type":"queueAdd"}', '{"type":"cmd"}']) { phone.send(junk); ext.send(junk); }
  await settle();
  phone.log.length = 0;
  phone.say({ type: 'hello' });
  await phone.until((m) => m.type === 'queue');
  await close();
});

test('links and lists are parsed', () => {
  for (const u of ['https://youtu.be/', 'https://www.youtube.com/watch?t=3&v=', 'youtube.com/shorts/', 'https://www.youtube.com/live/']) {
    assert.equal(extractVideoId(u + A), A);
  }
  assert.equal(extractVideoId('lofi rain'), null);
  const lockup = { lockupViewModel: { contentId: B, contentType: 'LOCKUP_CONTENT_TYPE_VIDEO', metadata: { lockupMetadataViewModel: { title: { content: 'T' } } } } };
  assert.deepEqual(collectVideos([lockup, lockup], 5).map((v) => v.title), ['T']);
});
