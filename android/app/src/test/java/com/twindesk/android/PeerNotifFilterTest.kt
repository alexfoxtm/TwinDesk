// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications › Apps decides which apps' notifications leave this phone, for the other phone of
// Connect with Android as for the computer: an allow list sends only the apps on it.
package com.twindesk.android

import android.app.Notification
import android.os.Process
import android.os.SystemClock
import android.service.notification.StatusBarNotification
import java.util.concurrent.ExecutorService
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PeerNotifFilterTest {
    @Test fun anAllowListSendsOnlyItsApps() = withPeer { core, ws ->
        core.store.setPrefsString("notifs.filter", "allow")
        core.store.setPrefsSet("notifs.allowed", setOf("fixture.allowed"))

        post(core, "fixture.other", 1)
        assertEquals("an app that is not on the list was sent", emptyList<String>(), apps(ws))

        post(core, "fixture.allowed", 2)
        assertEquals(listOf("fixture.allowed"), apps(ws))
    }

    @Test fun aBlockListStillHoldsBackOnlyTheMutedApps() = withPeer { core, ws ->
        core.store.setPrefsSet("notifs.muted", setOf("fixture.muted"))
        post(core, "fixture.muted", 1)
        post(core, "fixture.other", 2)
        assertEquals(listOf("fixture.other"), apps(ws))
    }

    private fun apps(ws: PeerServer.Ws) = ws.sentMessages().filter { it.optString("t") == "notif" }.map { it.getString("app") }

    private fun post(core: Core, pkg: String, id: Int) {
        val n = Notification().apply { extras.putCharSequence(Notification.EXTRA_TITLE, "Fixture $id") }
        @Suppress("DEPRECATION")
        core.peer.notifPosted(StatusBarNotification(pkg, pkg, id, null, Process.myUid(), 0, 0, n, Process.myUserHandle(), id.toLong()), core.notifs)
    }

    private fun withPeer(block: (Core, PeerServer.Ws) -> Unit) {
        val core = core()
        try {
            SystemClock.setCurrentTimeMillis(3_000) // past the initial notification dedupe window
            val ws = peerSocket()
            core.peer.write("hostWs", ws)
            core.peer.write("role", "host")
            core.peer.write("peerId", "phone-a")
            block(core, ws)
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
