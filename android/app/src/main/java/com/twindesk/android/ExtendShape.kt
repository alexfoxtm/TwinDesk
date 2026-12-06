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
    // Extend choice ("" when it never made one). offered is in the viewer's order (Mirror first).
    fun startMode(offered: List<String>, saved: String, extendFill: Boolean): String = when {
        saved in offered -> saved
        extendFill && "extend" in offered -> "extend"
        else -> offered.firstOrNull() ?: "mirror"
    }
}
