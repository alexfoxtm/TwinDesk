// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer toolbar's one-tap tools: how the picture sits (Fill, Fit, Actual size) while this Mac
// shares its screen, and the previous or next macOS desktop when this viewer may switch them.
// MacViewerToolbar.kt draws them on its one row; ViewerQuickToolsTest.kt calls this.
// The toolbar is one row, as wide as the pane allows: these go on it, a whole group at a time, as long as
// they fit beside the title and the bar's own buttons. On a narrow pane (the Galaxy Z Fold cover, 360 dp;
// large text; a split window) a group that does not fit goes into a menu the bar already has, never onto
// a second row and never as another button: the presets into View options, or More when View options is
// not there; previous / next desktop into More, or the Displays & desktops menu when that menu is there.
package com.twindesk.android

internal data class QuickTool(val id: String, val selected: Boolean, val run: () -> Unit)

// The quick tools on the row, and the groups that did not fit there (their menus show them instead).
internal data class QuickRow(val inline: List<QuickTool>, val scaleInMenu: Boolean, val spacesInMenu: Boolean)

internal object ViewerQuickTools {
    val scalePresets = listOf("fill", "fit", "actual")

    const val TOOL_DP = 48f // every button: the hit target, never smaller
    // The host's name keeps this much before a quick tool goes on the row. It is not a floor: on a pane
    // too narrow even for the buttons (the Galaxy Z Fold cover) the name gives up width, never the buttons.
    const val TITLE_MIN_DP = 126f
    const val TITLE_PADDING_DP = 18f // 10 dp before the name, 8 after
    const val BAR_PADDING_DP = 14f // 6 dp each side, and 2 dp to spare for rounding
    const val GROUP_GAP_DP = 9f // a divider and the space around it

    // The dp for quick tools on a bar pane dp wide that also shows `buttons` of the bar's own buttons
    // (Displays & desktops, View options, Keyboard, More, Close).
    fun room(pane: Float, buttons: Int): Float = pane - BAR_PADDING_DP - TITLE_MIN_DP - TITLE_PADDING_DP - TOOL_DP * buttons

    fun tools(canScale: Boolean, scale: String, spaces: Boolean,
              onScale: (String) -> Unit, onSpace: (String) -> Unit): List<QuickTool> = buildList {
        if (canScale) for (preset in scalePresets) add(QuickTool(preset, scale == preset) { onScale(preset) })
        if (spaces) for (dir in listOf("prev", "next")) add(QuickTool(dir, false) { onSpace(dir) })
    }

    // Which groups fit on the row, in order: Fill, Fit and 100%, then previous and next desktop. room: the dp
    // left once the title (at its least) and the bar's buttons are placed; width: each tool's dp; gap: the dp
    // of one divider (one before each group, and one after the last). A group goes on whole or not at all,
    // and never past room.
    fun row(tools: List<QuickTool>, room: Float, width: (QuickTool) -> Float, gap: Float): QuickRow {
        var left = room
        val inline = mutableListOf<QuickTool>()
        fun fits(group: List<QuickTool>): Boolean {
            val need = gap * (if (inline.isEmpty()) 2 else 1) + group.sumOf { width(it).toDouble() }.toFloat()
            if (need > left) return false
            inline += group
            left -= need
            return true
        }
        val scale = tools.filter { it.id in scalePresets }
        val spaces = tools.filter { it.id !in scalePresets }
        val scaleInMenu = scale.isNotEmpty() && !fits(scale)
        val spacesInMenu = spaces.isNotEmpty() && !fits(spaces)
        return QuickRow(inline, scaleInMenu, spacesInMenu)
    }
}
