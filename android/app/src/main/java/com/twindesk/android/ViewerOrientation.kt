// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer viewer's orientation. One rule for the side rail and for ViewerActivity, so a Core
// update cannot put back the host default over a lock the person chose.
//
// Auto on: a Mac may be portrait (no fixed orientation). Any other known computer stays landscape,
// which is what its virtual monitor already expects. Auto off: the picture the person locked stays,
// also when a fold changes the window's shape (a Galaxy Fold's cover and inner screen have their own
// rotations, and a bare LOCKED would take the new one). Until the computer is known, auto on leaves
// the current orientation alone.
package com.twindesk.android

import android.content.pm.ActivityInfo
import android.content.res.Configuration

object ViewerOrientation {
    const val PREFS = "mirror-rail"
    const val AUTO = "auto"
    // The Configuration.ORIENTATION_* shown when Auto-rotate went off; 0 when none was saved.
    const val LOCKED = "locked"

    fun requested(os: String?, auto: Boolean, locked: Int = 0): Int? {
        if (!auto) return lock(locked)
        if (os.isNullOrEmpty()) return null
        return if (os == "mac") ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        else ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    }

    // The locked picture as an orientation. A fold changes the display's own rotation, so the saved
    // portrait or landscape is asked for by name instead of SCREEN_ORIENTATION_LOCKED, which means
    // whatever rotation the window has now. Nothing saved: LOCKED, the old rule.
    fun lock(shown: Int): Int = when (shown) {
        Configuration.ORIENTATION_PORTRAIT -> ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT
        Configuration.ORIENTATION_LANDSCAPE -> ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE
        else -> ActivityInfo.SCREEN_ORIENTATION_LOCKED
    }

    fun apply(current: Int, os: String?, auto: Boolean, locked: Int = 0): Int = requested(os, auto, locked) ?: current
}
