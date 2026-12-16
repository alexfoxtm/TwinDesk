// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Web page's accessibility in a real browser engine, at a desktop and a phone width: names in
// the accessibility tree, the Tab order, the More menu's focus and Escape, a polite live region,
// visible focus and zoom. The real web/app.js and stylesheet in headless Chrome over the DevTools
// protocol, with a made-up paired state on 127.0.0.1 only. Run with: node shared/test/web-browser-a11y.js
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const cdp = require('./deck-browser/cdp');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (typeof WebSocket !== 'function' || !fs.existsSync(CHROME)) {
  console.log(`web-browser-a11y: skipped (needs Chrome at ${CHROME} and a Node with WebSocket; a skipped run proves nothing)`);
  process.exit(0);
}

const root = path.resolve(__dirname, '..', '..');
// WEB_APP, WEB_CSS and WEB_INDEX run another copy of the page (the base of this change, say).
const APP = fs.readFileSync(process.env.WEB_APP || path.join(root, 'web/app.js'), 'utf8');
const CSS = fs.readFileSync(process.env.WEB_CSS || path.join(root, 'web/app.css'), 'utf8');
const INDEX = fs.readFileSync(process.env.WEB_INDEX || path.join(root, 'web/index.html'), 'utf8');
const START = '  // ---------------------------------------------------------------- start\n';

