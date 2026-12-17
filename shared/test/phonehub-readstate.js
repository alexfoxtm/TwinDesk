// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Messages' read-state actions through the real PhoneHub: the phone's texting-app role
// (hub.state messages.readState) reaches the page, a request goes out only while that role
// is held, Messages is on, and the phone and session are the ones connected now, with one
// action and the field it needs; sms.readstate.done comes back only from that phone on its
// current live connection. A fake event emitter and stand-in sockets: no socket, phone,
// Electron or UI.
// Run: node shared/test/phonehub-readstate.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { PhoneHub } = require('../phonehub.js');

const T = P.T;
const sock = () => ({ readyState: 1 });
const phoneOf = (ws, deviceId = 'phone-1') => ({ deviceId, name: 'Pixel', os: P.OS.ANDROID, authed: true, ws });

function setup({ messages = true, outbound = false } = {}) {
  const server = new EventEmitter();
  const sent = [];
  server.sendToClient = (m) => sent.push(m);
  const ws = sock();
  const phone = phoneOf(ws);
  server.current = phone;
  // Mesh's Peer has outbound(ctx); a Direct link may not.
  if (outbound) server.outbound = (ctx) => (ctx === server.current ? ctx.ws : null);
  const settings = { hub: { files: false, media: false, calls: false, messages } };
  const hub = new PhoneHub({ server, getSettings: () => settings, save() {} });
  const data = [];
  hub.on('data', (m) => data.push(m));
  hub.started();
  const state = (msgs, ctx = phone, socket = ws) => server.emit(`t:${T.HUB_STATE}`, { t: T.HUB_STATE, messages: msgs }, ctx, socket);
  const from = (m, ctx = phone, socket = ws) => server.emit(`t:${m.t}`, m, ctx, socket);
  const asks = () => sent.filter((m) => m.t === T.SMS_READ_STATE);
  const send = (msg) => hub.act({ do: 'send', msg: { ...msg, phone: { deviceId: phone.deviceId, session: hub.view.session } } });
  const sendAs = (msg, p) => hub.act({ do: 'send', msg: { ...msg, phone: p } });
  return { server, hub, phone, ws, data, sent, state, from, asks, send, sendAs, settings };
}

// ---- hub.state: the role reaches the page, and nothing else is read as yes ----
function role() {
  const f = setup();
  f.state({ perm: 'ok', readState: true });
  assert.equal(f.hub.view.perm.messages.readState, true, 'the role is shown to the page');
  f.state({ perm: 'ok', readState: false });
  assert.equal(f.hub.view.perm.messages.readState, false, 'no role is false');
  f.state({ perm: 'ok' });
  assert.equal(f.hub.view.perm.messages.readState, false, 'a phone that says nothing has no role');
  f.state({ perm: 'ok', readState: 'yes' });
  assert.equal(f.hub.view.perm.messages.readState, false, 'only a boolean true is a role');
}

// ---- a request goes out while the role is held, with only its own fields ----
function accepted() {
  const f = setup();
  f.state({ perm: 'ok', readState: true });
  for (const [msg, want] of [
    [{ t: T.SMS_READ_STATE, op: 'allRead' }, { t: T.SMS_READ_STATE, op: 'allRead' }],
    [{ t: T.SMS_READ_STATE, op: 'archive', thread: '7' }, { t: T.SMS_READ_STATE, op: 'archive', thread: '7' }],
    [{ t: T.SMS_READ_STATE, op: 'read', id: 's12' }, { t: T.SMS_READ_STATE, op: 'read', id: 's12' }],
    [{ t: T.SMS_READ_STATE, op: 'unread', id: 'm12' }, { t: T.SMS_READ_STATE, op: 'unread', id: 'm12' }],
    // Android's row ids are Longs: the exact positive maximum (19 digits) is passed unchanged,
    // and no 19-digit value is rounded through a JS number.
    [{ t: T.SMS_READ_STATE, op: 'archive', thread: '9223372036854775807' }, { t: T.SMS_READ_STATE, op: 'archive', thread: '9223372036854775807' }],
    [{ t: T.SMS_READ_STATE, op: 'archive', thread: '1'.repeat(19) }, { t: T.SMS_READ_STATE, op: 'archive', thread: '1'.repeat(19) }],
    [{ t: T.SMS_READ_STATE, op: 'read', id: 's9223372036854775807' }, { t: T.SMS_READ_STATE, op: 'read', id: 's9223372036854775807' }],
    [{ t: T.SMS_READ_STATE, op: 'unread', id: 'm' + '1'.repeat(19) }, { t: T.SMS_READ_STATE, op: 'unread', id: 'm' + '1'.repeat(19) }],
  ]) {
    const before = f.asks().length;
    assert.equal(f.send(msg), true, `${msg.op} is accepted with the role`);
    assert.deepEqual(f.asks().at(-1), want, `${msg.op} forwards only its own fields`);
    assert.equal(f.asks().length, before + 1);
  }
  // Fields an action does not take are dropped, never widened.
  assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'allRead', thread: '7', id: 's12' }), true);
  assert.deepEqual(f.asks().at(-1), { t: T.SMS_READ_STATE, op: 'allRead' }, 'all read carries no row');
  // The page may name a ref; it is passed bounded, and never a non-string.
  assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'read', id: 's12', ref: 'r1' }), true);
  assert.equal(f.asks().at(-1).ref, 'r1');
  assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'read', id: 's12', ref: 5 }), true);
  assert.equal('ref' in f.asks().at(-1), false, 'a non-string ref is not passed');
}

