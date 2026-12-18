// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

// The Cursor page says how the pointer comes here once: the page head states it, the note adds only
// the way back, and the switch row carries no third copy.
class CursorPageTest {
    private fun page(): String {
        val src = File("src/main/java/com/twindesk/android/MainActivity.kt").readText()
        return src.substringAfter("private fun CursorPage(").substringBefore("\n// ---- Keyboard ----")
    }

    @Test fun thePointerInstructionIsStatedOnce() {
        assertEquals(1, Regex("Move the pointer").findAll(page()).count())
    }
}
