// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a plain View needs for TalkBack on the TV (there is no androidx here): the chosen tab or option,
// a heading, a result announced once, and the viewer bar's mode. The look does not change: this app's
// button drawable has no selected state, and stateDescription only adds words.
package com.twindesk.tv

import android.content.Context
import android.graphics.Typeface
import android.os.Build
import android.view.View
import android.widget.Button
import android.widget.TextView

internal object A11y {
    // The chosen tab or option: isActivated is the blue look, isSelected is what TalkBack says.
    fun chosen(v: View, chosen: Boolean) {
        v.isActivated = chosen
        v.isSelected = chosen
    }

    // A section heading, on the platform that has headings (28).
    fun heading(v: View) {
        if (Build.VERSION.SDK_INT >= 28) v.isAccessibilityHeading = true
    }

    // A result or an error the person is waiting for: announced when its text changes. Never the
    // ping line, which changes every second.
    fun announce(v: View, on: Boolean) {
        v.accessibilityLiveRegion = if (on) View.ACCESSIBILITY_LIVE_REGION_POLITE else View.ACCESSIBILITY_LIVE_REGION_NONE
    }

    // The viewer bar's Mirror and Extend: the one the session is sharing in says so, and a mode the
    // computer does not offer is disabled instead of silently doing the other one.
    fun viewerMode(mode: String, modes: List<String>, mirror: Button, extend: Button) {
        mark(mirror, mode == "mirror", "mirror" in modes)
        mark(extend, mode == "extend", "extend" in modes)
    }

    private fun mark(v: Button, on: Boolean, offered: Boolean) {
        v.isEnabled = offered
        v.isSelected = on
        if (Build.VERSION.SDK_INT >= 30) v.stateDescription = when { !offered -> "Not offered"; on -> "On"; else -> "Off" }
    }
}

// The pairing code: three digits a group, big, and announced when it appears (it is the result a
// pairing waits for). Used for a computer's code and a phone's.
internal fun codeView(c: Context, code: String) = TextView(c).apply {
    text = code.chunked(3).joinToString(" ")
    textSize = 64f
    setTextColor(0xFFFFFFFF.toInt())
    typeface = Typeface.MONOSPACE
    setPadding(0, 12, 0, 24)
    A11y.announce(this, true)
}
