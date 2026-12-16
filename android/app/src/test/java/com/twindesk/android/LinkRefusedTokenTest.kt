// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A refused token is a Forget for that pair: its laptop watch stops and its waiting state goes,
// in the same call that drops the saved pair.
package com.twindesk.android

import java.util.concurrent.ExecutorService
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class LinkRefusedTokenTest {
    @Test fun aRefusedTokenForgetsThatPairsWaitingState() {
        val core = core()
        try {
            val h = Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0)
            core.store.putHost(h)
            val link = core.link
            link.write("host", h)
            val forgotten = mutableListOf<String>()
            link.write("pairForgotten", { id: String -> forgotten += id })
            val removed = mutableListOf<String>()
            link.write("laptopPower", object : LaptopPowerHook {
                override fun watch(route: Link.TrustedRoute, ping: JSONObject): JSONObject? = null
                override fun observe(route: Link.TrustedRoute, ping: JSONObject, receivedWall: Long) {}
                override fun pairRemoved(host: Host) { removed += host.id }
            })
            val onError = Link::class.java.getDeclaredMethod("onError", JSONObject::class.java)
                .apply { isAccessible = true }

            onError.invoke(link, JSONObject().put("t", Proto.T.ERROR).put("code", Proto.E.BAD_TOKEN))

            assertEquals(listOf(h.id), forgotten)
            assertEquals(listOf(h.id), removed)
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
