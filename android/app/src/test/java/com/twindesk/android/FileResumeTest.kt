// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.StandardOpenOption.READ
import java.nio.file.StandardOpenOption.WRITE
import java.security.MessageDigest
import org.junit.Assert.*
import org.junit.Test

class FileResumeTest {
    @Test fun reusedPullAndPrefixIgnoreTheStaleTail() {
        val path = Files.createTempFile("pull", ".bin")
        try {
            val data = ByteArray(256 * 1024 + 7) { (it % 251).toByte() }
            val buf = ByteBuffer.allocate(FileResume.BUFFER_BYTES)
            FileChannel.open(path, READ, WRITE).use { ch ->
                for (off in data.indices step buf.capacity()) {
                    val n = minOf(buf.capacity(), data.size - off)
                    data.copyInto(buf.array(), 0, off, off + n)
                    FileResume.write(ch, buf, off.toLong(), n)
                }
                buf.array().fill(0)
                assertArrayEquals(data, Files.readAllBytes(path))
                val hash = MessageDigest.getInstance("SHA-256")
                assertTrue(FileResume.hashPrefix(ch, hash, data.size - 2L))
                hash.update(data, data.size - 2, 2)
                val expected = MessageDigest.getInstance("SHA-256").digest(data)
                assertArrayEquals(expected, hash.digest())
                assertEquals(listOf(expected.hex()), FileResume.hashes(ch, data.size.toLong(), 1))
            }
        } finally { Files.deleteIfExists(path) }
    }

    @Test fun shortFileCannotSupplyMissingBytesForEitherDigest() {
        val path = Files.createTempFile("short", ".bin")
        try {
            val size = 12L * 1024 * 1024
            val first = ByteArray(Fx2.plan(size).first().len.toInt()) { (it % 251).toByte() }
            Files.write(path, first + byteArrayOf(7))
            FileChannel.open(path, READ).use { ch ->
                val expected = MessageDigest.getInstance("SHA-256").digest(first).hex()
                assertEquals(listOf(expected), FileResume.hashes(ch, size, 2))
                assertFalse(FileResume.hashPrefix(ch, MessageDigest.getInstance("SHA-256"), first.size + 2L))
            }
        } finally { Files.deleteIfExists(path) }
    }
}
