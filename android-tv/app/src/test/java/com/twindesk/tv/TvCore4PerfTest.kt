// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.tv

import com.twindesk.android.hex
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.MessageDigest

class TvCore4PerfTest {
    @Test fun sha256HexMatchesTheCaseInsensitivePattern() {
        val pattern = Regex("^[0-9a-f]{64}$", RegexOption.IGNORE_CASE)
        val good = "0123456789abcdef".repeat(4)
        val samples = listOf(good, good.uppercase(), good.replaceRange(0, 1, "A"), "", "ab", good + "0",
            good.drop(1) + "g", "g" + good.drop(1), "zz".repeat(32), good + "\n", " ".repeat(64), "é".repeat(64))
        for (s in samples) assertEquals(s, pattern.matches(s), FileResume.isSha256Hex(s))
    }

    @Test fun resumeHashesIgnoreBytesTheReadLeftBehind() {
        val ranges = listOf(FileResume.Range(0, 0, 1), FileResume.Range(1, 1, 2))
        val data = byteArrayOf(9, 8, 7)
        val read = { off: Long, buf: ByteArray, len: Int ->
            buf.fill(0x5a)
            data.copyInto(buf, 0, off.toInt(), off.toInt() + len)
            len
        }
        fun sha(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).hex()
        val once = FileResume.hashesOf(read, ranges, 2)!!
        val twice = FileResume.hashesOf(read, ranges, 2)!!
        assertEquals(listOf(sha(byteArrayOf(9)), sha(byteArrayOf(8, 7))), once)
        assertEquals(once, twice)

        val size = 8L * 1024 * 1024 + 1
        val planned = FileResume.plan(size)
        val stream = { off: Long, buf: ByteArray, len: Int ->
            for (i in 0 until len) buf[i] = ((off + i) and 0xff).toByte()
            len
        }
        val lower = FileResume.hashesOf(stream, planned, 1)!!.single()
        var reads = 0
        val counting = { off: Long, buf: ByteArray, len: Int -> reads++; stream(off, buf, len) }
        assertEquals(0, FileResume.verify(size, listOf("zz".repeat(32)), counting).off)
        assertEquals(0, reads)
        val checked = FileResume.verify(size, listOf(lower.uppercase()), stream)
        assertEquals(planned[1].off, checked.off)
        assertEquals(listOf(lower), checked.hashes!!.map { it.lowercase() })
    }

    @Test fun repeatedBeaconsKeepTheHostAndItsSortName() {
        val found = HashMap<String, Found>()
        val first = foldBeacon(found, "h", "Studio", "mac", "10.0.0.2", 24800, "abc", false, 10)
        val again = foldBeacon(found, "h", "Studio", "mac", "10.0.0.2", 24800, "abc", false, 99)
        assertSame(first, again)
        assertEquals(99L, again.lastSeen)
        val folded = again.sortName
        assertEquals("studio", folded)
        assertSame(folded, again.sortName)

        val invited = foldBeacon(found, "h", "Studio", "mac", "10.0.0.2", 24800, "abc", true, 100)
        assertTrue(invited.invited)
        assertEquals(100L, invited.lastSeen)
        val kept = foldBeacon(found, "h", "Studio", "mac", "10.0.0.2", 24800, "abc", false, 140)
        assertSame(invited, kept)
        assertEquals(140L, kept.lastSeen)
        assertTrue(kept.invited)

        val renamed = foldBeacon(found, "h", "Den", "mac", "10.0.0.2", 24800, "abc", false, 200)
        assertEquals("Den", renamed.name)
        assertTrue(renamed.invited)
        assertSame(renamed, found["h"])
        val moved = foldBeacon(found, "h", "Den", "linux", "10.0.0.8", 9, "fff", false, 201)
        assertEquals("linux", moved.os)
        assertEquals("10.0.0.8", moved.address)
        assertEquals(9, moved.port)
        assertEquals("fff", moved.fp)
        assertFalse(moved.name == first.name && moved === first)
    }
}
