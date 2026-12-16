'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const Module = require('module');
const P = require('../protocol');
let text = '', read = async () => text;
const writeText = async value => { text = value; };
// A PNG header (2 × 2) so the picture-size check reads it before any decode.
const pngHead = (w = 2, h = 2) => {
  const b = Buffer.alloc(32, 0);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
};
const pngPicture = pngHead();
const picture = {
  isEmpty: () => false, getSize: () => ({ width: 4, height: 4 }),
  resize() { return this; }, toBitmap: () => Buffer.alloc(64, 8), toPNG: () => pngPicture, toDataURL: () => '',
};
const clipboard = {
  readText: () => read(),
  writeText,
  readImage: async () => picture,
  writeImage: async () => { text = ''; },
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { clipboard, nativeImage: { createFromBuffer: () => picture, createEmpty: () => ({ isEmpty: () => true }) } };
  return load.call(this, id, ...args);
};
const { Clipboard } = require('../../mac/clipboard');
test.after(() => { Module._load = load; });
const tick = () => new Promise(resolve => setImmediate(resolve));
const localInfo = { changeCount: 1, remote: false, concealed: false };
const helperReply = async cmd => cmd === 'clipboardInfo' ? localInfo : {};

function setup() {
  text = '';
  read = async () => text;
  clipboard.writeText = writeText;
  const sent = [], server = Object.assign(new EventEmitter(), {
    current: { name: 'peer', deviceId: 'peer', authed: true, ws: { readyState: 1 } },
    outbound: (ctx) => ctx.ws,
    sendToClient: (m) => sent.push(m),
  });
  server.send = (ctx, m) => ctx === server.current && server.sendToClient(m);
  const helper = Object.assign(new EventEmitter(), { running: true, request: helperReply, send() {} });
  const settings = { clipboard: { enabled: true, send: true, receive: true, maxKB: 1024, historySize: 10, images: true, mode: 'instant' }, files: {} };
  const c = new Clipboard(server, helper, () => settings);
  const copies = () => sent.filter(m => m.t === P.T.CLIP).map(m => m.text);
  const pictures = () => sent.filter(m => m.t === P.T.CLIP_IMAGE);
  return { c, server, helper, settings, sent, copies, pictures };
}

test('repeat, reconnect and stale read after incoming text', async () => {
  const { c, server, helper, copies } = setup();
  text = 'A'; await c.sendIfChanged('request');
  await c._onClip({ text: 'B' }); await c.sendIfChanged('request');
  server.emit('client', server.current); await c.sendIfChanged('request');
  text = 'A'; await c.sendIfChanged('request');
  assert.deepEqual(copies(), ['A', 'A'], 'repeat after remote copy; no echo after reconnect');

  let release, entered;
  const atHelper = new Promise(resolve => { entered = resolve; });
  helper.request = cmd => cmd === 'fileSource' ? new Promise(resolve => { release = resolve; entered(); }) : helperReply(cmd);
  text = 'old'; const pending = c.sendIfChanged('request'); await atHelper;
  await c._onClip({ text: 'new' }); release({}); await pending;
  assert.deepEqual(copies(), ['A', 'A'], 'stale read does not overwrite incoming copy');
  assert.equal(text, 'new');

  let finishRead, readStarted;
  const atRead = new Promise(resolve => { readStarted = resolve; });
  read = () => new Promise(resolve => { finishRead = resolve; readStarted(); });
  const incoming = c._onClip({ text: 'newer' }); await atRead;
  c.applySettings(); finishRead('new'); await incoming;
  assert.equal(text, 'newer', 'settings refresh does not cancel receive');
  assert.equal(c.lastReceived, 'newer');
});

