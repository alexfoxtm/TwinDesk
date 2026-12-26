// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.file.Files as Nio
import java.util.concurrent.Executors
import kotlin.system.measureNanoTime
import org.junit.Assert.*
import org.junit.Test

class FilesPerfTest {
    private fun reserve(dir: File): File {
        val (file, channel) = Files.createNew(dir, listOf("photo.jpg"))
        channel.close()
        return file
    }

    @Test fun numberedSavesReuseHolesEvenWhenDirectoryTimeHidesADeletion() {
        val dir = Nio.createTempDirectory("receive").toFile()
        try {
            val elapsed = measureNanoTime { repeat(1000) { reserve(dir) } }
            println("1,000 duplicate reservations in ${elapsed / 1e6} ms")
            assertEquals(1000, dir.list()!!.size)
            assertTrue(dir.resolve("photo 1000.jpg").isFile)
            assertTrue(dir.resolve("photo.jpg").delete())
            assertEquals("photo.jpg", reserve(dir).name)
            assertTrue(dir.resolve("photo 3.jpg").delete())
            assertEquals("photo 3.jpg", reserve(dir).name)

            // Fill the tail behind the allocator's back and preserve its stale hint.
            val stamp = Nio.getLastModifiedTime(dir.toPath())
            for (i in 1001..10_000) assertTrue(dir.resolve("photo $i.jpg").createNewFile())
            assertTrue(dir.resolve("photo 2.jpg").delete())
            Nio.setLastModifiedTime(dir.toPath(), stamp)
            assertEquals("photo 2.jpg", reserve(dir).name)
            assertThrows(IOException::class.java) { reserve(dir) }
        } finally {
            // This fixture is flat. Avoid stat and directory probes for all 10,000 files.
            dir.listFiles()?.forEach { it.delete() }
            if (!dir.delete()) dir.deleteRecursively()
        }
    }

    @Test fun racersNeverReplaceASiblingOrFollowALink() {
        val root = Nio.createTempDirectory("race").toFile()
        val dir = root.resolve("in").apply { mkdir() }
        val outside = root.resolve("outside").apply { mkdir() }
        val original = outside.resolve("photo.jpg").apply { writeText("original") }
        val pool = Executors.newFixedThreadPool(8)
        try {
            Nio.createSymbolicLink(dir.resolve("photo.jpg").toPath(), original.toPath())
            Nio.createSymbolicLink(dir.resolve("link").toPath(), outside.toPath())
            assertThrows(IOException::class.java) { Files.createNew(dir, listOf("link", "sub", "photo.jpg")) }
            assertFalse(outside.resolve("sub").exists())
            val jobs = List(64) { i ->
                pool.submit<File> {
                    val (file, channel) = Files.createNew(dir, listOf("photo.jpg"))
                    channel.use { it.write(ByteBuffer.wrap(byteArrayOf(i.toByte()))) }
                    file
                }
            }
            val files = jobs.map { it.get() }
            assertEquals(jobs.size, files.toSet().size)
            files.forEachIndexed { i, file -> assertArrayEquals(byteArrayOf(i.toByte()), file.readBytes()) }
            assertEquals("original", original.readText())
        } finally {
            pool.shutdownNow()
            dir.resolve("link").delete()
            dir.resolve("photo.jpg").delete()
            root.deleteRecursively()
        }
    }
}
