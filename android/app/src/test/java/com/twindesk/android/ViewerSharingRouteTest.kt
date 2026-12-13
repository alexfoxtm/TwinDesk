// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Web.kt: a pointer-only screen.state (the Mac's overlay, mac/pointer-feed.js) is not a sharing
// state. It must not clear the sharing route or retire the viewer's retry budget, while a real
// Stop, a disconnect and a replaced route still end that sharing.
package com.twindesk.android

import android.os.Looper
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ViewerSharingRouteTest {
    private val host = Host("fixture", "Fixture", "mac", "192.0.2.1", 47800, "fixture-pin", "fixture-token", 0)

    private fun connect(core: Core, socket: WebSocket) {
        core.link.write("ws", socket)
        core.link.write("host", host)
        core.link.write("state", "connected")
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun pointerOnly() = msg("screen.state", "pointer" to JSONObject().put("x", 0.5).put("y", 0.5))

    @Test
    fun pointerOnlyUpdateKeepsTheSharingRouteAndRetry() {
        val core = core()
        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        val screen = core.screen

        core.onMessage(msg("screen.state", "on" to true), route, socket)
        idle()
        assertEquals(route.marker, screen.read("sharingRoute"))

        val retry = screen.read("viewerRetry") as ViewerRetry
        retry.opened(Any(), host, route)
        val generation = retry.read("generation")

        core.onMessage(pointerOnly(), route, socket)
        idle()
        assertEquals("a pointer-only update is not a Stop", route.marker, screen.read("sharingRoute"))
        assertEquals("a pointer-only update keeps the retry", generation, retry.read("generation"))
    }

    @Test
    fun stopDisconnectAndReplacedRouteStillEndSharing() {
        val core = core()
        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        val screen = core.screen
        core.onMessage(msg("screen.state", "on" to true), route, socket)
        idle()

        // A replaced socket no longer accepts the old route: its Stop changes nothing.
        val next = RecordingSocket()
        core.link.write("ws", next)
        core.onMessage(msg("screen.state", "on" to false), route, socket)
        idle()
        assertEquals("a stale route is not the sharing state", route.marker, screen.read("sharingRoute"))

        // The real Stop on the live route ends it.
        val live = requireNotNull(core.link.currentTrustedRoute())
        core.onMessage(msg("screen.state", "on" to false), live, next)
        idle()
        assertNull(screen.read("sharingRoute"))

        // A disconnect ends it as well.
        core.onMessage(msg("screen.state", "on" to true), live, next)
        idle()
        assertEquals(live.marker, screen.read("sharingRoute"))
        screen.onLinkClosed(host, retain = false)
        assertNull(screen.read("sharingRoute"))
    }
}
