// Windows-only actions: monitor off, sleep, and the system volume.
const path = require('path');
const { execFile, spawn } = require('child_process');

const isWindows = process.platform === 'win32';

function runPowerShell(script) {
  if (!isWindows) return console.log('[os] skipped (not Windows)');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true },
    (err) => { if (err) console.error('[os]', err.message); });
}

function monitorOff() {
  console.log('[os] monitor off');
  runPowerShell(`
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices;
public static class Mon { [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }'
[Mon]::PostMessage([IntPtr]0xFFFF, 0x0112, [IntPtr]0xF170, [IntPtr]2) | Out-Null`);
}

function sleepPC() {
  console.log('[os] sleep');
  runPowerShell(`
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false) | Out-Null`);
}

// Keeps one PowerShell helper alive while a phone is connected, because starting one per change is slow.
class SystemVolume {
  constructor(onChange) {
    this.onChange = onChange;
    this.last = null; // { volume, muted }
    this.proc = null;
    this.poll = null;
    this.idle = null;
  }
  start() {
    clearTimeout(this.idle);
    if (!isWindows || this.proc) return;
    const proc = spawn('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'volume.ps1')],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.proc = proc;
    let buf = '';
    proc.stdout.on('data', (d) => {
      buf += d;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const line of lines) this.onLine(line);
    });
    proc.stdin.on('error', () => { /* helper exited; 'exit' handles it */ });
    proc.on('error', (e) => console.error('[volume]', e.message));
    proc.on('exit', () => { if (this.proc === proc) { this.proc = null; clearInterval(this.poll); } });
    this.send('get');
    this.poll = setInterval(() => this.send('get'), 3000); // notice changes made on the laptop
  }
  stopSoon() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), 5 * 60_000);
  }
  stop() {
    clearInterval(this.poll);
    if (this.proc) this.proc.kill();
    this.proc = null;
    this.last = null;
  }
  onLine(line) {
    const m = line.match(/^(\d+) ([01])$/);
    if (!m) return;
    const now = { volume: Number(m[1]), muted: m[2] === '1' };
    if (this.last && this.last.volume === now.volume && this.last.muted === now.muted) return;
    this.last = now;
    this.onChange(now);
  }
  send(cmd) {
    if (this.proc) this.proc.stdin.write(cmd + '\n');
  }
  set(v) { this.send('set ' + Math.round(v)); }
  by(d) { this.send('by ' + Math.round(d)); }
  mute() { this.send('mute'); }
}

module.exports = { monitorOff, sleepPC, SystemVolume };
