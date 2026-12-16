// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Web page in a real browser engine: the real web/app.js and stylesheet from this checkout in
// headless Chrome over the DevTools protocol (shared/test/deck-browser/cdp.js), driven with a
// made-up state on 127.0.0.1 only. Each of the 16 pages is drawn, the same state pushed again
// (nothing may be written), then each drawn field changed one at a time (it must show, and write).
// The keyboard on a button, in a text field with a selection and on a removed row, another
// computer, a reconnect, Forget, the message box growing and shrinking, and the Send and Camera
// previews through start, new stream, stop, start again are checked too.
// WEB_APP=<path> runs another copy of the page. With WEB_MAIN_APP=<path to main's web/app.js> the
// same run happens on both and every result is compared: the only differences allowed are the
// accessibility attributes this change adds (role, tabindex and aria-*); main may write more and
// lose focus; anything else fails.
// Run with: node shared/test/web-browser-refresh.js
// CHROME overrides the browser path. Skipped only without Chrome or without WebSocket.
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const cdp = require('./deck-browser/cdp');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (typeof WebSocket !== 'function' || !fs.existsSync(CHROME)) {
  console.log(`web-browser-refresh: skipped (needs Chrome at ${CHROME} and a Node with WebSocket; a skipped run proves nothing)`);
  process.exit(0);
}

const root = path.resolve(__dirname, '..', '..');
const CAND = fs.readFileSync(process.env.WEB_APP || path.join(root, 'web/app.js'), 'utf8');
const MAIN = process.env.WEB_MAIN_APP ? fs.readFileSync(process.env.WEB_MAIN_APP, 'utf8') : null;
const CSS = fs.readFileSync(path.join(root, 'web/app.css'), 'utf8');
const START = '  // ---------------------------------------------------------------- start\n';

// The page: the app's own definitions (not its start), the state a paired page has, and the test
// hooks. Nothing of this file is shipped.
function html(app) {
  const i = app.indexOf(START);
  if (i < 0) throw new Error('no start marker');
  const code = `${app.slice(0, i)}
  window.t = { S, frame, show, renderPage, onMessage, dropCreds, startCam, startScr, stopScr, stopCam, startMic, stopMic, switchScr, shareFile, ctx: () => built.get(cur).el, ME, openViewer, prefs, go };
  localStorage.clear();
  Object.assign(S, { secure: true, creds: { id: 'demo', key: 'example', token: 'fake' }, pc: { id: 'pc', name: 'Desk', os: 'mac', control: true, extend: true }, conn: 'online', link: 'Wi-Fi' });
  frame();
  (${scenario})().then((r) => { window.__report = r; });
  })();`;
  return `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><title>Web</title><div id="root"></div><div id="toast" hidden></div><script>${code.replaceAll('</script>', '<\\/script>')}</script>`;
}