test('pending text does not echo after a picture replaces it', async () => {
  const { c, helper, copies } = setup();
  text = 'old';
  await c.sendIfChanged('request');
  let release;
  helper.request = cmd => cmd === 'fileSource' ? new Promise(resolve => { release = resolve; }) : helperReply(cmd);
  const pending = c.sendIfChanged('request');
  await tick();

  const png = pngHead(4, 4);
  c.images.header({ t: P.T.CLIP_IMAGE, id: 'pic', w: 4, h: 4, png: png.toString('base64') });
  await tick();
  assert.equal(c.lastSent, null);
  release({});
  await pending;
  assert.deepEqual(copies(), ['old']);
});

test('Direct checks the sampled generation after PNG encoding and before its first frame', async () => {
  const { c, helper, sent } = setup();
  c.images.policy({ images: true });
  let info = localInfo;
  helper.request = async (cmd) => cmd === 'clipboardInfo' ? info : {};
  const encode = picture.toPNG;
  try {
    picture.toPNG = () => {
      info = { ...localInfo, changeCount: 2, remote: true };
      return encode();
    };
    await c.sendIfChanged('switch');
  } finally {
    picture.toPNG = encode;
  }
  assert.deepEqual(sent, []);
  assert.deepEqual(c.history, []);
  info = { ...localInfo, changeCount: 3 };
  await c.sendIfChanged('switch');
  assert.deepEqual(sent.map((m) => m.t), [P.T.CLIP_IMAGE, P.T.CLIP_IMAGE_PART]);
  assert.equal(c.history.length, 1);
});

test('Direct retains a private watcher classification for the sampled text or picture', async () => {
  for (const kind of ['text', 'picture']) {
    const { c, helper, settings, sent, copies } = setup();
    settings.clipboard.skipConcealed = true;
    c.images.policy({ images: true });
    let info = localInfo;
    helper.request = async cmd => cmd === 'clipboardInfo' ? info : {};
    const watchPrivate = () => helper.emit('event', 'clipboard', { ...info, initial: true, concealed: true });
    if (kind === 'picture') watchPrivate();
    read = async () => {
      if (kind === 'text') watchPrivate(); // The watcher can report the sampled item during the data read.
      return kind === 'text' ? 'synthetic private' : '';
    };
    await c.sendIfChanged('instant');
    assert.deepEqual(sent, [], `no ${kind} may be sent after its watcher classified it as private`);
    assert.deepEqual(c.history, []);
    info = { ...localInfo, changeCount: 2 };
    helper.emit('event', 'clipboard', { ...info, initial: true });
    read = async () => 'new public text';
    await c.sendIfChanged('instant');
    assert.deepEqual(copies(), ['new public text']);
  }
});

test('one watcher event during a receive still sends the local copy', async () => {
  for (const outcome of ['written', 'unchanged', 'failed']) {
    const { c, helper, copies } = setup();
    text = 'old';
    await c.sendIfChanged('request');
    let release;
    if (outcome === 'written') {
      clipboard.writeText = value => {
        text = value;
        return new Promise(resolve => { release = resolve; });
      };
    } else if (outcome === 'failed') {
      clipboard.writeText = () => new Promise((_, reject) => { release = reject; });
    } else {
      read = () => new Promise(resolve => { release = resolve; });
    }
    const incoming = c._onClip({ text: outcome === 'unchanged' ? 'old' : 'remote' });
    await tick();
    text = 'user-copy';
    helper.emit('event', 'clipboard', {});
    read = async () => text;
    if (outcome === 'failed') {
      release(new Error('write failed'));
      await assert.rejects(incoming, /write failed/);
    } else {
      release('old');
      await incoming;
    }
    await tick();
    assert.deepEqual(copies(), ['old', 'user-copy'], outcome);
    assert.equal(c.receiving, 0);
  }
});

