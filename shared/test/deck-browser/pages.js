// Page fixtures for the browser check: the real shared modules and stylesheets from the
// checkout, a fake bridge, and fixture state only. Scratch only; never part of the repository.
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const CHECKOUT = process.env.TWINDESK || path.resolve(__dirname, '..', '..', '..');
const MAC = pathToFileURL(path.join(CHECKOUT, 'mac') + path.sep).href;

function shell({ title, styles, bridge, scripts, body }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<base href="${MAC}">
<title>${title}</title>
${styles.map((s) => `<link rel="stylesheet" href="${s}">`).join('\n')}
<script>
${bridge}
</script>
</head>
<body>
<nav id="sidebar" aria-label="Sections">
  <div class="side-drag" aria-hidden="true"></div>
  <div class="identity"><div class="app-mark" aria-hidden="true"></div><div class="who"><div class="app-name">TwinDesk</div><div class="peer"><span id="peer-dot" class="dot"></span><span id="peer-text">Synthetic phone</span></div></div></div>
  <div id="side-scroll"><div id="phones"></div><div id="webdevs"></div><ul id="nav" role="tablist"></ul></div>
</nav>
<main id="content"><div class="drag-strip" aria-hidden="true"></div><div id="pages"></div></main>
${body || ''}
${scripts.map((s) => `<script src="${s}"></script>`).join('\n')}
</body>
</html>`;
}

const COMMON_SCRIPTS = [
  '../shared/lang/en.js',
  '../shared/i18n.js',
  'i18n.js',
  '../shared/protocol.js',
  'control.js',
  '../shared/ui-kinds.js',
  '../shared/ui-look.js',
  '../shared/ui-new.js',
  '../shared/ui-share-lists.js',
  '../shared/feature-art.js',
  '../shared/ui-hub.js',
];

const COMMON_STYLES = [
  '../shared/ui-tokens.css',
  'control.css',
  'control-pages.css',
  'control-layout.css',
  '../shared/phonehub.css',
  '../shared/aurora-shell.css',
  '../shared/ui-new.css',
  '../shared/ui-look.css',
  '../shared/ui-glass.css',
];

const BRIDGE_LOG = `
window.__log = { saves: [], sent: [], gh: [], audio: [], consent: [], routes: [], own: [], speakers: [], deckState: [], run: [] };
window.__deckState = {};
window.__deckQueue = [];
window.__ghGet = null;
window.__hubDispatch = null;
window.macshare = {
  onHub(fn) { window.__hubDispatch = fn; },
  hub(msg) { window.__log.sent.push(msg); },
  deckSave(l) { window.__log.saves.push(JSON.parse(JSON.stringify(l))); },
  deckState(kind) {
    window.__log.deckState.push(kind === undefined ? null : kind);
    if (window.__deckQueue.length) {
      const next = window.__deckQueue.shift();
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(JSON.parse(JSON.stringify(next)));
    }
    return Promise.resolve(JSON.parse(JSON.stringify(window.__deckState)));
  },
  deckPick() { return Promise.resolve(null); },
  deckRun(a) { window.__log.run.push(a); return Promise.resolve({ ok: true }); },
  deckApps() { return Promise.resolve([]); },
  deckGitHub(v) {
    if (v === undefined) {
      window.__log.gh.push('get');
      return window.__ghGet || Promise.resolve({ hasToken: false });
    }
    window.__log.gh.push(v);
    return Promise.resolve({ hasToken: !!v });
  },
  deckObs() { return Promise.resolve(null); },
  deckSetObs() { return Promise.resolve({}); },
  setAudio(o) { window.__log.audio.push(o); },
  setConsent(...a) { window.__log.consent.push(a); },
  soundVolume() { return Promise.resolve({ volume: 0.5 }); },
  soundRoute(o) { window.__log.routes.push(o); },
  soundOwn(o) { window.__log.own.push(o); },
  soundSpeakers(l) { window.__log.speakers.push(JSON.parse(JSON.stringify(l))); },
  setSharingOpts() {}, setKvm() {}, setKeys() {},
};
`;

// ---- Deck ----
function deckHtml() {
  const scripts = [
    ...COMMON_SCRIPTS,
    '../shared/deck-model.js',
    '../shared/deck-catalog.js',
    '../shared/deck-icons.js',
    '../shared/ui-deck.js',
    '../shared/ui-updater-modal.js',
  ];
  const styles = [...COMMON_STYLES, '../shared/updater.css'];
  const body = `
<script>
window.__mountDeck = (state) => {
  // Fixture hygiene: one Deck instance per scenario. An older page and any sheet or menu it
  // left open are removed first; the updater overlay belongs to the page and is kept.
  document.querySelectorAll('.deck-sheet-shade, .deck-menu').forEach((n) => n.remove());
  const old = document.getElementById('page-deck');
  if (old) old.remove();
  UI.state = state;
  const def = UI.tabs.find((d) => d.id === 'deck');
  if (!def) throw new Error('the Deck tab is not registered');
  const page = UI.el('section', { class: 'page', id: 'page-deck', attrs: { role: 'tabpanel' } });
  document.getElementById('pages').append(page);
  window.__renderDeck = def.build(page);
  window.__renderDeck(state);
};
window.__describe = (n) => {
  if (!n) return 'none';
  const r = { tag: n.tagName, id: n.id || '', cls: n.className || '', text: (n.textContent || '').trim().slice(0, 60) };
  for (const a of ['data-tile', 'data-cell', 'data-size', 'data-focus-key', 'role', 'aria-label', 'aria-checked', 'aria-expanded', 'disabled']) {
    const v = n.getAttribute && n.getAttribute(a);
    if (v != null) r[a] = v;
  }
  r.disabled = !!n.disabled;
  if (n.__smxFocus) r.focusId = n.__smxFocus;
  return r;
};
window.__snap = () => ({
  active: window.__describe(document.activeElement),
  shade: !!document.querySelector('.deck-sheet-shade'),
  menuOpen: !!document.querySelector('.deck-menu.open'),
  updaterShown: !!document.querySelector('.updater-overlay:not([hidden])'),
  tiles: document.querySelectorAll('.deck-tile').length,
  grid: document.querySelector('.deck-grid') ? 'yes' : 'no',
});
window.__dragends = [];
document.addEventListener('dragend', (e) => window.__dragends.push(e.target.getAttribute && (e.target.getAttribute('data-tile') || e.target.tagName)), true);
window.__watchStage = () => {
  const st = document.querySelector('.deck-stage');
  window.__mut = 0;
  new MutationObserver((rs) => { for (const r of rs) if (r.removedNodes.length) window.__mut++; }).observe(st, { childList: true });
};
</script>`;
  return shell({ title: 'Deck browser check', styles, bridge: BRIDGE_LOG, scripts, body });
}

function writePage(dir, name, html) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, html);
  return pathToFileURL(file).href;
}

// ---- Messages ----
const MOUNT_HELPERS = `
window.__describe = (n) => {
  if (!n) return 'none';
  const r = { tag: n.tagName, id: n.id || '', cls: n.className || '', text: (n.textContent || '').trim().slice(0, 60) };
  for (const a of ['data-tile', 'data-cell', 'data-size', 'data-focus-key', 'role', 'aria-label', 'aria-checked', 'aria-expanded', 'disabled']) {
    const v = n.getAttribute && n.getAttribute(a);
    if (v != null) r[a] = v;
  }
  r.disabled = !!n.disabled;
  if (n.__smxFocus) r.focusId = n.__smxFocus;
  return r;
};
window.__snap = () => ({
  active: window.__describe(document.activeElement),
  shade: !!document.querySelector('.deck-sheet-shade'),
  menuOpen: !!document.querySelector('.deck-menu.open'),
  actionsMenu: !!document.querySelector('.msg-actions-menu'),
  updaterShown: !!document.querySelector('.updater-overlay:not([hidden])'),
  tiles: document.querySelectorAll('.deck-tile').length,
  grid: document.querySelector('.deck-grid') ? 'yes' : 'no',
});
`;

function messagesHtml() {
  const scripts = [...COMMON_SCRIPTS, '../shared/ui-messages.js', '../shared/ui-updater-modal.js'];
  const styles = [...COMMON_STYLES, '../shared/updater.css'];
  const body = `
<script>
window.__mountMessages = (state) => {
  document.querySelector('.msg-actions-menu')?.remove();
  document.getElementById('page-messages')?.remove();
  UI.state = state;
  const def = UI.tabs.find((d) => d.id === 'messages');
  if (!def) throw new Error('the Messages tab is not registered');
  const page = UI.el('section', { class: 'page', id: 'page-messages', attrs: { role: 'tabpanel' } });
  document.getElementById('pages').append(page);
  window.__renderMessages = def.build(page, page);
  window.__renderMessages(state);
};
${MOUNT_HELPERS}
</script>`;
  return shell({ title: 'Messages browser check', styles, bridge: BRIDGE_LOG, scripts, body });
}

// ---- Mixer ----
const MEDIA_STUB = `
window.__speakers = [
  { deviceId: 'default', kind: 'audiooutput', label: 'Default - Desk speakers' },
  { deviceId: 'spk1', kind: 'audiooutput', label: 'Desk speakers' },
  { deviceId: 'spk2', kind: 'audiooutput', label: 'Studio display' },
];
window.__deviceListeners = [];
Object.defineProperty(navigator, 'mediaDevices', {
  configurable: true,
  value: {
    enumerateDevices: async () => window.__speakers.map((d) => ({ ...d })),
    addEventListener: (type, fn) => { if (type === 'devicechange') window.__deviceListeners.push(fn); },
  },
});
`;

function mixerHtml() {
  const scripts = [...COMMON_SCRIPTS, '../shared/ui-sound-mix.js'];
  const styles = [...COMMON_STYLES, '../shared/ui-sound-mix.css'];
  const body = `
<script>
window.__mountMixer = (state) => {
  document.getElementById('page-mixer')?.remove();
  window.__mixer = UI.soundMixer();
  const page = UI.el('section', { class: 'page', id: 'page-mixer' });
  page.append(window.__mixer.el);
  document.getElementById('pages').append(page);
  window.__renderMixer = (s) => { UI.state = s; window.__mixer.update(s); };
  window.__renderMixer(state);
};
window.__markOut = (name, cls) => {
  const o = [...document.querySelectorAll('.smx-out')].find((n) => n.querySelector('.smx-oname')?.textContent === name);
  if (!o) return null;
  o.classList.add(cls + '-out');
  const sy = o.nextElementSibling;
  if (sy && sy.classList.contains('smx-sync')) sy.classList.add(cls + '-sync');
  return true;
};
${MOUNT_HELPERS}
</script>`;
  return shell({ title: 'Mixer browser check', styles, bridge: BRIDGE_LOG + MEDIA_STUB, scripts, body });
}

module.exports = { CHECKOUT, deckHtml, messagesHtml, mixerHtml, writePage };
