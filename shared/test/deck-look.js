// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck's look, ready-made pages and files to share (#362, shared/deck-model.js).
// Run with: node shared/test/deck-look.js
'use strict';
const assert = require('assert');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../deck-model.js');

// A layout without a look gets the Deck as it always looked; out-of-range values are brought in.
assert.deepStrictEqual(M.normalize(M.starter()).look, M.LOOK);
assert.deepStrictEqual(M.look({ style: 'neon', text: 9, gap: -3, radius: 99, bg: 'red', dim: 120, alpha: 400, blur: -1 }), { style: 'solid', text: 1.5, gap: 0, radius: 28, bg: '', dim: 90, alpha: 100, blur: 0 });
// Tile opacity: under 10 (or not a number) is the device's own choice.
assert.strictEqual(M.look({ alpha: 5 }).alpha, 0);
assert.strictEqual(M.look({ alpha: '50' }).alpha, 0);
assert.strictEqual(M.look({ alpha: 55 }).alpha, 55);
assert.strictEqual(M.look({}).dim, 28);
assert.strictEqual(M.look({ bg: '#AABBCC' }).bg, '#aabbcc');
for (const v of Object.values(M.LOOKS)) assert.deepStrictEqual(M.look(v), v);

// Every ready-made page keeps all its tiles, held either way, with fresh ids.
for (const n of M.TEMPLATES) {
  const a = M.template(n), b = M.template(n, 'portrait'), c = M.template(n);
  assert.strictEqual(a.tiles.length, b.tiles.length, n);
  assert.ok(a.tiles.length >= 6, n);
  assert.deepStrictEqual([a.cols, a.rows], [7, 4]);
  assert.deepStrictEqual([b.cols, b.rows], [4, 7]);
  assert.ok(a.tiles.every((t) => t.action.k !== 'none'), n);
  assert.notStrictEqual(a.tiles[0].id, c.tiles[0].id);
}

// A page as a file: no paths of this computer's; it comes back as a new page of the space.
const l = M.normalize(M.starter());
l.spaces[0].pages[0].tiles.push({ id: 'o', x: 3, y: 1, w: 1, h: 1, label: 'Notes', icon: '', color: '#2c2c2e', action: { k: 'open', path: '/home/me/secret.txt' } });
const L = M.normalize(l);
const f = JSON.parse(JSON.stringify(M.pageFile(L, 'deck', 'main')));
assert.ok(!JSON.stringify(f).includes('secret'));
const r = M.fromFile(f, L, 'deck');
assert.strictEqual(r.layout.spaces[0].pages.length, 3);
const added = r.layout.spaces[0].pages.find((p) => p.id === r.pageId);
assert.ok(added && added.tiles.length === L.spaces[0].pages[0].tiles.length);
const ids = new Set();
for (const s of r.layout.spaces) for (const p of s.pages || []) for (const t of p.tiles) { assert.ok(!ids.has(t.id), 'ids stay unique'); ids.add(t.id); }

// The whole Deck: its look comes with it, this computer's window space stays.
const d = M.deckFile({ ...L, look: M.LOOKS.glass });
assert.ok(d.layout.spaces.every((s) => s.kind === 'tiles'));
const back = M.fromFile(d, L);
assert.deepStrictEqual(back.layout.look, M.LOOKS.glass);
assert.ok(back.layout.spaces.some((s) => s.kind === 'windows'));
assert.throws(() => M.fromFile({ hello: 1 }, L), /Not a TwinDesk Deck file/);
// The new widgets keep their options; a GitHub link becomes owner/name.
assert.deepStrictEqual(M.action({ k: 'widget', what: 'build', repo: 'https://github.com/InukaAsith/TwinDesk.git', branch: ' main ' }), { k: 'widget', what: 'build', repo: 'InukaAsith/TwinDesk', branch: 'main' });
assert.strictEqual(M.action({ k: 'widget', what: 'build', repo: 'not a repo' }).repo, '');
assert.deepStrictEqual(M.action({ k: 'widget', what: 'agents', tool: 'gemini' }), { k: 'widget', what: 'agents', tool: '' });
assert.deepStrictEqual(M.action({ k: 'widget', what: 'quota', tool: 'codex' }), { k: 'widget', what: 'quota', tool: 'codex' });
assert.strictEqual(M.symbolOf({ k: 'widget', what: 'mixer' }), 'sliders');
for (const n of M.TEMPLATES) for (const tl of M.template(n).tiles) assert.ok(!tl.icon || M.SYMBOLS.includes(tl.icon), `${n}: ${tl.icon} is a symbol`);
// The media page: a mixer where the computer has one, buttons where it hasn't.
assert.ok(M.template('media').tiles.some((x) => x.action.what === 'mixer'));
assert.ok(!M.template('media', 'landscape', { mixer: false }).tiles.some((x) => x.action.what === 'mixer'));
assert.deepStrictEqual(M.widgets(M.normalize({ spaces: [{ kind: 'tiles', pages: [M.template('dev')] }] })).map((w) => w.what).sort(), ['agents', 'build', 'cpu', 'quota']);