test('a request just before or during a receive does not lose a copy being read', async () => {
  for (const when of ['before', 'during']) {
    const { c, helper, copies } = setup();
    const waiting = [];
    helper.request = cmd => cmd === 'fileSource' ? new Promise(resolve => waiting.push(resolve)) : helperReply(cmd);
    text = 'important';
    const pending = c.sendIfChanged('instant');
    await tick();
    const early = when === 'before' ? c.sendIfChanged('request') : null;
    await tick();
    let fail;
    read = () => new Promise((_, reject) => { fail = reject; });
    const incoming = c._onClip({ text: 'remote' });
    await tick();
    if (when === 'during') await c.sendIfChanged('request');
    for (const resolve of waiting.splice(0)) resolve({});
    await Promise.all([pending, early]);
    read = async () => text;
    fail(new Error('read failed')); // the receive ends with nothing written
    await assert.rejects(incoming, /read failed/);
    await tick();
    for (const resolve of waiting.splice(0)) resolve({});
    await tick();
    assert.deepEqual(copies(), ['important'], when);
  }
});

test('a switch during a receive sends the clipboard once the receive is over', async () => {
  const { c, settings, copies } = setup();
  settings.clipboard.mode = 'switch';
  text = 'mine';
  let fail;
  read = () => new Promise((_, reject) => { fail = reject; });
  const incoming = c._onClip({ text: 'remote' });
  await tick();
  await c.sendIfChanged('switch');
  assert.deepEqual(copies(), []);
  read = async () => text;
  fail(new Error('read failed'));
  await assert.rejects(incoming, /read failed/);
  await tick();
  assert.deepEqual(copies(), ['mine']);
});

test('a copy held back during a receive is not sent once the mode is no longer instant', async () => {
  const { c, helper, settings, copies } = setup();
  let fail;
  read = () => new Promise((_, reject) => { fail = reject; });
  const incoming = c._onClip({ text: 'remote' });
  await tick();
  text = 'user-copy';
  helper.emit('event', 'clipboard', {});
  settings.clipboard.mode = 'switch';
  read = async () => text;
  fail(new Error('read failed'));
  await assert.rejects(incoming, /read failed/);
  await tick();
  assert.deepEqual(copies(), []);
  assert.equal(c.pending, null);
});

test('a phone echo does not overwrite a local copy waiting on the helper', async () => {
  const { c, helper, copies } = setup();
  text = 'A';
  await c.sendIfChanged('request');
  let release;
  helper.request = cmd => cmd === 'fileSource' ? new Promise(resolve => { release = resolve; }) : helperReply(cmd);
  text = 'B';
  const outgoing = c.sendIfChanged('request');
  await tick();
  await c._onClip({ text: 'A' });
  release({});
  await outgoing;
  assert.deepEqual(copies(), ['A', 'B']);
  assert.equal(text, 'B');
  assert.notEqual(c.lastReceived, 'A');
  assert.equal(c.receiving, 0);
  assert.equal(c.readsInFlight, 0);
});

test('an idle phone echo records the receive without writing', async () => {
  const { c } = setup();
  text = 'A';
  await c.sendIfChanged('request');
  clipboard.writeText = () => assert.fail('unchanged clipboard was written');
  await c._onClip({ text: 'A' });
  assert.equal(c.lastReceived, 'A');
});

test('a phone echo does not cancel a receive holding back a local read', async () => {
  const { c } = setup();
  text = 'A';
  await c.sendIfChanged('request');
  let release;
  read = () => new Promise(resolve => { release = resolve; });
  const incoming = c._onClip({ text: 'remote' });
  await c.sendIfChanged('request');
  assert.equal(c.pending?.why, 'request');
  read = async () => text;
  await c._onClip({ text: 'A' });
  release('A');
  await incoming;
  await tick();
  assert.equal(text, 'remote');
  assert.equal(c.lastReceived, 'remote');
  assert.equal(c.receiving, 0);
});

test('outgoing reads release their count after an early return or rejection', async () => {
  const { c } = setup();
  text = 'A';
  await c.sendIfChanged('request');
  await c.sendIfChanged('request');
  assert.equal(c.readsInFlight, 0, 'unchanged text');
  read = async () => { throw new Error('read failed'); };
  await assert.rejects(c.sendIfChanged('request'), /read failed/);
  assert.equal(c.readsInFlight, 0, 'failed read');
});

