// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A waiting send saved by the released app named only the host. It is adopted once by the saved
// pairing's lifetime; an entry the new app wrote with no pairing waits for a Remove.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Test

class WaitingPairTest {
    private val host = Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0, pairLifetime = "life-1")

    @Test fun aReleasedEntryIsAdoptedByTheSavedPairing() {
        assertEquals("life-1" to true, Files.waitingPair("", hasPairField = false, host = host, legacy = "old"))
    }

    @Test fun anEntryWithNoPairingStaysForARemove() {
        assertEquals("" to false, Files.waitingPair("", hasPairField = true, host = host, legacy = "old"))
    }

    @Test fun aTokenDerivedValueConvertsOnlyForTheRecordThatProvesIt() {
        assertEquals("life-1" to true, Files.waitingPair("old", hasPairField = true, host = host, legacy = "old"))
        assertEquals("other" to false, Files.waitingPair("other", hasPairField = true, host = host, legacy = "old"))
    }

    @Test fun noSavedHostConvertsNothing() {
        assertEquals("old" to false, Files.waitingPair("old", hasPairField = true, host = null, legacy = "old"))
        assertEquals("" to false, Files.waitingPair("", hasPairField = false, host = null, legacy = ""))
    }
}
