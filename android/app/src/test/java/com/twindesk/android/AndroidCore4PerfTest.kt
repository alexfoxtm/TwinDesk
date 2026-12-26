// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import java.nio.ByteBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidCore4PerfTest {
    @Test fun mirrorPacketOwnsOnlyTheSelectedCodecBytes() {
        val codec = ByteBuffer.allocateDirect(32)
        val data = byteArrayOf(0, 0, 1, 0x65, -1)
        for (pts in listOf(-1L, 123456L, Long.MAX_VALUE)) {
            for (config in listOf(false, true)) for (key in listOf(false, true)) {
                codec.position(7)
                codec.put(data)
                val view = codec.asReadOnlyBuffer()
                val packet = ScreenStreamer.framePacket(pts, config, key, view, 7, data.size)
                assertEquals(7 + data.size, view.position())
                codec.put(7, 99) // The codec may reuse the storage immediately.
                assertArrayEquals(ScreenStreamer.framePacket(pts, config, key, data), packet)
            }
        }
    }

    @Test fun queueRejectsOversizeAndEvictsByEncodedBytesAfterDuplicateMove() {
        val queue = ClipAway()
        queue.bind("id", "fp", "fp")
        fun add(text: String, at: Long) = queue.add(text, at, true, true, 50, 9, 6) { _, _ -> true }
        assertTrue(add("📱", 1))
        assertTrue(add("界", 2))
        assertTrue(add("📱", 3))
        assertFalse(add("📱界", 4))
        assertTrue(add("éé", 5))
        val batch = requireNotNull(queue.beginFlush("id", "fp", true, true, true) { _, _ -> true })
        assertEquals(listOf("📱" to 3L, "éé" to 5L), batch.items.map { it.text to it.at })
    }
}
