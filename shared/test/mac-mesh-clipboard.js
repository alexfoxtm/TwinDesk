// Mesh clipboard on the Mac: a read that started before an incoming clip must not publish, and
// a copy made here while a clip arrives is still sent. Run: node shared/test/mac-mesh-clipboard.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const Module = require('module');
const P = require('../protocol.js');
const { Mesh } = require('../mesh.js');

// A PNG header (2 × 2) so the picture-size check reads it before any decode.
const pngHead = (w = 2, h = 2) => {
  const b = Buffer.alloc(32, 0);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
};
const pngPicture = pngHead();
const localInfo = { changeCount: 1, remote: false, concealed: false };

function picture() {
  const bitmap = Buffer.alloc(16 * 16 * 4, 8);
  return {
    isEmpty: () => false,
    getSize: () => ({ width: 4, height: 4 }),
    resize() { return this; },
    toBitmap: () => bitmap,
    toPNG: () => pngPicture,
    toDataURL: () => 'data:image/png;base64,xx',
  };
}

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { clipboard: {}, nativeImage: { createFromBuffer: () => picture(), createEmpty: () => ({ isEmpty: () => true }) } };
  return load.call(this, id, ...args);
};
const { Clip } = require('../../mac/mesh/clipboard.js');
test.after(() => { Module._load = load; });

