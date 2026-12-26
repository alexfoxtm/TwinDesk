// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File transfer resume (docs/protocol.md, "Waiting to send, Pause and the rest of a batch"): the
// range plan shared/fx2-engine.js plan(size) computes, the hashes a receiver proposes for the
// complete leading ranges it already has, and the sender's check of them (shared/file-resume.js).
// Pure Kotlin: Files.kt gives it the TV's file bytes, the test gives it its own.
package com.twindesk.tv

import com.twindesk.android.hex
import java.security.MessageDigest

object FileResume {
    // One range of the plan: where it starts and how long it is.
    data class Range(val i: Int, val off: Long, val len: Long)

    // A sender's decision for an accepted file: where to start, and the hashes it checked (null: 0).
    data class Checked(val off: Long, val hashes: List<String>?)

    // What a receiver keeps of an interrupted file: the ranges it has whole, and their end.
    data class Kept(val off: Long, val hashes: List<String>)

    private const val ONE_RANGE_MAX = 8L * 1024 * 1024
    private const val RANGES = 4
    private const val ALIGN = 1024L * 1024
    private const val READ = 1024 * 1024

    // hashesOf and a resume seed each used to zero a fresh 1 MiB buffer.
    // initialValue, not withInitial: TV 7 has no ThreadLocal.withInitial (API 26).
    private val scratch = object : ThreadLocal<ByteArray>() {
        override fun initialValue() = ByteArray(READ)
    }

    internal fun isSha256Hex(s: String): Boolean {
        if (s.length != 64) return false
        for (i in 0 until 64) {
            val c = s[i]
            if (c !in '0'..'9' && c !in 'a'..'f' && c !in 'A'..'F') return false
        }
        return true
    }

    // [{i, off, len}] for a file of size bytes, as the Mac's engine plans it (the same on both sides).
    fun plan(size: Long): List<Range> {
        if (size <= ONE_RANGE_MAX) return listOf(Range(0, 0, size))
        // ceil(size / RANGES / ALIGN) * ALIGN, in integers.
        val step = ((size + RANGES * ALIGN - 1) / (RANGES * ALIGN)) * ALIGN
        val out = ArrayList<Range>()
        var off = 0L
        var i = 0
        while (off < size) {
            val len = minOf(step, size - off)
            out.add(Range(i++, off, len))
            off += len
        }
        return out
    }

    // The SHA-256 of each of the first k ranges, read once from the file's start. Null when the
    // bytes are not there (a shorter file, or a read that failed).
    fun hashesOf(read: (Long, ByteArray, Int) -> Int, ranges: List<Range>, k: Int): List<String>? {
        val out = ArrayList<String>(k)
        val buf = scratch.get()
        val md = MessageDigest.getInstance("SHA-256")
        for (i in 0 until k) {
            if (!update(md, read, buf, ranges[i].off, ranges[i].len)) return null
            out.add(md.digest().hex())
        }
        return out
    }

    // A short positional read only replaces the beginning of the scratch buffer.
    private fun update(md: MessageDigest, read: (Long, ByteArray, Int) -> Int, buf: ByteArray,
                       off: Long, len: Long): Boolean {
        var at = off
        val end = off + len
        while (at < end) {
            val n = read(at, buf, minOf(end - at, buf.size.toLong()).toInt())
            if (n <= 0) return false
            md.update(buf, 0, n)
            at += n
        }
        return true
    }

    // A sender's decision for an accepted file: where to start and the verified hashes (null: from 0).
    // resume is file.accept's array. One mismatch (the file changed, or the hashes were made up), a
    // different size, or a proposal for the whole file and it goes from its start.
    fun verify(size: Long, resume: List<String>?, read: (Long, ByteArray, Int) -> Int, actual: Long = size): Checked {
        val from0 = Checked(0, null)
        if (actual != size) return from0
        val ranges = plan(size)
        if (resume == null || resume.isEmpty() || resume.size >= ranges.size) return from0
        if (resume.any { !isSha256Hex(it) }) return from0
        val hashes = hashesOf(read, ranges, resume.size) ?: return from0
        for (i in hashes.indices) if (!resume[i].equals(hashes[i], ignoreCase = true)) return from0
        return Checked(ranges[hashes.size].off, hashes)
    }

    // A file that can be read and written at an offset: the TV's Downloads entry, or the test's bytes.
    interface Sink {
        fun read(off: Long, b: ByteArray, len: Int): Int
        fun write(off: Long, b: ByteArray, len: Int)
        fun truncate(off: Long)
        fun close()
    }

    // One file arriving. Writes at the offset the Mac checked (file.resume), or from 0 when it did
    // not; keeps what it has whole so a later offer can propose it.
    class Receive(private val size: Long, private val sink: Sink, have: List<String> = emptyList()) {
        val ranges = plan(size)
        var proposed: List<String>? = null; private set // what we put in file.accept
        var expectedOff = 0L; private set // where those ranges end
        var off = 0L; private set // the checked start (0 unless file.resume said so)
        var pos = 0L; private set // where the next byte goes
        var got = 0L; private set // bytes after off (or all of them, from 0)
        var seq = 0; private set
        var resumeOk = false; private set
        var checked = false; private set // the first byte decided
        private val whole = MessageDigest.getInstance("SHA-256")
        private var seeded = false

        init {
            // A proposal is only useful for a file with something after it.
            if (have.size in 1 until ranges.size) {
                proposed = have
                expectedOff = ranges[have.size].off
                off = expectedOff
                pos = off
            }
        }

        // file.resume: the Mac checked what we proposed and starts at off.
        fun resume(answer: Long) {
            if (checked || proposed == null) return
            if (answer == expectedOff) {
                resumeOk = true
                pos = off
                seed()
            } else restart()
        }

        // A chunk on the session. chunkOff is its "off" (only the first one after a resume has it).
        // False when it is out of order.
        fun chunk(data: ByteArray, seq: Int, chunkOff: Long?): Boolean {
            if (seq != this.seq) return false
            if (proposed != null && !checked) {
                checked = true
                if (!resumeOk || chunkOff != expectedOff) restart()
            }
            if (pos + data.size > size) return false
            write(data, data.size)
            return true
        }

        // A byte from the fast-file GET. It never resumes: the Mac serves a whole file that way.
        fun pulled(data: ByteArray, len: Int) {
            if (proposed != null && !checked) {
                checked = true
                restart()
            }
            write(data, len)
        }

        private fun write(data: ByteArray, len: Int) {
            sink.write(pos, data, len)
            whole.update(data, 0, len)
            pos += len
            got += len
            seq++
        }

        private fun restart() {
            sink.truncate(0)
            off = 0
            expectedOff = 0
            pos = 0
            got = 0
            seq = 0
            resumeOk = false
            proposed = null
            whole.reset()
            seeded = false
        }

        // The whole-file digest goes on from the kept prefix: read it once.
        private fun seed() {
            if (seeded) return
            seeded = true
            update(whole, sink::read, scratch.get(), 0, off)
        }

        fun complete(): Boolean = pos == size

        fun digest(): String = whole.digest().hex()

        // The complete leading ranges it has now, cut off after them. Null when it has none (or the
        // whole file, which is not a transfer).
        fun park(): Kept? {
            var k = 0
            while (k < ranges.size && ranges[k].off + ranges[k].len <= pos) k++
            if (k < 1 || k >= ranges.size) return null
            val cut = ranges[k].off
            val hashes = hashesOf(sink::read, ranges, k) ?: return null
            sink.truncate(cut)
            return Kept(cut, hashes)
        }

        fun close() = sink.close()
    }
}
