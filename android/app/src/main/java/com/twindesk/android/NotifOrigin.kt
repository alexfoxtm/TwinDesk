// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.UserHandle

// Who posted a notification: the phone's own user, or another Android user (a work profile, a
// clone, a second user). The Mac opens an app only for "own" (shared/notif-origin.js). Public API
// only: UserHandle equality, no user identifier and no hidden constant. A missing handle proves
// nothing about the launch user, so it is "other" (fail closed), never "own".
internal fun notifUser(poster: UserHandle?, me: UserHandle): String =
    if (poster != null && poster == me) "own" else "other"

// The duplicate check's key. The Android user is part of it: the same title and text from a work
// profile and from the personal app are two notifications, not one sent twice.
internal fun notifDedupeKey(pkg: String, user: UserHandle, title: String, text: String): String =
    "$pkg|$user|$title|$text"