function setup() {
  const published = [];
  const mesh = new Mesh({ selfId: 'mac' });
  mesh.addPeer({ id: 'peer', name: 'Phone', mesh: true, send: (msg) => { published.push(msg); return true; } });
  const peers = { welcome: [], closed: [] };
  let ids = ['peer'];
  const session = {
    connected: true, hostUp: true, ctx: { authed: true, ws: { readyState: 1 } },
    outbound() { return this.ctx.ws; },
  };
  const handlers = new Map();
  const bus = {
    on(type, fn) { handlers.set(type, fn); },
    deliver(type, ...args) { const fn = handlers.get(type); if (fn) fn(...args); },
    onPeer(event, fn) { (peers[event] ??= []).push(fn); },
    send() { return true; },
    connectedIds() { return ids.slice(); },
    selectedId() { return ids[0] || null; },
    peer(event, id) { for (const fn of peers[event]) fn(id); },
    setIds(next) { ids = next.slice(); },
  };
  const clipboard = {
    text: '',
    writes: [],
    readText() { return clipboard.text; },
    writeText(value) { clipboard.text = String(value); clipboard.writes.push(clipboard.text); },
  };
  const helper = Object.assign(new EventEmitter(), {
    running: true,
    send() {},
    request: async () => localInfo,
  });
  const settings = { clipboard: { enabled: true, send: true, receive: true, mode: 'instant', skipConcealed: true, maxKB: 256, historySize: 20 } };
  const clip = new Clip({ bus, mesh, getSettings: () => settings, clipboard, helper, session: (id) => id === 'peer' ? session : null });
  const texts = () => published.filter((m) => m.t === P.T.CLIP).map((m) => m.text);
  return { clip, clipboard, helper, bus, mesh, texts, settings, session };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('repeat and no echo', async () => {
  const { clip, clipboard, texts } = setup();
  clipboard.text = 'A';
  await clip.sendIfChanged('instant');
  await clip._onClip({ t: P.T.CLIP, text: 'B' }, 'peer');
  assert.equal(clipboard.text, 'B');
  assert.equal(clip.lastSync.sent, null, 'an incoming clip clears what was sent');
  assert.equal(clip.lastSync.received, 'B');
  await clip.sendIfChanged('instant');
  assert.deepEqual(texts(), ['A'], 'the text just received is not sent back');
  clipboard.text = 'A';
  await clip.sendIfChanged('instant');
  assert.deepEqual(texts(), ['A', 'A'], 'the same text copied again after an incoming clip is sent again');
});

test('Mesh retains a private watcher classification for the sampled text or picture', async () => {
  for (const kind of ['text', 'picture']) {
    const { clip, clipboard, helper, bus, settings, texts } = setup();
    settings.clipboard.images = true;
    clip.images.policy({ images: true }, 'peer');
    clipboard.readImage = async () => picture();
    const frames = [];
    bus.send = (_id, msg) => { frames.push(msg); return true; };
    let info = localInfo;
    helper.request = async () => info;
    const watchPrivate = () => clip.onLocalCopy({ ...info, initial: true, concealed: true });
    if (kind === 'picture') watchPrivate();
    clipboard.readText = async () => {
      if (kind === 'text') watchPrivate(); // The watcher can report the sampled item during the data read.
      return kind === 'text' ? 'synthetic private' : '';
    };
    await clip.sendIfChanged('instant');
    assert.deepEqual(texts(), []);
    assert.deepEqual(frames, [], `no ${kind} may be sent after its watcher classified it as private`);
    assert.deepEqual(clip.history, []);
    info = { ...localInfo, changeCount: 2 };
    clip.onLocalCopy({ ...info, initial: true });
    clipboard.readText = async () => 'new public text';
    await clip.sendIfChanged('instant');
    assert.deepEqual(texts(), ['new public text']);
  }
});

test('stale read after incoming text', async () => {
  const { clip, clipboard, texts } = setup();
  clipboard.text = 'A';
  await clip.sendIfChanged('instant');
  const reads = [];
  clip._readText = () => new Promise((resolve) => reads.push(resolve));
  const pending = clip.sendIfChanged('instant');
  await tick();
  assert.equal(reads.length, 1);
  const incoming = clip._onClip({ t: P.T.CLIP, text: 'B' }, 'peer');
  await tick();
  assert.equal(reads.length, 2);
  reads[1]('A');
  await incoming;
  assert.equal(clipboard.text, 'B');
  assert.equal(clip.lastSync.sent, null);
  assert.equal(clip.lastSync.received, 'B');
  reads[0]('A');
  await pending;
  assert.deepEqual(texts(), ['A'], 'a stale read of A does not publish after B clears the sent marker');
  clip._readText = async () => clipboard.text;
  clipboard.text = 'A';
  await clip.sendIfChanged('instant');
  assert.deepEqual(texts(), ['A', 'A'], 'fencing the stale read still lets the next copy of A through');
});

test('stale read awaiting helper after incoming text', async () => {
  const { clip, clipboard, helper, texts } = setup();
  clipboard.text = 'A';
  let release;
  let entered;
  const atHelper = new Promise((resolve) => { entered = resolve; });
  let first = true;
  helper.request = () => {
    if (first) { first = false; return Promise.resolve(localInfo); }
    return new Promise(resolve => { release = resolve; entered(); });
  };
  const pending = clip.sendIfChanged('request');
  await atHelper;
  await clip._onClip({ t: P.T.CLIP, text: 'B' }, 'peer');
  release(localInfo);
  await pending;
  assert.deepEqual(texts(), [], 'a read that already passed the sent check does not publish after B arrives');
  assert.equal(clipboard.text, 'B');
  assert.equal(clip.lastSync.sent, null);
  clipboard.text = 'A';
  helper.request = async () => localInfo;
  await clip.sendIfChanged('request');
  assert.deepEqual(texts(), ['A'], 'the next copy of A still sends');
});

test('a device coming back during a local read can take the copy, but its old socket cannot paste', async () => {
  const { clip, clipboard, bus, texts, session } = setup();
  clipboard.text = 'A';
  const reads = [];
  clip._readText = () => new Promise((resolve) => reads.push(resolve));
  const pending = clip.sendIfChanged('instant');
  bus.peer('closed', 'peer');
  bus.peer('welcome', 'peer');
  await tick();
  reads[0]('A');
  await pending;
  assert.deepEqual(texts(), ['A'], 'the copy read while the device reconnected is sent');
  const incoming = clip._onClip({ t: P.T.CLIP, text: 'B' }, 'peer', session.ctx, session.ctx.ws);
  bus.peer('closed', 'peer');
  session.ctx.ws = { readyState: 1 };
  bus.peer('welcome', 'peer');
  reads[1]('A');
  await incoming;
  assert.equal(clipboard.text, 'A', 'the clip from the replaced socket is discarded');
  assert.equal(clip.lastSync.received, null);
});

test('a held mesh paste rechecks sender and relay origin consent before writing', async () => {
  for (const revoked of ['unrelated', 'peer', 'origin']) {
    const { clip, clipboard, helper, session } = setup();
    clip.consent = { get: (_id, _what, dir) => dir === 'in' };
    let finish;
    helper.request = () => new Promise(resolve => { finish = resolve; });
    const incoming = clip._onClip({
      t: P.T.CLIP, text: 'relayed', o: 'origin', s: 1, d: ['mac'], h: 0, ts: Date.now(),
    }, 'peer', session.ctx, session.ctx.ws);
    clip.consent.get = (id, _what, dir) => dir === 'in' && id !== revoked;
    clip.applySettings();
    clip.consent.get = (_id, _what, dir) => dir === 'in';
    clip.applySettings();
    finish({ remote: true });
    await incoming;
    assert.deepEqual(clipboard.writes, revoked === 'unrelated' ? ['relayed'] : [], revoked);
  }
});

test('stale read after incoming picture', async () => {
  const { clip, clipboard, texts, settings } = setup();
  settings.clipboard.images = true;
  clipboard.text = 'old';
  clipboard.readImage = async () => picture();
  await clip.sendIfChanged('instant');
  assert.deepEqual(texts(), ['old']);
  const reads = [];
  clip._readText = () => new Promise((resolve) => reads.push(resolve));
  const pending = clip.sendIfChanged('instant');
  await tick();
  assert.equal(reads.length, 1, 'the text read is in flight');
  let releaseWrite;
  clipboard.writeImage = () => new Promise((resolve) => { releaseWrite = resolve; });
  const png = pngHead();
  clip.images.header({ t: P.T.CLIP_IMAGE, id: 'pic', w: 2, h: 2, png: png.toString('base64') }, 'peer');
  await tick(); // the write chain starts it in a microtask
  assert.equal(typeof releaseWrite, 'function', 'the incoming picture reached the clipboard write');
  releaseWrite();
  await tick();
  assert.equal(clip.lastSync.sent, null, 'the incoming picture cleared what was sent');
  reads[0]('old');
  await pending;
  assert.deepEqual(texts(), ['old'], 'a pending text read does not send old after an incoming picture replaced it');
});

function incomingPicture(clip) {
  const png = pngHead(4, 4);
  clip.images.header({ t: P.T.CLIP_IMAGE, id: 'pic', w: 4, h: 4, png: png.toString('base64') }, 'peer');
}

test('finishing an earlier picture preserves newer incoming text', async () => {
  const { clip, clipboard, settings } = setup();
  settings.clipboard.images = true;
  clipboard.writeImage = async () => {};
  let finishPicture, finishText;
  clipboard.readImage = () => new Promise(resolve => { finishPicture = resolve; });
  clip._readText = () => new Promise(resolve => { finishText = resolve; });
  incomingPicture(clip);
  await tick();
  const incoming = clip._onClip({ t: P.T.CLIP, text: 'after-pic' }, 'peer');
  finishPicture(picture());
  await tick();
  finishText('');
  await incoming;
  assert.equal(clipboard.text, 'after-pic');
  assert.equal(clip.lastSync.received, 'after-pic');
  assert.equal(clip.history[0].text, 'after-pic');
});

test('an older picture write that finishes last does not take the clipboard back from newer text', async () => {
  const { clip, clipboard, settings } = setup();
  settings.clipboard.images = true;
  let finishPicture;
  clipboard.writeImage = () => new Promise((resolve) => { finishPicture = () => { clipboard.text = ''; resolve(); }; });
  clipboard.writeText = async (value) => { clipboard.text = String(value); };
  clipboard.readText = async () => clipboard.text;
  incomingPicture(clip);
  await tick();
  assert.equal(typeof finishPicture, 'function', 'the picture write is in flight');
  const incoming = clip._onClip({ t: P.T.CLIP, text: 'after-pic' }, 'peer');
  await tick();
  finishPicture();
  await incoming;
  await tick();
  assert.equal(clipboard.text, 'after-pic', 'the older picture does not overwrite the newer text');
  assert.equal(clip.lastSync.received, 'after-pic');
});

test('a clip waiting behind a picture write is not written after receiving was switched off', async () => {
  const { clip, clipboard, settings } = setup();
  settings.clipboard.images = true;
  let finishPicture;
  const wrote = [];
  clipboard.writeImage = () => new Promise((resolve) => { finishPicture = resolve; });
  clipboard.writeText = async (value) => { wrote.push(value); };
  clipboard.readText = async () => 'before';
  incomingPicture(clip);
  await tick();
  const incoming = clip._onClip({ t: P.T.CLIP, text: 'too late' }, 'peer');
  await tick();
  settings.clipboard.receive = false;
  finishPicture();
  await incoming;
  assert.deepEqual(wrote, []);
  assert.notEqual(clip.lastSync.received, 'too late', 'and it does not count as received');
});

test('an empty clip changes nothing', async () => {
  const { clip, clipboard } = setup();
  clipboard.text = 'keep me';
  await clip._onClip({ t: P.T.CLIP, text: '' }, 'peer');
  assert.equal(clipboard.text, 'keep me', 'the clipboard is not cleared');
  assert.deepEqual(clip.history, [], 'and no empty row is listed');
});

test('Forget drops the copies queued for that device', async () => {
  const { clip, clipboard, bus } = setup();
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds([]);
  clipboard.text = 'baseline';
  await clip.away._look();
  clipboard.text = 'queued before Forget';
  await clip.away._look();
  assert.equal(clip.away.size, 1);
  bus.peer('forgotten', 'peer');
  assert.equal(clip.away.size, 0, 'a forgotten device gets no copy from before it was forgotten');
});

test('a concealed copy is not queued for an away device', async () => {
  const { clip, clipboard, bus, helper, settings } = setup();
  settings.clipboard.skipConcealed = true;
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds([]);
  let info = { changeCount: 1, remote: false, concealed: false };
  helper.request = async () => info;
  clipboard.text = 'baseline';
  await clip.away._look();
  info = { changeCount: 2, remote: false, concealed: true };
  clipboard.text = 'a password';
  await clip.away._look();
  assert.equal(clip.away.size, 0, 'the queue never holds a concealed copy');
});

test('the away queue never sends to a device whose clipboard Send consent is off', async () => {
  const { clip, clipboard, bus } = setup();
  let sendOut = true;
  clip.consent = { get: (_id, _feature, dir) => dir !== 'out' || sendOut };
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds([]);
  clipboard.text = 'baseline';
  await clip.away._look();
  sendOut = false;
  clipboard.text = 'copied while Send was off';
  await clip.away._look();
  assert.equal(clip.away.size, 0, 'a copy made while Send is off is not queued');
  sendOut = true;
  await clip.away._look();
  clipboard.text = 'copied while Send was on';
  await clip.away._look();
  const sent = [];
  bus.send = (_id, msg) => { sent.push(...msg.items.map((x) => x.text)); return true; };
  bus.setIds(['peer']);
  sendOut = false;
  clip.away.policy('peer', { accept: true, queue: true });
  assert.deepEqual(sent, [], 'a revoked Send consent withholds the queue');
  sendOut = true;
  clip.away.policy('peer', { accept: true, queue: true });
  assert.deepEqual(sent, ['copied while Send was on'], 'and the queue goes once it is back');
});

test('a copy still goes to a device whose pair sends while the selected device’s Send is off', async () => {
  const { clip, clipboard, settings, texts } = setup();
  clip.consent = { get: (id) => id === 'peer' };
  settings.clipboard.send = false; // the settings hold the selected device's pair
  clipboard.text = 'for the peer';
  await clip.sendIfChanged('instant');
  assert.deepEqual(texts(), ['for the peer']);
  clip.consent = { get: () => false };
  clipboard.text = 'for nobody';
  await clip.sendIfChanged('instant');
  assert.deepEqual(texts(), ['for the peer'], 'no pair sends: nothing goes');
});

test('Send turned off during the read stops the copy', async () => {
  const { clip, texts } = setup();
  let on = true;
  clip.consent = { get: () => on };
  let release;
  clip._readText = () => new Promise((resolve) => { release = resolve; });
  const pending = clip.sendIfChanged('instant');
  await tick();
  on = false;
  release('too late');
  await pending;
  assert.deepEqual(texts(), []);
});

test('the away queue of a device whose pair sends survives the selected device’s Send off', async () => {
  const { clip, clipboard, bus, settings } = setup();
  let sendOut = true;
  clip.consent = { get: (_id, _feature, dir) => dir !== 'out' || sendOut };
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds(['other']);
  clipboard.text = 'baseline';
  await clip.away._look();
  clipboard.text = 'one';
  await clip.away._look();
  assert.equal(clip.away.size, 1);
  settings.clipboard.send = false; // another device was selected: its pair doesn't send
  clip.away.configure();
  assert.equal(clip.away.size, 1, 'the queue is kept');
  clipboard.text = 'two';
  await clip.away._look();
  assert.equal(clip.away.size, 2, 'and still filled');
  sendOut = false;
  clip.away.configure();
  assert.equal(clip.away.size, 0, 'no pair sends: nothing is kept');
});

test('Send turned off with nothing connected empties the away queue and stops it', async () => {
  const { clip, clipboard, bus, settings } = setup();
  const sent = [];
  bus.send = (_id, m) => { if (m.t === P.T.CLIP_QUEUE) sent.push(m); return true; };
  // The real consent: the saved pair of a device that isn't the selected one, and that pair still sends.
  clip.consent = { get: (id) => (id === bus.selectedId() ? settings.clipboard.send : true) };
  clip.away.destroy();
  clip.away.activePair = clip.away.knownPair = () => true;
  clip.away.welcome('peer');
  bus.setIds([]);
  const copy = async (text) => { clipboard.text = text; await clip.away._look(); };
  await copy('baseline');
  await copy('before');
  assert.equal(clip.away.size, 1);
  settings.clipboard.send = false; // the page's switch: no device is shown, so no pair hears of it
  clip.applySettings();
  assert.equal(clip.away.size, 0, 'what waited is gone');
  await copy('private one');
  await copy('private two');
  assert.equal(clip.away.size, 0, 'and nothing more is kept');
  clip.away.policy('peer', { queue: true, accept: true });
  bus.setIds(['peer']);
  clip.away.policy('peer', { queue: true, accept: true });
  assert.deepEqual(sent, [], 'nothing goes when the device is back');

  bus.setIds([]);
  settings.clipboard.send = true;
  clip.applySettings();
  await copy('private two');
  await copy('after');
  assert.equal(clip.away.size, 1, 'Send on again: only the new copy');
});

test('one watcher event during picture readback still sends the local copy', async () => {
  const { clip, clipboard, helper, texts, settings } = setup();
  settings.clipboard.images = true;
  clipboard.writeImage = async () => {};
  let finishPicture;
  clipboard.readImage = () => new Promise(resolve => { finishPicture = resolve; });
  incomingPicture(clip);
  await tick();
  clipboard.text = 'user-after-pic';
  helper.emit('event', 'clipboard', {});
  await tick();
  finishPicture({ isEmpty: () => true });
  await tick();
  assert.deepEqual(texts(), ['user-after-pic']);
  assert.equal(clip.receiving, 0);
});

test('an older outgoing helper read cannot overwrite a newer local copy', async () => {
  const { clip, clipboard, helper, texts } = setup();
  let release;
  const request = helper.request;
  helper.request = () => new Promise(resolve => { release = resolve; });
  clipboard.text = 'old';
  const pending = clip.sendIfChanged('request');
  await tick();
  clipboard.text = 'new';
  helper.request = request;
  await clip.sendIfChanged('instant');
  release(localInfo);
  await pending;
  assert.deepEqual(texts(), ['new']);
});

test('an incoming clip does not read a Universal Clipboard item', async () => {
  const { clip, clipboard } = setup();
  let reads = 0;
  clip._readText = async () => { reads += 1; return clipboard.text; };
  clip.onLocalCopy({ remote: true });
  await clip._onClip({ t: P.T.CLIP, text: 'B' }, 'peer');
  assert.equal(reads, 0, 'reading it would fetch it from the other Apple device');
  assert.equal(clipboard.text, 'B');
});

test('a request just before or during a receive does not lose a copy being read', async () => {
  for (const when of ['before', 'during']) {
    const { clip, clipboard, texts } = setup();
    clipboard.text = 'important';
    const reads = [];
    clip._readText = () => new Promise((resolve, reject) => reads.push({ resolve, reject }));
    const pending = clip.sendIfChanged('instant');
    const early = when === 'before' ? clip.sendIfChanged('request') : null;
    const incoming = clip._onClip({ t: P.T.CLIP, text: 'remote' }, 'peer');
    if (when === 'during') await clip.sendIfChanged('request');
    const failing = reads.pop();
    for (const r of reads.splice(0)) r.resolve('important');
    await Promise.all([pending, early]);
    failing.reject(new Error('read failed')); // the receive ends with nothing written
    await assert.rejects(incoming, /read failed/);
    await tick();
    assert.equal(reads.length, 1, 'the held-back call runs again');
    reads[0].resolve('important');
    await tick();
    assert.deepEqual(texts(), ['important'], when);
  }
});

test('a queued paste fences an older outgoing read', async () => {
  const { clip, clipboard, helper, settings, texts } = setup();
  settings.clipboard.queueLatest = true;
  const socket = {};
  clip.away.currentSocket = () => socket;
  clipboard.text = 'old';
  let finish;
  helper.request = () => new Promise(resolve => { finish = resolve; });
  const outgoing = clip.sendIfChanged('request');
  await tick();

  await clip.away.receive({ items: [{ text: 'queued', at: 42 }] }, 'peer');
  finish(localInfo);
  await outgoing;
  assert.equal(clipboard.text, 'queued');
  assert.equal(clip.lastSync.received, 'queued');
  assert.deepEqual(texts(), []);
});

function queueSetup() {
  const s = setup();
  s.settings.clipboard.queueLatest = true;
  s.socket = {};
  s.clip.away.currentSocket = () => s.socket;
  s.paste = () => s.clip.away.receive({ items: [{ text: 'queued', at: 42 }] }, 'peer');
  return s;
}

test('a copy made during a queued paste is still sent', async () => {
  const { clip, clipboard, helper, texts, paste } = queueSetup();
  let release;
  clipboard.writeText = (value) => {
    clipboard.text = value;
    return new Promise((resolve) => { release = resolve; });
  };
  const pasting = paste();
  await tick();
  assert.equal(clip.receiving, 1);
  clipboard.text = 'user-copy';
  helper.emit('event', 'clipboard', {});
  release();
  await pasting;
  await tick();
  assert.deepEqual(texts(), ['user-copy']);
  assert.equal(clip.receiving, 0);
});

test('a queued paste whose socket changed during the read leaves the clipboard alone', async () => {
  const s = queueSetup();
  const { clip, clipboard, paste } = s;
  let release;
  clipboard.readText = () => new Promise((resolve) => { release = resolve; });
  const pasting = paste();
  await tick();
  clipboard.text = 'mine';
  s.socket = {};
  release('');
  await pasting;
  assert.equal(clipboard.text, 'mine');
  assert.equal(clip.lastSync.received, null);
  assert.equal(clip.receiving, 0);
});

test('a phone echo does not overwrite a local copy waiting on the helper', async () => {
  const { clip, clipboard, helper, texts } = setup();
  clipboard.text = 'A';
  await clip.sendIfChanged('request');
  let release;
  let first = true;
  helper.request = () => {
    if (first) { first = false; return Promise.resolve(localInfo); }
    return new Promise(resolve => { release = resolve; });
  };
  clipboard.text = 'B';
  const outgoing = clip.sendIfChanged('request');
  await tick();
  await clip._onClip({ text: 'A' }, 'peer');
  release(localInfo);
  await outgoing;
  assert.deepEqual(texts(), ['A', 'B']);
  assert.equal(clipboard.text, 'B');
  assert.notEqual(clip.lastSync.received, 'A');
  assert.equal(clip.receiving, 0);
  assert.equal(clip.readsInFlight, 0);
});

test('an idle phone echo records the receive without writing', async () => {
  const { clip, clipboard } = setup();
  clipboard.text = 'A';
  await clip.sendIfChanged('request');
  clipboard.writeText = () => assert.fail('unchanged clipboard was written');
  await clip._onClip({ text: 'A' }, 'peer');
  assert.equal(clip.lastSync.received, 'A');
});

test('a phone echo does not cancel a receive holding back a local read', async () => {
  const { clip, clipboard } = setup();
  clipboard.text = 'A';
  await clip.sendIfChanged('request');
  let release;
  clip._readText = () => new Promise(resolve => { release = resolve; });
  const incoming = clip._onClip({ text: 'remote' }, 'peer');
  await clip.sendIfChanged('request');
  assert.equal(clip.pending, 'request');
  clip._readText = async () => clipboard.text;
  await clip._onClip({ text: 'A' }, 'peer');
  release('A');
  await incoming;
  await tick();
  assert.equal(clipboard.text, 'remote');
  assert.equal(clip.lastSync.received, 'remote');
  assert.equal(clip.receiving, 0);
});

test('outgoing reads release their count after an early return or rejection', async () => {
  const { clip, clipboard } = setup();
  clipboard.text = 'A';
  await clip.sendIfChanged('request');
  await clip.sendIfChanged('request');
  assert.equal(clip.readsInFlight, 0, 'unchanged text');
  clip._readText = async () => { throw new Error('read failed'); };
  await assert.rejects(clip.sendIfChanged('request'), /read failed/);
  assert.equal(clip.readsInFlight, 0, 'failed read');
});

test('a mesh device copying the text last sent is a copy, also during a read', async () => {
  const { clip, clipboard, helper, texts } = setup();
  clipboard.text = 'A';
  await clip.sendIfChanged('request');
  let release;
  helper.request = () => new Promise(resolve => { release = resolve; });
  clipboard.text = 'B';
  const outgoing = clip.sendIfChanged('request');
  await tick();
  await clip._onClip({ t: P.T.CLIP, text: 'A', o: 'other', s: 1, d: ['mac'], h: 0, ts: Date.now() + 1000 }, 'peer');
  release({});
  await outgoing;
  assert.equal(clipboard.text, 'A');
  assert.equal(clip.lastSync.received, 'A');
  assert.deepEqual(texts(), ['A']);
  assert.equal(clip.readsInFlight, 0);
});

test('a live mesh clip that overtakes a queued paste wins', async () => {
  const { clip, clipboard } = setup();
  let release;
  clip._readText = () => new Promise(resolve => { release = resolve; });
  const pending = clip.away.applyLatest('queued', () => true);
  await tick();
  clip._readText = async () => clipboard.text;
  await clip._onClip({ t: P.T.CLIP, text: 'live' }, 'peer');
  release('');
  await pending;
  assert.deepEqual(clipboard.writes, ['live']);
  assert.equal(clip.lastSync.received, 'live');
});
test('Universal Clipboard text and pictures go through the helper within the read deadline (#364)', async () => {
  const { clip, clipboard, helper, bus, texts } = setup();
  clip._readText = async () => { throw new Error('read in the main process'); };
  const asked = [];
  helper.request = async (cmd) => {
    asked.push(cmd);
    return cmd === 'clipboardText' ? { changeCount: 1, text: 'from the iPhone' } : { changeCount: 1, remote: true, concealed: false };
  };
  clip.onLocalCopy({ remote: true, initial: true });
  helper.running = false;
  await clip.sendIfChanged('request');
  assert.deepEqual(asked, [], 'a stopped helper leaves the remote copy untouched');
  helper.running = true;
  await clip.sendIfChanged('request');
  assert.deepEqual(texts(), ['from the iPhone']);
  assert.deepEqual(asked, ['clipboardText', 'clipboardInfo'], 'read through the helper only');

  const frames = [];
  bus.send = (_id, msg) => { frames.push(msg); return true; };
  clip.cfg.images = true;
  clip.images.policy({ images: true }, 'peer');
  clipboard.readImage = async () => assert.fail('read a Universal Clipboard picture in the main process');
  helper.request = async (cmd, args) => {
    if (cmd === 'clipboardInfo') return { changeCount: 2, remote: true, concealed: false };
    assert.equal(cmd, 'clipboardText');
    assert.equal(args.picture, true);
    assert(BigInt(args.deadlineNs) > process.hrtime.bigint());
    assert.equal(args.maxTextBytes, P.CLIP_MAX_BYTES);
    return { changeCount: 2, text: '', png: pngPicture.toString('base64') };
  };
  await clip.sendIfChanged('request');
  await clip.sendIfChanged('request');
  assert.deepEqual(frames.map(m => m.t), [P.T.CLIP_IMAGE, P.T.CLIP_IMAGE_PART]);
  assert.deepEqual(Buffer.from(frames[1].data, 'base64'), pngPicture);

  helper.request = (cmd, args, timeoutMs) => new Promise((resolve, reject) => setTimeout(() => reject(new Error('timed out')), Math.min(timeoutMs, 20)));
  clipboard.text = '';
  await clip.sendIfChanged('request');
  assert.deepEqual(texts(), ['from the iPhone'], 'nothing published when the read takes too long');
  assert.match(clip.lastSkip, /took too long/);
  assert.equal(frames.length, 2, 'nothing sent for the timed-out snapshot');
});

test('a watcher replacement stops a Mesh local read before fetching a picture', async () => {
  const { clip, clipboard, bus, helper, settings } = setup();
  settings.clipboard.mode = 'switch';
  settings.clipboard.skipConcealed = false;
  settings.clipboard.images = true;
  clip.images.policy({ images: true }, 'peer');
  let finish;
  clipboard.readText = () => new Promise(resolve => { finish = resolve; });
  let imageReads = 0;
  clipboard.readImage = async () => { ++imageReads; return picture(); };
  const sent = [];
  bus.send = (_id, msg) => sent.push(msg);
  const outgoing = clip.sendIfChanged('switch');
  await tick();
  helper.emit('event', 'clipboard', { remote: true, changeCount: 2 });
  helper.running = false;
  finish('');
  await outgoing;
  assert.deepEqual({ imageReads, sent }, { imageReads: 0, sent: [] });
});

test('the Mesh away queue samples only a stable local item through helper downtime', async () => {
  const { clip, clipboard, bus, helper, settings } = setup();
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds([]);
  let text = 'baseline';
  let reads = 0;
  clipboard.readText = () => { ++reads; return text; };
  let info = { remote: false, concealed: false, changeCount: 1 };
  helper.request = async () => info;
  await clip.away._look();

  text = 'Handoff fixture';
  helper.emit('event', 'clipboard', { remote: true, changeCount: 2 });
  helper.running = false;
  settings.clipboard.skipConcealed = false;
  await clip.away._look();
  settings.clipboard.skipConcealed = true;
  await clip.away._look();
  helper.running = true;
  info = { changeCount: 3 };
  await clip.away._look();
  assert.deepEqual({ reads, queued: clip.away.size }, { reads: 1, queued: 0 });

  text = 'local copy after recovery';
  info = { remote: false, concealed: false, changeCount: 4 };
  await clip.away._look();
  bus.setIds(['peer']);
  const sent = [];
  bus.send = (_id, msg) => sent.push(...msg.items);
  clip.away.policy('peer', { queue: true, accept: true });
  assert.deepEqual(sent.map(item => item.text), [text]);
});

test('a refused away sample is a baseline, so the next allowed copy is queued once', async () => {
  const { clip, clipboard, bus, helper, settings } = setup();
  settings.clipboard.skipApps = ['com.excluded'];
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds([]);
  let info = { changeCount: 1, remote: false, concealed: false };
  helper.request = async () => info;
  const queued = () => [...clip.away.queues.values()].flatMap((q) => q.items.map((x) => x.text));

  clipboard.text = 'excluded note';
  clip.onLocalCopy({ changeCount: 1, front: 'com.excluded' });
  await clip.away._look();
  assert.deepEqual(queued(), [], 'the refused copy is never queued');

  info = { changeCount: 2, remote: false, concealed: false };
  clipboard.text = 'allowed one';
  clip.onLocalCopy({ changeCount: 2, front: 'com.allowed' });
  await clip.away._look();
  assert.deepEqual(queued(), ['allowed one'], 'the first allowed copy after a refused one is queued, not dropped');

  info = { changeCount: 3, remote: false, concealed: false };
  clipboard.text = 'allowed two';
  clip.onLocalCopy({ changeCount: 3, front: 'com.allowed' });
  await clip.away._look();
  assert.deepEqual(queued(), ['allowed one', 'allowed two'], 'each later allowed copy is queued once');
});

test('a refused away item stays out of the queue when the skip list changes', async () => {
  const { clip, clipboard, bus, helper, settings } = setup();
  settings.clipboard.skipApps = ['com.excluded'];
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds([]);
  const queued = () => [...clip.away.queues.values()].flatMap((q) => q.items.map((x) => x.text));

  helper.request = async () => ({ changeCount: 1, remote: false, concealed: false });
  clipboard.text = 'excluded note';
  clip.onLocalCopy({ changeCount: 1, front: 'com.excluded' });
  await clip.away._look();
  assert.deepEqual(queued(), [], 'the refused copy is never queued');

  settings.clipboard.skipApps = ['com.other'];
  await clip.away._look();
  assert.deepEqual(queued(), [], 'the same pasteboard item is not queued after the list changes');

  helper.request = async () => ({ changeCount: 2, remote: false, concealed: false });
  clipboard.text = 'allowed note';
  clip.onLocalCopy({ changeCount: 2, front: 'com.allowed' });
  await clip.away._look();
  assert.deepEqual(queued(), ['allowed note'], 'the next allowed copy is still queued once');
});

test('one failed metadata read does not queue the item that was already the baseline', async () => {
  const { clip, clipboard, bus, helper, settings } = setup();
  settings.clipboard.skipApps = ['com.excluded'];
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds([]);
  let fail = false;
  helper.request = async () => {
    if (fail) { fail = false; throw new Error('helper: clipboardInfo timed out'); }
    return { changeCount: 1, remote: false, concealed: false };
  };
  const queued = () => [...clip.away.queues.values()].flatMap((q) => q.items.map((x) => x.text));

  clipboard.text = 'copied before the device left';
  clip.onLocalCopy({ changeCount: 1, front: 'com.allowed' });
  await clip.away._look(); // baseline
  assert.equal(clip.away.seen, 'copied before the device left');

  fail = true;
  await clip.away._look(); // the metadata read fails once
  await clip.away._look();
  assert.deepEqual(queued(), [], 'a failed read marks no baseline, so the old item is not queued');
});

test('a copy the watcher refuses stays out of the queue when the skip list changes before the next look', async () => {
  const { clip, clipboard, bus, helper, settings } = setup();
  settings.clipboard.skipApps = ['com.excluded'];
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds([]);
  let info = { changeCount: 1, remote: false, concealed: false };
  helper.request = async () => info;
  const queued = () => [...clip.away.queues.values()].flatMap((q) => q.items.map((x) => x.text));

  clipboard.text = 'allowed baseline';
  clip.onLocalCopy({ changeCount: 1, front: 'com.allowed' });
  await clip.away._look();
  assert.equal(clip.away.seen, 'allowed baseline');

  info = { changeCount: 2, remote: false, concealed: false };
  clipboard.text = 'excluded note';
  clip.onLocalCopy({ changeCount: 2, front: 'com.excluded' }); // the watcher refuses it before any look
  settings.clipboard.skipApps = ['com.other'];
  clip.applySettings();
  clip.onLocalCopy({ changeCount: 2, front: 'com.allowed' }); // a repeat event for that count attributes nothing
  await clip.away._look();
  await clip.away._look();
  assert.deepEqual(queued(), [], 'the copy refused while its app was listed is not queued after the list changes');

  clip.onLocalCopy({ front: 'com.excluded' }); // a watcher event with no change count
  assert.equal(clip.away.refusedChangeCount, 2, 'an event with no change count keeps the refusal it has');

  info = { changeCount: 3, remote: false, concealed: false };
  clipboard.text = 'allowed next';
  clip.onLocalCopy({ changeCount: 3, front: 'com.allowed' });
  await clip.away._look();
  await clip.away._look();
  assert.deepEqual(queued(), ['allowed next'], 'the next new copy is queued once');
  clip.away.destroy();
});

test('an allowed copy the away look reads before the watcher reports it is still queued', async () => {
  const { clip, clipboard, bus, helper, settings } = setup();
  settings.clipboard.skipApps = ['com.excluded'];
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds([]);
  let info = { changeCount: 1, remote: false, concealed: false };
  helper.request = async () => info;
  const queued = () => [...clip.away.queues.values()].flatMap((q) => q.items.map((x) => x.text));

  clipboard.text = 'baseline';
  clip.onLocalCopy({ changeCount: 1, front: 'com.allowed' });
  await clip.away._look();

  // clipboardInfo has the new count at once; the watcher reports it 0.25 to 0.5 s later.
  info = { changeCount: 2, remote: false, concealed: false };
  clipboard.text = 'allowed copy';
  await clip.away._look();
  assert.deepEqual(queued(), [], 'not queued before the watcher attributes it');
  clip.onLocalCopy({ changeCount: 2, front: 'com.allowed' });
  await clip.away._look();
  await clip.away._look();
  assert.deepEqual(queued(), ['allowed copy'], 'queued once after an allowed app is attributed');

  // The same order with a listed app stays out, also after the list changes.
  info = { changeCount: 3, remote: false, concealed: false };
  clipboard.text = 'excluded late';
  await clip.away._look();
  clip.onLocalCopy({ changeCount: 3, front: 'com.excluded' });
  await clip.away._look();
  settings.clipboard.skipApps = ['com.other'];
  clip.applySettings();
  await clip.away._look();
  assert.deepEqual(queued(), ['allowed copy'], 'a count attributed to a listed app stays pinned');
  clip.away.destroy();
});

test('an away look that answers for an older copy does not move the refusal off the newer one', async () => {
  for (const route of ['reply', 'read']) {
    const { clip, clipboard, bus, helper, settings } = setup();
    settings.clipboard.skipApps = ['com.excluded'];
    clip.away.destroy();
    clip.away.welcome('peer');
    bus.setIds([]);
    const meta = (changeCount) => ({ changeCount, remote: false, concealed: false });
    let info = meta(1);
    helper.request = async () => info;
    const queued = () => [...clip.away.queues.values()].flatMap((q) => q.items.map((x) => x.text));
    const excludedCopy = () => {
      info = meta(2);
      clipboard.text = 'excluded note';
      clip.onLocalCopy({ changeCount: 2, front: 'com.excluded' }); // the watcher pins 2
    };

    clipboard.text = 'allowed baseline';
    clip.onLocalCopy({ changeCount: 1, front: 'com.allowed' });
    await clip.away._look();
    assert.equal(clip.away.seen, 'allowed baseline');

    if (route === 'reply') {
      // The reply for count 1 and the event for count 2 come in one stdout chunk: the event runs first.
      let release;
      helper.request = () => new Promise((resolve) => { release = () => resolve(meta(1)); });
      const look = clip.away._look();
      excludedCopy();
      release();
      await look;
      helper.request = async () => info;
    } else {
      // The copy is made while the look reads the text of count 1.
      const readText = clipboard.readText;
      clipboard.readText = () => { clipboard.readText = readText; excludedCopy(); return clipboard.text; };
      await clip.away._look();
    }
    assert.equal(clip.away.refusedChangeCount, 2, `${route}: the older count does not replace the watcher's pin`);

    settings.clipboard.skipApps = ['com.other'];
    clip.applySettings();
    await clip.away._look();
    await clip.away._look();
    assert.deepEqual(queued(), [], `${route}: the excluded copy is not queued after the list changes`);

    const readSample = clip.away.readSample;
    clip.away.readSample = async () => ({ refused: true }); // a refusal with no change count
    await clip.away._look();
    clip.away.readSample = readSample;
    assert.equal(clip.away.refusedChangeCount, 2, `${route}: a refusal with no change count keeps the pin`);

    // A newer count the look refuses before the watcher reports it still takes the pin, and its
    // first attribution to an app that is not listed still lifts it.
    info = meta(3);
    clipboard.text = 'allowed copy';
    await clip.away._look();
    assert.equal(clip.away.refusedChangeCount, 3, `${route}: a newer refused count replaces the pin`);
    clip.onLocalCopy({ changeCount: 3, front: 'com.allowed' });
    assert.equal(clip.away.refusedChangeCount, null, `${route}: an allowed attribution lifts it`);
    await clip.away._look();
    await clip.away._look();
    assert.deepEqual(queued(), ['allowed copy'], `${route}: the allowed copy is queued once`);
    clip.away.destroy();
  }
});

test('a watcher-confirmed Handoff baseline allows the first new local copy into Mesh Recent', async () => {
  const { clip, clipboard, bus, helper } = setup();
  clip.away.destroy();
  clip.away.welcome('peer');
  bus.setIds([]);
  clip.onLocalCopy({ ...localInfo, changeCount: 10, remote: true, initial: true });
  let info = { ...localInfo, changeCount: 10 };
  let remoteReads = 0;
  helper.request = async () => info;
  clipboard.readText = () => { ++remoteReads; return 'synthetic remote text'; };
  await clip.away._look();
  assert.equal(clip.away.seen, '', 'the watcher classification supplies a baseline without text');
  assert.equal(clip.away.size, 0);
  helper.running = false;
  await clip.away._look();
  helper.running = true;
  await clip.away._look();
  assert.equal(remoteReads, 0, 'the same Handoff generation is never read as local');
  info = { ...localInfo, changeCount: 11 };
  clipboard.readText = () => 'local copy after Handoff';
  await clip.away._look();
  bus.setIds(['peer']);
  const sent = [];
  bus.send = (_id, msg) => sent.push(...msg.items);
  clip.away.policy('peer', { queue: true, accept: true });
  assert.deepEqual(sent.map(item => item.text), ['local copy after Handoff']);
});

test('compact mesh snapshots respect the configured cap and never publish a skipped item', async () => {
  const { clip, helper, clipboard, texts, settings } = setup();
  Object.assign(settings.clipboard, { maxKB: 64, images: true });
  clip.images.policy({ images: true }, 'peer');
  clip.onLocalCopy({ remote: true, initial: true });
  clipboard.readImage = async () => assert.fail('an omitted picture must not be read from Electron');
  for (const [fields, concealed, skip] of [
    [{ textBytes: 70000 }, false, /over 64 KB/],
    [{ textBytes: 70000 }, true, /concealed item/],
    [{ pictureTooLarge: true }, false, /over 10 MB/],
  ]) {
    helper.request = async (cmd, args) => {
      if (cmd === 'clipboardInfo') return { changeCount: 1, remote: true, concealed };
      assert.equal(cmd, 'clipboardText');
      assert.equal(args.maxTextBytes, 64 * 1024);
      return { changeCount: 1, ...fields };
    };
    await clip.sendIfChanged('switch');
    assert.match(clip.lastSkip, skip);
  }
  assert.deepEqual(texts(), []);
  assert.deepEqual(clip.history, []);
});

test('a receive-only mesh Mac compares live and queued text only with explicit local metadata (#364)', async () => {
  for (const status of ['local', 'remote', 'missing', 'failed', 'stopped']) {
    const { clip, clipboard, helper, settings } = setup();
    settings.clipboard.send = false;
    clipboard.text = 'on the clipboard';
    let reads = 0;
    clip._readText = async () => { reads += 1; return clipboard.text; };
    helper.running = status !== 'stopped';
    helper.request = async (cmd) => {
      assert.equal(cmd, 'clipboardInfo');
      assert(helper.running);
      if (status === 'failed') throw new Error('fixture helper unavailable');
      return status === 'missing' ? {} : { remote: status === 'remote' };
    };
    await clip._onClip({ t: P.T.CLIP, text: 'incoming' }, 'peer');
    assert.equal(clipboard.text, 'incoming');
    await clip.away.applyLatest('queued', () => true);
    assert.equal(clipboard.text, 'queued');
    assert.equal(reads, status === 'local' ? 2 : 0, status);
  }
});

test('an out item names every device that took the copy', async () => {
  const { clip, clipboard, mesh, bus } = setup();
  mesh.addPeer({ id: 'pc', name: 'PC', mesh: true, send: () => true });
  bus.setIds(['peer', 'pc']);
  clipboard.text = 'to both';
  await clip.sendIfChanged('instant');
  assert.equal(clip.history[0].dir, 'out');
  assert.deepEqual(clip.history[0].to, ['Phone', 'PC']);
  assert.deepEqual(clip.view.history[0].to, ['Phone', 'PC']);
});

test('a device whose send returns false is not named, and a copy nobody took adds no row', async () => {
  const only = setup();
  only.mesh.get('peer').send = () => false;
  only.clipboard.text = 'nobody took it';
  await only.clip.sendIfChanged('instant');
  assert.deepEqual(only.clip.history, []);

  const one = setup();
  one.mesh.addPeer({ id: 'pc', name: 'PC', mesh: true, send: () => true });
  one.mesh.get('peer').send = () => false;
  one.bus.setIds(['peer', 'pc']);
  one.clipboard.text = 'one took it';
  await one.clip.sendIfChanged('instant');
  assert.deepEqual(one.clip.history[0].to, ['PC']);
});

test('a picture names only the devices whose pieces went', async () => {
  const { clip, clipboard, mesh, bus, settings } = setup();
  mesh.addPeer({ id: 'pc', name: 'PC', mesh: true, send: () => true });
  bus.setIds(['peer', 'pc']);
  settings.clipboard.images = true;
  clip.images.policy({ images: true }, 'peer');
  clipboard.readText = async () => '';
  clipboard.readImage = async () => picture();
  await clip.sendIfChanged('instant');
  assert.equal(clip.history[0].dir, 'out');
  assert.deepEqual(clip.history[0].to, ['Phone']);
});

test('an out row with no recipients says Copied here, not the selected device', () => {
  const { readFileSync } = require('node:fs');
  const { runInNewContext } = require('node:vm');
  const { join } = require('node:path');
  const UI = { el() { return {}; }, peer: () => ({ name: 'Selected' }) };
  runInNewContext(readFileSync(join(__dirname, '../ui-feed.js'), 'utf8'), {
    UI,
    I18n: { t: (k, v) => (v && v.name ? k.replace('{name}', v.name) : k) },
    document: { querySelector() { return null; } },
    window: {},
    setTimeout,
    clearTimeout,
  });
  assert.equal(UI.clipRecipientLabel({ dir: 'out' }, 'Selected'), 'Copied here');
  assert.equal(UI.clipRecipientLabel({ dir: 'out', to: [] }, 'Selected'), 'Copied here');
  assert.equal(UI.clipRecipientLabel({ dir: 'out', to: ['Phone', 'PC'] }, 'Selected'), 'To Phone, PC');
  assert.equal(UI.clipRecipientLabel({ dir: 'in', from: 'PC' }, 'Selected'), 'PC');
  assert.equal(UI.clipRecipientLabel({ dir: 'in' }, 'Selected'), 'Selected');
});

test('a mesh copy that is only RTF or HTML sends as its text', async () => {
  const { clip, clipboard, helper, texts } = setup();
  clipboard.text = '';
  helper.request = async (cmd) => cmd === 'clipboardText'
    ? { changeCount: 1, text: 'Hello rich' }
    : localInfo;
  await clip.sendIfChanged('instant');
  assert.deepEqual(texts(), ['Hello rich'], 'the helper converts the rich form to text');
});

test('a mesh copy that is only TIFF or HEIC sends as a PNG picture', async () => {
  const { clip, clipboard, helper, settings, bus } = setup();
  settings.clipboard.images = true;
  clip.images.policy({ images: true }, 'peer');
  clipboard.text = '';
  const frames = [];
  bus.send = (_id, msg) => { frames.push(msg); return true; };
  helper.request = async (cmd) => cmd === 'clipboardText'
    ? { changeCount: 1, text: '', png: pngPicture.toString('base64') }
    : localInfo;
  await clip.sendIfChanged('instant');
  assert.equal(frames.filter((m) => m.t === P.T.CLIP_IMAGE).length, 1, 'the picture header goes');
  assert.equal(frames.filter((m) => m.t === P.T.CLIP).length, 0, 'no text message');
});

test('a picture is taken only from the device’s live socket', () => {
  const { clip, bus, session, settings } = setup();
  settings.clipboard.images = true;
  const got = [];
  clip.images.header = (m, from) => got.push(`header ${m.id} ${from}`);
  clip.images.part = (m, from) => got.push(`part ${m.id} ${from}`);
  const live = session.ctx.ws;
  bus.deliver(P.T.CLIP_IMAGE, { t: P.T.CLIP_IMAGE, id: 'a' }, 'peer', session.ctx, live);
  bus.deliver(P.T.CLIP_IMAGE_PART, { t: P.T.CLIP_IMAGE_PART, id: 'a', i: 0 }, 'peer', session.ctx, live);
  assert.deepEqual(got, ['header a peer', 'part a peer'], 'the live outbound socket reaches the picture');

  got.length = 0;
  bus.deliver(P.T.CLIP_IMAGE, { t: P.T.CLIP_IMAGE, id: 'b' }, 'peer', session.ctx, {});
  bus.deliver(P.T.CLIP_IMAGE_PART, { t: P.T.CLIP_IMAGE_PART, id: 'b', i: 0 }, 'peer', session.ctx, {});
  assert.deepEqual(got, [], 'a replaced socket carries no picture');

  bus.deliver(P.T.CLIP_IMAGE, { t: P.T.CLIP_IMAGE, id: 'c' }, 'peer');
  assert.deepEqual(got, ['header c peer'], 'a local injection with no arrival socket still works');

  got.length = 0;
  settings.clipboard.receive = false;
  bus.deliver(P.T.CLIP_IMAGE, { t: P.T.CLIP_IMAGE, id: 'd' }, 'peer', session.ctx, live);
  assert.deepEqual(got, [], 'a device whose clipboard Receive is off takes no picture');
});
