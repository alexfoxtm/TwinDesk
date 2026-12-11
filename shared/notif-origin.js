// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Who posted a phone notification, from the fields the phone sends (docs/protocol.md):
//   user: 'own' | 'other'    the phone's own Android user posted it, or another one did
//   profile: '<serial>'      the Android user's serial number (Increment 2; never a user id)
//   id: the notification key  a phone from before `user`; its first field is the posting user
// A click may open the app only when this says the phone's own user posted it. A key alone is
// never authority: an old phone that sends no `user` field is unknown, whatever its key says.
'use strict';

// The user serial Android gives an ordinary app: a decimal string, no sign, no zero pad.
const PROFILE = /^[1-9]\d{0,9}$/;
// The posting user in StatusBarNotification.getKey() (`user|pkg|id|tag|uid`). Only a concrete,
// non-negative user identifies one launch target; -1 (all users) and anything malformed do not.
const KEY_USER = /^(0|[1-9]\d{0,9})\|/;

function originOf(m) {
  if (!m || typeof m !== 'object') return { kind: 'unknown' };
  if (m.user === 'own') return { kind: 'own' };
  if (m.user === 'other') {
    return typeof m.profile === 'string' && PROFILE.test(m.profile)
      ? { kind: 'profile', key: m.profile }
      : { kind: 'other' };
  }
  // No `user` field: an old phone. Its key's first field is the posting user, but the key is an
  // AOSP detail with no guaranteed relation to this Mac's launch target, so it cannot establish
  // ownership. The click refuses. A key may only narrow a decision the phone already made.
  return { kind: 'unknown' };
}

// The one Android user a notification key names, or null when it names none (no key, a malformed
// field, or -1, all users). Used as a refusal-only check on an `own` notification: the launch must
// still be for this user, or nothing opens.
function keyUser(id) {
  if (typeof id !== 'string') return null;
  const m = KEY_USER.exec(id);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) ? n : null;
}

module.exports = { originOf, keyUser, PROFILE };
