// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Looper
import java.time.Duration
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock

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

    @Test fun staleCachedLevelWaitsForAFreshReport() = withMedia { core, socket ->
        core.dev.write("computer", JSONObject("""{"volume":0.9,"can":{"volume":true}}"""))
        core.pcMedia.computerVolumeChanged()
        shadowOf(Looper.getMainLooper()).idle()
        socket.frames.clear()
        // The computer lowered itself to 10% while the desktop was no longer polling: the cached
        // 90% is older than one poll interval, so Volume down must not send an absolute 85%.
        ShadowSystemClock.advanceBy(Duration.ofMillis(65_000L + 1_000))
        core.pcMedia.control("volumeDown")
        shadowOf(Looper.getMainLooper()).idle()
        val first = socket.frames.map(::JSONObject).filter { it.optString("t") == "dev.do" && it.optString("do") == "volume" }
        assertTrue(first.isEmpty())

        // The fresh 10% report fulfils the waiting tap at 5%.
        core.dev.write("computer", JSONObject("""{"volume":0.1,"can":{"volume":true}}"""))
        core.pcMedia.computerVolumeChanged()
        shadowOf(Looper.getMainLooper()).idle()
        val levels = socket.frames.map(::JSONObject)
            .filter { it.optString("t") == "dev.do" && it.optString("do") == "volume" }
            .map { it.getDouble("level") }
        assertEquals(listOf(0.05), levels)
    }

    @Test fun lateReportBehindTargetDoesNotBecomeBaseline() = withMedia { core, socket ->
        core.pcMedia.control("volumeUp")
        core.pcMedia.control("volumeUp")
        socket.frames.clear()
        // The 55% report for the first tap arrives after the second tap already sent 60%: the next
        // Volume up steps from 60%, not from the late 55% again.
        core.dev.write("computer", JSONObject("""{"volume":0.55,"can":{"volume":true}}"""))
        core.pcMedia.computerVolumeChanged()
        core.pcMedia.control("volumeUp")
        val levels = socket.frames.map(::JSONObject)
            .filter { it.optString("t") == "dev.do" && it.optString("do") == "volume" }
            .map { it.getDouble("level") }
        assertEquals(listOf(0.65), levels)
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
        // Mark the 0.5 report fresh so the first step has a current baseline.
        core.pcMedia.computerVolumeChanged()
        socket.frames.clear()
        try {
            block(core, socket)
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
