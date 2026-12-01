// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phonephoto.js: Take a photo asks the phone's camera, the first picture that arrives is
// copied and the camera closed. Scan document asks for a PDF, ignores pictures, and does not copy
// the PDF. Files before or after, the wrong kind, or after the wait, are left alone. Back on the
// phone ends the wait. No phone, nothing asked, and a refused click does not clear a wait already open.
// Run with: node shared/test/phonephoto.js
'use strict';

const assert = require('assert');
const { PhonePhoto, captureTarget, WAIT_MS } = require('../phonephoto.js');

(async () => {
  let on = true;
  let now = 1e12;
  const sent = [];
  const copied = [];
  const pops = [];
  const popVars = [];
  const android = { id: 'android', conn: {}, os: 'android' };
  const receipt = { from: android.id, conn: android.conn, ok: true, files: 1 };
  const pp = new PhonePhoto({
    send: (owner, m) => { assert.equal(owner, android); sent.push(m); },
    target: () => on ? android : null, live: () => on,
    popup: (k, vars) => { pops.push(k); popVars.push(vars || null); },
    copy: async (f) => { copied.push(f); }, now: () => now,
  });

  assert.deepStrictEqual(pp.view(), { waiting: false, mode: '' });
  assert.strictEqual(pp.arrived(['/d/IMG_1.jpg'], receipt), false); // not asked: a normal file
  assert.ok(pp.take());
  assert.deepStrictEqual(sent.pop(), { t: 'cam.capture', on: true, once: true });
  assert.strictEqual(pp.view().mode, 'photo');
  assert.strictEqual(pp.arrived(['/d/notes.pdf'], receipt), false); // a PDF is not the photo
  assert.strictEqual(copied.length, 0);
  assert.strictEqual(pp.arrived(['/d/IMG_2.JPG'], receipt), true);
  assert.deepStrictEqual(sent.pop(), { t: 'cam.capture', on: false });
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(copied, ['/d/IMG_2.JPG']);
  assert.ok(pops.includes('Photo copied, ready to paste'));
  assert.strictEqual(pp.view().mode, '');
  assert.strictEqual(pp.arrived(['/d/IMG_3.jpg'], receipt), false); // one photo

  pp.take();
  pp.ended({ deviceId: android.id }, android.conn); // Back on the phone
  assert.strictEqual(pp.view().mode, '');
  assert.strictEqual(pp.arrived(['/d/IMG_4.jpg'], receipt), false);

  pp.take();
  now += WAIT_MS + 1;
  assert.strictEqual(pp.waiting, false);
  assert.strictEqual(pp.view().mode, '');
  assert.strictEqual(pp.arrived(['/d/IMG_5.jpg'], receipt), false);

  on = false;
  sent.length = 0;
  assert.strictEqual(pp.take(), false);
  assert.strictEqual(sent.length, 0);
  assert.ok(pops.includes('Connect your phone'));

  // Scan: mode is sent, a picture is ignored, the PDF is kept (not copied), the camera is closed.
  on = true;
  now = 2e12;
  sent.length = 0;
  copied.length = 0;
  assert.ok(pp.scan());
  assert.deepStrictEqual(sent, [{ t: 'cam.capture', on: true, mode: 'scan' }]);
  assert.strictEqual(pp.view().mode, 'scan');
  assert.strictEqual(pp.arrived(['/d/IMG_6.jpg', '/d/notes.txt'], receipt), false);
  assert.deepStrictEqual(copied, []);
  assert.strictEqual(sent.length, 1); // still waiting: the picture was not the scan
  assert.strictEqual(pp.arrived(['/d/scans/TwinDesk_Scan.pdf'], receipt), true);
  assert.deepStrictEqual(sent[sent.length - 1], { t: 'cam.capture', on: false });
  assert.strictEqual(pops[pops.length - 1], 'Document scan saved: {name}');
  assert.deepStrictEqual(popVars[popVars.length - 1], { name: 'TwinDesk_Scan.pdf' });
  assert.deepStrictEqual(copied, []);
  assert.deepStrictEqual(pp.view(), { waiting: false, mode: '' });
  assert.strictEqual(pp.arrived(['/d/scans/another.pdf'], receipt), false);

  // Photo again, after a scan: a PDF is still not the photo, and the picture is still copied.
  sent.length = 0;
  assert.ok(pp.take());
  assert.deepStrictEqual(sent, [{ t: 'cam.capture', on: true, once: true }]);
  assert.strictEqual(pp.arrived(['/d/after.pdf'], receipt), false);
  assert.strictEqual(pp.arrived(['/d/IMG_7.png'], receipt), true);
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(copied, ['/d/IMG_7.png']);

  // Switching while waiting closes the camera that was open, then opens the other one.
  sent.length = 0;
  assert.ok(pp.take());
  assert.ok(pp.scan());
  assert.deepStrictEqual(sent, [
    { t: 'cam.capture', on: true, once: true },
    { t: 'cam.capture', on: false },
    { t: 'cam.capture', on: true, mode: 'scan' },
  ]);
  assert.strictEqual(pp.view().mode, 'scan');
  sent.length = 0;
  assert.ok(pp.take());
  assert.deepStrictEqual(sent, [
    { t: 'cam.capture', on: false },
    { t: 'cam.capture', on: true, once: true },
  ]);
  pp.ended({ deviceId: android.id }, android.conn);

  // The wait ends on Back, and on the clock, for a scan the same way as for a photo.
  assert.ok(pp.scan());
  pp.ended({ deviceId: android.id }, android.conn);
  assert.strictEqual(pp.view().mode, '');
  assert.strictEqual(pp.arrived(['/d/late-back.pdf'], receipt), false);
  assert.ok(pp.scan());
  now += WAIT_MS + 1;
  assert.strictEqual(pp.waiting, false);
  assert.strictEqual(pp.view().mode, '');
  assert.strictEqual(pp.arrived(['/d/late.pdf'], receipt), false);

  // No phone: nothing is sent, and a wait that is already open stays open.
  now = 3e12;
  assert.ok(pp.scan());
  on = false;
  const n = sent.length;
  assert.strictEqual(pp.scan(), false);
  assert.strictEqual(pp.take(), false);
  assert.strictEqual(sent.length, n);
  assert.strictEqual(pp.waiting, true);
  assert.strictEqual(pp.view().mode, 'scan');
  on = true;
  pp.ended({ deviceId: android.id }, android.conn);
  assert.strictEqual(pp.waiting, false);

  const phone = { os: 'ios', authed: true, deviceId: 'iphone', ws: { readyState: 1 } };
  const older = { ...phone, deviceId: 'earlier-ios', ws: { readyState: 1 } };
  const info = { caps: ['capture', 'capture.bound', 'capture.scan'] };
  let selected = phone;
  let expire;
  const requests = [];
  const iosPops = [];
  const ios = new PhonePhoto({
    send: (owner, m) => requests.push({ owner, m }),
    target: (mode) => captureTarget(selected, selected === phone ? info : { caps: ['capture'] }, mode),
    live: (owner) => owner.conn === (owner.id === phone.deviceId ? phone.ws : older.ws),
    popup: (key) => iosPops.push(key),
    copy: () => assert.fail('an iPhone scan or a legacy file must not be copied'),
    wait: (fn) => { expire = fn; },
  });
  assert.equal(ios.take(), false);
  assert.equal(ios.scan(), true);
  const request = requests[0].m.request;
  assert.match(request, /^[a-f0-9-]{36}$/);
  const row = { from: phone.deviceId, conn: phone.ws, batch: request, kind: 'send', count: 1, ok: true, files: 1 };
  ios.ended(phone, phone.ws);
  ios.ended(phone, {}, request);
  assert.equal(ios.waiting, true);
  assert.equal(ios.arrived(['/d/other.pdf'], { ...row, batch: 'ordinary-send' }), false);
  assert.equal(ios.arrived(['/d/other.pdf'], { ...row, count: 2 }), false);
  assert.equal(ios.arrived(['/d/other.pdf'], { ...row, conn: older.ws }), false);
  assert.equal(ios.arrived(['/d/scan.pdf'], { ...row, ok: false, files: 0 }), true);
  assert.equal(iosPops.at(-1), 'Nothing arrived');
  assert.equal(ios.scan(), true);
  assert.equal(ios.arrived(['/d/scan.pdf'], { ...row, batch: requests.at(-1).m.request }), true);
  assert.equal(iosPops.at(-1), 'Document scan saved: {name}');

  selected = older;
  assert.equal(ios.take(), true, 'a capture-only iPhone can still open the picker');
  assert.deepEqual(requests.at(-1).m, { t: 'cam.capture', on: true, once: true });
  assert.equal(ios.arrived(['/d/legacy.jpg'], { ...row, from: older.deviceId, conn: older.ws }), false);
  assert.equal(ios.ended(older, older.ws), true, 'the legacy picker can cancel without a request ID');
  ios.scan();
  selected = phone;
  expire();
  assert.equal(ios.waiting, false);
  assert.equal(requests.at(-1).owner.conn, older.ws);
  assert.deepEqual(requests.at(-1).m, { t: 'cam.capture', on: false });

  console.log('phonephoto: ok');
})().catch((e) => { console.error(e); process.exit(1); });
