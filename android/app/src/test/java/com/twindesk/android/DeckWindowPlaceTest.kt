// TwinDesk — GPL-3.0, see LICENSE.
// The Deck draws each computer window from the numbers the computer sends (windows[].f). A window at
// the right or bottom edge of its display, partly off it, or with a number missing is still drawn
// inside it: the page never fails on one.
package com.twindesk.android

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DeckWindowPlaceTest {
    private fun place(vararg f: Any?) = deckWindowPlace(JSONArray(f.toList()))

    private fun assertInside(what: String, p: DeckWindowPlace) {
        assertTrue("$what: $p", p.x in 0f..0.98f && p.y in 0f..0.98f)
        assertTrue("$what: $p", p.w >= 0.02f && p.h >= 0.02f)
        assertTrue("$what: $p", p.x + p.w <= 1.0001f && p.y + p.h <= 1.0001f)
    }

    @Test
    fun aWindowInsideItsDisplayIsWhereItIs() =
        assertEquals(DeckWindowPlace(0.25f, 0.5f, 0.5f, 0.25f), place(0.25, 0.5, 0.5, 0.25))

    @Test
    fun aWindowAtTheRightOrBottomEdgeIsAPlaceAndNotACrash() {
        assertInside("right edge", place(0.987, 0.166, 0.417, 0.569))
        assertInside("bottom edge", place(0.166, 0.995, 0.417, 0.569))
        assertInside("the corner", place(1.0, 1.0, 0.5, 0.5))
        assertInside("off the display", place(2, 2, 2, 2))
        assertInside("off the other side", place(-1, -1, 0.5, 0.5))
    }

    @Test
    fun missingNumbersGiveAPlaceToo() {
        assertInside("nothing", place())
        assertInside("only a corner", place(0.4, 0.4))
        assertInside("nulls", place(null, 0.1, null, 0.3))
        assertInside("words", place("a", "b", "c", "d"))
    }
}
