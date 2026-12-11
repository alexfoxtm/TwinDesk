// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Who posted a phone notification, from the fields the phone sends (docs/protocol.md):
//   user: 'own' | 'other'    the phone's own Android user posted it, or another one did
//   profile: '<serial>'      the Android user's serial number (Increment 2; never a user id)
//   id: the notification key  a phone from before `user`; its first field is the posting user
// A click may open the app only when this says the phone's own user posted it. Every other
// answer refuses: it never widens access, and a legacy key can only prove the own user.
'use strict';

// The user serial Android gives an ordinary app: a decimal string, no sign, no zero pad.
const PROFILE = /^[1-9]\d{0,9}$/;

function originOf(m) {
  if (!m || typeof m !== 'object') return { kind: 'unknown' };
  if (m.user === 'own') return { kind: 'own' };
  if (m.user === 'other') {
    return typeof m.profile === 'string' && PROFILE.test(m.profile)
      ? { kind: 'profile', key: m.profile }
      : { kind: 'other' };
  }
  // A phone from before `user`: StatusBarNotification.getKey() starts with the user id, 0 for the
  // usual owner and -1 for a notification posted to all users. Any other number is not the own
  // user (a work profile, a clone, a second full user), so it never opens the personal copy.
  if (m.user === undefined && typeof m.id === 'string' && /^(0|-1)\|/.test(m.id)) return { kind: 'own' };
  return { kind: 'unknown' };
}

module.exports = { originOf, PROFILE };
