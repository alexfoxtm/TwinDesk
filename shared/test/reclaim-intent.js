// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Direct contract for shared/reclaim.js (issue #72). It does not open sockets or devices.
//   unauthRoute: a durable return hello is allowed only as hello {rc:1, resume:'0'} when the host
//     advertises rc (the single-session Mac). A host that does not understand rc still sees
//     hello {resume} and treats it as a socket move, which fails closed. It must never fall
//     through to a plain phone hello, which takes the session.
//   reclaimDecision: never takes over a busy session, another authenticated device, or another
//     phone's grace. The same phone's own session or grace is not "another".
// Run with: node shared/test/reclaim-intent.js
'use strict';
const assert = require('assert');
const { unauthRoute, reclaimDecision } = require('../reclaim.js');

// --- unauthRoute -------------------------------------------------------------------------------

const RECLAIM_HOST = { reclaim: true }; // a Mac that advertises beacon rc:1
const OLD_HOST = { reclaim: false }; // a host that predates rc

function route(label, msg, opts, want) {
  assert.strictEqual(unauthRoute(msg, opts), want, label);
}

// The durable return hello: rc is the number 1 and resume is present so an older host fails closed.
const RETURN = { t: 'hello', rc: 1, resume: '0' };
route('return hello on an rc host is a reclaim', RETURN, RECLAIM_HOST, 'reclaim');
route('return hello on an old host is a resume, never a plain hello', RETURN, OLD_HOST, 'resume');
route('return hello with no opts is a resume, never a plain hello', RETURN, undefined, 'resume');
route('return hello with empty opts is a resume, never a plain hello', RETURN, {}, 'resume');

// Only rc === 1 (the number) is the capability. Anything else falls back to the resume path.
for (const rc of [0, 2, -1, '1', true, null]) {
  route(`hello rc:${JSON.stringify(rc)} is not a reclaim`, { t: 'hello', rc, resume: '0' }, RECLAIM_HOST, 'resume');
}
route('hello rc:1 without a resume is still a reclaim on an rc host', { t: 'hello', rc: 1 }, RECLAIM_HOST, 'reclaim');
route('rc:1 on a non-hello message is rejected', { t: 'bye', rc: 1, resume: '0' }, RECLAIM_HOST, 'reject');

// Ordinary routing is unchanged.
route('plain hello is preauth', { t: 'hello' }, RECLAIM_HOST, 'preauth');
route('plain hello is preauth on an old host', { t: 'hello' }, OLD_HOST, 'preauth');
route('hello resume string is a resume', { t: 'hello', resume: 'abc' }, RECLAIM_HOST, 'resume');
route('hello resume empty string is a resume', { t: 'hello', resume: '' }, RECLAIM_HOST, 'resume');
route('hello resume number is preauth', { t: 'hello', resume: 0 }, RECLAIM_HOST, 'preauth');
route('pair request is preauth', { t: 'pair.request' }, RECLAIM_HOST, 'preauth');
route('pair confirm is preauth', { t: 'pair.confirm' }, RECLAIM_HOST, 'preauth');
route('bye is rejected', { t: 'bye' }, RECLAIM_HOST, 'reject');
route('ping is rejected', { t: 'ping' }, RECLAIM_HOST, 'reject');
route('message without t is rejected', {}, RECLAIM_HOST, 'reject');
route('null is rejected', null, RECLAIM_HOST, 'reject');
route('non-string t is rejected', { t: 42 }, RECLAIM_HOST, 'reject');
route('a string is rejected', 'hello', RECLAIM_HOST, 'reject');

// --- reclaimDecision ---------------------------------------------------------------------------

function decide(label, s, want) {
  const got = reclaimDecision(s);
  assert.strictEqual(got && got.ok, want.ok, `${label}: ok`);
  if (want.ok) {
    // An allow is only an allow: it carries no session, device or takeover instruction.
    assert.deepStrictEqual(got, { ok: true }, `${label}: an allow is exactly {ok:true}`);
    return got;
  }
  assert.ok(got && typeof got === 'object', `${label}: a refusal is an object`);
  assert.strictEqual(got.code, want.code, `${label}: code`);
  if ('message' in want) assert.strictEqual(got.message, want.message, `${label}: message`);
  else assert.ok(typeof got.message === 'string' && got.message.length > 0, `${label}: a refusal has a message`);
  return got;
}

const ME = { phone: true, selfId: 'phone-a' };

// Only a paired phone may reclaim.
for (const s of [undefined, null, {}, { phone: false }, { phone: false, busy: true, blocked: true }]) {
  decide(`no phone ${JSON.stringify(s)} is a bad message`, s, { ok: false, code: 'bad_message' });
}
decide('a paired phone with a free session is allowed', ME, { ok: true });

// Busy: never a takeover, whatever else is true.
decide('busy refuses', { ...ME, busy: true }, { ok: false, code: 'busy' });
decide('busy refuses even if the session looks free', { ...ME, busy: true, currentAuthed: false, currentId: 'other', graceId: 'phone-b' }, { ok: false, code: 'busy' });

// Another authenticated device holds the session: never evicted.
decide('another authenticated device refuses', { ...ME, currentAuthed: true, currentId: 'laptop' }, { ok: false, code: 'busy' });
decide('another authenticated device refuses with a grace too', { ...ME, currentAuthed: true, currentId: 'laptop', graceId: 'phone-b' }, { ok: false, code: 'busy' });
decide('the same device is not another device', { ...ME, currentAuthed: true, currentId: 'phone-a' }, { ok: true });
decide('an unauthenticated current socket is not a session to take', { ...ME, currentAuthed: false, currentId: 'laptop' }, { ok: true });
decide('an authenticated current without an id is not a session to take', { ...ME, currentAuthed: true, currentId: '' }, { ok: true });

// Another phone's grace: never ended.
decide("another phone's grace refuses", { ...ME, graceId: 'phone-b' }, { ok: false, code: 'busy' });
decide('the same phone\'s grace is not another phone', { ...ME, graceId: 'phone-a' }, { ok: true });
decide('no grace is not another phone', { ...ME, graceId: '' }, { ok: true });

// Blocked (Disconnect, Forget, Stop, or a replacement revoking consent) wins over everything.
decide('blocked refuses', { ...ME, blocked: true, busy: true, currentAuthed: true, currentId: 'laptop', graceId: 'phone-b' }, { ok: false, code: 'released' });
decide('blocked passes the released message through', { ...ME, blocked: true, releasedMessage: 'The Mac disconnected' }, { ok: false, code: 'released', message: 'The Mac disconnected' });

// Everything free at once.
decide('free session, no grace, no block is allowed', { phone: true, selfId: 'phone-a', busy: false, blocked: false, currentAuthed: false, currentId: '', graceId: '' }, { ok: true });

console.log('reclaim-intent: ok');
