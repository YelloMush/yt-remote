// Works out the addresses a phone can use to reach this laptop.
const os = require('os');
const net = require('net');

const v4 = (ip) => String(ip || '').replace(/^::ffff:/, '');
const num = (ip) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);

// Only this laptop's own networks may talk to the server, never the internet
function isNearby(address) {
  const ip = v4(address);
  if (ip === '::1') return true;
  if (!net.isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  if (a === 127 || a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128)) return true;
  // some campus networks hand out public addresses
  return Object.values(os.networkInterfaces()).flat().some((i) => i && i.family === 'IPv4' && !i.internal
    && (num(i.address) & num(i.netmask)) === (num(ip) & num(i.netmask)));
}

// A web page can point its own domain at this laptop. Home names and plain addresses can't be such a domain.
function isHomeHost(host) {
  const name = String(host || '').replace(/:\d+$/, '').toLowerCase();
  return net.isIPv4(name) || /^[a-z0-9-]+(\.(local|lan|home|home\.arpa|internal|fritz\.box))?$/.test(name);
}

function lanAddresses() {
  const skip = /vethernet|virtualbox|vmware|wsl|hyper-v|docker|loopback|bluetooth/i;
  const list = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (skip.test(name)) continue;
    for (const a of addrs || []) if (a.family === 'IPv4' && !a.internal) list.push(a.address);
  }
  // prefer typical home-LAN ranges
  return list.sort((a, b) => /^192\.168\./.test(b) - /^192\.168\./.test(a));
}

// Windows announces "<computer name>.local" on the network. Unlike the IP, it never changes.
function stableOrigin(port) {
  return `http://${os.hostname().split('.')[0].toLowerCase()}.local:${port}`;
}

function pairInfo(port, pin) {
  const ips = lanAddresses();
  return {
    url: `http://${ips[0] || 'localhost'}:${port}/#pin=${pin}`,
    others: ips.slice(1).map((ip) => `http://${ip}:${port}/#pin=${pin}`),
    stable: `${stableOrigin(port)}/#pin=${pin}`,
    pin,
  };
}

function printPairInfo(port, pin) {
  const info = pairInfo(port, pin);
  console.log(`  Phone URL : ${info.url}`);
  for (const url of info.others) console.log(`  (or)      : ${url}`);
  console.log(`  Permanent : ${info.stable}`);
  console.log(`  PIN       : ${pin}   (works for 5 minutes, for one phone)\n`);
  console.log('  Scan with your phone camera (same Wi-Fi):\n');
  require('qrcode-terminal').generate(info.url, { small: true });
}

// QR code as rows of 0/1, for the extension popup to draw
function qrMatrix(text) {
  const QRCode = require('qrcode-terminal/vendor/QRCode');
  const level = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');
  const qr = new QRCode(-1, level.M);
  qr.addData(text);
  qr.make();
  return qr.modules.map((row) => row.map((cell) => (cell ? 1 : 0)));
}

module.exports = { isNearby, isHomeHost, pairInfo, printPairInfo, qrMatrix, stableOrigin };
