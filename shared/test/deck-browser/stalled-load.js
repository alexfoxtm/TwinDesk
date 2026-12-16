// Case 6: a page that never finishes loading, and an abrupt exit, both leave no Chrome behind.
// The page's script is a named pipe nobody writes, so the load event never fires: the navigation
// wait must reject (not exit Node with an unhandled rejection) and the browser must still close.
'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
const { spawnSync } = require('child_process');
const cdp = require('./cdp');
const { writePage } = require('./pages');
const { check, finish } = require('./util');

(async () => {
  const dir = path.join(os.tmpdir(), 'deck-browser-case6');
  fs.mkdirSync(dir, { recursive: true });
  const fifo = path.join(dir, 'never');
  try { fs.unlinkSync(fifo); } catch (_) {}
  const fifoMade = spawnSync('mkfifo', [fifo]);
  if (fifoMade.status !== 0) throw new Error(`mkfifo failed: ${fifoMade.stderr}`);
  const url = writePage(dir, 'stalled.html', '<!doctype html><title>stalled</title><script src="never"></script>');
  const inst = await cdp.launch({ profile: path.join(dir, 'profile') });
  try {
    let err = null;
    try { await cdp.openPage(inst.conn, url, 1200); } catch (e) { err = e; }
    check('a page that never finishes loading rejects instead of exiting the process', !!err && /timed out waiting for .* to load/.test(err.message), { err: err && err.message });
  } finally {
    await cdp.close(inst);
    try { fs.unlinkSync(fifo); } catch (_) {}
  }

  // An abrupt exit (process.exit, here from a child) still kills the Chrome that launch started.
  const child = path.join(dir, 'leave.cjs');
  fs.writeFileSync(child, `'use strict';
const cdp = require(${JSON.stringify(path.join(__dirname, 'cdp.js'))});
cdp.launch({ profile: process.argv[2] }).then((inst) => { process.stdout.write(String(inst.proc.pid)); process.exit(0); });
`);
  const profile = path.join(dir, 'profile-leave');
  const r = spawnSync(process.execPath, [child, profile], { encoding: 'utf8' });
  const pid = Number((r.stdout || '').trim());
  let alive = pid > 0;
  for (let i = 0; i < 100 && alive; i++) {
    try { process.kill(pid, 0); } catch (_) { alive = false; break; }
    await new Promise((res) => setTimeout(res, 50));
  }
  check('an abrupt exit closes the Chrome it started, and only that one', pid > 0 && !alive && !fs.existsSync(profile), { pid, alive, profileLeft: fs.existsSync(profile) });
  finish('case 6: ');
})().catch((e) => { console.error(e); process.exit(1); });
