// The Mac's one-to-one clipboard when the copy has no plain text and no PNG: only RTF or HTML,
// or only TIFF or HEIC. Electron's clipboard read has neither form, so the helper's conversion
// (pasteboardPlainText, TDClipboardImagePNG) is what makes the copy send. The wire messages stay
// `clip {text}` and `clip.image` (PNG), so an older app on the other side is unchanged, and what
// came over is not echoed back.
// Run: node shared/test/mac-clipboard-formats.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const Module = require('module');
const P = require('../protocol.js');

// A PNG header (2 × 2) so the picture-size check reads it before any decode.
const pngHead = (w = 2, h = 2) => {
  const b = Buffer.alloc(32, 0);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
};
const picture = {
  isEmpty: () => false, getSize: () => ({ width: 4, height: 4 }),
  resize() { return this; }, toBitmap: () => Buffer.alloc(64, 8), toPNG: () => pngHead(), toDataURL: () => '',
};
let text = '';
const tiffItem = {
  types: ['image/tiff'],
  getType: async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }),
};
const clipboard = {
  readText: () => text,
  writeText: async (value) => { text = value; },
  // Electron 44 on the Mac has no readImage: read() lists the pasteboard's types instead.
  read: async () => [tiffItem],
  writeImage: async () => { text = ''; },
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { clipboard, nativeImage: { createFromBuffer: () => picture, createEmpty: () => ({ isEmpty: () => true }) } };
  return load.call(this, id, ...args);
};
const { Clipboard } = require('../../mac/clipboard');
test.after(() => { Module._load = load; });
const localInfo = { changeCount: 1, remote: false, concealed: false };

function setup(formats) {
  text = '';
  const sent = [];
  const server = Object.assign(new EventEmitter(), {
    current: { name: 'peer', deviceId: 'peer', authed: true, ws: { readyState: 1 } },
    outbound: (ctx) => ctx.ws,
    sendToClient: (m) => sent.push(m),
  });
  server.send = (ctx, m) => ctx === server.current && server.sendToClient(m);
  const helper = Object.assign(new EventEmitter(), {
    running: true,
    send() {},
    request: async (cmd) => {
      if (cmd === 'clipboardInfo') return localInfo;
      if (cmd === 'clipboardText') return { changeCount: localInfo.changeCount, ...formats };
      return {};
    },
  });
  const settings = { clipboard: { enabled: true, send: true, receive: true, maxKB: 1024, historySize: 10, images: true, mode: 'instant' }, files: {} };
  const c = new Clipboard(server, helper, () => settings);
  c.images.policy({ images: true });
  return {
    c,
    copies: () => sent.filter((m) => m.t === P.T.CLIP).map((m) => m.text),
    pictures: () => sent.filter((m) => m.t === P.T.CLIP_IMAGE),
  };
}

test('a copy that is only RTF or HTML sends as its text, and does not echo back', async () => {
  const { c, copies } = setup({ text: 'Hello rich' });
  await c.sendIfChanged('instant');
  assert.deepEqual(copies(), ['Hello rich'], 'rich-only text is sent as plain text');
  await c._onClip({ text: 'Hello rich' }); // it comes back from the other device
  await c.sendIfChanged('instant');
  assert.deepEqual(copies(), ['Hello rich'], 'the round-tripped copy is not sent again');
});

test('a copy that is only TIFF or HEIC sends as a PNG picture', async () => {
  const { c, copies, pictures } = setup({ text: '', png: pngHead(4, 4).toString('base64') });
  await c.sendIfChanged('instant');
  assert.deepEqual(copies(), [], 'no text message');
  assert.equal(pictures().length, 1, 'the picture header goes');
  assert.equal(pictures()[0].w, 4);
});

test('a helper reply with neither text nor png keeps the old behaviour', async () => {
  const { c, copies, pictures } = setup({});
  await c.sendIfChanged('instant');
  assert.deepEqual(copies(), [], 'no text is made up');
  assert.deepEqual(pictures(), [], 'the TIFF-only read is the same as before');
});
