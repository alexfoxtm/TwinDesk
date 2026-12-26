// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer toolbar's one-tap tools: Fill, Fit and Actual size, and previous / next desktop, each one
// action from the toolbar's one row while they fit, otherwise in View options and More
// (MacViewerToolbar.kt draws ViewerQuickTools.tools on the row ViewerQuickTools.row plans). Also the two
// Screen-page switches: a group switched off is planned as one that did not fit, never removed.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ViewerQuickToolsTest {
    private val scaled = mutableListOf<String>()
    private val spaced = mutableListOf<String>()
    private fun tools(canScale: Boolean = true, scale: String = "fill", spaces: Boolean = true) =
        ViewerQuickTools.tools(canScale, scale, spaces, { scaled += it }, { spaced += it })

    @Test
    fun mirrorReachesFitFillAndActualSizeInOneAction() {
        val line = tools(scale = "fill")
        assertEquals(listOf("fill", "fit", "actual", "prev", "next"), line.map { it.id })
        assertEquals(listOf("fill"), line.filter { it.selected }.map { it.id })
        line.single { it.id == "fit" }.run()
        assertEquals(listOf("fit"), scaled)
        line.single { it.id == "fill" }.run()
        line.single { it.id == "actual" }.run()
        assertEquals(listOf("fit", "fill", "actual"), scaled)
        assertTrue("a scale tap never changes the desktop", spaced.isEmpty())
    }

    @Test
    fun previousAndNextDesktopDispatchFromTheToolbar() {
        val line = tools()
        line.single { it.id == "prev" }.run()
        line.single { it.id == "next" }.run()
        assertEquals(listOf("prev", "next"), spaced)
        assertTrue("a desktop tap never changes the scale", scaled.isEmpty())
    }

    @Test
    fun theLineShowsOnlyWhatThisViewerCanDo() {
        assertEquals(listOf("fit"), tools(scale = "fit").filter { it.selected }.map { it.id })
        assertEquals(emptyList<String>(), tools(scale = "custom").filter { it.selected }.map { it.id })
        assertEquals(listOf("fill", "fit", "actual"), tools(spaces = false).map { it.id })
        assertEquals(listOf("prev", "next"), tools(canScale = false).map { it.id })
        assertEquals(emptyList<QuickTool>(), tools(canScale = false, spaces = false))
    }

    // Preset widths as MacViewerToolbar measures them (label + 20 dp, at least 48 dp): English and German
    // at font size 1.0 (rounded up), and labels wider than any measured (English at a 2.0 font size drew about 57, 50
    // and 86 dp on the fold emulator).
    private val english = mapOf("fill" to 48f, "fit" to 48f, "actual" to 58f)
    private val german = mapOf("fill" to 92f, "fit" to 95f, "actual" to 58f)
    private val wide = mapOf("fill" to 64f, "fit" to 56f, "actual" to 96f)
    private fun row(pane: Float, labels: Map<String, Float> = english, buttons: Int = 5, line: List<QuickTool> = tools(),
                    onRow: Set<String> = allowed()) =
        ViewerQuickTools.row(line, ViewerQuickTools.room(pane, buttons), { labels[it.id] ?: ViewerQuickTools.TOOL_DP },
            ViewerQuickTools.GROUP_GAP_DP, onRow)

    // The Screen page's two switches, read the way ViewerActivity reads Store: `off` is saved false,
    // every other key answers its default.
    private fun saved(vararg off: String) = { key: String, default: Boolean -> if (key in off) false else default }
    private fun allowed(vararg off: String) = ViewerQuickTools.allowed(saved(*off))
    private fun used(row: QuickRow, labels: Map<String, Float>): Float {
        val presets = row.inline.any { it.id in ViewerQuickTools.scalePresets }
        val desktops = row.inline.any { it.id !in ViewerQuickTools.scalePresets }
        val groups = (if (presets) 1 else 0) + (if (desktops) 1 else 0)
        return row.inline.sumOf { (labels[it.id] ?: ViewerQuickTools.TOOL_DP).toDouble() }.toFloat() +
            ViewerQuickTools.GROUP_GAP_DP * (if (groups == 0) 0 else groups + 1)
    }

    // A Galaxy Z Fold: 752 dp unfolded and 360 dp on the cover at font size 1.0, before insets; the bar
    // keeps 10 dp from each side of the pane.
    private val unfolded = 752f - 20f
    private val cover = 360f - 20f

    @Test
    fun anUnfoldedGalaxyKeepsEveryQuickToolOnTheOneRow() {
        val r = row(unfolded)
        assertEquals(listOf("fill", "fit", "actual", "prev", "next"), r.inline.map { it.id })
        assertFalse(r.scaleInMenu)
        assertFalse(r.spacesInMenu)
        // Fill stays the active choice on the row.
        assertEquals(listOf("fill"), r.inline.filter { it.selected }.map { it.id })
    }

    @Test
    fun theCoverMovesQuickToolsIntoTheirMenusInsteadOfASecondRow() {
        val r = row(cover)
        assertEquals(emptyList<String>(), r.inline.map { it.id })
        assertTrue("Fill, Fit and 100% are in View options or More", r.scaleInMenu)
        assertTrue("previous / next desktop are in More or Displays & desktops", r.spacesInMenu)
        // The five buttons still leave the host's name room on the cover (MacViewerToolbar gives it the rest).
        val title = cover - ViewerQuickTools.BAR_PADDING_DP - ViewerQuickTools.TITLE_PADDING_DP - ViewerQuickTools.TOOL_DP * 5
        assertTrue("title $title dp", title >= 60f)
    }

    @Test
    fun aGroupGoesOnWholeOrNotAtAll() {
        // Unfolded in German: the presets fit, the desktop pair goes into its menu, never one arrow alone.
        val r = row(unfolded, german)
        assertEquals(listOf("fill", "fit", "actual"), r.inline.map { it.id })
        assertTrue(r.spacesInMenu)
        // Too narrow for the presets but not for the arrows: the arrows stay one tap away.
        val narrow = row(530f)
        assertEquals(listOf("prev", "next"), narrow.inline.map { it.id })
        assertTrue(narrow.scaleInMenu)
        assertFalse(narrow.spacesInMenu)
    }

    @Test
    fun largeTextSpillsToTheMenusAndNeverPastTheRow() {
        val large = row(unfolded, wide)
        assertEquals(listOf("fill", "fit", "actual"), large.inline.map { it.id })
        assertTrue(large.spacesInMenu)
        val line = tools()
        val onRow = allowed()
        for (labels in listOf(english, german, wide)) for (buttons in 3..5) for (pane in 260..1100) {
            val r = row(pane.toFloat(), labels, buttons, line, onRow)
            val room = ViewerQuickTools.room(pane.toFloat(), buttons)
            assertTrue("pane $pane, $buttons buttons", used(r, labels) <= maxOf(room, 0f))
            // Nothing is lost: what is not on the row is in a menu.
            assertEquals("pane $pane", r.inline.none { it.id == "fill" }, r.scaleInMenu)
            assertEquals("pane $pane", r.inline.none { it.id == "prev" }, r.spacesInMenu)
        }
    }

    @Test
    fun onlyWhatThisViewerCanDoTakesRoom() {
        val r = row(391f, line = tools(canScale = false, spaces = false))
        assertEquals(QuickRow(emptyList(), scaleInMenu = false, spacesInMenu = false), r)
        val presetsOnly = row(unfolded, line = tools(spaces = false))
        assertEquals(listOf("fill", "fit", "actual"), presetsOnly.inline.map { it.id })
        assertFalse(presetsOnly.spacesInMenu)
    }

    @Test
    fun nothingSavedKeepsTodaysRow() {
        // Both switches on: the same set row() had before the Screen page could change it.
        assertEquals(setOf(ViewerQuickTools.GROUP_SCALE, ViewerQuickTools.GROUP_SPACES), allowed())
        val r = row(unfolded)
        assertEquals(listOf("fill", "fit", "actual", "prev", "next"), r.inline.map { it.id })
        assertFalse(r.scaleInMenu)
        assertFalse(r.spacesInMenu)
    }

    @Test
    fun aSavedOffIsReadByItsKey() {
        assertEquals(setOf(ViewerQuickTools.GROUP_SPACES), allowed(ViewerQuickTools.BAR_PRESETS))
        assertEquals(setOf(ViewerQuickTools.GROUP_SCALE), allowed(ViewerQuickTools.BAR_DESKTOPS))
        // Unfolded, English: each key takes only its own group off the row.
        assertEquals(listOf("prev", "next"), row(unfolded, onRow = allowed(ViewerQuickTools.BAR_PRESETS)).inline.map { it.id })
        assertEquals(listOf("fill", "fit", "actual"), row(unfolded, onRow = allowed(ViewerQuickTools.BAR_DESKTOPS)).inline.map { it.id })
    }

    @Test
    fun aGroupTakenOffTheRowGoesToItsMenuNeverAway() {
        val presetsOff = row(unfolded, onRow = allowed(ViewerQuickTools.BAR_PRESETS))
        assertEquals(listOf("prev", "next"), presetsOff.inline.map { it.id })
        assertTrue("presets wait in View options or More", presetsOff.scaleInMenu)
        assertFalse(presetsOff.spacesInMenu)
        val desktopsOff = row(unfolded, onRow = allowed(ViewerQuickTools.BAR_DESKTOPS))
        assertEquals(listOf("fill", "fit", "actual"), desktopsOff.inline.map { it.id })
        assertFalse(desktopsOff.scaleInMenu)
        assertTrue("desktops wait in More or Displays & desktops", desktopsOff.spacesInMenu)
        val bothOff = row(unfolded, onRow = allowed(ViewerQuickTools.BAR_PRESETS, ViewerQuickTools.BAR_DESKTOPS))
        assertEquals(emptyList<String>(), bothOff.inline.map { it.id })
        assertTrue(bothOff.scaleInMenu)
        assertTrue(bothOff.spacesInMenu)
    }

    @Test
    fun theOtherGroupGetsTheRoom() {
        // Unfolded in German the presets win the row and the arrows spill; switched off, the arrows fit.
        assertTrue(row(unfolded, german).spacesInMenu)
        val presetsOff = row(unfolded, german, onRow = allowed(ViewerQuickTools.BAR_PRESETS))
        assertEquals(listOf("prev", "next"), presetsOff.inline.map { it.id })
        assertFalse(presetsOff.spacesInMenu)
        assertTrue(presetsOff.scaleInMenu)
    }

    @Test
    fun aChoiceNeverShowsWhatThisViewerCannotDo() {
        val sets = listOf(allowed(), allowed(ViewerQuickTools.BAR_PRESETS), allowed(ViewerQuickTools.BAR_DESKTOPS),
            allowed(ViewerQuickTools.BAR_PRESETS, ViewerQuickTools.BAR_DESKTOPS))
        for (line in listOf(tools(canScale = false), tools(spaces = false), tools(canScale = false, spaces = false))) for (onRow in sets) {
            val r = row(unfolded, line = line, onRow = onRow)
            if (line.none { it.id in ViewerQuickTools.scalePresets }) {
                assertTrue(r.inline.none { it.id in ViewerQuickTools.scalePresets })
                assertFalse(r.scaleInMenu)
            }
            if (line.none { it.id !in ViewerQuickTools.scalePresets }) {
                assertTrue(r.inline.none { it.id !in ViewerQuickTools.scalePresets })
                assertFalse(r.spacesInMenu)
            }
        }
    }

    @Test
    fun everySavedSetStaysInsideTheRowAndLosesNothing() {
        val sets = listOf(allowed(), allowed(ViewerQuickTools.BAR_PRESETS), allowed(ViewerQuickTools.BAR_DESKTOPS),
            allowed(ViewerQuickTools.BAR_PRESETS, ViewerQuickTools.BAR_DESKTOPS))
        val line = tools()
        val groups = listOf(ViewerQuickTools.GROUP_SCALE, ViewerQuickTools.GROUP_SPACES)
        val desktops = listOf("prev", "next")
        for (onRow in sets) for (labels in listOf(english, german, wide)) for (buttons in 3..5) for (pane in 260..1100) {
            val r = row(pane.toFloat(), labels, buttons, line, onRow)
            val room = ViewerQuickTools.room(pane.toFloat(), buttons)
            assertTrue("pane $pane, $buttons buttons", used(r, labels) <= maxOf(room, 0f))
            for (group in groups) {
                val ids = if (group == ViewerQuickTools.GROUP_SCALE) ViewerQuickTools.scalePresets else desktops
                val inline = r.inline.any { it.id in ids }
                val inMenu = if (group == ViewerQuickTools.GROUP_SCALE) r.scaleInMenu else r.spacesInMenu
                // Present in tools(): exactly one of the row and its menu, never neither and never both.
                assertTrue("$group at pane $pane is on the row or in its menu", inline != inMenu)
                if (group !in onRow) assertFalse("$group is off but inline at pane $pane", inline)
            }
        }
    }
}
