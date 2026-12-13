// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer's Dock (Dock.kt draws it): what it lists and when it shows. Pure, as
// ios/TwinDesk/Core/DockModel.swift; DockModelTest runs it.
// Items: with several displays, one tile per display first (every display the Mac lists: its picker list is
// already bounded, and the Dock scrolls), then a divider; then one tile per desktop of the display this
// viewer shows, the current one marked. Per-app window tiles come last, after
// another divider, only for a viewer that shows single app windows; none does yet, so the viewers pass
// no windows and the Dock lists displays and desktops only.
// Groups: Dock.kt draws Displays and Desktops as two groups that scroll on their own, so a long desktop
// list can never scroll the first display off. groups() splits the same items for it.
// Visibility: hidden by default; the handle shows it (a tap, or an upward swipe that starts on it); it
// hides 3 s after the last touch on it, right after a pick, or on a tap outside it.
package com.twindesk.android

object DockModel {
    const val MAX_DESKTOPS = 64
    const val HIDE_MS = 3000L
    // An upward swipe that starts on the handle opens the Dock once it has moved this far (dp).
    const val SWIPE_DP = 12f

    sealed class Item {
        data class Display(
            val selectionId: String,
            val id: String,
            val number: Int,
            val name: String,
            val current: Boolean,
            val switching: Boolean,
            val enabled: Boolean,
            val starting: Boolean,
            val virtual: Boolean,
            val primary: Boolean,
        ) : Item()
        data object Divider : Item()
        data class Desktop(val displayId: String, val spaceId: String, val number: Int, val current: Boolean, val enabled: Boolean) : Item()
        data class Window(val wid: Long, val title: String, val current: Boolean) : Item()
        // The Mac has more desktops on this display than the catalog lists.
        data object More : Item()
    }

    data class AppWindow(val wid: Long, val title: String, val focused: Boolean)

    // The display whose desktops the Dock lists: the one this viewer shows, else the only one.
    fun viewed(catalog: DesktopSelect.Catalog?): DesktopSelect.Display? {
        val displays = catalog?.displays ?: return null
        return displays.find { it.id == catalog.viewing } ?: displays.singleOrNull()
    }

    fun items(
        catalog: DesktopSelect.Catalog?,
        pendingDisplayId: String,
        desktopControl: Boolean,
        canSelectDisplay: (String) -> Boolean,
        windows: List<AppWindow> = emptyList(),
    ): List<Item> {
        val displays = catalog?.displays.orEmpty()
        val out = ArrayList<Item>()
        val shown = viewed(catalog)
        if (displays.size > 1) {
            displays.forEachIndexed { index, d ->
                val current = d.id == catalog?.viewing
                val switching = !current && pendingDisplayId.isNotEmpty() && (d.id == pendingDisplayId || d.selectionId == pendingDisplayId)
                out += Item.Display(
                    selectionId = d.selectionId, id = d.id, number = index + 1, name = d.name,
                    current = current, switching = switching,
                    enabled = !current && !switching && canSelectDisplay(d.selectionId),
                    starting = d.slot != null && d.id == d.selectionId && d.selectable,
                    virtual = d.slot != null, primary = d.primary,
                )
            }
            if (shown != null && shown.desktops.isNotEmpty()) out += Item.Divider
        }
        if (shown != null) {
            for (desk in shown.desktops.take(MAX_DESKTOPS)) {
                out += Item.Desktop(shown.id, desk.id, desk.index + 1, desk.current, desktopControl && desk.selectable && !desk.current)
            }
            if (shown.truncated || shown.desktops.size > MAX_DESKTOPS) out += Item.More
        }
        if (windows.isNotEmpty()) {
            if (out.isNotEmpty()) out += Item.Divider
            for (w in windows) out += Item.Window(w.wid, w.title, w.focused)
        }
        return out
    }

    // The same items as two groups, for the grouped Dock: the displays, the viewed display's
    // desktops (with More when the Mac has more), and any per-app window tiles. Each group keeps its
    // own scroll, so the desktop the viewer shows never pushes the first display out of reach.
    data class Groups(
        val displays: List<Item.Display>,
        val desktops: List<Item.Desktop>,
        val more: Boolean,
        val windows: List<Item.Window>,
    )

