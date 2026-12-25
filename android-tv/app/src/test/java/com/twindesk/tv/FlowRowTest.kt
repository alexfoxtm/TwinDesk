// TwinDesk — GPL-3.0, see LICENSE.
// A row of buttons takes a second line when the text is large, and never drops or squeezes one.
package com.twindesk.tv

import org.junit.Assert.assertEquals
import org.junit.Test

class FlowRowTest {
    @Test
    fun whatFitsStaysOnOneLine() {
        assertEquals(listOf(0), lineStarts(listOf(300, 200, 100), 600))
        assertEquals(emptyList<Int>(), lineStarts(emptyList(), 600))
    }

    @Test
    fun theButtonThatDoesNotFitStartsTheNextLine() {
        assertEquals(listOf(0, 2), lineStarts(listOf(300, 200, 101), 600))
        assertEquals(listOf(0, 1, 2), lineStarts(listOf(400, 400, 400), 600))
    }

    @Test
    fun oneWiderThanTheRowGetsALineOfItsOwn() {
        assertEquals(listOf(0, 1), lineStarts(listOf(700, 100), 600))
        assertEquals(listOf(0, 1, 2), lineStarts(listOf(100, 700, 100), 600))
    }

    @Test
    fun aLineStartsOnTheRightInARightToLeftLanguage() {
        assertEquals(listOf(0, 300), listOf(lineX(0, 300, 600, false), lineX(300, 200, 600, false)))
        assertEquals(listOf(300, 100), listOf(lineX(0, 300, 600, true), lineX(300, 200, 600, true)))
    }
}
