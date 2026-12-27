// Who may use the remote.
//
// A new phone types the 6-digit PIN that the laptop shows. The PIN only works for a few minutes, once, and
// allows a few wrong tries. Phone and laptop use it to confirm a long secret key they agree on (ECDH), so
// neither the PIN nor the key ever travels over the Wi-Fi. From then on each side proves to the other that
// it has the key, by signing a fresh random number.
//
// The phone's half is in remote/index.html ("secure pairing") and in the app's Secure.kt.
const crypto = require('crypto');

const OPEN_MS = 5 * 60_000;
const MAX_WRONG = 10;
const MAX_DEVICES = 20;

const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
function same(expected, hex) {
  const given = Buffer.from(typeof hex === 'string' ? hex : '', 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
const cleanName = (t) => String(t || '').replace(/[^\p{L}\p{N} .,'()+_-]/gu, '').trim().slice(0, 40) || 'Phone';

class Pairing {
  constructor(config, save) {
    this.devices = config.devices;
    this.save = save;
    this.code = null;
    this.until = 0;
    this.wrong = 0;
  }

  // ---------- the PIN ----------
  get isOpen() { return !!this.code && Date.now() < this.until; }
  /** Starts (or keeps) accepting a new phone, and returns the PIN to show. */
  open(fresh) {
    if (fresh || !this.isOpen) {
      this.code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      this.wrong = 0;
    }
    this.until = Date.now() + OPEN_MS;
    return this.code;
  }
  close() { this.code = null; this.until = 0; }

  // ---------- one connection ----------
  /** Handles a phone's messages until it's let in. Returns { reply, device, end }. */
  greet() {
    const nonce = crypto.randomBytes(16).toString('hex');
    let key = null;
    const no = (reason, extra) => ({ reply: { type: 'auth', ok: false, reason, ...extra }, end: true });
    const closed = "That PIN has expired. Click the YT Remote icon in the laptop's browser for a new one.";

    const answer = (m) => {
      if (m.type === 'login') {
        const device = this.devices.find((d) => d.id === m.device);
        const text = `\n${nonce}\n${String(m.nonce).slice(0, 64)}`;
        if (!device || !same(hmac(Buffer.from(device.key, 'hex'), 'phone login' + text), m.mac)) {
          return no('This phone was disconnected from the laptop. Pair it again.');
        }
        this.seen(device);
        return { device, reply: { type: 'auth', ok: true, proof: hmac(Buffer.from(device.key, 'hex'), 'laptop login' + text).toString('hex') } };
      }
      if (m.type === 'pair' && !key) {
        if (!this.isOpen) return no(closed);
        const ecdh = crypto.createECDH('prime256v1');
        const pub = ecdh.generateKeys('hex');
        let secret;
        try { secret = ecdh.computeSecret(m.pub, 'hex'); } catch { return no('Pairing failed. Try again.'); }
        key = hmac(secret, `yt-remote pair\n${m.pub}\n${pub}`);
        answer.label = cleanName(m.label);
        return { reply: { type: 'pub', pub } };
      }
      if (m.type === 'code' && key) {
        if (!this.isOpen) return no(closed);
        if (!same(hmac(key, 'phone\n' + this.code), m.mac)) {
          if (++this.wrong >= MAX_WRONG) this.close();
          return no(this.isOpen ? 'Wrong PIN' : 'Too many wrong PINs. ' + closed);
        }
        const proof = hmac(key, 'laptop\n' + this.code).toString('hex');
        this.close(); // each PIN lets in one phone
        const device = this.add(answer.label, key);
        return { device, fresh: true, reply: { type: 'auth', ok: true, proof, device: device.id } };
      }
      return no("This phone's YT Remote doesn't match the laptop's version. Update both.");
    };
    return { hi: { type: 'hi', v: 2, nonce }, answer };
  }

  // ---------- paired phones ----------
  add(name, key) {
    const now = Date.now();
    const device = { id: crypto.randomBytes(8).toString('hex'), name, key: key.toString('hex'), added: now, seen: now };
    this.devices.push(device);
    while (this.devices.length > MAX_DEVICES) {
      this.devices.splice(this.devices.indexOf(this.devices.reduce((a, b) => (b.seen < a.seen ? b : a))), 1);
    }
    this.save();
    return device;
  }
  seen(device) {
    const before = device.seen;
    device.seen = Date.now();
    if (device.seen - before > 3600_000) this.save(); // no need to write the file every time
  }
  forget(id) {
    const i = this.devices.findIndex((d) => d.id === id);
    if (i < 0) return;
    this.devices.splice(i, 1);
    this.save();
  }
  knows(id) { return this.devices.some((d) => d.id === id); }

  /** The PIN for a phone that's already in, hidden from anyone listening on the Wi-Fi. */
  codeFor(device) {
    const salt = crypto.randomBytes(8).toString('hex');
    const mask = hmac(Buffer.from(device.key, 'hex'), 'code\n' + salt).readUInt32BE(0);
    return { type: 'code', salt, hidden: (Number(this.open()) + mask) % 1_000_000 };
  }
}

module.exports = { Pairing };
