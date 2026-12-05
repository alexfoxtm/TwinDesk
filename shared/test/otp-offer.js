// TwinDesk — GPL-3.0, see LICENSE.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { OtpOfferTracker } = require('../otp-offer.js');

const tick = () => new Promise((resolve) => setImmediate(resolve));

// The tracker as mac/notifs.js and mac/mesh/notifs.js build it: all seven callbacks, here recording.
function fixture(over = {}) {
  const f = { now: 1_000_000, timers: [], copied: [], filled: [], cancelled: [], presented: [], dismissed: [], changes: 0, captures: 0 };
  f.target = { valid: true, token: 'target-1' };
  f.fillResult = { filled: true };
  f.copyResult = true;
  f.tracker = new OtpOfferTracker({
    now: () => f.now,
    setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; f.timers.push(t); return t; },
    clearTimeout: (t) => { t.cleared = true; },
    copy: (code) => { f.copied.push(code); return f.copyResult; },
    fill: async (code, token) => { f.filled.push([code, token]); if (f.fillResult instanceof Error) throw f.fillResult; return f.fillResult; },
    captureTarget: async () => { f.captures++; return f.target; },
    cancelTarget: (token) => { f.cancelled.push(token); },
    presentOffer: (offer) => { f.presented.push(offer.id); return f.presentResult; },
    dismissOffer: (offer) => { f.dismissed.push(offer.id); },
    onChange: () => { f.changes++; },
    ...over,
  });
  return f;
}

const sms = (more = {}) => ({ source: 'sms', phoneId: 'phone-a', session: 'sms:1', text: 'Your code is 482913', label: ' Bank \n SMS ', ...more });

test('a notification code is offered once, auto-copied only when asked, and its field is captured', async () => {
  const f = fixture();
  const plain = f.tracker.ingest({ source: 'notif', phoneId: 'phone-a', text: 'Your code is 482913', notifId: 'n1' });
  assert.equal(plain.accepted, true);
  assert.equal(plain.copied, false);
  assert.deepEqual(f.copied, []);
  assert.deepEqual(f.presented, [], 'the phone notification is already on screen');
  assert.equal(plain.offer.expiresAt, f.now + 120000);
  assert.equal(f.changes, 1);
  await tick();
  assert.equal(f.captures, 1);
  assert.equal(plain.offer.targetToken, 'target-1');
  assert.equal(f.tracker.findByNotif('n1', 'phone-a'), plain.offer);
  assert.deepEqual(f.tracker.view, { id: plain.offer.id, code: '482913', label: '', source: 'notif', expiresAt: f.now + 120000 });

  const other = fixture();
  const auto = other.tracker.ingest({ source: 'notif', phoneId: 'phone-a', code: ' 1234 ', autoCopy: true });
  assert.equal(auto.copied, true);
  assert.deepEqual(other.copied, ['1234']);
});

test('unknown sources, missing phones, refused authorization, stale and future codes are not offered', () => {
  const f = fixture();
  assert.equal(f.tracker.ingest({ source: 'mail', phoneId: 'phone-a', text: 'code 482913' }), null);
  assert.equal(f.tracker.ingest({ source: 'sms', phoneId: '', text: 'code 482913' }), null);
  assert.equal(f.tracker.ingest(sms({ isAuthorized: () => false })), null);
  assert.equal(f.tracker.ingest(sms({ isAuthorized: () => { throw new Error('gone'); } })), null);
  assert.equal(f.tracker.ingest(sms({ text: 'no digits here' })), null);
  assert.equal(f.tracker.ingest(sms({ at: f.now - 120001 })), null);
  assert.equal(f.tracker.ingest(sms({ at: f.now + 60001 })), null);
  assert.equal(f.tracker.ingest(sms({ at: 'yesterday' })), null);
  assert.equal(f.changes, 0);
  const edge = f.tracker.ingest(sms({ at: f.now - 120000 }));
  assert.equal(edge.accepted, true);
  assert.equal(edge.offer.at, f.now - 120000);
});

test('an SMS code gets its own popup, which the phone notification for the same code replaces', async () => {
  const f = fixture();
  const first = f.tracker.ingest(sms());
  assert.equal(first.accepted, true);
  assert.equal(first.offer.label, 'Bank SMS');
  assert.deepEqual(f.presented, [first.offer.id]);
  assert.equal(first.offer.presentedSynthetic, true);

  const again = f.tracker.ingest({ source: 'notif', phoneId: 'phone-a', text: '482913 is your code', notifId: 'n7' });
  assert.deepEqual({ accepted: again.accepted, duplicate: again.duplicate, copied: again.copied }, { accepted: false, duplicate: true, copied: false });
  assert.equal(again.offer, first.offer);
  assert.deepEqual([...first.offer.sources], ['sms', 'notif']);
  assert.equal(first.offer.notifId, 'n7');
  assert.deepEqual(f.dismissed, [first.offer.id]);
  assert.equal(first.offer.presentedSynthetic, false);

  await tick();
  f.tracker.clearPhone('phone-a');
  assert.deepEqual(f.dismissed, [first.offer.id], 'a popup already taken down is not dismissed twice');
  assert.deepEqual(f.cancelled, ['target-1']);
  assert.equal(f.tracker.view, null);
});

