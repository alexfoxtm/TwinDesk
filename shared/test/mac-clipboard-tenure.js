// A buffered picture belongs to the Send grant and outbound socket it started with.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const test = require('node:test');
const P = require('../protocol.js');
const { Consent } = require('../consent.js');
const { Mesh } = require('../mesh.js');
const { Session } = require('../../mac/mesh/session.js');

const png = Buffer.from('89504e470d0a1a0a' + '00'.repeat(32), 'hex');
const pictureFrames = [P.T.CLIP_IMAGE, P.T.CLIP_IMAGE_PART];
const HIGH_BACKLOG = 1024 * 1024;
let generation;
const clipboard = {
  readText: async () => '',
  read: async () => [{ types: ['image/png'], getType: async () => new Blob([png]) }],
};
const nativeImage = { createFromBuffer: () => {
  const bitmap = Buffer.alloc(16, generation * 16);
  return {
    isEmpty: () => false, getSize: () => ({ width: 2, height: 2 }), resize() { return this; },
    toBitmap: () => bitmap, toPNG: () => png, toDataURL: () => '',
  };
} };
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { clipboard, nativeImage };
  return load.call(this, id, ...args);
};
const { Clipboard } = require('../../mac/clipboard.js');
const { Clip } = require('../../mac/mesh/clipboard.js');
test.after(() => { Module._load = load; });

function setup(mode, ids = ['first']) {
  generation = 1;
  const cfg = { enabled: true, send: true, receive: true, images: true, mode: 'switch',
    queue: false, skipConcealed: false, maxKB: 256, historySize: 10 };
  const settings = { clipboard: cfg, files: {} };
  const getSettings = () => settings;
  const helper = Object.assign(new EventEmitter(), {
    running: true,
    send() {},
    request: async () => ({ files: [], changeCount: generation, remote: false, concealed: false }),
  });
  const ctxs = new Map(ids.map((deviceId) => [deviceId, {
    deviceId, name: deviceId, authed: true, ws: { readyState: 1, bufferedAmount: 0 },
  }]));
  const frames = new Map(ids.map((id) => [id, []]));
  let onHeader = () => {};
  const server = Object.assign(new EventEmitter(), {
    current: ctxs.get(ids[0]),
    outbound: (ctx) => ctx.ws,
    send(ctx, m) {
      if (pictureFrames.includes(m.t)) frames.get(ctx.deviceId).push(m);
      if (m.t === P.T.CLIP_IMAGE) onHeader();
      return true;
    },
    sendToClient(m) { return this.send(this.current, m); },
  });
  const sessions = new Map(ids.map((id) => {
    const session = new Session(id, { server });
    session.setCtx(ctxs.get(id));
    return [id, session];
  }));
  const consent = new Consent({
    features: { clipboard: { out: ['clipboard', 'send'], in: ['clipboard', 'receive'] } },
    settings: getSettings, selectedId: () => ids[0],
  });
  const bus = { on() {}, onPeer() {}, connectedIds: () => ids, send: (id, m) => sessions.get(id).send(m) };
  const mesh = new Mesh({ selfId: 'mac' });
  for (const id of ids) mesh.addPeer({ id, name: id, mesh: true });
  const clip = mode === 'Direct' ? new Clipboard(server, helper, getSettings) :
    new Clip({ bus, mesh, clipboard, helper, getSettings, consent, session: (id) => sessions.get(id) });
  clip.away?.destroy();
  consent.on('change', () => clip.applySettings());
  for (const id of ids) clip.images.policy({ images: true }, id);
  return {
    cfg, clip, consent, sessions, frames,
    types: (id) => frames.get(id).map((m) => m.t),
    drain() { for (const ctx of ctxs.values()) ctx.ws.bufferedAmount = 0; },
    async buffer() {
      for (const ctx of ctxs.values()) ctx.ws.bufferedAmount = HIGH_BACKLOG;
      const headers = new Promise((resolve) => {
        let count = 0;
        onHeader = () => { if (++count === ids.length) resolve(); };
      });
      const result = clip.sendIfChanged('switch');
      await Promise.race([headers, result.then(() => assert.fail('picture did not buffer'))]);
      return { result };
    },
  };
}

test('Send revocation drops buffered Direct and Mesh pictures across regrant', { timeout: 2000 }, async (t) => {
  for (const mode of ['Direct', 'Mesh']) {
    const { clip, cfg, frames, types, buffer, drain } = setup(mode);
    t.after(drain);
    const { result } = await buffer();
    assert.deepEqual(types('first'), [P.T.CLIP_IMAGE]);
    cfg.send = false;
    clip.applySettings();
    cfg.send = true;
    clip.applySettings();
    drain();
    await clip.sendIfChanged('switch'); // a fresh send of the same picture before the old sender wakes
    await result;
    assert.deepEqual(types('first'), [P.T.CLIP_IMAGE, ...pictureFrames], mode);
    const [revoked, fresh, part] = frames.get('first');
    assert.notEqual(revoked.id, fresh.id);
    assert.equal(part.id, fresh.id);
    assert.equal(clip.history.length, 1);
  }
});

test('Mesh socket tenure and Send consent fence only the affected peer', { timeout: 2000 }, async (t) => {
  const { clip, cfg, consent, sessions, frames, types, buffer, drain } = setup('Mesh', ['first', 'second']);
  t.after(drain);
  const first = sessions.get('first');
  const second = sessions.get('second');
  const a = first.outbound();
  const alternate = Object.assign(new EventEmitter(), {
    authed: true, transport: 'ip', ws: { readyState: 1 }, pairing: {}, onState() {},
  });
  const firstEpoch = first.outboundEpoch;
  const secondEpoch = second.outboundEpoch;
  const initial = await buffer();
  first.setLink(alternate);
  assert.equal(first.outbound(), alternate.ws);
  assert.equal(first.transport, 'ip');
  first.setLink(null);
  assert.equal(first.outbound(), a);
  assert.equal(first.outboundEpoch, firstEpoch + 2);
  cfg.historySize += 1;
  clip.applySettings();
  second.refresh();
  assert.equal(second.outboundEpoch, secondEpoch);
  drain();
  await initial.result;
  assert.deepEqual(types('first'), [P.T.CLIP_IMAGE]);
  assert.deepEqual(types('second'), pictureFrames);

  generation += 1;
  for (const list of frames.values()) list.length = 0;
  const next = await buffer();
  assert.ok(consent.set('second', 'clipboard', 'out', false));
  assert.ok(consent.set('second', 'clipboard', 'out', true));
  drain();
  await next.result;
  assert.deepEqual(types('first'), pictureFrames);
  assert.deepEqual(types('second'), [P.T.CLIP_IMAGE]);
  assert.equal(clip.history.length, 2);
});
