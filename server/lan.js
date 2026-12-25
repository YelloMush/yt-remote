// Works out the addresses a phone can use to reach this laptop.
const os = require('os');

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
    url: `http://${ips[0] || 'localhost'}:${port}/?pin=${pin}`,
    others: ips.slice(1).map((ip) => `http://${ip}:${port}/?pin=${pin}`),
    stable: `${stableOrigin(port)}/?pin=${pin}`,
    pin,
  };
}

function printPairInfo(port, pin) {
  const info = pairInfo(port, pin);
  console.log(`  Phone URL : ${info.url}`);
  for (const url of info.others) console.log(`  (or)      : ${url}`);
  console.log(`  Permanent : ${info.stable}`);
  console.log(`  PIN       : ${pin}\n`);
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

module.exports = { pairInfo, printPairInfo, qrMatrix, stableOrigin };