test('a popup the presenter refused is not dismissed later, and a newer code replaces the older popup', () => {
  const refused = fixture();
  refused.presentResult = false;
  const quiet = refused.tracker.ingest(sms());
  assert.equal(quiet.offer.presentedSynthetic, false);
  refused.tracker.clearAll();
  assert.deepEqual(refused.dismissed, []);

  const f = fixture();
  const older = f.tracker.ingest(sms());
  const newer = f.tracker.ingest(sms({ text: 'Your code is 771204' }));
  assert.deepEqual(f.dismissed, [older.offer.id]);
  assert.equal(f.tracker.view.code, '771204');
  assert.equal(f.tracker.ingest(sms()).offer, null, 'the replaced code stays a known duplicate');
  assert.equal(f.tracker.view.id, newer.offer.id);
});

test('an offer expires on its timer and takes its popup and captured field with it', async () => {
  const f = fixture();
  const { offer } = f.tracker.ingest(sms());
  await tick();
  assert.equal(f.timers.length, 1);
  assert.equal(f.timers[0].ms, 120000);
  const before = f.changes;
  f.now += 120000;
  f.timers[0].fn();
  assert.equal(f.changes, before + 1);
  assert.deepEqual(f.dismissed, [offer.id]);
  assert.deepEqual(f.cancelled, ['target-1']);
  assert.equal(f.tracker.copyOffer(offer.id), false);
  assert.deepEqual(await f.tracker.use(offer.id), { ok: false, mode: 'expired' });
});

test('Use code fills the captured field, or falls back to the expiring copy with the reason', async () => {
  const filled = fixture();
  const a = filled.tracker.ingest(sms()).offer;
  await tick();
  assert.deepEqual(await filled.tracker.use(a.id), { ok: true, mode: 'filled' });
  assert.deepEqual(filled.filled, [['482913', 'target-1']]);
  assert.deepEqual(filled.copied, []);
  assert.equal(filled.tracker.view, null);

  const rejected = fixture();
  rejected.fillResult = { filled: false, reason: 'focus-mismatch' };
  const b = rejected.tracker.ingest(sms()).offer;
  await tick();
  assert.deepEqual(await rejected.tracker.use(b.id), { ok: true, mode: 'copied', reason: 'focus-mismatch' });
  assert.deepEqual(rejected.copied, ['482913']);
  assert.equal(rejected.tracker.view.id, b.id, 'a copied offer stays until it expires');

  const broken = fixture();
  broken.fillResult = new Error('helper went away');
  const c = broken.tracker.ingest(sms()).offer;
  await tick();
  assert.deepEqual(await broken.tracker.use(c.id), { ok: true, mode: 'copied', reason: 'helper-unavailable' });

  const noField = fixture();
  noField.target = { valid: false };
  noField.copyResult = false;
  const d = noField.tracker.ingest(sms()).offer;
  await tick();
  assert.equal(d.targetToken, '');
  assert.deepEqual(await noField.tracker.use(d.id), { ok: false, mode: 'refused', reason: 'no-target' });
  assert.deepEqual(noField.filled, []);

  const stale = fixture();
  const e = stale.tracker.ingest(sms()).offer;
  await tick();
  stale.now += 30001;
  assert.deepEqual(await stale.tracker.use(e.id), { ok: true, mode: 'copied', reason: 'no-target' });
  assert.deepEqual(stale.filled, [], 'a field captured more than 30 s ago is not filled');
});

test('an offer whose source loses authorization is withdrawn before it can be used', async () => {
  const f = fixture();
  let allowed = true;
  const { offer } = f.tracker.ingest(sms({ isAuthorized: () => allowed }));
  await tick();
  allowed = false;
  const before = f.changes;
  assert.deepEqual(await f.tracker.use(offer.id), { ok: false, mode: 'expired' });
  assert.equal(f.changes, before, 'the prune already removed it');
  assert.deepEqual(f.dismissed, [offer.id]);
  assert.deepEqual(f.filled, []);
  assert.deepEqual(f.copied, []);
});

