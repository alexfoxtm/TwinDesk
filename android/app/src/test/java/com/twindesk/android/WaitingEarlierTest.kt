// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A waiting send belongs to one pairing lifetime. The page says "From an earlier pairing" and
// offers no Resume when the saved record for its computer is another pairing, using the same
// comparison the sender uses.
package com.twindesk.android

import java.util.concurrent.ExecutorService
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class WaitingEarlierTest {
    private fun use(block: (Core) -> Unit) {
        val core = core()
        try { block(core) } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun theSavedPairingIsNotEarlier() = use { core ->
        val host = Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0)
        core.store.putHost(host)
        val saved = core.store.hosts().first()
        val w = Files.Waiting("1", emptyList(), "file.txt", "", saved.id, saved.name, paused = false, at = 0, pair = saved.pairLifetime)

        assertFalse(core.files.waitingEarlier(w))
        assertTrue(core.files.waitingGoes(w, saved))
    }

    @Test fun anotherPairingUnderTheSameIdIsEarlier() = use { core ->
        val host = Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0)
        core.store.putHost(host)
        val saved = core.store.hosts().first()
        val w = Files.Waiting("1", emptyList(), "file.txt", "", saved.id, saved.name, paused = true, at = 0, pair = "an-older-lifetime")

        assertTrue(core.files.waitingEarlier(w))
        assertFalse(core.files.waitingGoes(w, saved))
    }

    @Test fun noSavedComputerIsEarlier() = use { core ->
        val w = Files.Waiting("1", emptyList(), "file.txt", "", "gone", "Gone", paused = false, at = 0, pair = "life")

        assertTrue(core.files.waitingEarlier(w))
    }

    @Test fun afterForgetItIsEarlier() = use { core ->
        val host = Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0)
        core.store.putHost(host)
        val saved = core.store.hosts().first()
        val w = Files.Waiting("1", emptyList(), "file.txt", "", saved.id, saved.name, paused = false, at = 0, pair = saved.pairLifetime)
        core.store.forgetHost(saved.id)

        assertTrue(core.files.waitingEarlier(w))
    }
}
