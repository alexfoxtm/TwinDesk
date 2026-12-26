// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import android.media.AudioRecord
import android.util.Base64
import java.util.concurrent.ExecutorService
import okhttp3.WebSocket
import org.json.JSONArray
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class AndroidCore5PerfTest {
    private val core = core()

    @After fun close() {
        (core.link.read("exec") as ExecutorService).shutdownNow()
        core.bg.shutdownNow()
        core.timers.shutdownNow()
    }

    @Test fun relayDigestMatchesTheComputer() {
        // Fixed synthetic vector from shared/phonenet.js mac().
        val hmac = PhoneNet::class.java.getDeclaredMethod("hmac", String::class.java, String::class.java)
        hmac.isAccessible = true
        assertEquals("84c1cb702d111c7fa3f0c34ce287f8dcba5e315c030c33d7830afec4cc8ab129",
            hmac.invoke(core.phoneNet, "a".repeat(64), "c" + "0".repeat(32) + " example.test 443"))
    }

    @Implements(AudioRecord::class)
    class Recorder {
        private var frame = 0
        @Implementation fun read(bytes: ByteArray, offset: Int, size: Int): Int {
            if (++frame > 6) return AudioRecord.ERROR_DEAD_OBJECT
            bytes.fill(frame.toByte(), offset, offset + size)
            return size
        }
    }

    @Test @Config(shadows = [Recorder::class])
    fun droppedSoundBatchCannotLeakIntoTheNextMessage() {
        val service = Robolectric.buildService(SoundService::class.java).get()
        val socket = RecordingSocket()
        core.link.write("ws", object : WebSocket by socket {
            var batch = 0
            override fun queueSize() = if (++batch == 2) 96 * 1024L else 0L
        })
        core.link.write("state", "connected")
        service.write("core", core)
        service.write("capturing", true)
        service.write("codec", "pcm")
        SoundService::class.java.getDeclaredMethod("loop", AudioRecord::class.java)
            .apply { isAccessible = true }.invoke(service, Shadow.newInstanceOf(AudioRecord::class.java))

        fun frame(n: Int) = Base64.encodeToString(ByteArray(3840) { n.toByte() }, Base64.NO_WRAP)
        fun message(n: Int) = msg(Proto.T.PHONE_SOUND, "codec" to "pcm",
            "p" to JSONArray().put(frame(n)).put(frame(n + 1))).toString()
        assertEquals(listOf(message(1), message(5)), socket.frames)
    }
}
