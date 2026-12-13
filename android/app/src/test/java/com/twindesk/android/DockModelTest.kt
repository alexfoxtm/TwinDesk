// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// The Dock's items from the Mac's desktop catalog, and when it shows (pure, as ios/test/dock-model.swift).
class DockModelTest {
    private fun row(id: String, count: Int, current: Int = 0, name: String = "", primary: Boolean = false, slot: Int? = null, selectable: Boolean = false) =
        DesktopSelect.WireDisplay(id, name, primary, current, count, false, (1..count).map { "${id}0$it" }, slot, selectable)

    private fun catalog(viewing: String, vararg rows: DesktopSelect.WireDisplay, picker: Boolean = false) =
        DesktopSelect.accept(7, viewing, 1, rows.toList(), capture = 1, picker = picker)!!

    private val any: (String) -> Boolean = { true }

    @Test fun fullScreenListsOneTilePerDesktopOfTheViewedDisplay() {
        val items = DockModel.items(catalog("1", row("1", 4, current = 2, primary = true)), "", true, any)
        assertEquals(4, items.size)
        val desks = items.filterIsInstance<DockModel.Item.Desktop>()
        assertEquals(listOf(1, 2, 3, 4), desks.map { it.number })
        assertEquals(listOf(false, false, true, false), desks.map { it.current })
        assertEquals("the current desktop is not a pick", listOf(true, true, false, true), desks.map { it.enabled })
        assertTrue(desks.all { it.displayId == "1" })
    }

    @Test fun severalDisplaysComeFirstThenADividerThenTheViewedDisplaysDesktops() {
        val c = catalog("2", row("1", 3, primary = true, name = "Built-in"), row("2", 2, current = 1, name = "Left"))
        val items = DockModel.items(c, "", true, any)
        assertTrue(items[0] is DockModel.Item.Display && items[1] is DockModel.Item.Display)
        assertEquals(DockModel.Item.Divider, items[2])
        val displays = items.filterIsInstance<DockModel.Item.Display>()
        assertEquals(listOf(1, 2), displays.map { it.number })
        assertEquals(listOf(false, true), displays.map { it.current })
        assertEquals("the viewed display is not a pick", listOf(true, false), displays.map { it.enabled })
        val desks = items.filterIsInstance<DockModel.Item.Desktop>()
        assertEquals(listOf("2", "2"), desks.map { it.displayId })
        assertEquals(listOf(false, true), desks.map { it.current })
    }

    @Test fun eightDisplaysAndSixtyFourDesktops() {
        val rows = (1..8).map { row("$it", if (it == 3) 64 else 2, current = if (it == 3) 63 else 0) }
        val items = DockModel.items(catalog("3", *rows.toTypedArray()), "", true, any)
        assertEquals(8, items.filterIsInstance<DockModel.Item.Display>().size)
        val desks = items.filterIsInstance<DockModel.Item.Desktop>()
        assertEquals(64, desks.size)
        assertEquals(64, desks.single { it.current }.number)
        assertEquals(8 + 1 + 64, items.size)
    }

    // Multi-device: five monitors and the four offered app-display slots make nine picker entries, and
    // the Mac adds the viewed slot 0 after them. Every one gets a tile (the Dock scrolls), and the viewed
    // tenth display still shows its desktops.
    @Test fun everyPickerDisplayAndTheViewedSlot0() {
        val monitors = (1..5).map { row("$it", 2, primary = it == 1, selectable = true) }
        val slots = (1..4).map { row("slot:$it", 0, slot = it, selectable = true) }
        val rows = monitors + slots + row("90", 2, current = 1)
        val items = DockModel.items(catalog("90", *rows.toTypedArray(), picker = true), "", true, any)
        val tiles = items.filterIsInstance<DockModel.Item.Display>()
        assertEquals(10, tiles.size)
        assertEquals((1..10).toList(), tiles.map { it.number })
        assertEquals(listOf("1", "2", "3", "4", "5", "slot:1", "slot:2", "slot:3", "slot:4", "90"), tiles.map { it.selectionId })
        assertTrue("the viewed slot 0 is marked", tiles.last().current)
        assertEquals(DockModel.Item.Divider, items[10])
        val desks = items.filterIsInstance<DockModel.Item.Desktop>()
        assertEquals(listOf("90", "90"), desks.map { it.displayId })
        assertEquals(listOf(false, true), desks.map { it.current })
        // A ninth display being viewed (no slots offered) keeps its tile and desktops too.
        val nine = (1..9).map { row("$it", 2, selectable = true) }
        val ninth = DockModel.items(catalog("9", *nine.toTypedArray(), picker = true), "", true, any)
        assertEquals(9, ninth.filterIsInstance<DockModel.Item.Display>().size)
        assertEquals(2, ninth.filterIsInstance<DockModel.Item.Desktop>().count { it.displayId == "9" })
    }

