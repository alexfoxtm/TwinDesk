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
