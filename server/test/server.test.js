// Runs the real server on a spare port with a fake extension and a fake phone. Run with: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const dgram = require('dgram');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const { extractVideoId, collectVideos } = require('../youtube');

const PORT = 8798;
const PIN = '123456';
const A = 'aaaaaaaaaaa', B = 'bbbbbbbbbbb', C = 'ccccccccccc';
let server;

function open(route, origin) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}${route}`, { origin });
    ws.log = [];
    ws.on('message', (d) => ws.log.push(JSON.parse(d)));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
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
const settle = () => new Promise((r) => setTimeout(r, 120));
async function pairUp() {
  const ext = await open('/ext', 'chrome-extension://test');
  const phone = await open('/remote?pin=' + PIN);
  await phone.until((m) => m.type === 'queue');
  ext.status = (s) => ext.say({ type: 'status', status: { page: 'watch', state: 'playing', rate: 1, volume: 50, duration: 100, currentTime: 10, ...s } });
  return { ext, phone, close: async () => { phone.say({ type: 'queueClear' }); phone.say({ type: 'timerCancel' }); await settle(); ext.close(); phone.close(); await settle(); } };
}

test.before(async () => {
  const cfg = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ytr-')), 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ pin: PIN }));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, YT_REMOTE_CONFIG: cfg } });
  await new Promise((resolve) => server.stdout.once('data', resolve));
});
test.after(() => server.kill());

test('only the extension and paired phones get in', async () => {
  await assert.rejects(open('/ext', 'https://evil.example'), /403/);
  const phone = await open('/remote?pin=000000');
  assert.equal((await phone.until((m) => m.type === 'auth')).ok, false);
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

test('the app can find the laptop, and recognise it again', async () => {
  const socket = dgram.createSocket('udp4');
  const answers = [];
  socket.on('message', (d) => answers.push(JSON.parse(d)));
  socket.send('something else', PORT, '127.0.0.1');
  socket.send('yt-remote?', PORT, '127.0.0.1');
  for (let i = 0; i < 100 && !answers.length; i++) await new Promise((r) => setTimeout(r, 20));
  await settle(); // time for a second answer, which would be wrong
  socket.close();
  assert.equal(answers.length, 1);
  assert.equal(answers[0].port, PORT);
  assert.ok(!JSON.stringify(answers[0]).includes(PIN), 'never gives the PIN away');
  const { phone, close } = await pairUp();
  assert.equal(phone.log.find((m) => m.type === 'auth').id, answers[0].id);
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
