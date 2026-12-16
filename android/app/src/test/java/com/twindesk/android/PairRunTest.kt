// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A prompt or key write carries the pairing generation it began in. Forget moves it for that id,
// a new welcome moves it too, and another computer's Forget leaves it alone.
package com.twindesk.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PairRunTest {
    @Test fun workCommitsOnlyIntoThePairingItBeganIn() {
        val run = PairRun()
        val first = run.begin("mac")
        assertTrue(run.owns("mac", first))

        run.forget("other")
        assertTrue("another computer's Forget is not this pairing", run.owns("mac", first))

        run.forget("mac")
        assertFalse("Forget ends the pairing", run.owns("mac", first))

        val second = run.begin("mac")
        assertFalse("a new welcome is a new lifetime", run.owns("mac", first))
        assertTrue(run.owns("mac", second))
    }
}
