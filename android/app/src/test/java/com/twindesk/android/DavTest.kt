// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's folder over WebDAV (Dav.kt): a MOVE, COPY or PUT that cannot be done leaves what was
// there. Driven at the request handler, without the TLS socket around it.
package com.twindesk.android

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.lang.reflect.InvocationTargetException
import java.nio.file.Files.createTempDirectory
import javax.net.ssl.SSLContext
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class DavTest {
    private val root = createTempDirectory("dav").toFile()
    private val dav = Dav(root, "s", "v", SSLContext.getDefault()) { true }

    @After fun clean() { root.deleteRecursively() }

    // The status answered, or 0 when the handler gave up on the connection.
    private fun request(method: String, path: String, headers: Map<String, String> = emptyMap(), body: ByteArray = ByteArray(0)): Pair<Int, String> {
        val type = Class.forName(Dav::class.java.name + "\$Body")
        val b = type.getDeclaredConstructor(Dav::class.java, InputStream::class.java, Map::class.java)
            .apply { isAccessible = true }.newInstance(dav, body.inputStream(), headers)
        val out = ByteArrayOutputStream()
        try {
            Dav::class.java.getDeclaredMethod("handle", String::class.java, String::class.java, Map::class.java, type, OutputStream::class.java)
                .apply { isAccessible = true }.invoke(dav, method, "/s/v/$path", headers, b, out)
        } catch (_: InvocationTargetException) {
            return 0 to ""
        }
        val text = out.toString("UTF-8")
        return text.split(' ')[1].toInt() to text
    }

    private fun transfer(method: String, from: String, to: String, vararg more: Pair<String, String>) =
        request(method, from, mapOf("destination" to "https://phone:1/s/v/$to") + more).first

    private fun file(path: String, text: String) = File(root, path).apply { parentFile!!.mkdirs(); writeText(text) }

    private fun names(dir: File = root) = dir.list()!!.toList().sorted()

    @Test fun aMoveOntoItselfKeepsTheFile() {
        val f = file("trip.jpg", "photo")
        assertEquals(204, transfer("MOVE", "trip.jpg", "trip.jpg"))
        assertEquals("photo", f.readText())
        assertEquals(listOf("trip.jpg"), names())
    }

    @Test fun aCaseOnlyMoveRenamesAFileAndAFolder() {
        file("Trip/one.jpg", "photo")
        assumeTrue("needs a case-insensitive filesystem, as shared storage is", File(root, "trip").exists())
        assertTrue(transfer("MOVE", "Trip", "trip") in 200..299)
        assertEquals(listOf("trip"), names())
        assertEquals("photo", File(root, "trip/one.jpg").readText())
        // Overwrite: F guards another file, and the only thing at the new name is this one.
        assertTrue(transfer("MOVE", "trip/one.jpg", "trip/ONE.jpg", "overwrite" to "F") in 200..299)
        assertEquals(listOf("ONE.jpg"), names(File(root, "trip")))
        assertEquals("photo", File(root, "trip/ONE.jpg").readText())
    }

    @Test fun aMoveOntoAnAncestorIsRefused() {
        file("Photos/Photos/one.jpg", "photo")
        file("Photos/two.jpg", "other")
        assertEquals(403, transfer("MOVE", "Photos/Photos", "Photos"))
        assertEquals(403, transfer("COPY", "Photos/Photos/one.jpg", "Photos"))
        assertEquals("photo", File(root, "Photos/Photos/one.jpg").readText())
        assertEquals("other", File(root, "Photos/two.jpg").readText())
    }

    @Test fun aMoveIntoItsOwnFolderIsRefused() {
        file("Photos/one.jpg", "photo")
        assertEquals(403, transfer("MOVE", "Photos", "Photos/In"))
        assertEquals(403, transfer("COPY", "Photos", "Photos/In"))
        assertEquals("photo", File(root, "Photos/one.jpg").readText())
        assertEquals(listOf("one.jpg"), names(File(root, "Photos")))
    }

    @Test fun aCopyOntoItselfKeepsTheFile() {
        val f = file("trip.jpg", "photo")
        assertEquals(403, transfer("COPY", "trip.jpg", "trip.jpg"))
        assertEquals("photo", f.readText())
    }

    @Test fun anOverwriteReplacesTheDestinationAndLeavesNothingElse() {
        file("new.txt", "new")
        file("old.txt", "old")
        assertEquals(412, transfer("MOVE", "new.txt", "old.txt", "overwrite" to "F"))
        assertEquals("old", File(root, "old.txt").readText())
        assertEquals(204, transfer("COPY", "new.txt", "old.txt"))
        assertEquals("new", File(root, "old.txt").readText())
        file("old.txt", "old again")
        assertEquals(204, transfer("MOVE", "new.txt", "old.txt"))
        assertEquals("new", File(root, "old.txt").readText())
        assertEquals(listOf("old.txt"), names())
    }

    // The source folder holds a file that cannot be read, so the copy fails part way.
    @Test fun aFailedOverwriteBringsTheDestinationBack() {
        file("src/a.txt", "a")
        val locked = file("src/b.txt", "b")
        file("dst/kept.txt", "kept")
        assumeTrue(locked.setReadable(false) && !locked.canRead())
        try {
            transfer("COPY", "src", "dst")
        } finally {
            locked.setReadable(true)
        }
        assertEquals("the old destination is gone", listOf("kept.txt"), names(File(root, "dst")))
        assertEquals("kept", File(root, "dst/kept.txt").readText())
        assertEquals(listOf("dst", "src"), names())
    }

    @Test fun anInterruptedUploadKeepsTheOldFile() {
        val f = file("doc.txt", "the old bytes")
        val cut = request("PUT", "doc.txt", mapOf("content-length" to "100"), ByteArray(10) { 'x'.code.toByte() }).first
        assertFalse("a cut upload was answered as done: $cut", cut in 200..299)
        assertEquals("the old bytes", f.readText())
        assertEquals("a temp file was left", listOf("doc.txt"), names())
        // A new name: nothing appears under it either.
        request("PUT", "fresh.txt", mapOf("content-length" to "100"), ByteArray(10))
        assertEquals(listOf("doc.txt"), names())
    }

    @Test fun aChunkedUploadWithoutItsLastChunkKeepsTheOldFile() {
        val f = file("doc.txt", "the old bytes")
        for (body in listOf("5\r\nhello\r\n", "5\r\nhel", "5\r\nhello\r\nnot hex\r\n", "")) {
            val code = request("PUT", "doc.txt", mapOf("transfer-encoding" to "chunked"), body.toByteArray()).first
            assertFalse("$body answered $code", code in 200..299)
            assertEquals("the old bytes", f.readText())
            assertEquals(listOf("doc.txt"), names())
        }
    }

    @Test fun aWholeUploadIsPlacedAndLeavesNoTempFile() {
        assertEquals(201, request("PUT", "doc.txt", mapOf("content-length" to "5"), "hello".toByteArray()).first)
        assertEquals("hello", File(root, "doc.txt").readText())
        assertEquals(204, request("PUT", "doc.txt", mapOf("transfer-encoding" to "chunked"), "3\r\nnew\r\n0\r\n\r\n".toByteArray()).first)
        assertEquals("new", File(root, "doc.txt").readText())
        assertEquals(204, request("PUT", "doc.txt", mapOf("content-length" to "0")).first)
        assertArrayEquals(ByteArray(0), File(root, "doc.txt").readBytes())
        assertEquals(listOf("doc.txt"), names())
    }

    // A temp file a crash left, or one still being written, is not part of the folder.
    @Test fun aTempFileIsNotListed() {
        file("doc.txt", "x")
        file(".twindesk-dav-0123.part", "half")
        val listing = request("PROPFIND", "", mapOf("depth" to "1")).second
        assertTrue(listing.contains("doc.txt"))
        assertFalse(listing.contains("twindesk-dav"))
        assertEquals(404, request("GET", ".twindesk-dav-0123.part").first)
    }
}