function html() {
  const i = APP.indexOf(START);
  if (i < 0) throw new Error('no start marker');
  const code = `${APP.slice(0, i)}
  window.t = { S, frame, show, renderPage, onMessage, closeOverlay, more: () => more, cur: () => cur };
  localStorage.clear();
  Object.assign(S, { secure: true, creds: { id: 'demo', key: 'example', token: 'fake' }, pc: { id: 'pc', name: 'Desk', os: 'mac', control: true, extend: true, media: true }, conn: 'online', link: 'Wi-Fi' });
  frame();
  })();`;
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><title>Web</title><div id="root"></div><div class="toast" id="toast" role="status" aria-live="polite" hidden></div><script>${code.replaceAll('</script>', '<\\/script>')}</script>`;
}

(async () => {
  let checks = 0, failed = 0;
  const check = (name, ok, detail) => { checks++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  ' + JSON.stringify(detail).slice(0, 500)}`); };

  // Zoom is not blocked by the page's own viewport, and the toast is the one polite live region.
  const vp = (/<meta name="viewport" content="([^"]*)"/.exec(INDEX) || [, ''])[1];
  check('zoom is not blocked', !!vp && !/user-scalable\s*=\s*no/.test(vp) && !/maximum-scale\s*=\s*1(\.0)?\b/.test(vp), vp);
  check('the page has one polite live region', (INDEX.match(/aria-live=/g) || []).length === 1 && /aria-live="polite"/.test(INDEX) && /<div class="toast"[^>]*role="status"/.test(INDEX));

  const server = http.createServer((req, res) => {
    if (req.url === '/app.css') { res.setHeader('Content-Type', 'text/css'); return res.end(CSS); }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(html());
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const inst = await cdp.launch({ profile: path.join(os.tmpdir(), 'web-browser-a11y-profile') });
  try {
    const page = await cdp.openPage(inst.conn, base + '/');
    const sid = page.sessionId;
    const ev = (expr) => cdp.evaluate(inst.conn, sid, expr);
    await inst.conn.send('Accessibility.enable', {}, sid);

    const DESCRIBE = `(n) => n ? (n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\\s+/).join('.') : '') + ' :: ' + (n.getAttribute('aria-label') || n.textContent || '').trim().slice(0, 40)) : null`;

    const audit = async (label, width, height, withMenu) => {
      await inst.conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sid);
      await new Promise((r) => setTimeout(r, 150));
      await ev('window.t.frame()');

      const { nodes } = await inst.conn.send('Accessibility.getFullAXTree', {}, sid);
      const INTERACTIVE = new Set(['button', 'link', 'textbox', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'combobox', 'listbox', 'option', 'slider', 'spinbutton', 'searchbox', 'dialog', 'alertdialog']);
      const unnamed = nodes.filter((n) => !n.ignored && INTERACTIVE.has(n.role && n.role.value) && !(n.name && String(n.name.value || '').trim()));
      check(`${label}: every control in the accessibility tree has a name`, unnamed.length === 0, unnamed.map((n) => `${n.role.value}#${n.nodeId}`));

      await ev(`(() => {
        window.__seen = [];
        document.addEventListener('focusin', (e) => { window.__seen.push((${DESCRIBE})(e.target)); }, true);
      })()`);
      const wanted = await ev(`(() => {
        const d = ${DESCRIBE};
        return [...document.querySelectorAll('button,a[href],input,select,textarea,[tabindex]')]
          .filter((n) => n.getClientRects().length && !n.disabled && n.tabIndex >= 0).map(d);
      })()`);
      for (let i = 0; i < 160; i++) await cdp.key(inst.conn, sid, 'Tab');
      const seen = await ev('window.__seen');
      const unreached = [...new Set(wanted)].filter((w) => !seen.includes(w));
      check(`${label}: every visible control is reachable by Tab`, unreached.length === 0, unreached);

      const space = await ev(`(() => {
        window.__clicks = 0;
        const b = [...document.querySelectorAll('nav button, .side button')].find((n) => n.getClientRects().length && !n.disabled);
        if (!b) return null;
        b.addEventListener('click', () => window.__clicks++);
        b.focus();
        return (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 40);
      })()`);
      await cdp.key(inst.conn, sid, 'Space');
      const clicks = await ev('window.__clicks');
      check(`${label}: a focused button takes Space`, space !== null && clicks === 1, { space, clicks });

      const state = await ev(`(() => {
        const vis = (n) => n.getClientRects().length;
        const nav = [...document.querySelectorAll('nav button')].filter(vis);
        const switches = [...document.querySelectorAll('input[role="switch"]')].filter(vis);
        return { nav: nav.length, current: nav.filter((b) => b.getAttribute('aria-current') === 'page').length, switches: switches.length, noChecked: switches.filter((n) => typeof n.checked !== 'boolean').length };
      })()`);
      check(`${label}: the selected page is exposed`, state.current === 1, state);
      check(`${label}: switches expose on/off`, state.noChecked === 0, state);

      await ev("window.t.show('files')");
      const seg = await ev(`(() => {
        const g = [...document.querySelectorAll('[role="radiogroup"]')].filter((n) => n.getClientRects().length);
        return { groups: g.length, unchecked: g.flatMap((x) => [...x.querySelectorAll('button')]).filter((b) => !b.hasAttribute('aria-checked')).length };
      })()`);
      check(`${label}: segmented choices expose their selection`, seg.groups > 0 && seg.unchecked === 0, seg);
      await ev("window.t.show('overview')");

      if (withMenu) {
        const opened = await ev(`(() => {
          const b = [...document.querySelectorAll('nav button')].find((n) => (n.textContent || '').trim() === 'More');
          if (!b) return false;
          b.id = 'test-more'; b.click();
          const sheet = document.querySelector('.sheet');
          const first = sheet && [...sheet.querySelectorAll('button,a[href],input,select,textarea')].slice(0, 3)
            .map((n) => n.tagName + ':' + n.getClientRects().length);
          return { ok: true, active: document.activeElement && document.activeElement.tagName, first };
        })()`);
        const inside = await ev(`(() => {
          const a = document.activeElement, s = document.querySelector('.sheet');
          return { more: window.t.more(), focused: a !== document.body, inside: !!(a && s && s.contains(a)), active: (${DESCRIBE})(a) };
        })()`);
        await cdp.key(inst.conn, sid, 'Escape');
        const after = await ev(`({ more: window.t.more(), cur: window.t.cur(), focus: (${DESCRIBE})(document.activeElement) })`);
        check(`${label}: the More menu is there`, !!opened);
        check(`${label}: it moves focus into it`, inside.inside, inside);
        check(`${label}: Escape closes it and returns focus to More`, after.more === false && after.cur === 'overview' && /^button[^ ]* :: More/.test(after.focus || ''), after);
      }

      const outline = await ev(`(() => {
        const b = document.querySelector('nav button, .side button'); if (!b) return null;
        b.focus(); const s = getComputedStyle(b);
        return { box: s.boxShadow, outline: s.outlineStyle + ' ' + s.outlineWidth };
      })()`);
      check(`${label}: the focused control is visibly marked`, !!outline && (outline.box !== 'none' || (!outline.outline.startsWith('none') && !outline.outline.endsWith(' 0px'))), outline);
    };

    await audit('desktop', 1280, 900, false);
    await audit('phone', 390, 844, true);
  } finally {
    await cdp.close(inst);
    server.close();
  }
  console.log(`web-browser-a11y: ${checks - failed}/${checks} passed`);
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
