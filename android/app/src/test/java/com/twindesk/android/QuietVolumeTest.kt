// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The media volume turned down while the phone's sound plays on the computer (Sound.kt Quiet) comes
// back when the capture ends, also when the capture had already failed by itself.
package com.twindesk.android

import android.media.AudioManager
import android.media.AudioRecord
import android.media.projection.MediaProjection
import java.util.concurrent.ExecutorService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
            service.write("capturing", capturing) // the capture loop clears it on a read error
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
            service.write("record", Shadow.newInstanceOf(AudioRecord::class.java)) // the loop leaves it on a read error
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

    @Test fun aVolumeThePersonTurnedUpMeanwhileStays() =
        assertEquals(3, ended(capturing = false) { it.setStreamVolume(AudioManager.STREAM_MUSIC, 3, 0) })
}
