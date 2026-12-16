// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import java.util.concurrent.ExecutorService
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PairSyncTest {
    @Test fun reconnectRefreshesSharedValuesWhenSwitchesMatch() {
        val core = core()
        try {
            val socket = RecordingSocket()
            core.link.write("host", Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0))
            core.link.write("ws", socket)
            core.link.write("state", "connected")
            core.store.setPrefsString("value.pace", "fast")
            core.store.setFlag("screen.smooth", true)
            val before = core.version.value
            val snapshot = JSONObject("""{"all":{"clipboard":{"in":false,"out":false},"values":{"pace":"steady"}}}""")

            assertTrue(core.sync.onMessage(Proto.T.PAIR_SYNC, snapshot))
            assertEquals("steady", core.sync.value("pace"))
            assertEquals(before + 1, core.version.value)

            assertEquals("1080", core.sync.value("res"))
            val values = snapshot.getJSONObject("all").getJSONObject("values")
            values.put("res", 2160)
            assertTrue(core.sync.onMessage(Proto.T.PAIR_SYNC, snapshot))
            assertEquals("2160", core.sync.value("res"))
            assertEquals("resolution alone", before + 2, core.version.value)
            assertTrue(core.sync.onMessage(Proto.T.PAIR_SYNC, snapshot))
            assertEquals("identical replay", before + 2, core.version.value)

            values.put("pace", "fast").put("res", 1440)
            assertTrue(core.sync.onMessage(Proto.T.PAIR_SYNC, snapshot))
            assertEquals("fast", core.sync.value("pace"))
            assertEquals("1440", core.sync.value("res"))
            assertEquals("both values together", before + 3, core.version.value)

            var revision = core.version.value
            for ((key, value) in listOf("keyboard" to true, "speed" to 1.5, "reverseScroll" to true, "ble" to false, "gestures" to false)) {
                values.put(key, value)
                assertTrue(core.sync.onMessage(Proto.T.PAIR_SYNC, snapshot))
                assertEquals(value.toString(), core.sync.value(key))
                revision++
                assertEquals("$key alone", revision, core.version.value)
                assertTrue(core.sync.onMessage(Proto.T.PAIR_SYNC, snapshot))
                assertEquals("$key replay", revision, core.version.value)
            }

            assertTrue(core.sync.onMessage(Proto.T.PAIR_SYNC, JSONObject("""{"key":"res","value":1080}""")))
            assertEquals("1080", core.sync.value("res"))
            assertEquals("single key", revision + 1, core.version.value)
            assertTrue(core.store.flag("screen.smooth", false))
            assertTrue(socket.frames.none { JSONObject(it).optString("t") == Proto.T.PAIR_SYNC })
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun aForgottenPairKeepsNoSwitchesForANewPairingWithTheSameId() {
        val core = core()
        try {
            val id = "mac-same-id"
            val first = Host(id, "Mac", "mac", "192.0.2.1", 47800, "fp-one", "token-one", 0)
            core.store.putHost(first)
            core.store.setPairSync(id, JSONObject().put("clipboard", JSONObject().put("out", true)))
            core.store.setFlag("clip.send", false)

            core.forget(id)

            assertNull("Forget keeps no shared switches for that id", core.store.pairSync(id))
            val second = Host(id, "Mac again", "mac", "192.0.2.2", 47800, "fp-two", "token-two", 0)
            core.store.putHost(second)
            core.sync.onWelcome(second)
            assertFalse("a new pairing under the same id inherited the old clipboard grant",
                core.store.flag("clip.send", false))
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun aDeviceMetForTheFirstTimeStartsWithEverySwitchOff() {
        val core = core()
        try {
            val host = Host("mac-fresh", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0)
            core.store.putHost(host)
            core.store.setFlag("clip.send", true)
            core.store.setFlag("notifs.receive", true)

            core.sync.onWelcome(host)

            assertEquals("a new pairing does not inherit the previous clipboard grant", false, core.store.flag("clip.send", false))
            assertEquals(false, core.store.flag("notifs.receive", false))
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun theSamePairingReconnectingStillGetsItsSwitchesBack() {
        val core = core()
        try {
            val host = Host("mac-reconnect", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0)
            core.store.putHost(host)
            core.store.setPairSync(host.id, JSONObject().put("clipboard", JSONObject().put("out", true)))
            core.store.setFlag("clip.send", false)

            core.sync.onWelcome(host)

            assertTrue("the same saved pair keeps its shared switch", core.store.flag("clip.send", false))
            assertNotNull(core.store.pairSync(host.id))
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // A pair.sync already on its way when the computer was forgotten writes nothing back.
    @Test fun aMessageQueuedBeforeAForgetLeavesNoSwitchesBehind() {
        val core = core()
        try {
            val host = Host("mac-gone", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0)
            core.store.putHost(host)
            core.link.write("host", host)
            core.link.write("ws", RecordingSocket())
            core.link.write("state", "connected")
            val m = JSONObject().put("t", Proto.T.PAIR_SYNC).put("feature", "clipboard").put("dir", "in").put("on", true)
            core.sync.onMessage(Proto.T.PAIR_SYNC, m)
            assertNotNull("saved while it is paired", core.store.pairSync(host.id))
            core.store.forgetHost(host.id)
            core.sync.onMessage(Proto.T.PAIR_SYNC, m)
            assertEquals(null, core.store.pairSync(host.id))
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
