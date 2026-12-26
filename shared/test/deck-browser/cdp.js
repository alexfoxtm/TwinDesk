// Headless Chrome over the DevTools protocol (scratch only; never part of the repository).
// Launches its own browser with a fresh temporary profile and talks to it over the WebSocket
// endpoint Chrome prints. Real input goes through Input.*, and page state is read with
// Runtime.evaluate. Nothing attaches to a browser this script did not start.
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

class Conn {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(Object.assign(new Error(msg.error.message), { code: msg.error.code, data: msg.error.data }));
        else res(msg.result);
      } else if (msg.method) {
        for (const l of this.listeners) l(msg);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const body = { id, method, params };
    if (sessionId) body.sessionId = sessionId;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify(body));
    });
  }
  on(fn) { this.listeners.push(fn); return () => { const i = this.listeners.indexOf(fn); if (i >= 0) this.listeners.splice(i, 1); }; }
}

function waitEvent(conn, method, sessionId, timeout = 5000) {
  return new Promise((res, rej) => {
    const timer = setTimeout(() => { off(); rej(new Error(`timed out waiting for ${method}`)); }, timeout);
    const off = conn.on((msg) => {
      if (msg.method === method && (!sessionId || msg.sessionId === sessionId)) {
        clearTimeout(timer); off(); res(msg.params);
      }
    });
  });
}

async function launch({ profile }) {
  // A fresh profile of our own per launch, so two runs (or three suites at once on one Mac) never
  // share one: `profile` is only the parent name. Chrome picks a free port with 0.
  fs.mkdirSync(path.dirname(profile), { recursive: true });
  const dir = fs.mkdtempSync(profile + '-');
  const proc = spawn(CHROME, [
    '--headless=new', '--use-mock-keychain', '--password-store=basic',
    '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--window-size=1280,900', `--user-data-dir=${dir}`, '--remote-debugging-port=0', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  // The one Chrome this script started is killed on a signal too (a runner's timeout), never
  // left behind, and the profile goes with it.
  const drop = () => {
    try { if (proc.exitCode == null) proc.kill('SIGKILL'); } catch (_) {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  };
  const onSignal = () => { drop(); process.exit(1); };
  process.once('SIGTERM', onSignal);
  process.once('SIGINT', onSignal);
  // Last guard: an abrupt exit (an unhandled rejection, process.exit) still closes the one Chrome
  // this launch started, and only that one, and removes its profile.
  process.on('exit', drop);
  let ws;
  try {
    const wsUrl = await new Promise((res, rej) => {
      let buf = '';
      proc.stderr.on('data', (d) => {
        buf += d;
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
        if (m) res(m[1]);
      });
      proc.on('exit', (code) => rej(new Error(`Chrome exited ${code} before it was ready`)));
    });
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  } catch (e) {
    drop();
    process.removeListener('SIGTERM', onSignal);
    process.removeListener('SIGINT', onSignal);
    process.removeListener('exit', drop);
    throw e;
  }
  return { proc, conn: new Conn(ws), ws, dir, onSignal, drop };
}

async function close(inst) {
  try { inst.conn.send('Browser.close').catch(() => {}); } catch (_) {}
  try { inst.ws.close(); } catch (_) {}
  await new Promise((res) => {
    if (inst.proc.exitCode != null) return res();
    const timer = setTimeout(() => { try { inst.proc.kill('SIGKILL'); } catch (_) {} res(); }, 3000);
    inst.proc.once('exit', () => { clearTimeout(timer); res(); });
  });
  process.removeListener('SIGTERM', inst.onSignal);
  process.removeListener('SIGINT', inst.onSignal);
  process.removeListener('exit', inst.drop);
  try { fs.rmSync(inst.dir, { recursive: true, force: true }); } catch (_) {}
}

async function newPage(conn, url) {
  const { targetId } = await conn.send('Target.createTarget', { url });
  const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
  await conn.send('Page.enable', {}, sessionId);
  await conn.send('Runtime.enable', {}, sessionId);
  // A headless page is not the focused window; without this Chrome can hold an input event for
  // seconds waiting for a frame. It changes only what the page believes about focus.
  await conn.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
  return { targetId, sessionId };
}

async function evaluate(conn, sessionId, expression) {
  const r = await conn.send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, userGesture: true,
  }, sessionId);
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(`page exception: ${(d.exception && (d.exception.description || d.exception.value)) || d.text}`);
  }
  return r.result.value;
}

// Navigate by opening a new page at the URL, then wait for the load of THAT navigation: the
// lifecycle event carries the loaderId Page.navigate returned, so about:blank's own load can
// never be taken for it. Events are buffered from before the navigation, so a fast load is not
// missed, and a stalled page (load never fires) rejects on the timeout: the case then closes the
// browser it started. If the navigation itself fails, no load promise is left unhandled.
async function openPage(conn, url, timeout = 15000) {
  const page = await newPage(conn, 'about:blank');
  await conn.send('Page.setLifecycleEventsEnabled', { enabled: true }, page.sessionId);
  const events = [];
  let poke = null;
  const off = conn.on((msg) => {
    if (msg.sessionId !== page.sessionId || msg.method !== 'Page.lifecycleEvent') return;
    events.push(msg.params);
    if (poke) poke();
  });
  const waitFor = (want) => new Promise((res, rej) => {
    const hit = events.find(want);
    if (hit) return res(hit);
    const timer = setTimeout(() => { poke = null; rej(new Error(`timed out waiting for ${url} to load`)); }, timeout);
    poke = () => { const h = events.find(want); if (h) { clearTimeout(timer); poke = null; res(h); } };
  });
  try {
    const nav = await conn.send('Page.navigate', { url }, page.sessionId);
    await waitFor((p) => p.name === 'load' && (!nav.loaderId || p.loaderId === nav.loaderId));
  } finally {
    off();
  }
  return page;
}

const KEYS = {
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  Home: { key: 'Home', code: 'Home', vk: 36 },
  End: { key: 'End', code: 'End', vk: 35 },
};

async function key(conn, sessionId, name, { shift = false } = {}) {
  const k = KEYS[name] || { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, vk: name.toUpperCase().charCodeAt(0), text: name };
  const modifiers = shift ? 8 : 0;
  const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers };
  await conn.send('Input.dispatchKeyEvent', { ...base, type: k.text ? 'keyDown' : 'rawKeyDown', ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}) }, sessionId);
  await conn.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' }, sessionId);
}

async function mouse(conn, sessionId, type, x, y, { button = 'left', buttons = 0, clickCount = 0 } = {}) {
  await conn.send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount }, sessionId);
}

async function click(conn, sessionId, x, y) {
  await mouse(conn, sessionId, 'mouseMoved', x, y, { button: 'none' });
  await mouse(conn, sessionId, 'mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
  await mouse(conn, sessionId, 'mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
}

module.exports = { launch, close, newPage, openPage, evaluate, key, mouse, click, waitEvent, KEYS };
