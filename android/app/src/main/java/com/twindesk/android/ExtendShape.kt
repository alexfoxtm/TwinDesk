// TwinDesk — GPL-3.0, see LICENSE.
// How this phone's viewer sizes a Mac's Extend display. A Mac that sends screen.state extendFill
// applies a new shape to the same display in place (its windows stay), so the viewer may send its
// pane while sharing. An older Mac made the display again on every size, which replaced the capture
// target, so a fold or a pane change kept the size until the next explicit Extend.
package com.twindesk.android

object ExtendShape {
    // True when a new viewer size waits instead of reaching the Mac now.
    fun holdsSize(sharing: Boolean, paneChange: Boolean, extendFill: Boolean): Boolean =
        sharing && paneChange && !extendFill
}
