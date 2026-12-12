// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import java.util.concurrent.ExecutorService
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PairSyncTest {
    @Test fun reconnectRefreshesPaceAndResolutionWhenSwitchesMatch() {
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

            assertTrue(core.sync.onMessage(Proto.T.PAIR_SYNC, JSONObject("""{"key":"res","value":1080}""")))
            assertEquals("1080", core.sync.value("res"))
            assertEquals("single key", before + 4, core.version.value)
            assertTrue(core.store.flag("screen.smooth", false))
            assertTrue(socket.frames.none { JSONObject(it).optString("t") == Proto.T.PAIR_SYNC })
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
