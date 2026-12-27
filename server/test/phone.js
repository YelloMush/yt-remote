// A phone for the tests. It runs the real pairing code from remote/index.html.
const fs = require('fs');
const path = require('path');

const page = fs.readFileSync(path.join(__dirname, '..', '..', 'remote', 'index.html'), 'utf8');
const code = page.split('// >>> secure pairing')[1].split('// <<< secure pairing')[0];
const secure = new Function(code + '\nreturn secure;')();

/** Takes an open socket through the door. Resolves with { creds, auth } or { refused }. */
function letIn(ws, options) {
  return new Promise((resolve) => {
    const step = secure.enter({
      label: 'Test phone',
      ...options,
      say: (m) => ws.send(JSON.stringify(m)),
      done: (creds, auth) => finish({ creds, auth }),
      fail: (refused) => finish({ refused }),
    });
    const listen = (d) => step(JSON.parse(d));
    const finish = (r) => { ws.off('message', listen); resolve(r); };
    ws.on('message', listen);
    for (const m of ws.log || []) step(m); // it may have been greeted already
    ws.on('close', () => finish({ refused: 'closed' }));
  });
}
module.exports = { secure, letIn };
