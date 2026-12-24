// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The media volume turned down while the phone's sound plays on the computer (Sound.kt Quiet) comes
// back when the capture ends, also when the capture had already failed by itself.
package com.twindesk.android

import android.media.AudioManager
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.os.Looper
import java.util.concurrent.ExecutorService
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadow.api.Shadow

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class QuietVolumeTest {
    private fun ended(capturing: Boolean, meanwhile: (AudioManager) -> Unit = {}): Int {
        val core = core()
        try {
            val audio = core.ctx.getSystemService(AudioManager::class.java)
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, 6, 0)
            val service = Robolectric.buildService(SoundService::class.java).get()
            service.write("core", core)
            service.write("capturing", capturing)
            Quiet.hush(core)
            assertEquals(0, audio.getStreamVolume(AudioManager.STREAM_MUSIC))
            meanwhile(audio)

            SoundService::class.java.getDeclaredMethod("endSound").apply { isAccessible = true }.invoke(service)
            return audio.getStreamVolume(AudioManager.STREAM_MUSIC)
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun aCaptureThatFailedGivesTheVolumeBack() = assertEquals(6, ended(capturing = false))

    @Test fun aCaptureThatWasStoppedGivesTheVolumeBack() = assertEquals(6, ended(capturing = true))

    // The computer switches the sound off after the capture had failed, while it still shows the screen:
    // the service goes on, so its update() has to give the volume back.
    @Test fun soundSwitchedOffAfterAFailedCaptureGivesTheVolumeBackWhileTheScreenGoesOn() {
        val core = core()
        try {
            val audio = core.ctx.getSystemService(AudioManager::class.java)
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, 6, 0)
            val service = Robolectric.buildService(SoundService::class.java).get()
            val projection = Shadow.newInstanceOf(MediaProjection::class.java)
            service.write("core", core)
            service.write("projection", projection)
            service.write("record", Shadow.newInstanceOf(AudioRecord::class.java)) // not let go of yet
            service.write("capturing", false)
            core.mirror.write("wanted", true)
            service.write("screen", ScreenStreamer(service, projection, core).also { it.write("running", true) })
            Quiet.hush(core)
            assertEquals(0, audio.getStreamVolume(AudioManager.STREAM_MUSIC))

            service.update()
            assertFalse("the screen still needs the service", shadowOf(service).isStoppedBySelf)
            assertEquals(6, audio.getStreamVolume(AudioManager.STREAM_MUSIC))
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // A capture that is on, its sound wanted, with the volume down from 6. Its recorder was never
    // initialised, so every read() on it is an error.
    private fun playing(block: (Core, SoundService, RecordingSocket, AudioManager) -> Unit) {
        val core = core()
        val service = Robolectric.buildService(SoundService::class.java).get()
        try {
            val ws = RecordingSocket()
            core.link.write("ws", ws)
            core.link.write("state", "connected")
            val audio = core.ctx.getSystemService(AudioManager::class.java)
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, 6, 0)
            service.write("core", core)
            service.write("projection", Shadow.newInstanceOf(MediaProjection::class.java))
            service.write("record", Shadow.newInstanceOf(AudioRecord::class.java))
            service.write("capturing", true)
            service.write("running", service)
            core.sound.write("wanted", true)
            Quiet.hush(core)
            assertEquals(0, audio.getStreamVolume(AudioManager.STREAM_MUSIC))
            block(core, service, ws, audio)
        } finally {
            service.write("running", null)
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    private fun SoundService.call(name: String, vararg args: Any) =
        SoundService::class.java.declaredMethods.first { it.name == name }.apply { isAccessible = true }.invoke(this, *args)

    // The capture's own thread, to its end.
    private fun runLoop(service: SoundService) {
        val r = service.read("record")!!
        val t = Thread { service.call("loop", r) }
        t.start()
        t.join(5_000)
        assertFalse("the loop goes on after a read error", t.isAlive)
    }

    @Test fun aReadErrorWhileTheSoundIsWantedGivesTheVolumeBackAndTellsTheComputer() = playing { core, service, ws, audio ->
        runLoop(service)
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(6, audio.getStreamVolume(AudioManager.STREAM_MUSIC))
        assertNull("the dead recorder was kept", service.read("record"))
        val state = ws.frames.map { JSONObject(it) }.last { it.optString("t") == Proto.T.PHONE_SOUND_STATE }
        assertFalse("the computer still shows the sound as on", state.getBoolean("on"))
        // A second start here would fail for want of the microphone permission, and say that instead.
        assertEquals("couldn’t capture", state.getString("error"))
        assertFalse(core.sound.on)
    }

    // The sound was stopped, and started again, before main heard of the old capture's read error.
    @Test fun aReadErrorOfAnEarlierCaptureLeavesTheNewOneAlone() = playing { core, service, _, audio ->
        runLoop(service)
        service.call("endSound")
        assertEquals(6, audio.getStreamVolume(AudioManager.STREAM_MUSIC))
        val next = Shadow.newInstanceOf(AudioRecord::class.java)
        service.write("record", next)
        service.write("capturing", true)
        Quiet.hush(core)
        shadowOf(Looper.getMainLooper()).idle()

        assertSame(next, service.read("record"))
        assertTrue(core.sound.on)
        assertEquals("", core.sound.error)
        assertEquals("the volume came back under the new capture", 0, audio.getStreamVolume(AudioManager.STREAM_MUSIC))
    }

    @Test fun aVolumeThePersonTurnedUpMeanwhileStays() =
        assertEquals(3, ended(capturing = false) { it.setStreamVolume(AudioManager.STREAM_MUSIC, 3, 0) })
}