// Queued and live pastes share the same receive fence.
function queueSetup() {
  const s = setup();
  const ws = { readyState: 1 };
  const ctx = { name: 'peer', deviceId: 'peer', authed: true, ws, released: false };
  s.settings.clipboard.queue = true;
  s.settings.clipboard.queueLatest = true;
  s.server.current = ctx;
  s.c.paired = () => 'pair';
  const paste = () => s.c._onQueue({ t: P.T.CLIP_QUEUE, items: [{ text: 'queued', at: 1 }] }, ctx, ws);
  return { ...s, ws, paste };
}

test('a queued paste fences an older outgoing read', async () => {
  const { c, helper, copies, paste } = queueSetup();
  text = 'old';
  let release;
  helper.request = cmd => cmd === 'fileSource' ? new Promise(resolve => { release = resolve; }) : helperReply(cmd);
  const outgoing = c.sendIfChanged('request');
  await tick();
  await paste();
  release({});
  await outgoing;
  helper.request = helperReply;
  await c.sendIfChanged('request');
  assert.equal(text, 'queued');
  assert.deepEqual(copies(), [], 'neither the older text nor the pasted one is sent');
  assert.equal(c.receiving, 0);
});

test('a copy made during a queued paste is still sent', async () => {
  const { c, helper, copies, paste } = queueSetup();
  let release;
  clipboard.writeText = value => {
    text = value;
    return new Promise(resolve => { release = resolve; });
  };
  const pasting = paste();
  await tick();
  assert.equal(c.receiving, 1);
  text = 'user-copy';
  helper.emit('event', 'clipboard', {});
  release();
  await pasting;
  await tick();
  assert.deepEqual(copies(), ['user-copy']);
  assert.equal(c.receiving, 0);
});

test('a queued paste whose socket closed during the read leaves the clipboard alone', async () => {
  const { c, ws, paste } = queueSetup();
  let release;
  read = () => new Promise(resolve => { release = resolve; });
  const pasting = paste();
  await tick();
  text = 'mine';
  ws.readyState = 3;
  release('');
  await pasting;
  assert.equal(text, 'mine');
  assert.equal(c.lastReceived, null);
  assert.equal(c.receiving, 0);
});

test('a live clip that overtakes a queued paste wins', async () => {
  const { c, copies, paste } = queueSetup();
  let release;
  read = () => new Promise(resolve => { release = resolve; });
  const pasting = paste();
  await tick();
  read = async () => text;
  await c._onClip({ text: 'live' });
  release('');
  await pasting;
  assert.equal(text, 'live');
  assert.equal(c.lastReceived, 'live');
  assert.deepEqual(copies(), []);
  assert.equal(c.receiving, 0);
});

test('a queued paste that overtakes a live clip wins', async () => {
  const { c, paste } = queueSetup();
  let release;
  read = () => new Promise(resolve => { release = resolve; });
  const incoming = c._onClip({ text: 'live' });
  await tick();
  read = async () => text;
  await paste();
  release('');
  await incoming;
  assert.equal(text, 'queued');
  assert.equal(c.lastReceived, 'queued');
});

test('a live picture that overtakes a queued paste wins', async () => {
  const { c, paste } = queueSetup();
  text = 'before';
  let release;
  read = () => new Promise(resolve => { release = resolve; });
  const pending = paste();
  await tick();
  const png = pngHead(4, 4);
  c.images.header({ t: P.T.CLIP_IMAGE, id: 'pic', w: 4, h: 4, png: png.toString('base64') });
  await tick();
  release('before');
  await pending;
  assert.equal(text, '', 'the picture remains on the clipboard');
});
test('a Universal Clipboard copy is read by the helper on a switch, and a slow read is given up (#364)', async () => {
  const { c, helper, copies } = setup();
  read = async () => { throw new Error('read in the main process'); };
  const asked = [];
  helper.request = async (cmd) => {
    asked.push(cmd);
    return cmd === 'clipboardText' ? { changeCount: 1, text: 'from the iPhone', files: [] } : { changeCount: 1, remote: true };
  };
  c.remote = true;
  await c.sendIfChanged('switch');
  assert.deepEqual(copies(), ['from the iPhone']);
  assert.deepEqual(asked, ['clipboardText', 'clipboardInfo'], 'read through the helper only');

  helper.request = (cmd, args, timeoutMs) => new Promise((resolve, reject) => setTimeout(() => reject(new Error('timed out')), Math.min(timeoutMs, 20)));
  await c.sendIfChanged('switch');
  assert.deepEqual(copies(), ['from the iPhone'], 'nothing sent when the read takes too long');
  assert.match(c.lastSkip, /took too long/);
});

