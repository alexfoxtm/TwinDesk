// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Web page's accessibility in a real browser engine, at a desktop and a phone width, connected
// and not: every page, the More menu, the viewer's display sheet and the Remote overlay. Names in the
// accessibility tree, the Tab order, no button inside a button, exposed state, one polite live
// region, visible focus and zoom, and a contrast list. The real web/app.js and stylesheet in
// headless Chrome over the DevTools protocol, with a made-up paired state on 127.0.0.1 only.
// Run with: node shared/test/web-browser-a11y.js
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

// Every page the Web app has. A page added to the app and not here fails the run.
const PAGES = ['overview', 'connection', 'receive', 'send', 'remote', 'clipboard', 'notifications', 'files', 'drop', 'mount', 'sound', 'camera', 'background', 'shortcuts', 'general', 'about'];

function html() {
  const i = APP.indexOf(START);
  if (i < 0) throw new Error('no start marker');
  const code = `${APP.slice(0, i)}
  window.t = {
    S, frame, show, renderPage, renderNav, onMessage, closeOverlay, openViewer, openRemote, row, el, showMore, shareFile, dropCreds, fileUrl, ctx: () => built.get(cur).el,
    more: () => more, cur: () => cur, pages: () => PAGES.map((p) => p.id),
    screen: (x) => Object.assign(S.screen, x),
  };
  localStorage.clear();
  Object.assign(S, { secure: true, creds: { id: 'demo', key: 'example', token: 'fake' }, pc: { id: 'pc', name: 'Desk', os: 'mac', control: true, extend: true, media: true }, conn: 'online', link: 'Wi-Fi' });
  frame();
  })();`;
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><title>Web</title><div id="root"></div><div class="toast" id="toast" role="status" aria-live="polite" hidden></div><script>${code.replaceAll('</script>', '<\\/script>')}</script>`;
}

(async () => {
  let checks = 0, failed = 0;
  const check = (name, ok, detail) => { checks++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  ' + JSON.stringify(detail).slice(0, 500)}`); };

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
    const INTERACTIVE = new Set(['button', 'link', 'textbox', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'combobox', 'listbox', 'option', 'slider', 'spinbutton', 'searchbox', 'dialog', 'alertdialog']);

    // The checks that hold on the DOM as it is: a name in the accessibility tree, Tab, nesting, state.
    const auditDom = async (label, scope = null) => {
      // A scope is the top layer (an overlay or a sheet): controls behind it are not expected.
      const ROOT = scope ? `document.querySelector(${JSON.stringify(scope)})` : 'document';
      if (!scope) {
        const { nodes } = await inst.conn.send('Accessibility.getFullAXTree', {}, sid);
        const unnamed = nodes.filter((n) => !n.ignored && INTERACTIVE.has(n.role && n.role.value) && !(n.name && String(n.name.value || '').trim()));
        check(`${label}: every control has a name`, unnamed.length === 0, unnamed.map((n) => `${n.role.value}#${n.nodeId}`));
      }

      const wanted = await ev(`(() => {
        const d = ${DESCRIBE};
        const root = ${ROOT}; if (!root) return [];
        return [...root.querySelectorAll('button,a[href],input,select,textarea,[tabindex]')]
          .filter((n) => n.getClientRects().length && !n.disabled && n.tabIndex >= 0).map(d);
      })()`);
      await ev(`(() => {
        window.__seen = [];
        document.addEventListener('focusin', (e) => { window.__seen.push((${DESCRIBE})(e.target)); }, true);
        const root = ${ROOT}, a = document.activeElement;
        if (root && a && root.contains(a) && a !== document.body) window.__seen.push((${DESCRIBE})(a));
      })()`);
      for (let i = 0; i < wanted.length + 4; i++) await cdp.key(inst.conn, sid, 'Tab');
      const seen = await ev('window.__seen');
      const unreached = [...new Set(wanted)].filter((w) => !seen.includes(w));
      check(`${label}: every visible control is reachable by Tab`, unreached.length === 0, unreached);

      const nested = await ev(`(() => {
        const d = ${DESCRIBE};
        const root = ${ROOT}; if (!root) return [];
        return [...root.querySelectorAll('[role="button"], button, [role="link"], a[href]')]
          .filter((n) => n.getClientRects().length && n.querySelector('button, [role="button"], a[href], input, select, textarea, [tabindex]'))
          .map(d);
      })()`);
      check(`${label}: no control inside a control`, nested.length === 0, nested);

      const state = await ev(`(() => {
        const root = ${ROOT}; if (!root) return { switches: 0, noChecked: 0, groups: 0, noSelected: 0, nav: 0, current: 0 };
        const vis = (n) => n.getClientRects().length;
        const switches = [...root.querySelectorAll('input[role="switch"]')].filter(vis);
        const groups = [...root.querySelectorAll('[role="radiogroup"]')].filter(vis);
        const nav = [...root.querySelectorAll('nav button')].filter(vis);
        return {
          switches: switches.length, noChecked: switches.filter((n) => typeof n.checked !== 'boolean').length,
          groups: groups.length, noSelected: groups.flatMap((g) => [...g.querySelectorAll('button')]).filter((b) => !b.hasAttribute('aria-checked')).length,
          nav: nav.length, current: nav.filter((b) => b.getAttribute('aria-current') === 'page').length,
        };
      })()`);
      check(`${label}: switches expose on/off`, state.noChecked === 0, state);
      check(`${label}: segmented choices expose their selection`, state.noSelected === 0, state);
      check(`${label}: one page is current`, state.nav === 0 || state.current === 1, state);
    };

    const audit = async (label, width, height, online, setup) => {
      await inst.conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sid);
      await new Promise((r) => setTimeout(r, 120));
      await ev(`Object.assign(window.t.S, { conn: '${online ? 'online' : 'offline'}', link: 'Wi-Fi' }); window.t.frame();`);
      if (setup) await ev(setup);
      await new Promise((r) => setTimeout(r, 60));
      await auditDom(label);
    };

    // A row with a real control inside it is not itself one button (a button in a button).
    const rowNesting = await ev(`(() => {
      const r = window.t.row('Name', '', [window.t.el('button', { text: 'Inner' })], () => {});
      document.body.append(r);
      const outer = r.matches('[role="button"], button') ? r : r.querySelector('[role="button"], button');
      const bad = !!(outer && outer.querySelector('button, [role="button"], input, [tabindex]'));
      r.remove();
      return !bad;
    })()`);
    check('a row with a real control is not one button around it', rowNesting);

    const ids = await ev('window.t.pages()');
    check('the page list is the one this test audits', JSON.stringify(ids) === JSON.stringify(PAGES), { added: ids.filter((x) => !PAGES.includes(x)), gone: PAGES.filter((x) => !ids.includes(x)) });

    for (const [label, width, height] of [['desktop', 1280, 900], ['phone', 390, 844]]) {
      for (const online of [true, false]) {
        const state = online ? 'connected' : 'not connected';
        for (const id of PAGES) {
          await audit(`${label} ${state} ${id}`, width, height, online, `window.t.show('${id}')`);
        }
      }
    }

    // The More menu, at phone width.
    await inst.conn.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }, sid);
    await ev("window.t.S.conn = 'online'; window.t.show('overview')");
    const opened = await ev(`(() => {
      const b = [...document.querySelectorAll('nav button')].find((n) => (n.textContent || '').trim() === 'More');
      if (!b) return false;
      b.id = 'test-more'; b.click(); return true;
    })()`);
    const inside = await ev(`(() => { const a = document.activeElement, s = document.querySelector('.sheet'); return !!(a && s && s.contains(a)) && a !== document.body; })()`);
    await auditDom('phone More', '.sheet');
    await cdp.key(inst.conn, sid, 'Escape');
    const after = await ev(`({ more: window.t.more(), cur: window.t.cur(), focus: (${DESCRIBE})(document.activeElement) })`);
    check('the More menu is there', !!opened);
    check('it moves focus into it', inside);
    check('Escape closes it and returns focus to More', after.more === false && after.cur === 'overview' && /:: More/.test(after.focus || ''), after);

    // The viewer's display sheet.
    await ev(`window.t.openViewer(); window.t.screen({ on: true, displayPicker: true, modes: ['mirror', 'extend'], status: 'live', desktops: { displays: [{ id: 'd1', name: 'Main', primary: true, selectable: true, spaces: [1], current: 0, count: 1 }], viewing: 'd1' } }); window.t.renderPage();`);
    await new Promise((r) => setTimeout(r, 100));
    const sheetOpen = await ev(`(() => {
      const b = [...document.querySelectorAll('.vbar button')].find((n) => (n.textContent || '').includes('Displays & desktops'));
      if (!b) return false;
      b.click(); return true;
    })()`);
    await new Promise((r) => setTimeout(r, 60));
    const sheetShown = await ev(`(() => { const d = document.querySelector('dialog.viewer-displays'); return !!(d && d.open); })()`);
    check('the viewer display sheet opens', sheetOpen && sheetShown);
    await auditDom('viewer display sheet', 'dialog.viewer-displays');
    await ev(`(() => { const d = document.querySelector('dialog.viewer-displays'); if (d) d.close(); window.t.closeOverlay(true); })()`);

    // The Remote overlay.
    await ev("window.t.S.conn = 'online'; window.t.openRemote('pad')");
    await new Promise((r) => setTimeout(r, 60));
    await auditDom('Remote overlay', '.overlay');
    await ev('window.t.closeOverlay(true)');

    // Focus is visible, and the contrast list.
    const outline = await ev(`(() => {
      const b = document.querySelector('nav button, .side button'); if (!b) return null;
      b.focus(); const s = getComputedStyle(b);
      return { box: s.boxShadow, outline: s.outlineStyle + ' ' + s.outlineWidth };
    })()`);
    check('the focused control is visibly marked', !!outline && (outline.box !== 'none' || (!outline.outline.startsWith('none') && !outline.outline.endsWith(' 0px'))), outline);

    await ev("window.t.show('overview')");
    const low = await ev(`(() => {
      const parse = (c) => { const m = /rgba?\\(([^)]+)\\)/.exec(c || ''); if (!m) return null; const p = m[1].split(',').map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; };
      const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
      const bg = (n) => { for (let x = n; x; x = x.parentElement) { const c = parse(getComputedStyle(x).backgroundColor); if (c && c.a > 0.5) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
      const out = [];
      for (const n of document.querySelectorAll('body *')) {
        if (!n.getClientRects().length) continue;
        const own = [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent.trim()).join(' ').trim();
        if (!own) continue;
        const fg = parse(getComputedStyle(n).color); if (!fg) continue;
        const b = bg(n);
        const ratio = (Math.max(lum(fg), lum(b)) + 0.05) / (Math.min(lum(fg), lum(b)) + 0.05);
        if (ratio < 4.5) out.push({ text: own.slice(0, 40), ratio: Math.round(ratio * 100) / 100, cls: String(n.className).slice(0, 40) });
      }
      return out.slice(0, 60);
    })()`);
    console.log(`web-browser-a11y: contrast under 4.5 on Overview: ${low.length ? low.map((x) => `${x.ratio} ${x.cls} "${x.text}"`).join(' | ') : 'none'}`);

    // ---- a row that holds a control still opens from a tap anywhere but the control, and once ----
    await inst.conn.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }, sid);
    await ev("window.t.S.conn = 'online'; window.t.show('overview'); window.t.S.unseen = 0; window.t.renderNav();");
    const tap = {};
    for (const where of ['text', 'icon', 'chevron', 'top']) {
      await ev("window.t.show('overview'); window.t.showMore();");
      const g = await ev(`(() => {
        const r = [...document.querySelectorAll('.more-row')][0];
        r.scrollIntoView({ block: 'center' });
        const q = r.getBoundingClientRect(), z = r.querySelector('.text').getBoundingClientRect();
        return { x: q.x, y: q.y, w: q.width, h: q.height, tx: z.x, ty: z.y, th: z.height };
      })()`);
      const p = where === 'text' ? [g.tx + 20, g.ty + g.th / 2] : where === 'icon' ? [g.x + 25, g.y + g.h / 2] : where === 'chevron' ? [g.x + g.w - 22, g.y + g.h / 2] : [g.tx + 20, g.y + 4];
      await cdp.click(inst.conn, sid, p[0], p[1]);
      tap[where] = await ev('window.t.cur()');
    }
    check('a tap anywhere on a row opens it: text, icon, chevron and top edge', Object.values(tap).every((x) => x === 'connection'), tap);

    await ev(`(() => {
      window.__row = 0; window.__ctl = 0;
      const r = window.t.row('Name', '', [window.t.el('button', { text: 'Inner', onclick: () => window.__ctl++ })], () => window.__row++);
      r.id = 'test-row';
      document.body.append(r);
    })()`);
    const innerBox = await ev(`(() => { const b = document.querySelector('#test-row .ctl button'); b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; })()`);
    await cdp.click(inst.conn, sid, innerBox[0], innerBox[1]);
    const onControl = await ev('({ row: window.__row, ctl: window.__ctl })');
    const rowBox = await ev(`(() => { const r = document.querySelector('#test-row'); r.scrollIntoView({ block: 'center' }); const q = r.getBoundingClientRect(); return [q.x + 30, q.y + q.height / 2]; })()`);
    await cdp.click(inst.conn, sid, rowBox[0], rowBox[1]);
    const onRow = await ev('({ row: window.__row, ctl: window.__ctl })');
    check('a tap on a row control does only the control, once', onControl.row === 0 && onControl.ctl === 1, onControl);
    check('a tap on the row beside it does only the row, once', onRow.row === 1 && onRow.ctl === 1, onRow);
    await ev("document.querySelector('#test-row .text').focus(); window.__row = 0;");
    await cdp.key(inst.conn, sid, 'Enter');
    await cdp.key(inst.conn, sid, 'Space');
    const keys = await ev('window.__row');
    check('Return and Space on a row act, once each', keys === 2, keys);
    await ev("document.querySelector('#test-row').remove();");

    // ---- Escape from More gives the keyboard back even when More shows a count ----
    await ev("window.t.S.unseen = 3; window.t.renderNav(); window.t.showMore();");
    await cdp.key(inst.conn, sid, 'Escape');
    const counted = await ev(`({ more: window.t.more(), cur: window.t.cur(), focus: (${DESCRIBE})(document.activeElement) })`);
    check('Escape returns focus to More when it shows an unread count', counted.more === false && /:: (3More|More)/.test(counted.focus || ''), counted);
    await ev("window.t.S.unseen = 0; window.t.renderNav();");

    // ---- the bottom bar's unread count follows the state ----
    await ev("window.t.S.unseen = 0; window.t.renderNav(); window.t.S.unseen = 2; window.t.renderNav();");
    const badge = await ev(`(() => { const b = [...document.querySelectorAll('nav button')].find((n) => /More/.test(n.textContent)); return b ? b.textContent : null; })()`);
    check('the bottom bar shows the unread count when it changes', /2/.test(badge || ''), badge);

    // ---- a list redraw under the keyboard keeps the page where it was ----
    await ev(`(() => {
      const at = Date.now();
      window.t.S.notifs = Array.from({ length: 40 }, (_, i) => ({ id: 'n' + i, appName: 'Mail', title: 'Code 12345' + (i % 10), body: 'Your code is 12345' + (i % 10), at: at - i * 1000 }));
      window.t.show('notifications');
      window.t.ctx().querySelector('.alert button').focus();
      const box = [...document.querySelectorAll('*')].find((x) => x.scrollHeight > x.clientHeight + 500 && /auto|scroll/.test(getComputedStyle(x).overflowY));
      window.__box = box;
      box.scrollTop = 2500;
    })()`);
    const beforeScroll = await ev('window.__box.scrollTop');
    await ev("window.t.onMessage({ t: 'notif', item: { id: 'new', appName: 'Mail', title: 'x', body: 'y', at: Date.now() } })");
    const afterScroll = await ev('window.__box.scrollTop');
    check('a list redraw under the keyboard keeps the page scroll', beforeScroll > 500 && afterScroll === beforeScroll, { beforeScroll, afterScroll });

    // ---- the side menu shows the camera dot when the camera turns on ----
    await inst.conn.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sid);
    await ev("window.t.S.cam.on = false; window.t.frame(); window.t.renderNav(); window.t.S.cam.on = true; window.t.renderNav();");
    const camDot = await ev(`(() => { const b = [...document.querySelectorAll('.side button')].find((n) => /Camera/.test(n.textContent)); return !!(b && b.querySelector('.state.on')); })()`);
    check('the side menu shows the camera dot when the camera turns on', camDot);
    await ev("window.t.S.cam.on = false; window.t.renderNav();");
    await inst.conn.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }, sid);

    // ---- the Lock button and the Do Not Disturb switch follow the computer ----
    await ev("window.t.S.conn = 'online'; window.t.S.devs = { can: { ring: false, lock: true, sleep: false }, state: {} }; window.t.show('overview');");
    const lockShown = await ev(`!![...document.querySelectorAll('.dv-actions button')].find((b) => /Lock/.test(b.textContent))`);
    await ev("window.t.S.devs = { can: { ring: false, lock: false, sleep: false }, state: {} }; window.t.renderPage();");
    const lockGone = await ev(`![...document.querySelectorAll('.dv-actions button')].find((b) => /Lock/.test(b.textContent))`);
    check('the Overview Lock button follows the computer’s permission', lockShown && lockGone, { lockShown, lockGone });
    await ev("window.t.S.devs = { can: { dnd: true }, state: { dnd: true, bluetooth: false } }; window.t.renderPage();");
    const dndBefore = await ev(`document.querySelector('input[aria-label="Do Not Disturb"]').checked`);
    await ev("window.t.S.devs = { ...window.t.S.devs, state: { ...window.t.S.devs.state, dnd: false } }; window.t.renderPage();");
    const dndAfter = await ev(`document.querySelector('input[aria-label="Do Not Disturb"]').checked`);
    check('the Do Not Disturb switch follows the computer', dndBefore === true && dndAfter === false, { dndBefore, dndAfter });

    // ---- a new pairing clears the unpaired marker the worker reads ----
    const marker = await ev(`(async () => {
      await new Promise((r) => setTimeout(r, 50));
      const c = await caches.open('twindesk-pairing');
      await c.put('/paired', new Response('0'));
      window.t.onMessage({ t: 'paired', id: 'demo', key: 'example', token: 'fake', pc: { id: 'pc', name: 'Desk', os: 'mac', control: true } });
      await new Promise((r) => setTimeout(r, 20));
      const r = await c.match('/paired');
      return r ? await r.text() : null;
    })()`);
    check('a new pairing clears the unpaired marker', marker === null, marker);

    // ---- a file fetched for sharing is not shared after Forget ----
    const shared = await ev(`(async () => {
      const realFetch = window.fetch;
      let release;
      window.fetch = (u, o) => (/\\/api\\/f\\//.test(String(u)) ? new Promise((r) => { release = () => r(new Response(new Blob(['x']))); }) : realFetch(u, o));
      let n = 0;
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
      Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { n++; } });
      const p = window.t.shareFile({ id: 'x', file: { name: 'x.bin', size: 1, fid: 'f' } }, null);
      window.t.dropCreds('');
      release();
      await p;
      window.fetch = realFetch;
      delete navigator.canShare; delete navigator.share;
      return n;
    })()`);
    check('a file fetched after Forget is not shared', shared === 0, shared);

    // ---- Save All, then Forget: its timers click nothing, and never an empty link
    const saveAll = await ev(`(async () => {
      window.t.S.creds = { id: 'demo', key: 'example', token: 'fake' };
      window.t.S.conn = 'online';
      window.t.frame();
      window.t.S.chat = [
        { id: 'f1', from: 'pc', kind: 'files', at: Date.now(), file: { name: 'a.txt', size: 3, fid: 'fa', got: 3, saved: 0 } },
        { id: 'f2', from: 'pc', kind: 'files', at: Date.now(), file: { name: 'b.txt', size: 3, fid: 'fb', got: 3, saved: 0 } },
      ];
      window.t.show('files');
      const clicks = [];
      const real = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { clicks.push(this.getAttribute('href') || ''); };
      [...window.t.ctx().querySelectorAll('button')].find((n) => n.textContent === 'Save All').click();
      window.t.dropCreds('');
      await new Promise((r) => setTimeout(r, 1000));
      HTMLAnchorElement.prototype.click = real;
      return { clicked: clicks.length, empty: clicks.filter((h) => !h).length };
    })()`);
    check('Save All after Forget clicks nothing, and never an empty link', saveAll.clicked === 0 && saveAll.empty === 0, saveAll);
    const saveAllRepair = await ev(`(async () => {
      window.t.S.creds = { id: 'demo', key: 'example', token: 'old-token' };
      window.t.S.conn = 'online';
      window.t.frame();
      window.t.S.chat = [
        { id: 'f1', from: 'pc', kind: 'files', at: Date.now(), file: { name: 'a.txt', size: 3, fid: 'fa', got: 3, saved: 0 } },
      ];
      window.t.show('files');
      const clicks = [];
      const real = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { clicks.push(this.getAttribute('href') || ''); };
      [...window.t.ctx().querySelectorAll('button')].find((n) => n.textContent === 'Save All').click();
      window.t.S.creds = { id: 'demo', key: 'example', token: 'new-token' };
      await new Promise((r) => setTimeout(r, 500));
      HTMLAnchorElement.prototype.click = real;
      return { clicked: clicks.length, href: clicks[0] || '' };
    })()`);
    check('Save All after a new pairing does not download the old files', saveAllRepair.clicked === 0, saveAllRepair);
    const fileLink = await ev(`(() => {
      window.t.S.creds = { id: 'demo', key: 'example', token: 'fake' };
      const paired = window.t.fileUrl({ file: { fid: 'x' } });
      window.t.S.creds = null;
      const unpaired = window.t.fileUrl({ file: { fid: 'x' } });
      window.t.S.creds = { id: 'demo', key: 'example', token: 'fake' };
      window.t.frame();
      return { paired, unpaired };
    })()`);
    check('a file link is empty, not an exception, with no pairing', !!fileLink.paired && fileLink.unpaired === '', fileLink);
  } finally {
    await cdp.close(inst);
    server.close();
  }
  console.log(`web-browser-a11y: ${checks - failed}/${checks} passed`);
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
