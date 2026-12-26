// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import java.security.MessageDigest
import org.junit.Assert.*
import org.junit.Test

class CoreHotPathPerfTest {
    @Test fun consecutiveFilesKeepTheirOwnSizeAndWireDigest() {
        val pass = FolderSync.PassHasher()
        for (size in listOf(256 * 1024 + 7, 1, 0, 4096)) {
            val bytes = ByteArray(size) { (it * 37).toByte() }
            val expected = MessageDigest.getInstance("SHA-256").digest(bytes).hex()
            assertNull(pass.hash(bytes.inputStream(), size + 1L))
            assertEquals(expected, pass.hash(bytes.inputStream(), size.toLong()))
        }
    }

    @Test fun failedStreamDoesNotContaminateTheNextFile() {
        val pass = FolderSync.PassHasher()
        val broken = object : java.io.ByteArrayInputStream(byteArrayOf(1, 2, 3)) {
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (available() == 0) throw java.io.IOException("read failed")
                return super.read(b, off, len)
            }
        }
        assertThrows(java.io.IOException::class.java) { pass.hash(broken, 4) }
        val bytes = "abc".toByteArray()
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", pass.hash(bytes.inputStream(), 3))
    }
}