test('a custom freshness limit and lifetime replace the two-minute defaults', () => {
  const short = fixture({ freshMs: 5000, ttlMs: 30000 });
  assert.equal(short.tracker.ingest(sms({ at: short.now - 5001 })), null, 'older than the custom freshness limit');
  const first = short.tracker.ingest(sms({ at: short.now - 5000 }));
  assert.equal(first.accepted, true);
  assert.equal(first.offer.expiresAt, short.now + 30000);
  assert.equal(short.timers[0].ms, 30000);
  assert.equal(short.tracker.view.expiresAt, short.now + 30000);
  short.now += 29999;
  const repeat = short.tracker.ingest(sms());
  assert.deepEqual({ accepted: repeat.accepted, duplicate: repeat.duplicate }, { accepted: false, duplicate: true });
  assert.equal(repeat.offer, first.offer, 'still inside the custom lifetime');
  short.now += 1;
  const next = short.tracker.ingest(sms());
  assert.equal(next.accepted, true, 'the duplicate window ends with the custom lifetime');
  assert.notEqual(next.offer.id, first.offer.id);
  assert.deepEqual(short.dismissed, [first.offer.id]);

  const long = fixture({ freshMs: 300000, ttlMs: 600000 });
  const old = long.tracker.ingest(sms({ at: long.now - 300000 }));
  assert.equal(old.accepted, true, 'older than two minutes, inside the custom freshness limit');
  assert.equal(old.offer.expiresAt, long.now + 600000);
  assert.equal(long.tracker.ingest(sms({ text: 'Your code is 771204', at: long.now - 300001 })), null);
  long.now += 120000;
  assert.equal(long.tracker.view.id, old.offer.id, 'alive past the default lifetime');
  assert.equal(long.tracker.ingest(sms()).offer, old.offer);

  for (const bad of [0, -1, NaN, Infinity, '5000', null]) {
    const f = fixture({ freshMs: bad, ttlMs: bad });
    assert.equal(f.tracker.ingest(sms({ at: f.now - 120001 })), null);
    assert.equal(f.tracker.ingest(sms({ at: f.now - 120000 })).offer.expiresAt, f.now + 120000);
  }
});

test('a tracker built without callbacks still accepts an offer and refuses to use it', async () => {
  const timers = [];
  let now = 1_000_000;
  const tracker = new OtpOfferTracker({
    now: () => now,
    setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeout: (t) => { t.cleared = true; },
  });
  const res = tracker.ingest(sms({ autoCopy: true }));
  assert.deepEqual({ accepted: res.accepted, duplicate: res.duplicate, copied: res.copied }, { accepted: true, duplicate: false, copied: false });
  assert.equal(res.offer.code, '482913');
  assert.equal(res.offer.presentedSynthetic, false);
  assert.equal(res.offer.targetPromise, null);
  assert.equal(tracker.view.id, res.offer.id);
  assert.equal(tracker.copyOffer(res.offer.id), false);
  assert.deepEqual(await tracker.use(res.offer.id), { ok: false, mode: 'refused', reason: 'helper-unavailable' });
  const notif = tracker.ingest({ source: 'notif', phoneId: 'phone-a', text: '482913 is your code', notifId: 'n1' });
  assert.equal(notif.offer, res.offer);
  now += 120000;
  timers[0].fn();
  assert.equal(tracker.view, null);

  const noCopy = fixture({ copy: undefined, cancelTarget: undefined, dismissOffer: undefined });
  noCopy.fillResult = { filled: false, reason: 'focus-mismatch' };
  const c = noCopy.tracker.ingest(sms({ autoCopy: true }));
  assert.equal(c.copied, false);
  await tick();
  assert.equal(c.offer.targetToken, 'target-1');
  assert.deepEqual(await noCopy.tracker.use(c.offer.id), { ok: false, mode: 'refused', reason: 'focus-mismatch' });
  noCopy.tracker.clearPhone('phone-a');
  assert.equal(noCopy.tracker.view, null);
  assert.equal(noCopy.changes, 2);

  const bare = new OtpOfferTracker();
  const plain = bare.ingest({ source: 'gmessages', phoneId: 'phone-b', code: '9043' });
  assert.equal(plain.accepted, true);
  assert.equal(plain.offer.expiresAt, plain.offer.createdAt + 120000);
  bare.clearPhone('phone-b');
  bare.clearAll();
  assert.equal(bare.view, null);
});

test('with copy and change callbacks but no field helper, Use code copies and reports the helper as unavailable', async () => {
  const f = fixture({ fill: undefined, captureTarget: undefined });
  const { offer } = f.tracker.ingest(sms());
  assert.equal(offer.targetPromise, null, 'no field capture is started');
  assert.equal(f.changes, 1);
  await tick();
  assert.equal(offer.targetToken, '');
  assert.deepEqual(await f.tracker.armTarget(offer.id), '');
  assert.deepEqual(await f.tracker.use(offer.id), { ok: true, mode: 'copied', reason: 'helper-unavailable' });
  assert.deepEqual(f.copied, ['482913']);
  assert.equal(f.timers.length, 1, 'no wait timer for a capture that never started');

  const captureOnly = fixture({ fill: undefined });
  const b = captureOnly.tracker.ingest(sms()).offer;
  await tick();
  assert.equal(b.targetToken, 'target-1');
  assert.deepEqual(await captureOnly.tracker.use(b.id), { ok: true, mode: 'copied', reason: 'helper-unavailable' });
});

test('an offer carries the session it was given, or null', () => {
  const f = fixture();
  assert.equal(f.tracker.ingest(sms()).offer.session, 'sms:1');
  const socket = { id: 'socket-1' };
  const live = f.tracker.ingest({ source: 'notif', phoneId: 'phone-b', session: socket, code: '1234' });
  assert.equal(live.offer.session, socket);
  const none = f.tracker.ingest({ source: 'gmessages', phoneId: 'phone-c', code: '5678' });
  assert.equal(none.offer.session, null);
  const empty = f.tracker.ingest({ source: 'gmessages', phoneId: 'phone-d', session: undefined, code: '5678' });
  assert.equal(empty.offer.session, null);
});
