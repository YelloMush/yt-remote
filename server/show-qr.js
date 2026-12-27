// Prints a pairing link + QR code (useful when the server runs hidden).
const { printPairInfo } = require('./lan');

const port = Number(process.env.PORT) || 8787;
fetch(`http://127.0.0.1:${port}/pair`, { method: 'POST', headers: { 'X-YT-Remote': 'show-qr' } })
  .then(async (res) => {
    if (!res.ok) throw new Error(`the server said ${res.status}`);
    console.log();
    printPairInfo(port, await res.text());
  })
  .catch((e) => {
    console.log(`\n  Couldn't get a PIN (${e.cause ? 'the server isn\'t running: start it with start.cmd' : e.message}).\n`);
    process.exitCode = 1;
  });