test('a receive-only Mac compares live and queued text only with explicit local metadata (#364)', async () => {
  for (const status of ['local', 'remote', 'missing', 'failed']) {
    const { c, helper, settings, paste } = queueSetup();
    settings.clipboard.send = false;
    text = 'on the clipboard';
    let reads = 0;
    read = async () => { reads++; return text; };
    helper.request = async (cmd) => {
      assert.equal(cmd, 'clipboardInfo');
      if (status === 'failed') throw new Error('fixture helper unavailable');
      return status === 'missing' ? {} : { remote: status === 'remote' };
    };
    await c._onClip({ text: 'incoming' });
    assert.equal(text, 'incoming');
    await paste();
    assert.equal(text, 'queued');
    assert.equal(reads, status === 'local' ? 2 : 0, status);
  }
});

test('a pending direct live paste only writes while its source and Receive are current', async () => {
  const { c, server, helper, settings } = setup();
  const ctx = server.current;
  settings.clipboard.send = false;
  for (const change of ['settings refresh', 'Receive off', 'Receive regranted', 'socket replaced', 'bridge socket closed']) {
    text = 'local';
    settings.clipboard.receive = true;
    const ws = ctx.ws = { readyState: 1 };
    let finish;
    helper.request = () => new Promise(resolve => { finish = resolve; });
    const incoming = c._onClip({ text: 'sample' }, ctx, change === 'bridge socket closed' ? null : ws);
    if (change === 'Receive off') settings.clipboard.receive = false;
    if (change === 'settings refresh') c.applySettings();
    if (change === 'Receive regranted') {
      settings.clipboard.receive = false; c.applySettings();
      settings.clipboard.receive = true; c.applySettings();
    }
    if (change === 'socket replaced') ctx.ws = { readyState: 1 };
    if (change === 'bridge socket closed') ws.readyState = 3;
    finish({ remote: true });
    await incoming;
    assert.equal(text, change === 'settings refresh' ? 'sample' : 'local', change);
  }
});

test('local and Universal Clipboard pictures use the same direct transfer and duplicate checks', async () => {
  const local = setup();
  local.c.images.policy({ images: true });
  await local.c.sendIfChanged('switch');
  assert.equal(local.pictures().length, 1);

  const { c, helper, pictures } = setup();
  c.remote = true;
  c.images.policy({ images: true });
  read = async () => assert.fail('read text in the main process');
  c.images._read = async () => assert.fail('read a Universal Clipboard picture in the main process');
  helper.request = async (cmd, args) => {
    if (cmd === 'clipboardInfo') return { changeCount: 2, remote: true };
    assert.equal(cmd, 'clipboardText');
    assert.equal(args.picture, true);
    assert.equal(args.checkFiles, true);
    assert(BigInt(args.deadlineNs) > process.hrtime.bigint());
    assert.equal(args.maxTextBytes, P.CLIP_MAX_BYTES);
    return { changeCount: 2, text: '', files: [], png: pngPicture.toString('base64') };
  };
  await c.sendIfChanged('switch');
  await c.sendIfChanged('switch');
  assert.deepEqual(pictures().map(({ w, h, bytes }) => ({ w, h, bytes })),
    local.pictures().map(({ w, h, bytes }) => ({ w, h, bytes })));
});

