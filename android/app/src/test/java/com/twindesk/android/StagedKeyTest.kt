// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A staged "Add phone" key belongs to the saved pair that asked for it. A late answer or a failed
// prompt deletes only its own key, never the one a new pairing staged under the same id, and a
// reconnect of the same saved pair keeps the staged key.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StagedKeyTest {
    private val deleted = mutableListOf<String>()
    private val staged = StagedKey { deleted += it }

    @Test fun aReconnectOfTheSamePairKeepsTheStagedKey() {
        staged.stage("mac", "k-one", "pair-one")

        assertTrue(staged.saved("mac", "k-one", "pair-one", ok = true))

        assertEquals(emptyList<String>(), deleted)
    }

    @Test fun aNewPairingRetiresTheStagedKey() {
        staged.stage("mac", "k-one", "pair-one")

        assertFalse(staged.saved("mac", "k-one", "pair-two", ok = true))

        assertEquals(listOf("k-one"), deleted)
    }

    @Test fun aStaleEnrolmentDeletesOnlyItsOwnKey() {
        staged.stage("mac", "k-a", "pair-a")
        staged.stage("mac", "k-b", "pair-b") // a new pairing staged its key under the same id

        staged.abandon("mac", "k-a")

        assertEquals("only A's key went", listOf("k-a"), deleted)
        assertTrue("B's key is still staged and still saves", staged.saved("mac", "k-b", "pair-b", ok = true))
    }

    @Test fun aLateAnswerForTheOldPairingKeepsTheNewStagedKey() {
        staged.stage("mac", "k-a", "pair-a")
        staged.stage("mac", "k-b", "pair-b")

        assertFalse(staged.saved("mac", "k-a", "pair-a", ok = true))

        assertEquals("a reply that matches no staged key deletes nothing", emptyList<String>(), deleted)
        assertTrue(staged.saved("mac", "k-b", "pair-b", ok = true))
    }

    @Test fun aDuplicateAnswerAfterASaveDeletesNothing() {
        staged.stage("mac", "k-one", "pair-one")
        assertTrue(staged.saved("mac", "k-one", "pair-one", ok = true))

        assertFalse(staged.saved("mac", "k-one", "pair-one", ok = true))

        assertEquals("the saved live key was not deleted again", emptyList<String>(), deleted)
    }

    @Test fun anUnmatchedAnswerDoesNotNameAnotherComputersKey() {
        staged.stage("mac", "k-one", "pair-one")

        assertFalse(staged.saved("other", "k-one", "pair-one", ok = true))

        assertEquals(emptyList<String>(), deleted)
        assertTrue("the owner's key still saves", staged.saved("mac", "k-one", "pair-one", ok = true))
    }

    @Test fun aForgetRetiresTheStagedKey() {
        staged.stage("mac", "k-one", "pair-one")

        staged.forget("mac")

        assertEquals(listOf("k-one"), deleted)
        assertFalse(staged.saved("mac", "k-one", "pair-one", ok = true))
    }
}
