// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node mac/test/clipboard-image-replaced-socket.js
//
// A socket that has been replaced must not start a picture, add a piece, or change what the
// peer accepts. The live session's own messages still apply. Each case is its own test, so
// removing the guard from one listener fails that one and nothing hides it.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test, after } = require('node:test');

const clipboard = { readText: async () => '', writeText() {} };
const electronLoad = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { clipboard };
  return electronLoad.call(this, id, ...args);
};
const P = require('../../shared/protocol.js');
const { Clipboard } = require('../clipboard.js');
after(() => { Module._load = electronLoad; });

const settings = () => ({
  clipboard: { enabled: true, send: true, receive: true, images: true, historySize: 5 },
});

function session() {
  const server = new EventEmitter();
  const helper = new EventEmitter();
  helper.send = () => {};
  server.send = () => true;
  server.sendToClient = () => true;
  const socket = { readyState: 1 };
  const ctx = { authed: true, deviceId: 'peer', ws: socket };
  server.current = ctx;
  server.outbound = (c) => (c === ctx ? socket : null);
  const clip = new Clipboard(server, helper, settings);
  return { clip, server, ctx, socket };
}

// What a socket that a resume or a reconnect left behind looks like.
const replaced = () => ({ readyState: 1, detached: true });

test('a replaced socket does not start a picture', () => {
  const { clip, server, ctx } = session();
  server.emit(`t:${P.T.CLIP_IMAGE}`, { t: P.T.CLIP_IMAGE, id: 'stale', bytes: 9, parts: 1 }, ctx, replaced());
  assert.equal(clip.images.in.cur, null, 'the replaced socket started no picture');
  server.emit(`t:${P.T.CLIP_IMAGE}`, { t: P.T.CLIP_IMAGE, id: 'live', bytes: 9, parts: 1 }, ctx, ctx.ws);
  assert.equal(clip.images.in.cur?.id, 'live', 'the live session’s own picture still starts');
});

test('a replaced socket does not add a piece', () => {
  const { clip, server, ctx } = session();
  const data = Buffer.alloc(P.CLIP_IMAGE_PART_BYTES, 7).toString('base64');
  const header = { t: P.T.CLIP_IMAGE, id: 'live', bytes: P.CLIP_IMAGE_PART_BYTES + 1, parts: 2 };
  const part = { t: P.T.CLIP_IMAGE_PART, id: 'live', i: 0, data };

  server.emit(`t:${P.T.CLIP_IMAGE}`, header, ctx, ctx.ws);
  assert.equal(clip.images.in.cur?.id, 'live');
  server.emit(`t:${P.T.CLIP_IMAGE_PART}`, part, ctx, replaced());
  assert.equal(clip.images.in.cur?.got, 0, 'the replaced socket added no piece');
  server.emit(`t:${P.T.CLIP_IMAGE_PART}`, part, ctx, ctx.ws);
  assert.equal(clip.images.in.cur?.got, 1, 'the live session’s own piece is added');
});

test('a replaced socket does not change what the peer accepts', () => {
  const { clip, server, ctx } = session();
  assert.equal(clip.peerAccepts, true);
  const policy = { t: P.T.CLIP_POLICY, accept: false, images: true };

  server.emit(`t:${P.T.CLIP_POLICY}`, policy, ctx, replaced());
  assert.equal(clip.peerAccepts, true, 'the replaced socket changed no acceptance');
  assert.equal(clip.images.peerImages, false, 'the replaced socket changed no picture support');
  server.emit(`t:${P.T.CLIP_POLICY}`, policy, ctx, ctx.ws);
  assert.equal(clip.peerAccepts, false, 'the live session’s own policy applies');
  assert.equal(clip.images.peerImages, true);
});