// The agents' logs (shared/deck-agents.js).
const A = require('../deck-agents.js');
const j = (o) => JSON.stringify(o);
const now = Date.now();
const working = A.claudeSession([
  j({ type: 'user', cwd: '/w/TwinDesk', gitBranch: 'deck', message: { role: 'user', content: 'Add the agents widget' }, timestamp: new Date(now - 5000).toISOString() }),
  j({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash' }], stop_reason: 'tool_use' }, timestamp: new Date(now - 4000).toISOString() }),
], now - 1000);
assert.deepStrictEqual([working.project, working.branch, working.title, working.state], ['TwinDesk', 'deck', 'Add the agents widget', 'working']);
const done = A.claudeSession([
  j({ type: 'assistant', cwd: '/w/app', message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' } }),
], now - 60 * 60e3);
assert.strictEqual(done.state, 'waiting');
const limited = A.claudeSession([j({ type: 'assistant', cwd: '/w/app', timestamp: new Date(now).toISOString(), message: { content: [{ type: 'text', text: `Claude AI usage limit reached|${Math.floor(now / 1000) + 3600}` }] } })], now);
assert.ok(limited.limit && limited.limit.resets > now);
// The five-hour window starts at the hour of its first message; a message after it ends starts another.
const h = 3600e3;
const base = Math.floor(now / h) * h;
assert.strictEqual(A.claudeWindow([base - 7 * h + 60e3, base - h + 120e3, base - h + 600e3]), base - h);
assert.strictEqual(A.claudeWindow([base - 9 * h]), 0);
const cx = A.codexSession([j({ type: 'session_meta', payload: { cwd: '/w/api' } })], [
  j({ type: 'event_msg', payload: { type: 'user_message', message: 'Fix the tests' } }),
  j({ type: 'event_msg', payload: { type: 'task_started' } }),
  j({ type: 'event_msg', timestamp: new Date(now).toISOString(), payload: { type: 'token_count', rate_limits: { primary: { used_percent: 42, window_minutes: 300, resets_in_seconds: 1800 }, secondary: { used_percent: 10, window_minutes: 10080, resets_in_seconds: 86400 } } } }),
  j({ type: 'event_msg', payload: { type: 'task_complete' } }),
], now);
assert.deepStrictEqual([cx.project, cx.title, cx.state], ['api', 'Fix the tests', 'waiting']);
const u = A.codexUsage(cx.limits, cx.limitsAt);
assert.deepStrictEqual(u.map((x) => [x.label, x.used]), [['5-hour', 0.42], ['Weekly', 0.1]]);
assert.ok(u[0].left > 1700e3 && u[0].left <= 1800e3);
console.log('deck-look: ok');


const { test } = require('node:test');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { Deck, startDeck } = require('../deck');
const { T } = require('../protocol');

test('Build state stays with its credential and the requesting Deck connection', async (t) => {
  const requests = [];
  t.mock.method(global, 'fetch', (url, options) => {
    return new Promise((resolve) => { requests.push({ url, options, resolve }); });
  });
  const success = new Response(JSON.stringify({ workflow_runs: [{ name: 'Fixture workflow', status: 'completed' }] }));
  const storage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (token) => Buffer.from(`fixture-cipher:${token === 'fixture-token' ? 1 : 2}`),
    decryptString: (buf) => buf.toString() === 'fixture-cipher:1' ? 'fixture-token' : 'fixture-next',
  };
  const load = Module._load;
  t.mock.method(Module, '_load', function (name, ...args) {
    return name === 'electron' ? { safeStorage: storage } : load.call(this, name, ...args);
  });

  const server = new EventEmitter();
  const sent = [];
  server.sendToClient = (message) => sent.push(message);
  const settings = {
    deckGitHub: 'legacy-fixture-plaintext',
    deck: { spaces: [{ kind: 'tiles', pages: [{ tiles: [
      { id: 'build', x: 0, y: 0, action: { k: 'widget', what: 'build', repo: 'fixture/demo', branch: 'main' } },
    ] }] }] },
  };
  const api = startDeck({ platform: 'mac', server, settings: () => settings, saveSettings() {}, onChange() {},
    sys: { caps: () => ({}), state: async () => ({}) } });
  assert.deepStrictEqual(api.gitHub(), { hasToken: false });
  assert.deepStrictEqual(api.gitHub('fixture-token'), { hasToken: true });
  assert.match(settings.deckGitHub, /^enc:/);
  assert.ok(!settings.deckGitHub.includes('fixture-token'));
  for (const platform of ['linux', 'windows']) {
    const { normalize } = require(`../../${platform}/settings`);
    assert.strictEqual(normalize(settings).deckGitHub, settings.deckGitHub);
    assert.strictEqual(normalize({ deckGitHub: 'legacy-fixture-plaintext' }).deckGitHub, '');
  }

  let conn = {};
  Object.defineProperty(server, 'current', { get: () => ({ deviceId: 'fixture-peer', os: 'ios', conn }) });
  server.emit(`t:${T.DECK_HELLO}`, {});
  server.emit(`t:${T.DECK_STATE}`, {});
  assert.strictEqual(requests[0].options.headers.Authorization, 'Bearer fixture-token');
  assert.strictEqual(requests[0].options.redirect, 'error');
  conn = {}; // same peer identity, a fresh connection and Deck surface
  server.emit(`t:${T.DECK_HELLO}`, {});
  requests[0].resolve(success);
  await new Promise(setImmediate);
  assert.ok(sent.every((message) => message.t !== T.DECK_STATE));

  server.emit(`t:${T.DECK_STATE}`, {});
  await new Promise(setImmediate);
  assert.strictEqual(requests.length, 1);
  assert.strictEqual(sent.at(-1).state.builds[0].name, 'Fixture workflow');

  assert.deepStrictEqual(api.gitHub('fixture-next'), { hasToken: true });
  const next = api.state();
  assert.strictEqual(requests[1].options.headers.Authorization, 'Bearer fixture-next');
  api.gitHub(null);
  const anonymous = api.state();
  assert.strictEqual(requests[2].options.headers.Authorization, undefined);
  requests[2].resolve({ status: 404 });
  assert.deepStrictEqual((await anonymous).builds, [
    { repo: 'fixture/demo', branch: 'main', error: 'Not found. A private repository needs a token' },
  ]);
  requests[1].resolve({ status: 403 });
  assert.strictEqual((await next).builds, undefined);
  assert.strictEqual(requests.length, 3);
});

test('Build refuses Linux basic_text and unavailable encryption', (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
  t.after(() => Object.defineProperty(process, 'platform', platform));
  const settings = {};
  const load = Module._load;
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'basic_text',
    encryptString: () => assert.fail('weak storage must not encrypt'),
  };
  t.mock.method(Module, '_load', function (name, ...args) {
    return name === 'electron' ? { safeStorage } : load.call(this, name, ...args);
  });
  const api = startDeck({ platform: 'linux', settings: () => settings,
    saveSettings: () => assert.fail('weak storage must not persist'), sys: {} });
  assert.deepStrictEqual(api.gitHub('fixture-token'), { hasToken: false, refused: true });
  assert.strictEqual(settings.deckGitHub, undefined);
});

test('Deck sends only the configured widget data for each agent', async (t) => {
  const fixture = fs.mkdtempSync(path.join(__dirname, 'deck-agent-fixture-'));
  for (const [key, dir] of [['CLAUDE_CONFIG_DIR', 'claude'], ['CODEX_HOME', 'codex']]) {
    const previous = process.env[key];
    process.env[key] = path.join(fixture, dir);
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const timestamp = new Date().toISOString();
  const clock = new Date(timestamp);
  const pad = (n) => String(n).padStart(2, '0');
  const claude = path.join(fixture, 'claude', 'projects', 'sample', 'session.jsonl');
  const codex = path.join(fixture, 'codex', 'sessions', String(clock.getFullYear()), pad(clock.getMonth() + 1), pad(clock.getDate()), 'rollout-fixture.jsonl');
  for (const [file, lines] of [
    [claude, [
      { type: 'custom-title', customTitle: 'Claude fixture title' },
      { type: 'assistant', timestamp, message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done' }] } },
    ]],
    [codex, [
      { type: 'session_meta', payload: { cwd: '/fixture/project' } },
      { type: 'event_msg', payload: { type: 'user_message', message: 'Codex fixture title' } },
      { type: 'event_msg', timestamp, payload: { type: 'token_count', rate_limits: { primary: { used_percent: 42, resets_in_seconds: 1800 } } } },
    ]],
  ]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.map(j).join('\n'));
  }
  const scanned = t.mock.method(fs.promises, 'readdir');
  const opened = t.mock.method(fs.promises, 'open');
  const server = new EventEmitter();
  server.current = { os: 'ios', authed: true, deviceId: 'fixture-peer', ws: {} };
  server.sendToClient = () => {};
  const settings = {};
  startDeck({ platform: 'mac', server, settings: () => settings, saveSettings() {}, onChange() {},
    sys: { caps: () => ({}), state: async () => ({}) } });
  const deck = [...Deck.all].find((d) => d.server === server);
  t.after(() => deck.shutdown());
  server.emit(`t:${T.DECK_HELLO}`, {});
  const setWidgets = (...widgets) => {
    settings.deck = { spaces: [{ pages: [{ tiles: widgets.map(([what, tool], x) => ({
      id: what, x, y: 0, action: { k: 'widget', what, tool },
    })) }] }] };
  };
  for (const [tool, other] of [['claude', 'codex'], ['codex', 'claude']]) {
    setWidgets(['quota', tool]);
    scanned.mock.resetCalls();
    opened.mock.resetCalls();
    const sent = new Promise((resolve) => {
      server.sendToClient = (m) => { if (m.t === T.DECK_STATE) resolve(m.state.agents); };
    });
    server.emit(`t:${T.DECK_STATE}`, {});
    const data = await sent;
    assert.deepStrictEqual(data.sessions, []);
    assert.deepStrictEqual(data.usage.map((u) => u.tool), [tool]);
    assert.ok(scanned.mock.calls.every(({ arguments: [dir] }) => !dir.startsWith(path.join(fixture, other))));
    if (tool === 'codex') assert.deepStrictEqual(opened.mock.calls.map(({ arguments: [file] }) => file), [codex], 'usage skips Codex session metadata');
  }
  setWidgets(['agents', 'claude'], ['quota', 'codex']);
  const mixed = (await deck.pushState()).agents;
  assert.deepStrictEqual(mixed.sessions.map((x) => [x.tool, x.title]), [['claude', 'Claude fixture title']]);
  assert.deepStrictEqual(mixed.usage.map((x) => x.tool), ['codex']);

  const inFlight = deck.pushState();
  setWidgets(['quota', 'codex']);
  assert.deepStrictEqual((await inFlight).agents.sessions, [], 'layout changes fence in-flight session data');
});

test('Deck reoffers on authenticated phone resume and fences responses across fallback', async () => {
  const server = new EventEmitter();
  const old = { readyState: 1 };
  const next = { readyState: 1 };
  const peer = { os: 'ios', authed: true, deviceId: 'fixture-peer', ws: old };
  server.current = peer;
  const sent = [];
  server.outbound = () => peer.alt || peer.ws;
  server.sendToClient = (m) => sent.push({ ...m, ws: server.outbound() });
  const states = [];
  const apps = [];
  const deck = new Deck({ server, onChange() {},
    sys: { caps: () => ({}), state: () => new Promise((resolve) => states.push(resolve)),
      apps: () => new Promise((resolve) => apps.push(resolve)) } });
  try {
    server.emit(`t:${T.DECK_HELLO}`, {}, peer, old);
    server.emit(`t:${T.DECK_STATE}`, {}, peer, old);
    server.emit(`t:${T.DECK_APPS}`, {}, peer, old);

    peer.ws = next;
    server.emit('transport', peer);
    assert.strictEqual(sent.at(-1).t, T.DECK_OFFER);
    assert.strictEqual(sent.at(-1).ws, next);
    server.emit(`t:${T.DECK_HELLO}`, {}, peer, old);
    server.emit(`t:${T.DECK_STATE}`, {}, peer, old);
    assert.strictEqual(sent.at(-1).t, T.DECK_OFFER, 'a hello on the old socket is ignored');
    assert.strictEqual(states.length, 1, 'a state request from the old socket is ignored');
    server.emit(`t:${T.DECK_STATE}`, {}, peer, next);
    states[1]({ dark: true });
    await new Promise(setImmediate);
    assert.strictEqual(sent.at(-1).t, T.DECK_STATE);
    assert.strictEqual(sent.at(-1).ws, next);
    assert.strictEqual(sent.at(-1).state.dark, true);

    peer.ws = old;
    server.emit('transport', peer);
    assert.strictEqual(sent.at(-1).t, T.DECK_OFFER);
    assert.strictEqual(sent.at(-1).ws, old);
    server.emit(`t:${T.DECK_HELLO}`, {}, peer, old);
    const count = sent.length;
    states[0]({ dark: false });
    apps[0]([{ id: 'old-app', name: 'Old app' }]);
    await new Promise(setImmediate);
    assert.strictEqual(sent.length, count, 'previous requests stay stale even after returning to their socket');

    // Split Bluetooth input keeps non-input replies on the Wi-Fi socket.
    peer.ws = next;
    peer.alt = old;
    server.emit('transport', peer);
    assert.strictEqual(sent.at(-1).t, T.DECK_OFFER);
    assert.strictEqual(sent.at(-1).ws, old);
    server.emit(`t:${T.DECK_STATE}`, {}, peer, next);
    states[2]({ dark: true });
    await new Promise(setImmediate);
    assert.strictEqual(sent.at(-1).t, T.DECK_STATE);
    assert.strictEqual(sent.at(-1).ws, old);
  } finally {
    deck.shutdown();
  }
});
