// TwinDesk — GPL-3.0, see LICENSE.
// How this phone's viewer starts a Mac's screen and sizes its Extend display. A Mac that sends
// screen.state extendFill shapes Extend's display like this pane and applies a new shape to the same
// display in place (its windows stay), so the viewer starts in Extend and sends its pane while sharing.
// An older Mac made the display again on every size, which replaced the capture target, so a fold or
// a pane change kept the size until the next explicit Extend, and the viewer started in Mirror.
// Pure, as ios/TwinDesk/Core/ScreenStart.swift.
package com.twindesk.android

object ExtendShape {
    // True when a new viewer size waits instead of reaching the Mac now.
    fun holdsSize(sharing: Boolean, paneChange: Boolean, extendFill: Boolean): Boolean =
        sharing && paneChange && !extendFill

    // The mode the viewer asks for when it starts sharing. saved is this viewer's own last Mirror or
    // Extend choice ("" when it never made one). offered is in the viewer's order (Mirror first). An older
    // Mac (no extendFill) starts as build 118 did: the first mode offered, whatever was saved.
    fun startMode(offered: List<String>, saved: String, extendFill: Boolean): String = when {
        !extendFill -> offered.firstOrNull() ?: "mirror"
        saved in offered -> saved
        "extend" in offered -> "extend"
        else -> offered.firstOrNull() ?: "mirror"
    }

    // What the viewer sends when it opens a Mac's screen: a real display to mirror (displayId) or a mode.
    // advertised is the offered display the Mac says it shows now (screen.state displayId, one-to-one; ""
    // when none), primary whether that is its main display. As build 118, an older Mac gets that display
    // back. A display other than the main one is an explicit pick (in this viewer or on the Mac: Mirror
    // alone names the main display), and it stays; Extend is the default only without such a pick and
    // without a saved choice (decision 1).
    data class Start(val mode: String = "", val displayId: String = "")

    fun start(offered: List<String>, saved: String, extendFill: Boolean, advertised: String, primary: Boolean): Start {
        if (advertised.isNotEmpty() && (!extendFill || !primary)) return Start(displayId = advertised)
        val mode = startMode(offered, saved, extendFill)
        return if (mode == "mirror" && advertised.isNotEmpty()) Start(displayId = advertised) else Start(mode = mode)
    }

    // The Mirror/Extend segment the Screen page marks. The Mac sends its mode even while it is not
    // sharing, so the choice is visible before it starts. Mirroring a real display (mode custom with
    // its displayId) reads as Mirror. A mode this Mac does not offer, or none yet, falls back to the
    // first it offers, so exactly one segment is always selected.
    fun shownMode(mode: String, displayId: String, offered: List<String>): String {
        val current = if (mode == "custom" && displayId.isNotEmpty()) "mirror" else mode
        return if (current in offered) current else offered.firstOrNull() ?: "mirror"
    }

    // How the picture sits in the viewer when the Mac's display is not this pane's shape (Mirror of the
    // real screen, or slot 0 shaped by another device): Fill (no bars, pan to see the rest) unless this
    // viewer's own saved Fit or Actual. viewer.js keeps Fit for an app that sends no viewScale.
    val scalePresets = setOf("fill", "fit", "actual")
    fun viewScale(saved: String): String = saved.takeIf { it in scalePresets } ?: "fill"
}