test('a watcher replacement stops a Direct local read before fetching file or picture data', async () => {
  const { c, helper, settings, sent } = setup();
  settings.clipboard.mode = 'switch';
  c.images.policy({ images: true });
  const calls = [];
  helper.request = async cmd => { calls.push(cmd); return helperReply(cmd); };
  let finish;
  read = () => new Promise(resolve => { finish = resolve; });
  const outgoing = c.sendIfChanged('switch');
  await tick();
  helper.emit('event', 'clipboard', { remote: true, changeCount: 2 });
  finish('');
  await outgoing;
  assert.deepEqual({ calls, sent }, { calls: ['clipboardInfo'], sent: [] });
});

test('a replaced Universal Clipboard picture does not reach the direct transfer', async () => {
  const { c, helper, pictures } = setup();
  c.remote = true;
  c.images.policy({ images: true });
  helper.request = async (cmd) => cmd === 'clipboardInfo' ? { changeCount: 3, remote: true } :
    { changeCount: 2, text: '', files: [], png: pngPicture.toString('base64') };
  await c.sendIfChanged('switch');
  assert.deepEqual(pictures(), []);
});

test('a picture waits for socket capacity across its own watcher event and stops on a replacement', async () => {
  for (const replacement of [false, true]) {
    const { c, server, helper, settings, sent } = setup();
    settings.clipboard.mode = 'switch';
    c.images.policy({ images: true });
    let info = { ...localInfo, changeCount: 11 };
    helper.request = async cmd => cmd === 'clipboardInfo' ? info : {};
    helper.emit('event', 'clipboard', { ...localInfo, changeCount: 10 });
    const ws = server.current.ws;
    ws.bufferedAmount = 600 * 1024;
    const pending = c.sendIfChanged('switch');
    try {
      await tick();
      assert.deepEqual(sent.map(m => m.t), [P.T.CLIP_IMAGE]);
      helper.emit('event', 'clipboard', info);
      // The next watcher event has yet to arrive when the part can go out.
      if (replacement) info = { ...info, changeCount: 12, remote: true };
    } finally {
      ws.bufferedAmount = 0;
      await pending;
    }
    assert.deepEqual(sent.map(m => m.t), replacement ? [P.T.CLIP_IMAGE] : [P.T.CLIP_IMAGE, P.T.CLIP_IMAGE_PART]);
  }
});

test('direct compact snapshot skips preserve the file, size and concealment rules', async () => {
  const { c, helper, settings, sent } = setup();
  Object.assign(settings.clipboard, { maxKB: 16, skipConcealed: true });
  c.remote = true;
  c.images.policy({ images: true });
  read = async () => assert.fail('an omitted payload must not trigger another clipboard read');
  for (const [fields, concealed, skip] of [
    [{ textBytes: 17000 }, false, /over 16 KB/],
    [{ textBytes: 17000 }, true, /concealed item/],
    [{ hasFiles: true, textBytes: 17000 }, false, /files aren’t sent/],
    [{ pictureTooLarge: true }, true, /picture marked private/],
    [{ pictureTooLarge: true }, false, /over 10 MB/],
  ]) {
    helper.request = async (cmd, args) => {
      if (cmd === 'clipboardInfo') return { changeCount: 1, remote: true, concealed };
      assert.equal(cmd, 'clipboardText');
      assert.equal(args.maxTextBytes, 16 * 1024);
      return { changeCount: 1, ...fields };
    };
    await c.sendIfChanged('switch');
    assert.match(c.lastSkip, skip);
  }
  assert.deepEqual(sent, []);
  assert.deepEqual(c.history, []);
});

