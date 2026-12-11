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
        // The first tap has no sent level to chain from: it asks for a fresh report and sends nothing.
        core.pcMedia.control("volumeDown")
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(volumeFrames(socket).isEmpty())
        // The fresh 50% report answers it at 45%; a second tap before the next report chains to 50%.
        report(core, 0.5)
        core.pcMedia.control("volumeUp")
        val messages = volumeFrames(socket)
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

    @Test fun recentReportIsNotABaseline() = withMedia { core, socket ->
        report(core, 0.9)
        socket.frames.clear()
        // Three seconds old is still no proof: the desktop can be lowered locally right after a
        // report and does not keep sending its level unless recently asked. Volume down must not
        // send an absolute 85% from the cached 90%.
        ShadowSystemClock.advanceBy(Duration.ofMillis(3_000))
        core.pcMedia.control("volumeDown")
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(volumeFrames(socket).isEmpty())

        // The fresh report answers the tap, and only then does it step down from the real level.
        report(core, 0.1)
        assertEquals(listOf(0.05), volumeFrames(socket).map { it.getDouble("level") })
    }

    @Test fun staleCachedLevelWaitsForAFreshReport() = withMedia { core, socket ->
        report(core, 0.9)
        socket.frames.clear()
        // The computer lowered itself to 10% while the desktop was no longer polling: the cached
        // 90% is older than one poll interval, so Volume down must not send an absolute 85%.
        ShadowSystemClock.advanceBy(Duration.ofMillis(65_000L + 1_000))
        core.pcMedia.control("volumeDown")
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(volumeFrames(socket).isEmpty())

        // The fresh 10% report fulfils the waiting tap at 5%.
        report(core, 0.1)
        assertEquals(listOf(0.05), volumeFrames(socket).map { it.getDouble("level") })
    }

    @Test fun lateReportBehindTargetDoesNotBecomeBaseline() = withMedia { core, socket ->
        core.pcMedia.control("volumeUp")
        report(core, 0.5)
        core.pcMedia.control("volumeUp")
        socket.frames.clear()
        // The 55% report for the first tap arrives after the second tap already sent 60%: the next
        // Volume up steps from 60%, not from the late 55% again.
        report(core, 0.55)
        core.pcMedia.control("volumeUp")
        assertEquals(listOf(0.65), volumeFrames(socket).map { it.getDouble("level") })
    }

    @Test fun replayWhileWaitingIsNotABaseline() = withMedia { core, socket ->
        // A replay with nothing waiting sends nothing.
        report(core, 0.9, ask = true)
        assertTrue(volumeFrames(socket).isEmpty())
        // A read 90% is the baseline the tap waits for.
        report(core, 0.9)
        socket.frames.clear()
        core.pcMedia.control("volumeDown")
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(volumeFrames(socket).isEmpty())
        // The replay of the same 90% is not a reading: the waiting tap stays silent.
        report(core, 0.9, ask = true)
        assertTrue(volumeFrames(socket).isEmpty())
        // The fresh 10% answers the tap at 5%.
        report(core, 0.1)
        assertEquals(listOf(0.05), volumeFrames(socket).map { it.getDouble("level") })
    }

    @Test fun replayStoredAfterTheAnswerIsNotUsed() = withMedia { core, socket ->
        report(core, 0.9)
        socket.frames.clear()
        core.pcMedia.control("volumeDown")
        shadowOf(Looper.getMainLooper()).idle()
        // The fresh 10% answer is stored first and the 90% replay right after it, before either
        // posted block runs. The waiting tap must step from the frame it waited for, not from the
        // stored replay.
        core.dev.onMessage("dev.state", frame(0.1))
        core.dev.onMessage("dev.state", frame(0.9, ask = true))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(0.05), volumeFrames(socket).map { it.getDouble("level") })
    }

    @Test fun unechoedTargetYieldsToADifferentReading() = withMedia { core, socket ->
        // From 50%, Volume up sends 55%.
        core.pcMedia.control("volumeUp")
        report(core, 0.5)
        assertEquals(listOf(0.55), volumeFrames(socket).map { it.getDouble("level") })
        // A second 50% report is the baseline the chain stepped from, not its echo: the chain ends
        // at once. An up tap with no clock advance sends nothing. The five-second expiry is not
        // what clears it; a surviving chain would send 0.60 immediately.
        report(core, 0.5)
        socket.frames.clear()
        core.pcMedia.control("volumeUp")
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(volumeFrames(socket).isEmpty())
        // Ten quiet minutes later a real 10% arrives, then a down tap waits for a fresh report.
        ShadowSystemClock.advanceBy(Duration.ofMinutes(10))
        report(core, 0.1)
        socket.frames.clear()
        core.pcMedia.control("volumeDown")
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(volumeFrames(socket).isEmpty())
        // The fresh 10% answers it at 5%.
        report(core, 0.1)
        assertEquals(listOf(0.05), volumeFrames(socket).map { it.getDouble("level") })
    }

    @Test fun silentTargetExpires() = withMedia { core, socket ->
        core.pcMedia.control("volumeUp")
        report(core, 0.5)
        assertEquals(listOf(0.55), volumeFrames(socket).map { it.getDouble("level") })
        // Five seconds after the send the chain is no baseline: the tap waits instead of chaining.
        ShadowSystemClock.advanceBy(Duration.ofMillis(5_000L + 1_000))
        socket.frames.clear()
        core.pcMedia.control("volumeDown")
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(volumeFrames(socket).isEmpty())
        report(core, 0.1)
        assertEquals(listOf(0.05), volumeFrames(socket).map { it.getDouble("level") })
    }

    @Test fun waitingTapExpires() = withMedia { core, socket ->
        report(core, 0.9)
        socket.frames.clear()
        core.pcMedia.control("volumeDown")
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(volumeFrames(socket).isEmpty())
        // Eight seconds after the first press the waiting tap is dropped: the late 10% sends nothing.
        ShadowSystemClock.advanceBy(Duration.ofMillis(8_000L + 1_000))
        report(core, 0.1)
        assertTrue(volumeFrames(socket).isEmpty())
    }

    private fun frame(level: Double, ask: Boolean = false): JSONObject =
        JSONObject("""{"volume":$level,"can":{"volume":true},"asks":1${if (ask) ""","ask":true""" else ""}}""")

    private fun report(core: Core, level: Double, ask: Boolean = false) {
        core.dev.onMessage("dev.state", frame(level, ask))
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun volumeFrames(socket: RecordingSocket): List<JSONObject> =
        socket.frames.map(::JSONObject)
            .filter { it.optString("t") == "dev.do" && it.optString("do") == "volume" }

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
