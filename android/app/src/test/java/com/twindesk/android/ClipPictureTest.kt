// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import android.util.Base64
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ClipPictureTest {
    @Test fun onlyCompleteOrderedPicturesReachTheCacheWithConsent() {
        val core = core()
        val clip = core.clip
        val worker = clip.read("pics") as ExecutorService
        val dir = File(core.ctx.cacheDir, "clip/pictures")
        val first = ByteArray(Proto.CLIP_IMAGE_PART_BYTES) { it.toByte() }
        byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10).copyInto(first)
        val last = byteArrayOf(1, 2, 3)
        fun start() {
            clip.onMessage(Proto.T.CLIP_IMAGE, JSONObject().put("id", "x").put("bytes", first.size + last.size).put("parts", 2))
        }
        fun part(index: Int, data: ByteArray) {
            clip.onMessage(Proto.T.CLIP_IMAGE_PART, JSONObject().put("id", "x").put("i", index)
                .put("data", Base64.encodeToString(data, Base64.NO_WRAP)))
        }
        fun drain() = worker.submit {}.get(5, TimeUnit.SECONDS)
        try {
            core.store.setFlag("clip.receive", true)
            core.store.setFlag("clip.images", true)
            start(); part(1, last); part(0, first); part(1, last)
            start(); part(0, first); part(1, last.copyOf(2))
            drain()
            assertTrue(dir.listFiles().isNullOrEmpty())

            start(); part(0, first); drain()
            core.store.setFlag("clip.images", false)
            part(1, last); drain()
            assertTrue(dir.listFiles().isNullOrEmpty())

            core.store.setFlag("clip.images", true)
            start(); part(0, first); part(1, last); drain()
            assertArrayEquals(first + last, dir.listFiles()!!.single().readBytes())
        } finally {
            worker.shutdownNow()
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