    @Test fun oneAndSixteenDesktops() {
        assertEquals(1, DockModel.items(catalog("1", row("1", 1)), "", true, any).size)
        assertEquals(16, DockModel.items(catalog("1", row("1", 16, current = 15)), "", true, any).size)
    }

    @Test fun aDisplayBeingSwitchedToAndAnUnstartedSlot() {
        val c = catalog("1", row("1", 2, primary = true), row("slot:1", 0, slot = 1, selectable = true), picker = true)
        val displays = DockModel.items(c, "slot:1", true, any).filterIsInstance<DockModel.Item.Display>()
        val slot = displays[1]
        assertTrue(slot.switching)
        assertFalse("no second tap while switching", slot.enabled)
        assertTrue(slot.starting && slot.virtual)
        assertEquals("slot:1", slot.selectionId)
        val refused = DockModel.items(c, "", true, canSelectDisplay = { false }).filterIsInstance<DockModel.Item.Display>()
        assertFalse(refused[1].enabled)
    }

    @Test fun withoutDesktopControlTheTilesShowButDoNotPick() {
        val desks = DockModel.items(catalog("1", row("1", 3)), "", false, any).filterIsInstance<DockModel.Item.Desktop>()
        assertEquals(3, desks.size)
        assertTrue(desks.none { it.enabled })
    }

    @Test fun aDesktopChangedOnTheMacMovesTheMark() {
        val before = DockModel.items(catalog("1", row("1", 3, current = 0)), "", true, any)
        val after = DockModel.items(catalog("1", row("1", 3, current = 2)), "", true, any)
        assertEquals(1, before.filterIsInstance<DockModel.Item.Desktop>().single { it.current }.number)
        assertEquals(3, after.filterIsInstance<DockModel.Item.Desktop>().single { it.current }.number)
    }

    @Test fun moreDesktopsThanListedEndsWithMore() {
        val wide = DesktopSelect.WireDisplay("1", "", true, 0, 70, true, (1..64).map { "10$it" })
        val items = DockModel.items(DesktopSelect.accept(1, "1", 1, listOf(wide), capture = 1)!!, "", true, any)
        assertEquals(DockModel.Item.More, items.last())
    }

    @Test fun noPerAppViewMeansNoWindowTiles() {
        val c = catalog("1", row("1", 2))
        assertTrue(DockModel.items(c, "", true, any).none { it is DockModel.Item.Window })
        // The model supports window tiles for a viewer that shows single app windows (none does yet).
        val withWindows = DockModel.items(c, "", true, any, listOf(DockModel.AppWindow(9, "Notes", true)))
        assertEquals(DockModel.Item.Divider, withWindows[2])
        assertEquals(DockModel.Item.Window(9, "Notes", true), withWindows[3])
    }

    @Test fun noCatalogNoItems() {
        assertTrue(DockModel.items(null, "", true, any).isEmpty())
        assertNull(DockModel.viewed(null))
    }

    // The Galaxy Fold dock: six displays and six desktops, viewing display 4 on its last desktop.
    // The groups keep all six displays, so the desktop scroll can never cut the first monitor off.
    @Test fun groupsKeepEveryDisplayWhenTheCurrentDesktopIsFarAlong() {
        val rows = (1..6).map { row("$it", 6, current = if (it == 4) 5 else 0, selectable = true) }
        val groups = DockModel.groups(DockModel.items(catalog("4", *rows.toTypedArray()), "", true, any))
        assertEquals((1..6).toList(), groups.displays.map { it.number })
        assertEquals(3, groups.displays.indexOfFirst { it.current })
        assertEquals(6, groups.desktops.size)
        assertEquals(6, groups.desktops.single { it.current }.number)
        assertTrue(groups.desktops.all { it.displayId == "4" })
        assertFalse(groups.more)
        assertTrue(groups.windows.isEmpty())
    }

    // Grouping keeps what a tile says: More for a truncated display, a switch in flight, no second tap.
    @Test fun groupsKeepMoreSwitchingAndDisabled() {
        val wide = DesktopSelect.WireDisplay("1", "", true, 0, 70, true, (1..64).map { "10$it" })
        val c = DesktopSelect.accept(1, "1", 1, listOf(wide, row("2", 2, selectable = true)), capture = 1)!!
        val groups = DockModel.groups(DockModel.items(c, "2", true, canSelectDisplay = { it != "2" }))
        assertTrue(groups.more)
        assertEquals(64, groups.desktops.size)
        assertTrue(groups.displays[0].current)
        assertTrue(groups.displays[1].switching)
        assertFalse("no second tap while switching", groups.displays[1].enabled)
    }