// Runs inside the page. It returns a plain report, compared between main and this change.
async function scenario() {
  const t = window.t;
  const { S, show, renderPage: paint, onMessage: msg, ctx, prefs } = t;
  const AT = 1766000000000;
  const dc = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
  const q = (s, r = ctx()) => r.querySelector(s);
  const has = (s) => ctx().textContent.includes(s);
  const errors = [];
  console.error = (...a) => errors.push(a.map((x) => (x && x.message) || String(x)).join(' '));
  window.addEventListener('error', (e) => errors.push(String(e.message)));
  const snap = (n = ctx()) => {
    if (n.nodeType === 3) return n.textContent;
    if (n.nodeType !== 1) return '';
    const attrs = {};
    for (const a of n.attributes) if (a.name !== 'data-k') attrs[a.name] = a.value; // a key for keeping focus, not something shown
    return { tag: n.tagName, attrs, kids: [...n.childNodes].map((c) => snap(c)).filter((x) => x !== '') };
  };
  // Every write while fn runs. A mutation record covers a node made, dropped, an attribute set
  // (even to the same value) or a text node written again. The IDL properties a browser does not
  // reflect as attributes (checked, value) are counted by wrapping their own setters.
  let propWrites = 0;
  for (const [Ctor, prop] of [[HTMLInputElement, 'checked'], [HTMLInputElement, 'value'], [HTMLTextAreaElement, 'value'], [HTMLSelectElement, 'value']]) {
    const d = Object.getOwnPropertyDescriptor(Ctor.prototype, prop);
    Object.defineProperty(Ctor.prototype, prop, { ...d, set(v) { propWrites++; return d.set.call(this, v); } });
  }
  const writes = (fn) => {
    const before = propWrites;
    const o = new MutationObserver(() => {});
    o.observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true });
    fn();
    const n = o.takeRecords().length + (propWrites - before);
    o.disconnect();
    return n;
  };

  const setPc = (extra = {}) => {
    S.pc = { ...dc({ id: 'pc', name: 'Desk', os: 'mac', version: '3.3.4', host: 'desk.local', port: 47870, ips: ['192.168.1.5'], control: true, media: true, extend: true, mount: true, cable: [] }), ...extra };
  };
  const chat = () => [
    { id: 'm1', from: 'pc', kind: 'drop', text: 'hello there', at: AT - 1000 },
    { id: 'm2', from: 'phone', kind: 'drop', text: 'hi', at: AT - 500 },
    { id: 'f1', from: 'pc', kind: 'files', at: AT - 200, file: { name: 'report.pdf', size: 2048, fid: 'fa', got: 1024, saved: 0 } },
    { id: 'f2', from: 'phone', kind: 'files', at: AT - 100, file: { name: 'pic.png', size: 10, fid: 'fb', got: 10, saved: 0 } },
  ];
  const clip = () => ({ text: 'copied text', at: AT, from: 'pc', history: [{ text: 'copied text', at: AT, from: 'pc' }, { text: 'older', at: AT - 9999, from: 'pc' }] });
  const notices = () => [
    { id: 'n1', appName: 'Mail', title: 'Hi', body: 'Body one', at: AT },
    { id: 'n2', appName: 'Messages', title: 'Code 123456', body: 'Your code is 123456', at: AT - 10 },
  ];
  const screenState = (extra = {}) => ({ status: 'live', on: true, modes: ['mirror', 'extend'], mode: 'mirror', desktops: { displays: [{ id: 'd1', name: 'Main', primary: true, selectable: true, spaces: [1, 2], current: 0, count: 2 }], viewing: 'd1' }, displayPicker: true, desktopControl: true, ...extra });
  const alerts = () => ({ clip: true, drop: true, notifs: true, preview: true, badge: true });
  const setNotifsFlag = (v) => { const o = JSON.parse(localStorage.getItem('twindesk.web') || '{}'); o.notifs = v; localStorage.setItem('twindesk.web', JSON.stringify(o)); };
  const timer = [];
  const stream = () => {
    const c = document.createElement('canvas'); c.width = 20; c.height = 20;
    const x = c.getContext('2d');
    timer.push(setInterval(() => x.fillRect(0, 0, 20, 20), 30));
    return c.captureStream(10);
  };

  const stage = (x) => { window.__stage = x; };
  // Every page starts from the same paired, online page, so one page's change never leaks into
  // the next one's.
  const pref0 = dc(prefs);
  const reset = () => {
    Object.assign(prefs, dc(pref0));
    S.secure = true; S.conn = 'online'; S.paused = ''; S.link = 'Wi-Fi'; S.rtt = 12; S.allow = {};
    S.creds = { id: 'demo', key: 'example', token: 'fake' }; S.pairErr = '';
  };
  const results = [];
  const runPage = (name, setup, changes) => {
    stage(name);
    const apply = () => { reset(); setup(); };
    apply(); show(name);
    const draw = snap();
    const same = writes(() => { apply(); paint(); });
    const changed = {};
    for (const [label, code] of changes) {
      apply(); paint();
      const n = writes(() => { code(); paint(); });
      const st = q('.present-stage');
      changed[label] = { n, snap: snap(), ...(st ? { stage: [...st.children].map((x) => x.tagName + (x.hidden ? ':hidden' : '')) } : {}) };
    }
    results.push({ name, draw, same, changes: changed });
  };

  runPage('overview', () => {
    setPc(); S.devs = { can: { ring: true, lock: true, sleep: true, bluetooth: true, dnd: true }, state: { ringing: false, bluetooth: true, dnd: false } };
    S.media = { title: 'Song', artist: 'Artist', album: 'Album', playing: true, art: '' };
    S.clip = clip(); S.notifs = notices(); S.chat = chat();
  }, [
    ['track', () => { S.media = { title: 'New Song', artist: 'B', playing: false, art: '' }; }],
    ['clipboard', () => { S.clip = { text: 'fresh', at: AT + 1, history: [] }; }],
    ['ringing', () => { S.devs = { ...S.devs, state: { ...S.devs.state, ringing: true } }; }],
    ['bluetooth', () => { S.devs = { ...S.devs, state: { ...S.devs.state, bluetooth: false } }; }],
    ['notice', () => { S.notifs = [{ id: 'n3', appName: 'Calendar', title: 'New', body: '', at: AT + 10 }, ...S.notifs]; }],
    ['file', () => { S.chat = [...S.chat, { id: 'f3', from: 'pc', kind: 'files', at: AT, file: { name: 'new.txt', size: 5, fid: 'fc', got: 5, saved: 0 } }]; }],
  ]);

  runPage('connection', () => { setPc(); S.peers = [{ id: 'pc', name: 'Desk', ip: '192.168.1.5', port: 47870, host: 'desk.local', self: true }, { id: 'pc2', name: 'Other', ip: '192.168.1.6', port: 47870, host: 'other.local' }]; S.rtt = 12; }, [
    ['latency', () => { S.rtt = 30; }],
    ['peer', () => { S.peers = [...S.peers, { id: 'pc3', name: 'Third', ip: '192.168.1.7', port: 47870, host: 'third.local' }]; }],
    ['offline', () => { S.conn = 'offline'; }],
    ['version', () => { S.pc = { ...S.pc, version: '3.3.5' }; }],
  ]);

  runPage('receive', () => { setPc(); S.screen = screenState(); S.picture = [1920, 1080]; }, [
    ['picture', () => { S.picture = [800, 600]; }],
    ['error', () => { S.screen = screenState({ status: 'error: boom' }); }],
    ['stopped', () => { S.screen = screenState({ status: 'off', on: false }); }],
    ['mode', () => { prefs.mode = 'extend'; }],
  ]);

  runPage('send', () => { setPc(); S.scr = { on: true, status: 'live', stream: stream() }; }, [
    ['connecting', () => { S.scr = { ...S.scr, status: 'connecting' }; }],
    ['stop', () => { S.scr = { on: false, status: 'off', stream: null }; }],
  ]);

  runPage('remote', () => { setPc(); S.remote = { allowed: true }; }, [
    ['refused', () => { S.remote = { allowed: false, why: 'Remote is off' }; }],
    ['offline', () => { S.conn = 'offline'; }],
  ]);

  runPage('clipboard', () => { setPc(); S.clip = clip(); }, [
    ['text', () => { S.clip = { text: 'newest', at: AT + 1, history: [{ text: 'newest', at: AT + 1, from: 'pc' }, { text: 'old', at: AT, from: 'pc' }] }; }],
    ['history', () => { S.clip = { ...S.clip, history: [{ text: 'a', at: AT, from: 'pc' }, { text: 'b', at: AT - 1, from: 'pc' }, { text: 'c', at: AT - 2, from: 'pc' }] }; }],
  ]);

  runPage('notifications', () => { setPc(); S.notifs = notices(); S.alerts = alerts(); }, [
    ['new', () => { S.notifs = [{ id: 'n3', appName: 'Calendar', title: 'New', body: '', at: AT + 10 }, ...S.notifs]; }],
    ['empty', () => { S.notifs = []; }],
    ['turned-off', () => { S.notifs = []; setNotifsFlag(false); }],
  ]);

  runPage('files', () => { setPc(); S.chat = chat(); S.uploads = new Map([[1, { name: 'up.bin', size: 100, sent: 50, to: 'files' }]]); }, [
    ['saved', () => { S.chat = S.chat.map((x) => (x.id === 'f1' ? { ...x, file: { ...x.file, saved: AT } } : x)); }],
    ['progress', () => { S.chat = S.chat.map((x) => (x.id === 'f1' ? { ...x, file: { ...x.file, got: 1800 } } : x)); }],
    ['upload', () => { S.uploads = new Map([[1, { name: 'up.bin', size: 100, sent: 90, to: 'files' }]]); }],
  ]);

  runPage('drop', () => { setPc(); S.chat = chat(); S.uploads = new Map(); }, [
    ['message', () => { S.chat = [...S.chat, { id: 'm3', from: 'pc', kind: 'drop', text: 'a new note', at: AT }]; }],
    ['gone', () => { S.chat = S.chat.filter((x) => x.id !== 'm1'); }],
    ['upload', () => { S.uploads = new Map([[2, { name: 'drop.bin', size: 100, sent: 50, to: 'drop' }]]); }],
  ]);

  runPage('mount', () => { setPc(); S.mount = { on: true, host: 'desk.local', share: 'TwinDesk', user: 'me', password: 'pw', path: '/Users/me/Received', url: 'smb://desk.local/TwinDesk' }; }, [
    ['user', () => { S.mount = { ...S.mount, user: 'other' }; }],
    ['off', () => { S.mount = { on: false }; }],
  ]);

  runPage('sound', () => { setPc(); S.listening = false; S.mic = { on: false, status: 'off', out: '' }; S.screen = screenState(); }, [
    ['listen', () => { S.listening = true; }],
    ['mic', () => { S.mic = { on: true, status: 'live', out: 'Loopback' }; }],
    ['insecure', () => { S.secure = false; }],
  ]);

  runPage('camera', () => { setPc(); S.cam = { on: true, status: 'live', facing: 'user', stream: stream() }; }, [
    ['rear', () => { S.cam = { ...S.cam, facing: 'environment' }; }],
    ['off', () => { S.cam = { on: false, status: 'off', facing: 'user', stream: null }; }],
  ]);

  runPage('background', () => { setPc(); S.alerts = alerts(); S.push = true; }, [
    ['alerts', () => { S.alerts = { ...S.alerts, clip: false }; }],
    ['keep-alive', () => { prefs.keepAlive = true; }],
    ['no-media', () => { S.pc = { ...S.pc, media: false }; }],
  ]);

  runPage('shortcuts', () => { setPc(); }, [
    ['token', () => { S.creds = { ...S.creds, token: 'tok2' }; }],
    ['host', () => { S.pc = { ...S.pc, host: 'other.local' }; }],
    ['plain', () => { S.secure = false; }],
  ]);

  runPage('general', () => { setPc(); localStorage.setItem('twindesk.web', JSON.stringify({ name: 'This device' })); }, [
    ['name', () => { localStorage.setItem('twindesk.web', JSON.stringify({ name: 'Renamed' })); }],
  ]);

  runPage('about', () => { setPc(); }, [
    ['version', () => { S.pc = { ...S.pc, version: '9.9.9' }; }],
    ['name', () => { S.pc = { ...S.pc, name: 'Other Desk' }; }],
  ]);

  // ---- the keyboard: on a button in a keyed list, in a field with a selection, on a removed row
  stage('keyboard');
  show('notifications'); S.notifs = notices(); paint();
  q('.alert button').focus();
  const before = document.activeElement;
  S.notifs = [{ id: 'n3', appName: 'Calendar', title: 'New', body: '', at: AT + 10 }, ...S.notifs]; paint();
  const after = document.activeElement;
  const keyboard = { button: { focusKept: after !== document.body, sameText: before.textContent === after.textContent, tag: after.tagName } };

  show('general');
  const field = q('.field');
  field.focus(); field.value = 'draft'; field.setSelectionRange(1, 3, 'backward');
  msg({ t: 'policy', allow: {} }); paint();
  keyboard.field = { active: document.activeElement === field, value: field.value, start: field.selectionStart, end: field.selectionEnd, dir: field.selectionDirection };

  show('drop'); S.chat = chat(); paint();
  q('.meta button').focus();
  S.chat = S.chat.filter((x) => x.id !== 'm1'); paint();
  keyboard.removed = { tag: document.activeElement.tagName, drafts: q('.composer textarea').value };

  // ---- another computer, a reconnect, Forget
  stage('computer');
  show('overview'); setPc(); S.devs = { can: {}, state: {} }; S.notifs = []; S.chat = []; S.clip = clip(); S.media = {}; paint();
  S.pc = { ...S.pc, id: 'pc2', name: 'Other Desk' }; paint();
  const otherComputer = snap();
  S.conn = 'offline'; paint();
  const offline = snap();
  S.conn = 'online'; paint();
  const online = snap();
  t.dropCreds('');
  const forgotten = snap();
  S.creds = { id: 'demo', key: 'example', token: 'fake' };
  S.conn = 'online';
  frame();

  // ---- Ring, when the state object was replaced since the button was made
  show('overview'); setPc();
  S.devs = { can: { ring: true }, state: { ringing: false } }; paint();
  S.devs = { can: { ring: true }, state: { ringing: false } }; paint();
  const ringBtn = () => [...ctx().querySelectorAll('.dv-actions button')].find((b) => /ring/i.test(b.textContent));
  ringBtn().click();
  const ring = { text: ringBtn().textContent, state: S.devs.state.ringing };

  // ---- a Save still running when the pairing is forgotten leaves quietly
  const realFetch = window.fetch;
  window.fetch = (u, o) => (/\/api\/f\//.test(String(u)) ? Promise.resolve().then(() => realFetch(u, o)).then(() => { throw new Error('the file is gone'); }) : realFetch(u, o));
  const saving = t.shareFile({ id: 'x', file: { name: 'x.bin', size: 1, fid: 'f' } });
  t.dropCreds('');
  let save = 'ok';
  try { await saving; } catch (e) { save = e.message; }
  window.fetch = realFetch;
  S.creds = { id: 'demo', key: 'example', token: 'fake' }; S.conn = 'online'; frame();

  // ---- the Notifications switch, with the list already empty
  show('notifications'); S.notifs = []; setNotifsFlag(true); paint();
  const notifSw = q('.sw');
  notifSw.click();
  const notifOff = { checked: notifSw.checked, text: has('Notifications are turned off.') };
  setNotifsFlag(true); S.notifs = [];

  // ---- the message box grows with the text and shrinks when it is gone
  stage('grow');
  show('drop');
  const box = q('.composer textarea');
  const height = () => Math.round(box.getBoundingClientRect().height);
  const grow = { start: height() };
  box.value = '1\n2\n3\n4\n5\n6\n7'; box.oninput();
  grow.big = height();
  box.value = ''; box.oninput();
  grow.small = height();

  // ---- Send and Camera previews: start, new stream, stop, start again
  stage('previews');
  const previews = {};
  for (const [name, key, stop] of [['send', 'scr', t.stopScr], ['camera', 'cam', t.stopCam]]) {
    S[key] = { on: true, status: 'live', facing: 'user', stream: stream() };
    show(name);
    const video = q('video');
    const state = () => {
      const el = q('video');
      return el ? { stream: el.srcObject === S[key].stream, playing: !el.paused, ready: el.readyState > 0 } : null;
    };
    const r = { start: state() };
    paint(); r.same = state();
    S[key] = { ...S[key], stream: stream() }; paint(); r.next = state();
    stop(true); paint(); r.stopped = state();
    S[key] = { ...S[key], on: true, status: 'live', stream: stream() }; paint(); r.again = state();
    previews[name] = { kept: q('video') === video, ...r };
  }

  for (const id of timer) clearInterval(id);
  return { results, keyboard, ring, save, notifOff, otherComputer, offline, online, forgotten, grow, previews, errors };
}

