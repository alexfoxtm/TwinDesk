// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The fold settle is drawing only: a pane may start further from the crease, but never crosses it,
// and at the end of the animation it is exactly where layout put it.
package com.twindesk.android

import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class FoldSettleTest {
    @Test
    fun aPaneNeverCrossesTheBandWhileItSettles() {
        val distance = 36
        val bands = listOf(
            IntRect(390, 0, 410, 1000), // book: a vertical band
            IntRect(0, 481, 800, 496), // tabletop: a horizontal band
        )
        for (band in bands) {
            val panes = if (band.width < band.height) {
                listOf(IntRect(0, 0, band.left, 1000), IntRect(band.right, 0, 800, 1000))
            } else {
                listOf(IntRect(0, 0, 800, band.top), IntRect(0, band.bottom, 800, 1000))
            }
            for (pane in panes) {
                var progress = 0f
                while (progress <= 1f) {
                    val moved = pane.translate(settleOffset(pane, band, progress, distance))
                    assertFalse("$pane crosses $band at $progress: $moved", moved.overlaps(band))
                    progress += 0.05f
                }
            }
        }
    }

    @Test
    fun settlingEndsAtTheFinalPlaceAndAFlatWindowNeverMoves() {
        val band = IntRect(390, 0, 410, 1000)
        val right = IntRect(410, 0, 800, 1000)
        val left = IntRect(0, 0, 390, 1000)
        assertEquals(IntOffset.Zero, settleOffset(right, band, 1f, 36))
        assertEquals(IntOffset.Zero, settleOffset(left, band, 1f, 36))
        // Unfolding back to flat has no band: only the alpha fades.
        assertEquals(IntOffset.Zero, settleOffset(right, null, 0f, 36))
        assertEquals(IntOffset(36, 0), settleOffset(right, band, 0f, 36))
        assertEquals(IntOffset(-36, 0), settleOffset(left, band, 0f, 36))
    }
}
