// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const P = require('../protocol.js');
let read = () => 'sample copy';
const writes = [];
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') return { clipboard: { readText: () => read(), writeText: (text) => writes.push(text) } };
  return load.call(this, name, ...args);
};
const { Clipboard } = require('../../mac/clipboard');

(async () => {
  const server = new EventEmitter();
  const helper = new EventEmitter();
  const paired = new Map([['a', {}], ['b', {}]]);
  const cfg = { enabled: true, send: true, receive: true, queue: true, queueLatest: true, skipConcealed: true, maxKB: 256, historySize: 10 };
  const sent = [];
  server.current = null;
  server.sendToClient = () => {};
  server.send = (peer, msg) => sent.push([peer.deviceId, msg.items[0].text]);
  server.outbound = (peer) => peer.ws;
  helper.send = () => {};
  let metadata = { changeCount: 1, remote: false, concealed: false };
  helper.request = async (cmd) => {
    assert.equal(cmd, 'clipboardInfo');
    return metadata;
  };
  const clip = new Clipboard(server, helper, () => ({ clipboard: cfg }), (peer) => paired.get(peer.deviceId));
  Module._load = load;
  const welcome = (id) => {
    const next = { deviceId: id, name: id, ws: { readyState: 1 } };
    server.current = next;
    server.emit('client', next);
    return next;
  };
  const close = () => {
    const prior = server.current;
    server.current = null;
    server.emit('closed', prior);
  };
  const policy = (peer, ws = peer.ws) => server.emit(`t:${P.T.CLIP_POLICY}`, { accept: true, queue: true }, peer, ws);

  welcome('a');
  close();
  helper.emit('event', 'clipboard', metadata);
  await new Promise(setImmediate);
  const owner = welcome('a');
  policy(owner, { readyState: 1 });
  assert.deepEqual(sent, [], 'policy on a retired socket cannot authorize this one');
  policy(owner);
  assert.deepEqual(sent, [['a', 'sample copy']], 'the original pair receives the queue');
  assert.deepEqual(clip.history[0].to, ['a'], 'a taken copy names the device it went to');

  close();
  read = () => 'another sample';
  await clip._queueNow(metadata.changeCount);
  const other = welcome('b');
  policy(other);
  assert.equal(sent.length, 1, 'switching to another pair discards the queue');

  let done;
  read = () => new Promise((resolve) => { done = resolve; });
  const paste = clip._onQueue({ items: [{ text: 'incoming sample' }] }, other, other.ws);
  close();
  welcome('a');
  done('');
  await paste;
  assert.deepEqual(writes, [], 'the old queue cannot paste after a switch');

  close();
  const atRead = new Promise((resolve) => {
    read = () => new Promise((finish) => { done = finish; resolve(); });
  });
  const pending = clip._queueNow(metadata.changeCount);
  await atRead;
  metadata = { changeCount: 2, remote: false, concealed: true };
  done('synthetic replacement');
  await pending;
  policy(welcome('a'));
  assert.equal(sent.length, 1, 'a concealed replacement ahead of its watcher event is never queued');

  // Recipients: a taken copy names the device; a send that did not happen adds no row.
  close();
  metadata = { changeCount: 3, remote: false, concealed: false };
  read = () => 'taken';
  await clip._queueNow(metadata.changeCount);
  const target = welcome('a');
  const send = server.send;
  server.send = () => false;
  policy(target);
  assert.equal(clip.history.some((h) => h.text === 'taken'), false, 'a copy nobody took adds no row');
  assert.ok(clip.queue.size > 0, 'a failed flush keeps the copy');
  server.send = send;
  close();
  metadata = { changeCount: 4, remote: false, concealed: false };
  read = () => 'taken again';
  await clip._queueNow(metadata.changeCount);
  policy(welcome('a'));
  assert.deepEqual(clip.history[0].to, ['a'], 'a taken copy names the device it went to');

  const rows = clip.history.length;
  const sentBefore = clip.lastSent;
  server.send = () => false;
  clip._keepSentText({ deviceId: 'a', name: 'a' }, 'direct miss');
  assert.equal(clip.history.length, rows, 'a failed direct text send adds no row');
  assert.equal(clip.lastSent, sentBefore);
  assert.equal(clip.lastSkip, 'the copy didn’t reach the device');
  server.send = (peer, msg) => { sent.push([peer.deviceId, msg.text]); return true; };
  clip._keepSentText({ deviceId: 'a', name: 'a' }, 'direct hit');
  assert.equal(clip.history[0].text, 'direct hit');
  assert.deepEqual(clip.history[0].to, ['a']);
  console.log('mac-clipboard-queue: ok');
})().catch((error) => { console.error(error); process.exitCode = 1; });