(async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/app.css') { res.setHeader('Content-Type', 'text/css'); return res.end(CSS); }
    const which = req.url === '/base' ? MAIN : req.url === '/cand' ? CAND : null;
    if (!which) { res.writeHead(404); return res.end(); }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(html(which));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const inst = await cdp.launch({ profile: path.join(os.tmpdir(), 'web-browser-refresh-profile') });
  const pageErrors = [];
  inst.conn.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') pageErrors.push((m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description) || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') pageErrors.push(m.params.args.map((a) => a.value || a.description).join(' '));
  });
  const firstDiff = (a, b, at = '') => {
    if (a === b) return null;
    if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return { at, main: a, cand: b };
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDiff(a[k], b[k], `${at}/${k}`); if (d) return d; }
    return null;
  };
  // The intended differences from main, listed: this change adds accessibility attributes - roles,
  // tab stops, names and states - to controls that had none. Exactly those attribute names are
  // ignored when the two pages are compared; any other difference, a node, text or other attribute,
  // still fails.
  const A11Y_ATTR = (k) => k === 'role' || k === 'tabindex' || k.startsWith('aria-');
  const intended = (n) => {
    if (n === null || typeof n !== 'object') return n;
    if (Array.isArray(n)) return n.map(intended);
    const out = {};
    for (const [k, v] of Object.entries(n)) out[k] = k === 'attrs' ? Object.fromEntries(Object.entries(v).filter(([a]) => !A11Y_ATTR(a))) : intended(v);
    return out;
  };
  const same = (a, b) => JSON.stringify(intended(a)) === JSON.stringify(intended(b));
  let failed = 0, checks = 0;
  const check = (name, ok, detail) => { checks++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  ' + JSON.stringify(detail).slice(0, 400)}`); };
  try {
    // Wait for the report the scenario leaves behind.
    const load = async (route) => {
      const page = await cdp.newPage(inst.conn, `${base}${route}`);
      try {
        for (let i = 0; ; i++) {
          const r = await cdp.evaluate(inst.conn, page.sessionId, '({ report: typeof window.__report === "undefined" ? null : window.__report, stage: window.__stage || null })');
          if (r.report) return r.report;
          if (i > 200) throw new Error(`no report after ${route}; last stage: ${r.stage}`);
          await new Promise((res) => setTimeout(res, 50));
        }
      } finally { await inst.conn.send('Target.closeTarget', { targetId: page.targetId }); }
    };
    const cand = await load('/cand');
    const main = MAIN ? await load('/base') : null;
    check('the page left a report', !!cand);
    if (cand) {
      check('the page raised no exception', cand.errors.length === 0, cand.errors);
      check('it reports its pages', cand.results.length === 16, cand.results.length);
      for (const r of cand.results) {
        check(`${r.name}: the unchanged push writes nothing`, r.same === 0, r.same);
        for (const [label, c] of Object.entries(r.changes)) check(`${r.name}: ${label} still shows and writes`, c.n > 0, c);
      }
      check('a button in a keyed list keeps the keyboard', cand.keyboard.button.focusKept, cand.keyboard.button);
      check('a field with a selection keeps both', cand.keyboard.field.active && cand.keyboard.field.value === 'draft' && cand.keyboard.field.start === 1 && cand.keyboard.field.end === 3, cand.keyboard.field);
      check('a removed row leaves the keyboard on the page', cand.keyboard.removed.tag === 'BODY', cand.keyboard.removed);
      check('the message box grows and shrinks', cand.grow.big > cand.grow.start && cand.grow.small === cand.grow.start, cand.grow);
      check('a Save still running at Forget leaves quietly', cand.save === 'ok', cand.save);
      check('Ring turns into Stop ringing', cand.ring.text === 'Stop ringing' && cand.ring.state === true, cand.ring);
      check('the Notifications switch updates the empty list', cand.notifOff.checked === false && cand.notifOff.text, cand.notifOff);
      for (const [name, p] of Object.entries(cand.previews)) {
        check(`${name}: the preview element is kept`, p.kept);
        check(`${name}: start, a new stream, stop and start again`, p.start && p.start.stream && p.next && p.next.stream && p.again && p.again.stream, p);
        if (name === 'send') check('send: stop takes the preview out, as main does', p.stopped === null, p.stopped);
      }
      if (main) {
        check('main writes on the unchanged push (the check can see writes)', main.results.every((r) => r.same > 0), main.results.map((r) => [r.name, r.same]));
        for (let i = 0; i < cand.results.length; i++) {
          const a = main.results[i], b = cand.results[i];
          check(`${b.name}: the first draw is main's`, same(a.draw, b.draw), firstDiff(a.draw, b.draw));
          for (const label of Object.keys(b.changes)) {
            check(`${b.name}: ${label} is main's`, same(a.changes[label].snap, b.changes[label].snap), { diff: firstDiff(a.changes[label].snap, b.changes[label].snap), mainStage: a.changes[label].stage, candStage: b.changes[label].stage });
          }
        }
        check('another computer is main\'s', same(main.otherComputer, cand.otherComputer));
        check('offline is main\'s', same(main.offline, cand.offline));
        check('reconnected is main\'s', same(main.online, cand.online));
        check('Forget is main\'s', same(main.forgotten, cand.forgotten));
        check('the Notifications switch is main\'s', JSON.stringify(main.notifOff) === JSON.stringify(cand.notifOff), { main: main.notifOff, cand: cand.notifOff });
        check('Ring is main\'s', JSON.stringify(main.ring) === JSON.stringify(cand.ring), { main: main.ring, cand: cand.ring });
        check('the message box heights are main\'s', JSON.stringify(main.grow) === JSON.stringify(cand.grow), { main: main.grow, cand: cand.grow });
        check('the field is main\'s', JSON.stringify(main.keyboard.field) === JSON.stringify(cand.keyboard.field), { main: main.keyboard.field, cand: cand.keyboard.field });
        check('the removed row is main\'s', JSON.stringify(main.keyboard.removed) === JSON.stringify(cand.keyboard.removed), { main: main.keyboard.removed, cand: cand.keyboard.removed });
        // Focus: main may lose it, this change may keep it, never the other way round.
        check('the button keeps at least what main kept', !main.keyboard.button.focusKept || cand.keyboard.button.focusKept, { main: main.keyboard.button, cand: cand.keyboard.button });
        for (const name of Object.keys(cand.previews)) {
          const m = main.previews[name], c = cand.previews[name];
          for (const step of ['start', 'same', 'next', 'stopped', 'again']) {
            const mm = m[step], cc = c[step];
            const eq = (mm === null) === (cc === null) && (mm === null || (mm.stream === cc.stream && mm.playing === cc.playing && mm.ready === cc.ready));
            check(`${name} preview ${step} is main's`, eq, { main: mm, cand: cc });
          }
        }
        check('main raised no exception either', main.errors.length === 0, main.errors);
      }
    }
    if (cand) {
      const rows = cand.results.map((r, i) => `${r.name} ${main ? main.results[i].same : '-'}->${r.same} (${Object.keys(r.changes).length} changed fields)`);
      console.log(`web-browser-refresh: writes on an unchanged push, main->this: ${rows.join(', ')}`);
    }
    check('the run checked something', checks > 0);
    console.log(`web-browser-refresh: ${checks - failed}/${checks} passed${main ? ' (main compared)' : ''}`);
    if (pageErrors.length) { console.error('page errors:', pageErrors); failed++; }
  } finally {
    await cdp.close(inst);
    server.close();
  }
  if (failed) process.exit(1);
})();
