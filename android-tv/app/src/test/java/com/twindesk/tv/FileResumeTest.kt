// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File resume: the range plan is the Mac engine's, a sender skips only ranges it checked against its
// own file, and a receiver writes the rest at the offset the Mac answered (never from 0 after it).
package com.twindesk.tv

import com.twindesk.android.hex
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.MessageDigest

class FileResumeTest {
    private val size = 10L * 1024 * 1024 // more than one range, so there is a resume in the middle
    private val data = ByteArray(size.toInt()) { ((it * 31 + 7) and 0xff).toByte() }
    private val ranges = FileResume.plan(size)

    private fun readOf(b: ByteArray) = MemorySink(b)::read

    private fun sha(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).hex()

    private class MemorySink(var data: ByteArray) : FileResume.Sink {
        override fun read(off: Long, b: ByteArray, len: Int): Int {
            if (off >= data.size) return -1
            // Exercise a short read even in the middle of a range.
            val n = minOf(len.toLong(), data.size - off, 65537L).toInt()
            System.arraycopy(data, off.toInt(), b, 0, n)
            return n
        }
        override fun write(off: Long, b: ByteArray, len: Int) {
            val need = (off + len).toInt()
            if (data.size < need) data = data.copyOf(need)
            System.arraycopy(b, 0, data, off.toInt(), len)
        }
        override fun truncate(off: Long) { data = data.copyOf(off.toInt()) }
        override fun close() {}
    }

    @Test fun fastPullConsumesOnlyTheValidBytesBeforeBufferReuse() {
        val sink = MemorySink(ByteArray(0))
        val r = FileResume.Receive(5, sink)
        val buf = byteArrayOf(1, 2, 3, 4)
        r.pulled(buf, 4)
        buf[0] = 5
        r.pulled(buf, 1)
        buf.fill(0)
        val expected = byteArrayOf(1, 2, 3, 4, 5)
        assertTrue(r.complete())
        assertEquals(5L, r.got)
        assertArrayEquals(expected, sink.data)
        assertEquals(sha(expected), r.digest())
    }

    // The Mac's plan(size): up to 8 MB is one range, else four aligned ones.
    @Test fun planMatchesTheEngine() {
        assertEquals(listOf(FileResume.Range(0, 0, 4L * 1024 * 1024)), FileResume.plan(4L * 1024 * 1024))
        assertEquals(listOf(FileResume.Range(0, 0, 8L * 1024 * 1024)), FileResume.plan(8L * 1024 * 1024))
        assertEquals(listOf(0L, 3L, 6L, 9L).map { it * 1024 * 1024 }, ranges.map { it.off })
        assertEquals(listOf(3L, 3L, 3L, 1L).map { it * 1024 * 1024 }, ranges.map { it.len })
        assertEquals(size, ranges.sumOf { it.len })
    }

    // A sender starts after the checked ranges; anything that does not check starts at 0.
    @Test fun verifySkipsOnlyCheckedRanges() {
        val good = FileResume.hashesOf(readOf(data), ranges, 2)!!
        val d = FileResume.verify(size, good, readOf(data))
        assertEquals(ranges[2].off, d.off)
        assertEquals(good, d.hashes)

        val flipped = data.copyOf()
        flipped[(ranges[0].len + 5).toInt()] = (flipped[(ranges[0].len + 5).toInt()] + 1).toByte()
        assertEquals("a flipped byte", 0, FileResume.verify(size, good, readOf(flipped)).off)

        assertEquals("a different size", 0, FileResume.verify(size, good, readOf(data), actual = size - 1).off)

        val other = ByteArray(size.toInt()) { 9 }
        assertEquals("another transfer", 0, FileResume.verify(size, good, readOf(other)).off)

        assertNull(FileResume.verify(size, null, readOf(data)).hashes)
        assertEquals("no proposal", 0, FileResume.verify(size, emptyList(), readOf(data)).off)
        val all = FileResume.hashesOf(readOf(data), ranges, ranges.size)!!
        assertEquals("the whole file", 0, FileResume.verify(size, all, readOf(data)).off)
    }

    // Receiving: the kept ranges are proposed, and after file.resume the rest is written at its
    // offset. Writing it from 0 would overwrite the kept prefix and fail the final bytes and digest.
    @Test fun receiveWritesAtTheCheckedOffset() {
        val k = 2
        val off = ranges[k].off
        val have = FileResume.hashesOf(readOf(data), ranges, k)!!
        val sink = MemorySink(data.copyOf(off.toInt()))
        val r = FileResume.Receive(size, sink, have)
        assertEquals(have, r.proposed)
        assertEquals(off, r.expectedOff)

        r.resume(off)
        var seq = 0
        var at = off
        while (at < size) {
            val n = minOf(64 * 1024L, size - at).toInt()
            val piece = data.copyOfRange(at.toInt(), at.toInt() + n)
            assertTrue(r.chunk(piece, seq++, if (at == off) off else null))
            at += n
        }
        assertTrue(r.complete())
        assertEquals(sha(data), r.digest())
        assertArrayEquals(data, sink.data)
    }

    // No file.resume (the Mac could not check the proposal): the first byte repeats from 0 and the
    // file starts over instead of appending a from-0 stream after the kept ranges.
    @Test fun receiveRestartsWhenTheProposalIsNotAnswered() {
        val off = ranges[2].off
        val have = FileResume.hashesOf(readOf(data), ranges, 2)!!
        val sink = MemorySink(data.copyOf(off.toInt()))
        val r = FileResume.Receive(size, sink, have)

        var seq = 0
        var at = 0L
        while (at < size) {
            val n = minOf(64 * 1024L, size - at).toInt()
            assertTrue(r.chunk(data.copyOfRange(at.toInt(), at.toInt() + n), seq++, null))
            at += n
        }
        assertEquals(0, r.off)
        assertTrue(r.complete())
        assertEquals(sha(data), r.digest())
        assertArrayEquals(data, sink.data)
    }

    // An answer at another offset is not ours: start over.
    @Test fun receiveRestartsAtAWrongAnswer() {
        val off = ranges[2].off
        val have = FileResume.hashesOf(readOf(data), ranges, 2)!!
        val sink = MemorySink(data.copyOf(off.toInt()))
        val r = FileResume.Receive(size, sink, have)

        r.resume(off + 1)
        var seq = 0
        var at = 0L
        while (at < size) {
            val n = minOf(64 * 1024L, size - at).toInt()
            assertTrue(r.chunk(data.copyOfRange(at.toInt(), at.toInt() + n), seq++, null))
            at += n
        }
        assertEquals(0, r.off)
        assertArrayEquals(data, sink.data)
    }

    // Interrupted in the middle of a range: only the ranges whole from the start are kept.
    @Test fun parkKeepsOnlyWholeLeadingRanges() {
        val sink = MemorySink(ByteArray(0))
        val r = FileResume.Receive(size, sink)
        var seq = 0
        val upTo = ranges[2].off + 100
        var at = 0L
        while (at < upTo) {
            val n = minOf(64 * 1024L, upTo - at).toInt()
            assertTrue(r.chunk(data.copyOfRange(at.toInt(), at.toInt() + n), seq++, null))
            at += n
        }
        val kept = r.park()!!
        assertEquals(ranges[2].off, kept.off)
        assertEquals(FileResume.hashesOf(readOf(data), ranges, 2), kept.hashes)
        assertEquals(ranges[2].off, sink.data.size.toLong())
        assertArrayEquals(data.copyOf(ranges[2].off.toInt()), sink.data)
    }
}
