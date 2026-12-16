// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A person's Forget drops every direction of a device. A refused token drops only that direction's
// credential and says nothing about the reverse token, which is its own pairing.
package com.twindesk.android

import java.util.concurrent.ExecutorService
import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29], manifest = Config.NONE)
class ForgetDirectionsTest {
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

    private fun reversePaired(core: Core): Host {
        val h = Host("phone", "Phone", "android", "192.0.2.1", 47806, "fp", "token", 0)
        core.store.putHost(h, Peer.HOSTS)
        core.peer.onWelcome(h) // writes the reverse guest token
        assertTrue(guest(core, h.id) != null)
        return h
    }

    @Test fun aPersonsForgetDropsEveryDirection() = use { core ->
        val h = reversePaired(core)

        core.forget(h.id)

        assertFalse("the reverse guest token survived a person's Forget", guest(core, h.id) != null)
        assertTrue(core.store.hosts(Peer.HOSTS).none { it.id == h.id })
    }

    @Test fun aRefusedTokenLeavesTheOppositeDirectionAlone() = use { core ->
        val h = reversePaired(core)

        core.onClosed(h, Proto.E.BAD_TOKEN)

        assertTrue("the reverse direction has its own token", guest(core, h.id) != null)
    }
}
