// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.security.MessageDigest

internal object FileResume {
    const val BUFFER_BYTES = 64 * 1024

    // Fx2 owns the scratch array for this pass. Reuse its view, including across short reads.
    fun hashes(ch: FileChannel, size: Long, count: Int): List<String> {
        if (count <= 0) return emptyList()
        var view: ByteBuffer? = null
        return Fx2.hashes(size, count) { off, bytes, len ->
            val buf = view ?: ByteBuffer.wrap(bytes).also { view = it }
            buf.clear()
            buf.limit(len)
            ch.read(buf, off)
        }
    }

    fun hashPrefix(ch: FileChannel, hash: MessageDigest, off: Long): Boolean {
        val buf = ByteBuffer.allocate(BUFFER_BYTES)
        var pos = 0L
        while (pos < off) {
            buf.clear()
            buf.limit(minOf(buf.capacity().toLong(), off - pos).toInt())
            val n = ch.read(buf, pos)
            if (n <= 0) return false
            hash.update(buf.array(), 0, n)
            pos += n
        }
        return true
    }

    // A pull or a single parallel range owns this view. Never write its stale tail.
    fun write(ch: FileChannel, buf: ByteBuffer, off: Long, n: Int) {
        buf.clear()
        buf.limit(n)
        while (buf.hasRemaining()) {
            if (ch.write(buf, off + buf.position()) <= 0) throw IOException("write failed")
        }
    }
}
