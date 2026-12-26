// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.tv

import java.io.IOException
import java.nio.file.Files as Nio
import java.util.concurrent.Executors
import kotlin.system.measureNanoTime
import org.junit.Assert.*
import org.junit.Test

class FilesPerfTest {
    @Test fun duplicateDownloadsUseTheReservedHandleAndRefillHoles() {
        val dir = Nio.createTempDirectory("tv-receive").toFile()
        try {
            fun reserve() = Files.createNew(dir, listOf("photo.jpg"), 28)
            val elapsed = measureNanoTime { repeat(1000) { reserve().second.close() } }
            println("1,000 duplicate reservations in ${elapsed / 1e6} ms")
            assertEquals(1000, dir.list()!!.size)
            assertTrue(dir.resolve("photo 1000.jpg").isFile)
            val stamp = Nio.getLastModifiedTime(dir.toPath())
            for (i in 1001..10_000) assertTrue(dir.resolve("photo $i.jpg").createNewFile())
            assertTrue(dir.resolve("photo 3.jpg").delete())
            Nio.setLastModifiedTime(dir.toPath(), stamp)
            val (wrapped, handle) = reserve()
            handle.close()
            assertEquals("photo 3.jpg", wrapped.name)
            assertTrue(dir.resolve("photo 2.jpg").delete())
            Nio.setLastModifiedTime(dir.toPath(), java.nio.file.attribute.FileTime.fromMillis(1000))
            val (file, sink) = reserve()
            try {
                assertEquals("photo 2.jpg", file.name)
                val moved = dir.resolve("moved")
                assertTrue(file.renameTo(moved))
                file.writeText("replacement")
                sink.write(0, byteArrayOf(1, 2, 3), 3)
                sink.truncate(2)
                val bytes = ByteArray(3)
                assertEquals(2, sink.read(0, bytes, 3))
                assertArrayEquals(byteArrayOf(1, 2, 0), bytes)
                assertArrayEquals(byteArrayOf(1, 2), moved.readBytes())
                assertEquals("replacement", file.readText())
            } finally { sink.close() }
        } finally { dir.deleteRecursively() }
    }

    @Test fun concurrentDownloadsRespectLinksAndDoNotOverwrite() {
        val root = Nio.createTempDirectory("tv-race").toFile()
        val dir = root.resolve("in").apply { mkdir() }
        val outside = root.resolve("outside").apply { mkdir() }
        val pool = Executors.newFixedThreadPool(8)
        try {
            val link = dir.resolve("link")
            Nio.createSymbolicLink(link.toPath(), outside.toPath())
            assertThrows(IOException::class.java) { Files.createNew(dir, listOf("link", "sub", "photo.jpg"), 28) }
            assertFalse(outside.resolve("sub").exists())
            val jobs = List(64) { i ->
                pool.submit<java.io.File> {
                    val (file, sink) = Files.createNew(dir, listOf("link"), 28)
                    try { sink.write(0, byteArrayOf(i.toByte()), 1) } finally { sink.close() }
                    file
                }
            }
            val files = jobs.map { it.get() }
            assertEquals(jobs.size, files.toSet().size)
            files.forEachIndexed { i, file -> assertArrayEquals(byteArrayOf(i.toByte()), file.readBytes()) }
            assertTrue(Nio.isSymbolicLink(link.toPath()))
        } finally {
            pool.shutdownNow()
            dir.resolve("link").delete()
            root.deleteRecursively()
        }
    }
}
