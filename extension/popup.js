const $ = (id) => document.getElementById(id);

chrome.runtime.sendMessage({ q: 'state' }, (state) => {
  if (!state || !state.connected) {
    $('dot').className = 'dot off';
    $('label').textContent = 'Server not running';
    $('hint').innerHTML = 'Double-click <code>start-hidden.vbs</code> in the <code>yt-remote</code> folder. This reconnects by itself.';
    return;
  }
  $('dot').className = 'dot on';
  $('label').textContent = 'Connected to server';
  if (!state.pair) {
    $('hint').textContent = 'The server is an older version. Restart it to see the QR code here.';
    return;
  }
  $('pair').hidden = false;
  $('pin').textContent = state.pair.pin;
  $('url').textContent = state.pair.url;
  drawQr($('qr'), state.pair.matrix);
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
