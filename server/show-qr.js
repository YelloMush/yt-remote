// Prints the phone URL + QR code for pairing (useful when the server runs hidden).
const { printPairInfo } = require('./lan');

let pin;
try {
  pin = require('./config.json').pin;
} catch {
  console.log('No config.json yet. Start the server once first (start.cmd).');
  process.exit(1);
}
console.log();
printPairInfo(Number(process.env.PORT) || 8787, pin);
