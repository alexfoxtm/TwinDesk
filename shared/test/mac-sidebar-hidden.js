// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The menu bar's Show/Hide Sidebar (⌃⌘S) hides the real sidebar: in a real browser, in both Mac
// windows. An author `#sidebar { display: flex }` must not beat the hidden attribute.
// Run with: node shared/test/mac-sidebar-hidden.js (needs Chrome and a Node with WebSocket)
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (typeof WebSocket !== 'function' || !fs.existsSync(CHROME)) {
  console.log(`mac-sidebar-hidden: skipped (needs Chrome at ${CHROME} and a Node with WebSocket; a skipped run proves nothing)`);
  process.exit(0);
}

const REPO = path.resolve(__dirname, '../..');
const cdp = require(path.join(REPO, 'shared/test/deck-browser/cdp.js'));
const fileUrl = (rel) => require('url').pathToFileURL(path.join(REPO, rel)).href;

async function main() {
  const inst = await cdp.launch({ profile: path.join(os.homedir(), 'orca', 'tmp', 'twindesk-sidebar-hidden') });
  try {
    for (const file of ['mac/control.html', 'mac/mesh/control.html']) {
      const page = await cdp.openPage(inst.conn, fileUrl(file));
      try {
        const r = await cdp.evaluate(inst.conn, page.sessionId, `(() => {
          const side = document.getElementById('sidebar');
          const content = document.getElementById('content');
          let bar = document.querySelector('.au-topbar');
          const made = !bar;
          if (!bar) { bar = document.createElement('div'); bar.className = 'au-topbar'; content.prepend(bar); }
          const shown = getComputedStyle(side).display;
          const toolbarShown = getComputedStyle(bar).paddingLeft;
          side.hidden = true; // what mac/ui-start.js and mac/mesh/ui-start.js do for ⌃⌘S
          const hidden = getComputedStyle(side).display;
          const toolbarHidden = getComputedStyle(bar).paddingLeft;
          side.hidden = false;
          if (made) bar.remove();
          // The author rule the window carries: an author display on #sidebar must not win.
          let rule = false;
          for (const sheet of document.styleSheets) {
            let rules;
            try { rules = sheet.cssRules; } catch (_) { continue; }
            for (const r of rules) {
              if (r.selectorText && /#sidebar\\[hidden\\]/.test(r.selectorText) && /display:\\s*none/.test(r.style.cssText)) rule = true;
            }
          }
          return { shown, hidden, rule, toolbarShown, toolbarHidden };
        })()`);
        assert.notEqual(r.shown, 'none', `${file}: the sidebar starts shown`);
        assert.equal(r.hidden, 'none', `${file}: a hidden sidebar is not shown (display was ${r.hidden})`);
        assert.ok(r.rule, `${file}: the window has its own #sidebar[hidden] { display: none } rule`);
        assert.notEqual(r.toolbarShown, '78px', `${file}: the toolbar starts at the page gutter`);
        assert.equal(r.toolbarHidden, '78px', `${file}: hiding the sidebar insets the toolbar clear of the window controls (was ${r.toolbarHidden})`);
      } finally {
        await inst.conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
      }
    }
  } finally {
    await cdp.close(inst);
  }
  console.log('mac-sidebar-hidden: ok (a hidden sidebar is display: none in Direct and Multi-device)');
}

main().then(() => {}, (e) => {
  console.log('FAIL ' + (e && e.message ? e.message : e));
  process.exitCode = 1;
});
