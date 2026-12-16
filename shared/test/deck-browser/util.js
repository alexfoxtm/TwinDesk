'use strict';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + JSON.stringify(detail) : ''}`);
}
function finish(prefix) {
  const bad = results.filter((r) => !r.ok);
  console.log(`${prefix || ''}${results.length - bad.length}/${results.length} passed`);
  if (bad.length) process.exitCode = 1;
}

const evalIn = (h, expr) => require('./cdp').evaluate(h.inst.conn, h.page.sessionId, expr);
const press = (h, name, opts) => require('./cdp').key(h.inst.conn, h.page.sessionId, name, opts);

async function rect(h, selector) {
  return evalIn(h, `(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height }; })()`);
}
// Wait for layout and paint after a synchronous page change, never a fixed sleep: two animation
// frames are the browser's own "the previous work has been drawn" signal.
const settle = (h) => evalIn(h, 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
// Wait until an in-page condition holds (polled one frame at a time), with a bounded fallback:
// the caller asserts the outcome either way, so a timeout is a failed check, not a hang.
async function until(h, expr, timeout = 4000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await evalIn(h, `(() => { try { return !!(${expr}); } catch (_) { return false; } })()`)) return true;
    if (Date.now() > end) return false;
    await settle(h);
  }
}
async function clickAt(h, x, y) {
  await require('./cdp').click(h.inst.conn, h.page.sessionId, x, y);
  await settle(h);
}
async function clickSel(h, selector) {
  const r = await evalIn(h, `(() => {
    const n = document.querySelector(${JSON.stringify(selector)});
    if (!n) return null;
    n.scrollIntoView({ block: 'center' });
    const b = n.getBoundingClientRect();
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, left: b.left, top: b.top, right: b.right, bottom: b.bottom, w: b.width, h: b.height, hit: hit ? (hit === n || n.contains(hit) ? 'self' : hit.tagName + '.' + hit.className) : 'none' };
  })()`);
  if (!r) throw new Error(`no element for ${selector}`);
  if (r.hit !== 'self') throw new Error(`click on ${selector} would hit ${r.hit} at ${r.x},${r.y}`);
  await clickAt(h, r.x, r.y);
  return r;
}
const snap = (h) => evalIn(h, '__snap()');
const active = async (h) => (await snap(h)).active;

// Real HTML5 drag through the DevTools protocol: intercept the drag the browser starts from
// real mouse input, then feed it back to the page as drag events.
async function startDrag(h, selector) {
  const cdp = require('./cdp');
  const conn = h.inst.conn, sid = h.page.sessionId;
  await conn.send('Input.setInterceptDrags', { enabled: true }, sid);
  const r = await rect(h, selector);
  if (!r) throw new Error(`no element for ${selector}`);
  const intercepted = cdp.waitEvent(conn, 'Input.dragIntercepted', sid, 5000);
  // A mouse step below can throw while this is still pending: its later timeout must not be an
  // unhandled rejection that exits Node before the browser is closed. The await still throws.
  intercepted.catch(() => {});
  await cdp.mouse(conn, sid, 'mouseMoved', r.x, r.y, { button: 'none' });
  await cdp.mouse(conn, sid, 'mousePressed', r.x, r.y, { button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 6; i++) await cdp.mouse(conn, sid, 'mouseMoved', r.x + i * 6, r.y + i * 3, { button: 'left', buttons: 1 });
  const d = await intercepted;
  return d.data;
}
async function dragTo(h, x, y, data, { drop = true } = {}) {
  const conn = h.inst.conn, sid = h.page.sessionId;
  await conn.send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data }, sid);
  await conn.send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data }, sid);
  if (drop) await conn.send('Input.dispatchDragEvent', { type: 'drop', x, y, data }, sid);
}
async function cancelDrag(h, x, y, data) {
  const conn = h.inst.conn, sid = h.page.sessionId;
  try { await conn.send('Input.dispatchDragEvent', { type: 'dragCancel', x, y, data }, sid); } catch (_) {}
}

module.exports = { check, finish, evalIn, press, rect, clickAt, clickSel, snap, active, settle, until, startDrag, dragTo, cancelDrag };
