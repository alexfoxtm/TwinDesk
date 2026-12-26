// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.MessageDigest

// File resume (shared/file-resume.js): a computer's proposed ranges are checked before a byte is
// skipped, our complete leading ranges are what we propose, and a resumed receive writes after
// them. Ignoring a proposal would answer 0, and writing the receive from 0 would ask for the
// ranges it already has: both fail here.
class Fx2ResumeTest {
    private companion object {
        const val size = 12L * 1024 * 1024 // 4 ranges of 3 MB
        // Only the damaged transfer mutates bytes, on its own copy.
        val data = ByteArray(size.toInt()) { ((it * 31 + 7) % 251).toByte() }
    }

    private val plan = Fx2.plan(size)

    private fun hashesOf(src: ByteArray, at: Long = size, count: Int): List<String> =
        Fx2.hashes(at, count) { off, b, len ->
            val n = minOf(len.toLong(), src.size - off).toInt()
            if (n <= 0) 0 else { System.arraycopy(src, off.toInt(), b, 0, n); n }
        }

    @Test fun aMatchingProposalResumesAtTheNextBoundary() {
        val proposed = hashesOf(data, count = 2)
        assertEquals(plan[2].off, Fx2.resumeOffset(size, size, proposed, hashesOf(data, count = 2)))
    }

    @Test fun aFlippedByteStartsAtZero() {
        val proposed = hashesOf(data, count = 2)
        val changed = data.copyOf().also { a ->
            val i = plan[1].off.toInt() + 5
            a[i] = (a[i] + 1).toByte()
        }
        assertEquals(0L, Fx2.resumeOffset(size, size, proposed, hashesOf(changed, count = 2)))
    }

    @Test fun anotherSizeStartsAtZero() {
        val other = 30L * 1024 * 1024 // another plan entirely: its first range is not ours
        val proposed = hashesOf(data, at = other, count = 2)
        assertEquals(0L, Fx2.resumeOffset(size, size, proposed, hashesOf(data, count = 2)))
    }

    // The computer's verify returns 0 when its file is not the offered size, even when the first
    // range hash matches: both plans share the same 3145728-byte first range.
    @Test fun aDifferentLocalLengthStartsAtZero() {
        val offered = 10_485_766L
        val local = offered - 1
        assertEquals(Fx2.plan(offered)[0].len, Fx2.plan(local)[0].len)
        val proposed = hashesOf(data, at = offered, count = 1)
        assertEquals(proposed, hashesOf(data, at = local, count = 1))
        assertEquals(0L, Fx2.resumeOffset(offered, local, proposed, hashesOf(data, at = local, count = 1)))
        assertEquals(Fx2.plan(offered)[1].off, Fx2.resumeOffset(offered, offered, proposed, hashesOf(data, at = offered, count = 1)))
    }

    @Test fun anotherTransfersHashesStartAtZero() {
        val proposed = hashesOf(ByteArray(size.toInt()) { (it % 97).toByte() }, count = 2)
        assertEquals(0L, Fx2.resumeOffset(size, size, proposed, hashesOf(data, count = 2)))
    }

    @Test fun aProposalCoveringTheWholeFileStartsAtZero() {
        val proposed = hashesOf(data, count = plan.size)
        assertEquals(0L, Fx2.resumeOffset(size, size, proposed, hashesOf(data, count = plan.size)))
    }

    @Test fun noProposalStartsAtZero() {
        assertEquals(0L, Fx2.resumeOffset(size, size, null, hashesOf(data, count = 2)))
        assertEquals(0L, Fx2.resumeOffset(size, size, emptyList(), hashesOf(data, count = 2)))
    }

    @Test fun onlyCompleteLeadingRangesAreProposed() {
        val all = hashesOf(data, count = plan.size)
        assertEquals(all.take(plan.size - 1), Fx2.propose(size, all))
        assertEquals(listOf(all[0]), Fx2.propose(size, listOf(all[0], null, all[2])))
        assertNull(Fx2.propose(size, listOf(null, all[1])))
    }

    @Test fun completeCountsWholeRanges() {
        assertEquals(0, Fx2.complete(size, plan[0].len - 1))
        assertEquals(1, Fx2.complete(size, plan[0].len))
        assertEquals(2, Fx2.complete(size, plan[0].len + plan[1].len))
    }

    @Test fun aResumedReceiveSkipsTheLeadingRanges() {
        val off = plan[2].off
        val rest = Fx2.from(size, off)
        assertEquals(listOf(2, 3), rest.map { it.i })
        assertTrue(rest.none { it.off < off })
        assertEquals(plan.size, Fx2.from(size, 0).size)
    }

    @Test fun theHashesAreOfTheRangesAndAShortFileStops() {
        val first = hashesOf(data, count = 1).single()
        val md = MessageDigest.getInstance("SHA-256")
        md.update(data, 0, plan[0].len.toInt())
        assertEquals(md.digest().joinToString("") { "%02x".format(it) }, first)
        assertEquals(1, hashesOf(data.copyOf(plan[0].len.toInt() + 10), count = 2).size)
    }
}
