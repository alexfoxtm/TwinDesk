// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer toolbar's second line: Fill, Fit and Actual size, and previous / next desktop, each
// one action from the toolbar (MacViewerToolbar.kt draws ViewerQuickTools.tools).
package com.twindesk.android

import org.junit.Assert.assertEquals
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
}