test('a direct read and picture transfer stay on the socket that started them', async (t) => {
  for (const heldCommand of ['clipboardText', 'clipboardInfo']) {
    await t.test(`socket changes during ${heldCommand}`, async () => {
      const { c, server, helper, copies } = setup();
      c.remote = true;
      let finish;
      helper.request = async (cmd) => {
        if (cmd === heldCommand) await new Promise(resolve => { finish = resolve; });
        return { changeCount: 1, text: 'remote snapshot' };
      };
      const outgoing = c.sendIfChanged('switch');
      await tick();
      const first = server.current.ws;
      server.current.ws = { readyState: 1 };
      server.emit('transport', server.current);
      server.current.ws = first;
      server.emit('transport', server.current);
      finish();
      await outgoing;
      assert.deepEqual(copies(), []);
    });
  }

  await t.test('socket changes and falls back while a picture part waits for backpressure', async () => {
    const { c, server, sent } = setup();
    c.images.policy({ images: true });
    const first = server.current.ws;
    first.bufferedAmount = 600 * 1024;
    const outgoing = c.sendIfChanged('switch');
    await tick();
    assert.deepEqual(sent.map(m => m.t), [P.T.CLIP_IMAGE]);
    server.current.ws = { readyState: 1 };
    server.emit('transport', server.current);
    server.current.ws = first;
    server.emit('transport', server.current);
    const retry = c.sendIfChanged('request');
    let duplicate;
    try {
      await tick();
      assert.deepEqual(sent.map(m => m.t), [P.T.CLIP_IMAGE, P.T.CLIP_IMAGE],
        'the fallback request reserves the image immediately');
      await outgoing;
      duplicate = c.sendIfChanged('request');
      await tick();
      assert.deepEqual(sent.map(m => m.t), [P.T.CLIP_IMAGE, P.T.CLIP_IMAGE],
        'the old send cannot release the new reservation');
    } finally {
      first.bufferedAmount = 0;
      await Promise.all([outgoing, retry, duplicate]);
    }
    await c.sendIfChanged('request');
    assert.deepEqual(sent.map(m => m.t), [P.T.CLIP_IMAGE, P.T.CLIP_IMAGE, P.T.CLIP_IMAGE_PART]);
    assert.equal(sent[2].id, sent[1].id, 'only the fallback transfer delivers a part');
  });
});

test('an older picture write that finishes last does not take the clipboard back from newer text', async () => {
  const { c } = setup();
  c.images.policy({ images: true });
  let finishPicture;
  clipboard.writeImage = () => new Promise((resolve) => { finishPicture = () => { text = ''; resolve(); }; });
  clipboard.writeText = async (value) => { text = String(value); };
  text = 'before';
  const png = pngHead(4, 4);
  c.images.header({ t: P.T.CLIP_IMAGE, id: 'pic', w: 4, h: 4, png: png.toString('base64') });
  await tick();
  assert.equal(typeof finishPicture, 'function', 'the picture write is in flight');
  const incoming = c._onClip({ text: 'after-pic' });
  await tick();
  finishPicture();
  await incoming;
  await tick();
  assert.equal(text, 'after-pic', 'the older picture does not overwrite the newer text');
  assert.equal(c.lastReceived, 'after-pic');
});

test('a clip waiting behind a picture write is not written after receiving was switched off', async () => {
  const { c } = setup();
  c.images.policy({ images: true });
  let finishPicture;
  const wrote = [];
  clipboard.writeImage = () => new Promise((resolve) => { finishPicture = resolve; });
  clipboard.writeText = async (value) => { wrote.push(value); };
  text = 'before';
  c.images.header({ t: P.T.CLIP_IMAGE, id: 'pic', w: 4, h: 4, png: pngHead(4, 4).toString('base64') });
  await tick();
  const incoming = c._onClip({ text: 'too late' });
  await tick();
  c.cfg.receive = false;
  finishPicture();
  await incoming;
  assert.deepEqual(wrote, []);
  assert.notEqual(c.lastReceived, 'too late', 'and it does not count as received');
});

test('an empty clip changes nothing', async () => {
  const { c } = setup();
  text = 'keep me';
  await c._onClip({ text: '' });
  assert.equal(text, 'keep me', 'the clipboard is not cleared');
  assert.deepEqual(c.history, [], 'and no empty row is listed');
});
