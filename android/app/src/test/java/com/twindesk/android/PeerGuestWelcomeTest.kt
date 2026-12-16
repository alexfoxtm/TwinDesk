// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The guest's reverse token is written in one step under the store lock, only while the exact saved
// pair that authenticated the connection is still saved. A first pairing works; a reconnect of the
// same pair works; a Forget or a re-pair under the same id gets no write.
package com.twindesk.android

import java.util.concurrent.ExecutorService
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29], manifest = Config.NONE)
class PeerGuestWelcomeTest {
    private fun guest(core: Core, id: String): JSONObject? =
        runCatching { JSONObject(core.store.prefsString("peerGuests", "{}")).optJSONObject(id) }.getOrNull()

    private fun use(block: (Core) -> Unit) {
        val core = core()
        try { block(core) } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun aFirstPairingStillGetsItsReverseToken() = use { core ->
        val h = Host("phone", "Phone", "android", "192.0.2.1", 47806, "fp", "token", 0)
        core.store.putHost(h, Peer.HOSTS)

        core.peer.onWelcome(h)

        assertTrue(guest(core, h.id) != null)
    }

    @Test fun aReconnectOfTheSamePairStillGetsItsReverseToken() = use { core ->
        val h = Host("phone", "Phone", "android", "192.0.2.1", 47806, "fp", "token", 0)
        core.store.putHost(h, Peer.HOSTS)
        core.peer.onWelcome(h)

        core.peer.onWelcome(h)

        assertTrue(guest(core, h.id) != null)
    }

    @Test fun aWelcomeFromAForgottenPairWritesNothing() = use { core ->
        val h = Host("phone", "Phone", "android", "192.0.2.1", 47806, "fp", "token", 0)
        core.store.putHost(h, Peer.HOSTS)
        core.peer.onWelcome(h)

        core.peer.forget(h.id)
        core.peer.onWelcome(h)

        assertFalse(guest(core, h.id) != null)
    }

    @Test fun aWelcomeFromAnOldPairingDoesNotOverwriteTheNewOne() = use { core ->
        val h = Host("phone", "Phone", "android", "192.0.2.1", 47806, "fp", "token", 0)
        core.store.putHost(h, Peer.HOSTS)
        core.peer.onWelcome(h)
        val before = guest(core, h.id)?.optString("tokenHash")
        core.store.putHost(h.copy(fp = "fp-two", token = "token-two"), Peer.HOSTS)

        core.peer.onWelcome(h)

        assertEquals("the old welcome replaced the new pairing's reverse token", before, guest(core, h.id)?.optString("tokenHash"))
    }
}
