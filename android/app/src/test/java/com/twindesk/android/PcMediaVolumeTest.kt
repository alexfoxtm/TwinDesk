// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Looper
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PcMediaVolumeTest {
    @Test fun volumeActionsSendNormalizedComputerLevels() = withMedia { core, socket ->
        core.pcMedia.control("volumeDown")
        core.pcMedia.control("volumeUp")
        val messages = socket.frames.map(::JSONObject)
        assertEquals(listOf("dev.do", "dev.do"), messages.map { it.getString("t") })
        assertEquals(listOf("volume", "volume"), messages.map { it.getString("do") })
        assertEquals(listOf(0.45, 0.50), messages.map { it.getDouble("level") })
        assertTrue(messages.none { it.has("stream") })
    }

    @Test fun volumeActionRequiresAnEnabledLiveComputerVolume() = withMedia { core, socket ->
        core.dev.write("computer", JSONObject("""{"volume":0.5,"can":{"volume":false}}"""))
        core.pcMedia.control("volumeUp")
        assertTrue(socket.frames.isEmpty())

        core.dev.write("computer", JSONObject("""{"volume":0.5,"can":{"volume":true}}"""))
        val replacement = RecordingSocket()
        core.link.write("ws", replacement)
        core.pcMedia.control("volumeUp")
        assertTrue(replacement.frames.isEmpty())
    }

    private fun withMedia(block: (Core, RecordingSocket) -> Unit) {
        val core = core()
        val socket = RecordingSocket()
        core.link.write("ws", socket)
        core.link.write("state", "connected")
        core.dev.write("computer", JSONObject("""{"volume":0.5,"can":{"volume":true}}"""))
        // Exercise the action decision without starting Android's notification and media services.
        core.store.setFlag("pcmedia.notif", false)
        core.pcMedia.onMessage(Proto.T.PC_MEDIA, JSONObject("""{"title":"Track"}"""))
        shadowOf(Looper.getMainLooper()).idle()
        core.store.setFlag("pcmedia.notif", true)
        socket.frames.clear()
        try {
            block(core, socket)
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
