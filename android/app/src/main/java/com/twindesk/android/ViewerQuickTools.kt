// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer toolbar's second line, one tap each: how the picture sits (Fill, Fit, Actual size)
// while this Mac shares its screen, and the previous or next macOS desktop when this viewer may
// switch them. MacViewerToolbar.kt draws it; ViewerQuickToolsTest.kt calls it.
// Mirror and Extend stay in View options: on the Galaxy Z Fold cover (about 411 dp, 377 dp for a
// line) this line already takes up to 346 dp in German, so two more choices do not fit on one line.
package com.twindesk.android

internal data class QuickTool(val id: String, val selected: Boolean, val run: () -> Unit)

internal object ViewerQuickTools {
    val scalePresets = listOf("fill", "fit", "actual")

    fun tools(canScale: Boolean, scale: String, spaces: Boolean,
              onScale: (String) -> Unit, onSpace: (String) -> Unit): List<QuickTool> = buildList {
        if (canScale) for (preset in scalePresets) add(QuickTool(preset, scale == preset) { onScale(preset) })
        if (spaces) for (dir in listOf("prev", "next")) add(QuickTool(dir, false) { onSpace(dir) })
    }
}