// ---- refusals: no role, Messages off, another phone or session, a bad action or field ----
function refused() {
  const f = setup();
  const count = () => f.asks().length;
  f.state({ perm: 'ok', readState: false });
  assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'allRead' }), false, 'no role refuses');
  f.state({ perm: 'ok' });
  assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'allRead' }), false, 'a state without the role refuses');
  f.state({ perm: 'ok', readState: true });
  assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'allRead' }), true, 'the role admits it again');

  const off = setup({ messages: false });
  off.state({ perm: 'ok', readState: true });
  assert.equal(off.send({ t: T.SMS_READ_STATE, op: 'allRead' }), false, 'Messages off refuses');

  const s = f.hub.view.session;
  assert.equal(f.sendAs({ t: T.SMS_READ_STATE, op: 'allRead' }, { deviceId: 'phone-1', session: s - 1 }), false, 'an earlier session refuses');
  assert.equal(f.sendAs({ t: T.SMS_READ_STATE, op: 'allRead' }, { deviceId: 'phone-2', session: s }), false, 'another phone refuses');
  assert.equal(f.sendAs({ t: T.SMS_READ_STATE, op: 'allRead' }, undefined), false, 'no phone refuses');
  assert.equal(f.hub.act({ do: 'send', msg: { t: T.SMS_READ_STATE, op: 'allRead' } }), false, 'a request that names no phone refuses');
  f.server.current = null;
  assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'allRead' }), false, 'with no phone connected it refuses');
  f.server.current = f.phone;

  const before = count();
  for (const op of ['delete', '', undefined, 'read ']) {
    assert.equal(f.send({ t: T.SMS_READ_STATE, op }), false, `op ${JSON.stringify(op)} refuses`);
  }
  // An unknown action is refused even when the row it names is valid.
  assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'delete', id: 's12' }), false, 'an unknown action with a valid row refuses');
  for (const thread of [undefined, '', '0', '-1', 'x7', '7.5', 7, '9223372036854775808', '9'.repeat(19), '1'.repeat(20)]) {
    assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'archive', thread }), false, `archive thread ${JSON.stringify(thread)} refuses`);
  }
  for (const id of [undefined, '', 'x12', 's', 's0', 's-1', 'm12x', 12, 's9223372036854775808', 'm' + '9'.repeat(19), 's' + '1'.repeat(20)]) {
    assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'read', id }), false, `read id ${JSON.stringify(id)} refuses`);
    assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'unread', id }), false, `unread id ${JSON.stringify(id)} refuses`);
  }
  assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'archive', id: 's12' }), false, 'archive needs a thread');
  assert.equal(f.send({ t: T.SMS_READ_STATE, op: 'read', thread: '7' }), false, 'read needs an id');
  assert.equal(count(), before, 'nothing refused was sent');
}

// ---- the reply: only this phone, this session, on the connection it is on now ----
function answers() {
  for (const outbound of [false, true]) {
    const f = setup({ outbound });
    f.state({ perm: 'ok', readState: true });
    const done = { t: T.SMS_READ_STATE_DONE, op: 'read', id: 's12', ok: true };
    f.from(done);
    assert.deepEqual(f.data.at(-1), done, `a current reply reaches the window (outbound ${outbound})`);

    const before = f.data.length;
    f.from(done, phoneOf(sock(), 'phone-2'));
    assert.equal(f.data.length, before, 'another phone reaches nothing');
    f.from(done, f.phone, { readyState: 1 });
    assert.equal(f.data.length, before, 'another socket reaches nothing');

    const old = f.phone, oldWs = f.ws;
    const replacement = phoneOf(sock());
    f.server.current = replacement;
    f.server.emit('client', replacement);
    f.from(done, old, oldWs);
    assert.equal(f.data.length, before, 'the replaced socket reaches nothing');
    f.from(done, replacement, replacement.ws);
    assert.equal(f.data.length, before + 1, 'the replacement is heard');
  }

  const off = setup({ messages: false });
  off.state({ perm: 'ok', readState: true });
  off.from({ t: T.SMS_READ_STATE_DONE, op: 'read', ok: true });
  assert.equal(off.data.length, 0, 'Messages off drops the reply');

  const closing = setup({ outbound: true });
  closing.state({ perm: 'ok', readState: true });
  closing.server.outbound = () => null;
  closing.from({ t: T.SMS_READ_STATE_DONE, op: 'read', ok: true });
  assert.equal(closing.data.length, 0, 'a released or closing connection drops the reply');

  const released = setup();
  released.state({ perm: 'ok', readState: true });
  released.from({ t: T.SMS_READ_STATE_DONE, op: 'read', ok: true }, { ...released.phone, released: true });
  assert.equal(released.data.length, 0, 'a released session drops the reply');
}