    // The grouped rows keep whole cells at rest in any width: five of six on the cover, six of six
    // when they fit, and a row one pixel short still snaps to whole cells instead of over-scrolling.
    @Test fun wholeCellsFitAndCenterWithoutPixelOverscroll() {
        val cover = DockModel.rowWindow(viewportPx = 280, cells = 6, cellPx = 48, gapPx = 4)
        assertEquals(5, cover.whole)
        assertEquals(256, cover.widthPx)
        assertEquals(12.0, cover.marginPx.toDouble(), 0.001)
        assertEquals("first stays at the left", 0, DockModel.firstShown(0, cover.whole, 6))
        assertEquals("last is kept whole", 1, DockModel.firstShown(5, cover.whole, 6))
        val exact = DockModel.rowWindow(viewportPx = 308, cells = 6, cellPx = 48, gapPx = 4)
        assertEquals(6, exact.whole)
        assertEquals("a row that fits keeps its natural width", 308, exact.widthPx)
        val short = DockModel.rowWindow(viewportPx = 307, cells = 6, cellPx = 48, gapPx = 4)
        assertEquals(5, short.whole)
        assertEquals("whole cells only", 0, (short.widthPx + 4) % 52)
        assertEquals("no over-scroll for pixel rounding", 307.0, (short.widthPx + 2 * short.marginPx).toDouble(), 0.001)
    }

    // The Fold picture pane keeps its shield for the Dock's whole exit, not just while it is shown:
    // a DOWN mid-fade must not reach the Mac. It is gone once the exit has finished, and a reopen
    // during the fade keeps it.
    @Test fun thePictureShieldOutlivesTheDockUntilItsExitFinishes() {
        assertTrue("open", DockModel.shield(shown = true, contentMounted = false))
        assertTrue("still fading out", DockModel.shield(shown = false, contentMounted = true))
        assertTrue("reopened during the fade", DockModel.shield(shown = true, contentMounted = true))
        assertFalse("the exit finished: normal picture input", DockModel.shield(shown = false, contentMounted = false))
    }

    // The cue reserves whole pixels, so its chevron must be decided in them too: at 390 dpi the
    // 12 dp gutter rounds to 29 px, which reads back as 11.897 dp and used to drop the arrow.
    @Test fun anEdgeCueKeepsItsChevronAtFractionalDensities() {
        val cue = Math.round(12 * 390 / 160f)
        assertEquals(29, cue)
        assertTrue("the reserved gutter is enough", DockModel.cueArrow(cue.toFloat(), cue))
        assertFalse("one pixel short is not", DockModel.cueArrow(cue - 1f, cue))
        assertFalse("no cue width, no arrow", DockModel.cueArrow(0f, 0))
    }

    // An accessibility page moves a viewport, not a whole pitch, so a list can rest mid-cell.
    @Test fun aScrollThatRestsMidCellSnapsToTheNearestWholeCell() {
        assertEquals("already whole", 0, DockModel.snapDelta(offset = 0, pitch = 52))
        assertEquals("one pixel in", -1, DockModel.snapDelta(offset = -1, pitch = 52))
        assertEquals("just under half goes back", -26, DockModel.snapDelta(offset = -26, pitch = 52))
        assertEquals("just over half goes on", 25, DockModel.snapDelta(offset = -27, pitch = 52))
        assertEquals("one pixel short of the next", 1, DockModel.snapDelta(offset = -51, pitch = 52))
        assertEquals("a whole pitch is whole", 0, DockModel.snapDelta(offset = -52, pitch = 52))
        assertEquals("nothing to move without a pitch", 0, DockModel.snapDelta(offset = -13, pitch = 0))
    }

    @Test fun hiddenByDefaultAndHidesThreeSecondsAfterTheLastTouch() {
        var v = DockModel.Visibility()
        assertFalse(v.shown)
        assertNull(v.left(0))
        v = v.open(1_000)
        assertFalse(v.due(3_999))
        assertEquals(1L, v.left(3_999))
        v = v.touch(3_500)
        assertFalse("a touch restarts the 3 s", v.due(4_000))
        assertTrue(v.due(6_500))
        assertFalse(DockModel.Visibility().touch(5_000).shown)
    }

    @Test fun aPickOrATapOutsideHidesItAtOnce() {
        assertFalse(DockModel.Visibility().open(0).picked().shown)
        assertFalse(DockModel.Visibility().open(0).outside().shown)
        assertFalse(DockModel.Visibility().open(0).toggle(1).shown)
        assertTrue(DockModel.Visibility().toggle(1).shown)
    }

    @Test fun onlyAnUpwardSwipeFromTheHandleOpensIt() {
        assertTrue(DockModel.swipeOpens(startedOnHandle = true, dyDp = -20f))
        assertFalse(DockModel.swipeOpens(startedOnHandle = true, dyDp = -4f))
        assertFalse(DockModel.swipeOpens(startedOnHandle = true, dyDp = 30f))
        assertFalse(DockModel.swipeOpens(startedOnHandle = false, dyDp = -40f))
    }
}
