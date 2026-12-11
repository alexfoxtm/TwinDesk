// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a key from the computer's keyboard does on the phone (phone.in a:'k', InputService.key).
// Kept apart from the Accessibility service so the choice is testable on the JVM.
//   System keys (Back / Escape, Home, App switch, Notifications, All apps) are global actions.
//   A focused editable field takes everything else as typing, as before.
//   No editable field: for touch games, Space and Enter are a short tap at the pointer, and the
//   arrows a short swipe from it. The pointer is the arrow shown on the screen (phone.pointer,
//   Pointer.kt), else the last touch (phone.in d/m/u), else none: a key never taps at 0,0.
//   Ctrl chords and every other key still do nothing.
package com.twindesk.android

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.os.Build
import android.view.KeyEvent
import kotlin.math.abs

internal sealed interface KeyPlan {
    // The caller's global action for this keycode (performGlobalAction).
    data object Global : KeyPlan
    // The focused editable field handles it (InputService.key's typing).
    data object Typing : KeyPlan
    data object Ignore : KeyPlan
    data class Tap(val x: Float, val y: Float, val ms: Long) : KeyPlan
    data class Swipe(val fromX: Float, val fromY: Float, val toX: Float, val toY: Float, val ms: Long) : KeyPlan
}

internal object GameKeys {
    // A short click's tap (InputService.touch) and a wheel step's swipe (InputService.scroll).
    const val TAP_MS = 40L
    const val SWIPE_MS = 120L
    const val SWIPE_DP = 60f

    // Which point a game key acts at: the arrow shown now (the mouse moves it without a click; hover
    // never reaches phone.in), else the last touch, else none. A non-finite point counts as none.
    fun anchor(shownX: Float?, shownY: Float?, touchX: Float?, touchY: Float?): Pair<Float, Float>? = when {
        shownX != null && shownY != null && shownX.isFinite() && shownY.isFinite() -> shownX to shownY
        touchX != null && touchY != null && touchX.isFinite() && touchY.isFinite() -> touchX to touchY
        else -> null
    }

    fun isSystem(code: Int): Boolean = when (code) {
        KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE, KeyEvent.KEYCODE_HOME,
        KeyEvent.KEYCODE_APP_SWITCH, KeyEvent.KEYCODE_NOTIFICATION, KeyEvent.KEYCODE_ALL_APPS -> true
        else -> false
    }

    // The global action for All apps: the app drawer on Android 12 (API 31) and newer. Older
    // versions have no drawer action, so none (Home would be the wrong screen).
    // InlinedApi: the constant is API 31 and minSdk is 29. It is returned only when sdk >= 31,
    // and Input.kt only then passes it to performGlobalAction.
    @SuppressLint("InlinedApi")
    fun allAppsAction(sdk: Int): Int? =
        if (sdk >= Build.VERSION_CODES.S) AccessibilityService.GLOBAL_ACTION_ACCESSIBILITY_ALL_APPS else null

    // editable: a focused editable field exists. x, y: the point from anchor(), null when there
    // is none. density, width, height: the screen (DisplayMetrics) for the swipe's length and clamp.
    fun plan(code: Int, meta: Int, editable: Boolean, x: Float?, y: Float?, density: Float, width: Int, height: Int): KeyPlan {
        if (isSystem(code)) return KeyPlan.Global
        if (editable) return KeyPlan.Typing
        // Ctrl+A/C/X/V are text actions; with no field there is nothing to act on. Any other Ctrl
        // chord is swallowed with a field too, so it stays nothing here.
        if (meta and KeyEvent.META_CTRL_ON != 0) return KeyPlan.Ignore
        if (x == null || y == null || !x.isFinite() || !y.isFinite() || width < 2 || height < 2) return KeyPlan.Ignore
        val maxX = width - 1f
        val maxY = height - 1f
        val fx = x.coerceIn(1f, maxX)
        val fy = y.coerceIn(1f, maxY)
        val px = density * SWIPE_DP
        val (dx, dy) = when (code) {
            KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> return KeyPlan.Tap(fx, fy, TAP_MS)
            KeyEvent.KEYCODE_DPAD_UP -> 0f to -px
            KeyEvent.KEYCODE_DPAD_DOWN -> 0f to px
            KeyEvent.KEYCODE_DPAD_LEFT -> -px to 0f
            KeyEvent.KEYCODE_DPAD_RIGHT -> px to 0f
            else -> return KeyPlan.Ignore
        }
        val tx = (fx + dx).coerceIn(1f, maxX)
        val ty = (fy + dy).coerceIn(1f, maxY)
        // Already at that edge: no room to swipe (as scroll() waits for more than the touch slop).
        if (abs(tx - fx) < 2 && abs(ty - fy) < 2) return KeyPlan.Ignore
        return KeyPlan.Swipe(fx, fy, tx, ty, SWIPE_MS)
    }
}