// ---- the role and the action belong to the live Android connection and session ----
function guards() {
  const f = setup();
  f.state({ perm: 'ok', readState: true });
  assert.equal(f.hub.view.perm.messages.readState, true, 'the live connection sets the role');

  // A socket the phone has replaced: its late state never sets the role.
  const old = f.phone, oldWs = f.ws;
  const replacement = phoneOf(sock());
  f.server.current = replacement;
  f.server.emit('client', replacement);
  f.state({ perm: 'ok', readState: true }, old, oldWs);
  // The reconnect cleared the state. A replaced socket must not write it back, so no role is stored.
  assert.equal(f.hub.state, null, 'a state from the replaced socket sets no role');
  f.state({ perm: 'ok', readState: true }, replacement, replacement.ws);
  assert.equal(f.hub.view.perm.messages.readState, true, 'the replacement sets it');

  // The role needs the read permission: ask and none never grant it, and a missing read does not.
  for (const perm of ['ask', 'none']) {
    f.state({ perm, readState: true }, replacement, replacement.ws);
    assert.equal(f.hub.view.perm.messages.readState, false, `perm ${perm} sets no role`);
  }
  f.state({ perm: 'partial', missing: ['read'], readState: true }, replacement, replacement.ws);
  assert.equal(f.hub.view.perm.messages.readState, false, 'a missing read permission sets no role');
  f.state({ perm: 'partial', missing: ['send'], readState: true }, replacement, replacement.ws);
  assert.equal(f.hub.view.perm.messages.readState, true, 'a missing send permission keeps the role');

  // Only an Android phone holds it.
  const iphone = { ...replacement, os: P.OS.IOS };
  f.server.current = iphone;
  f.server.emit('client', iphone);
  f.state({ perm: 'ok', readState: true }, iphone, iphone.ws);
  assert.equal(f.hub.view.perm.messages.readState, false, 'an iPhone sets no role');

  // A socket-backed route with no live outbound has none, and sends nothing.
  const n = setup({ outbound: true });
  n.state({ perm: 'ok', readState: true });
  assert.equal(n.hub.view.perm.messages.readState, true, 'a live outbound sets the role');
  n.server.outbound = () => null;
  n.state({ perm: 'ok', readState: true });
  assert.equal(n.hub.view.perm.messages.readState, false, 'a null outbound sets no role');
  assert.equal(n.send({ t: T.SMS_READ_STATE, op: 'allRead' }), false, 'a null outbound refuses the action');

  // A released session refuses the action and its own socketless receipt.
  const r = setup();
  r.state({ perm: 'ok', readState: true });
  assert.equal(r.send({ t: T.SMS_READ_STATE, op: 'allRead' }), true, 'a live session sends it');
  r.phone.authed = false;
  assert.equal(r.send({ t: T.SMS_READ_STATE, op: 'allRead' }), false, 'an unauthenticated phone refuses the action');
  r.phone.authed = true;
  r.phone.released = true;
  assert.equal(r.send({ t: T.SMS_READ_STATE, op: 'allRead' }), false, 'a released session refuses the action');
  const before = r.data.length;
  r.from({ t: T.SMS_READ_STATE_DONE, op: 'read', id: 's12', ok: true });
  assert.equal(r.data.length, before, 'a released same-object socketless receipt reaches nothing');
}

// ---- the wire agrees with Android: one shared fixture, read by the Kotlin test too ----
function fixture() {
  const file = require('path').join(__dirname, '../../android/app/src/test/resources/messages-readstate.json');
  const F = JSON.parse(require('fs').readFileSync(file, 'utf8'));
  const f = setup();
  f.state({ perm: 'ok', readState: true });
  F.requests.forEach((request, i) => {
    assert.equal(f.send(request), true, `${request.op} from the shared fixture is accepted`);
    assert.deepEqual(f.asks().at(-1), request, `${request.op} forwards every shared field unchanged`);
    const receipt = F.replies[i];
    // What the page relies on (shared/ui-messages.js): the receipt's ref is the only tag, and
    // ok is the only result it reads.
    assert.equal(receipt.ref, request.ref, 'the receipt names the request it answers');
    assert.equal(typeof receipt.ok, 'boolean', 'the receipt says whether it worked');
    f.from(receipt);
    assert.deepEqual(f.data.at(-1), receipt, 'the shared receipt reaches the window');
  });
}

role();
accepted();
refused();
answers();
guards();
fixture();
console.log('phonehub read state: the role is shown only from the live Android connection with the read permission, only a held role with Messages on and the current phone and session sends a valid 19-digit-safe action, and only that phone on its live connection gets the reply');