    fun groups(items: List<Item>): Groups {
        val displays = ArrayList<Item.Display>()
        val desktops = ArrayList<Item.Desktop>()
        val windows = ArrayList<Item.Window>()
        var more = false
        for (item in items) when (item) {
            is Item.Display -> displays += item
            is Item.Desktop -> desktops += item
            is Item.Window -> windows += item
            Item.More -> more = true
            Item.Divider -> {}
        }
        return Groups(displays, desktops, more, windows)
    }

    // One scrolling group's geometry, in whole pixels: how many whole cells fit, the row width that
    // leaves equal margins (so a snap at either end rests on whole cells), and that margin. A row
    // that fits keeps its natural width, so a short group never draws a full-width empty strip.
    // Pixels are the integers Compose actually lays out with, so rounding cannot cut a tile.
    data class RowWindow(val whole: Int, val widthPx: Int, val marginPx: Float)

    fun rowWindow(viewportPx: Int, cells: Int, cellPx: Int, gapPx: Int): RowWindow {
        val pitch = cellPx + gapPx
        if (cells <= 0 || pitch <= 0 || viewportPx <= 0) {
            return RowWindow(0, 0, viewportPx.coerceAtLeast(0) / 2f)
        }
        val content = cells * pitch - gapPx
        if (content <= viewportPx) return RowWindow(cells, content, (viewportPx - content) / 2f)
        val whole = ((viewportPx - gapPx) / pitch).coerceIn(1, cells)
        val width = whole * pitch - gapPx
        return RowWindow(whole, width, (viewportPx - width) / 2f)
    }

    // The first tile to show so that `current` sits among `whole` visible cells, kept in range.
    fun firstShown(current: Int, whole: Int, cells: Int): Int {
        if (whole <= 0 || cells <= whole) return 0
        return (current - whole / 2).coerceIn(0, cells - whole)
    }

    // Whether an edge cue's chevron fits in the width it reserves, both in whole pixels. A pixel
    // width converted back to dp against the 12 dp constant drops the chevron at fractional
    // densities: 12 dp at 390 dpi rounds to 29 px, which reads back as 11.897 dp.
    fun cueArrow(reservedPx: Float, cuePx: Int): Boolean = cuePx > 0 && reservedPx >= cuePx

    // How far a list resting mid-cell moves to rest on a whole cell: offset is the first visible
    // item's offset from the viewport start (0 at a whole cell), and the nearest boundary wins.
    // An accessibility page is a viewport, not a whole pitch, so it lands here before settling.
    fun snapDelta(offset: Int, pitch: Int): Int {
        if (pitch <= 0 || offset == 0) return 0
        val past = (-offset).mod(pitch)
        if (past == 0) return 0
        return if (past <= pitch / 2) -past else pitch - past
    }

    // Cover the first frame on open and retain both guards until AnimatedVisibility removes its content.
    fun shield(shown: Boolean, contentMounted: Boolean): Boolean = shown || contentMounted

    // Hidden by default. lastTouch: the last touch on the Dock (or when it opened), in ms.
    data class Visibility(val shown: Boolean = false, val lastTouch: Long = 0L) {
        fun open(now: Long) = Visibility(true, now)
        fun touch(now: Long) = if (shown) copy(lastTouch = now) else this
        fun picked() = Visibility()
        fun outside() = Visibility()
        fun toggle(now: Long) = if (shown) Visibility() else open(now)
        // Whether the Dock should hide at now.
        fun due(now: Long) = shown && now - lastTouch >= HIDE_MS
        // How long until it hides (0: now; null: hidden).
        fun left(now: Long): Long? = if (!shown) null else (HIDE_MS - (now - lastTouch)).coerceAtLeast(0L)
    }

    // An upward swipe that started on the handle (dy < 0 is up, in dp) opens the Dock.
    fun swipeOpens(startedOnHandle: Boolean, dyDp: Float): Boolean = startedOnHandle && dyDp <= -SWIPE_DP
}
