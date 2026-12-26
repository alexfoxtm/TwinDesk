// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ActivityPageTest {
    @Test
    fun previewKeepsSurrogatePairsIntactAtTheBoundary() {
        val prefix = "a".repeat(139)
        val entry = ActivityEntry(0, "clip", "", prefix + "\uD83D\uDE00")
        assertEquals(prefix + "…", entry.preview)
        val bmp = "a".repeat(140)
        assertEquals(bmp, entry.copy(text = bmp).preview)
    }

    @Test
    fun previewElidesOnlyPastTheBoundaryAndLeavesCopyTextIntact() {
        val prefix = "a".repeat(139) + "\n"
        val entry = ActivityEntry(0, "clip", "", prefix)
        assertEquals("a".repeat(139) + " ", entry.preview)
        val text = prefix + "extra\n".repeat(4000)
        val long = entry.copy(text = text)
        assertEquals(entry.preview + "…", long.preview)
        assertEquals(text, long.text)
        assertTrue(long.copyable)
        assertFalse(long.copy(truncated = true).copyable)
    }
}
