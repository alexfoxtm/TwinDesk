// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fast files v2 (docs/protocol.md "fx2", the computers' shared/fx2-engine.js): the computer's files
// engine has a server of its own (welcome {fx2: {port}}, fxPlain.fx2Port when unencrypted). A file up
// to 8 MB goes as one range, a bigger one as 4 ranges at once, each a request of its own:
//   PUT|GET /twindesk/fx2/<id>?i=&off=&len=&total=, the fx token in x-twindesk-fx.
// Each side hashes each range (SHA-256) while it streams; file.end carries the sender's ({fx2: [hex]},
// sha256 = SHA-256 of the hashes joined by ','). Files.kt sends and receives with it; anything wrong
// before a byte went: that file, and the rest of the session's, go the fx way.
package com.twindesk.android

import android.net.Uri
import org.json.JSONArray
import java.security.MessageDigest

object Fx2 {
    private const val ONE_RANGE_MAX = 8L * 1024 * 1024
    private const val RANGES = 4
    private const val ALIGN = 1024L * 1024

    data class Range(val i: Int, val off: Long, val len: Long)

    // The same plan as the engine's: the computer refuses a range that isn't one of it.
    fun plan(size: Long): List<Range> {
        if (size <= ONE_RANGE_MAX) return listOf(Range(0, 0, size))
        val step = ((size + RANGES * ALIGN - 1) / (RANGES * ALIGN)) * ALIGN
        val out = mutableListOf<Range>()
        var off = 0L
        var i = 0
        while (off < size) {
            out.add(Range(i++, off, minOf(step, size - off)))
            off += step
        }
        return out
    }

    fun path(id: String, r: Range, total: Long) = "${Proto.FX2_PATH}${Uri.encode(id)}?i=${r.i}&off=${r.off}&len=${r.len}&total=$total"

    // file.end's sha256 for a file that went this way.
    fun joined(hashes: List<String>): String =
        MessageDigest.getInstance("SHA-256").digest(hashes.joinToString(",").toByteArray(Charsets.US_ASCII)).hex()

    // file.end {fx2} is the sender's hashes, in range order, and they're ours.
    fun same(theirs: JSONArray?, ours: List<String>): Boolean {
        if (theirs == null || theirs.length() != ours.size) return false
        for (i in ours.indices) if (theirs.optString(i).lowercase() != ours[i]) return false
        return true
    }

    // ---- resume (docs/protocol.md, shared/file-resume.js) ----

    // The complete leading ranges of a file of `size` in which `got` bytes arrived in order.
    fun complete(size: Long, got: Long): Int = plan(size).count { it.off + it.len <= got }

    // A receiver's proposal for a file it already has part of: the hashes of the complete leading
    // ranges, in order. Null when there is nothing worth proposing: no complete range, or the whole
    // file (nothing would be left to send). The caller's record for another computer, path or size
    // never gets here.
    fun propose(size: Long, complete: List<String?>): List<String>? {
        val ranges = plan(size)
        val out = ArrayList<String>()
        for (i in 0 until ranges.size - 1) {
            val h = complete.getOrNull(i) ?: break
            out.add(h)
        }
        return out.ifEmpty { null }
    }

    // A sender's answer to a proposal: where to resume (a range boundary), or 0. The local file must
    // be exactly the offered size first: a matching prefix hash must not win over a different length
    // (local < 0: no readable length). Then every proposed hash must match ours, in order: a flipped
    // byte, a hash of another transfer, or a proposal covering the whole file starts the file at 0.
    fun resumeOffset(size: Long, local: Long, proposed: List<String>?, ours: List<String>): Long {
        if (local != size) return 0
        val ranges = plan(size)
        if (proposed.isNullOrEmpty() || proposed.size >= ranges.size) return 0
        if (ours.size < proposed.size) return 0
        for (i in proposed.indices) if (proposed[i].lowercase() != ours[i].lowercase()) return 0
        return ranges[proposed.size].off
    }

    // The ranges still to get once the file resumes at `off`: the leading ones are already there.
    fun from(size: Long, off: Long): List<Range> = plan(size).filter { it.off + it.len > off }

    // The hashes of `count` leading ranges, read at their offsets: `read` fills the buffer from an
    // offset and returns the bytes it got (0 or less: the file ends there). Stops at the first range
    // the file does not hold in full.
    fun hashes(size: Long, count: Int, read: (Long, ByteArray, Int) -> Int): List<String> {
        val ranges = plan(size)
        val out = ArrayList<String>()
        val buf = ByteArray(256 * 1024)
        for (r in ranges.take(count.coerceIn(0, ranges.size))) {
            val md = MessageDigest.getInstance("SHA-256")
            var pos = r.off
            var left = r.len
            while (left > 0) {
                val n = read(pos, buf, minOf(buf.size.toLong(), left).toInt())
                if (n <= 0) return out
                md.update(buf, 0, n)
                pos += n
                left -= n
            }
            out.add(md.digest().hex())
        }
        return out
    }

    // file.accept's resume array (null when it names none).
    fun strings(a: JSONArray?): List<String>? = a?.let { (0 until it.length()).map { i -> it.optString(i) } }
}
