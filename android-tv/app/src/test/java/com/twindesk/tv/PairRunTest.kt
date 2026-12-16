// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A pairing answer commits only in the run it was asked in: pairing again or cancelling starts a new
// run, and the old answer owns nothing.
package com.twindesk.tv

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PairRunTest {
    @Test
    fun onlyTheLatestRunOwnsAnAnswer() {
        val runs = PairingRun()
        val first = runs.start()
        assertTrue(runs.owns(first))
        val second = runs.start()
        assertFalse("an answer from the earlier pairing", runs.owns(first))
        assertTrue(runs.owns(second))
        runs.cancel()
        assertFalse("an answer after Cancel", runs.owns(second))
    }
}
