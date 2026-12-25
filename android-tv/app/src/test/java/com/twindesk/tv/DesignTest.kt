// TwinDesk — GPL-3.0, see LICENSE.
// The TV's sizes are the Material scale of DESIGN.md, and its TV rules hold: nothing that matters at
// the edge of the picture, no type under 15 sp. Views have no theme to check, so the source is read.
package com.twindesk.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class DesignTest {
    private val doc = File("../../DESIGN.md").readText()
    private fun scale(kind: String) = Regex("(?m)^material\\.$kind((?: \\d+)+)$").find(doc)!!.groupValues[1].trim().split(' ').map { it.toFloat() }
    private fun tokens(holder: Any) = holder.javaClass.declaredFields.filter { it.name.matches(Regex("s\\d+")) }
        .associate { it.isAccessible = true; it.name.drop(1).toFloat() to (it.get(null) as Number).toFloat() }

    @Test
    fun theTokensAreTheMaterialScale() {
        for ((kind, found) in mapOf("space" to tokens(Space), "font" to tokens(TypeSize))) {
            assertEquals("$kind steps", scale(kind).filter { kind != "font" || it >= 15f }.sorted(), found.keys.sorted())
            for ((name, value) in found) assertEquals("$kind s$name", name, value)
        }
        val radius = Regex("name=\"button_radius\">(\\d+)dp<").find(File("src/main/res/values/dimens.xml").readText())!!.groupValues[1].toFloat()
        assertTrue("$radius", radius in scale("radius"))
    }

    @Test
    fun theScreensKeepTheSafeAreaAndTheTokens() {
        assertTrue(SafeArea.SIDES >= 48 && SafeArea.TOP_BOTTOM >= 27)
        val main = File("src/main/java/com/twindesk/tv/MainActivity.kt").readText()
        val viewer = File("src/main/java/com/twindesk/tv/ViewerActivity.kt").readText()
        assertTrue("the rail", "setPadding(px(SafeArea.SIDES), px(SafeArea.TOP_BOTTOM), px(Space.s24), px(SafeArea.TOP_BOTTOM))" in main)
        assertTrue("the page", "setPadding(px(Space.s24), px(SafeArea.TOP_BOTTOM), px(SafeArea.SIDES), px(SafeArea.TOP_BOTTOM))" in main)
        assertTrue("the viewer's bar", "bottomMargin = px(SafeArea.TOP_BOTTOM)" in viewer)
        // A padding or a type size is a token, except the pairing code (optical).
        for (line in (main + viewer).lines().filter { "optical:" !in it }) {
            assertTrue(line, !Regex("textSize = \\d").containsMatchIn(line))
            // The bare numbers left in the call; every other one is inside a token's name.
            for (m in Regex("(?:setPadding|setMargins)\\([^;]*").findAll(line)) assertTrue(line, !Regex("(?<![\\w.])[1-9]\\d*").containsMatchIn(m.value.substringBefore(") }")))
        }
    }

    // The remote scrolls only what holds the focus: a page without a button takes it itself, and Left
    // still leads back to the page's own tab.
    @Test
    fun aPageWithoutButtonsCanBeScrolledAndLeft() {
        val main = File("src/main/java/com/twindesk/tv/MainActivity.kt").readText()
        assertTrue("OK goes into the page", "else (firstInBody() ?: scroller).requestFocus()" in main)
        assertTrue("the page takes the focus", "if (firstInBody() == null) scroller.isFocusable = true" in main)
        assertTrue("and gives it back", "scroller.isFocusable = false }" in main)
        assertTrue("the way back goes to its tab, on either side", "scroller.nextFocusRightId = own else scroller.nextFocusLeftId = own" in main)
        assertTrue("the focus shows", "setBackgroundResource(R.drawable.page_focus)" in main)
    }
}
