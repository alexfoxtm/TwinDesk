// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's folder over WebDAV (Dav.kt): a MOVE, COPY or PUT that cannot be done leaves what was
// there. Driven at the request handler, without the TLS socket around it.
package com.twindesk.android

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.lang.reflect.InvocationTargetException
import java.nio.file.Files.createSymbolicLink
import java.nio.file.Files.createTempDirectory
import java.nio.file.Files.isSymbolicLink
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
import org.robolectric.annotation.experimental.LazyApplication

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@LazyApplication(LazyApplication.LazyLoad.ON)
class DavTest {
    private val root = createTempDirectory("dav").toFile()
    private val outside = createTempDirectory("dav-outside").toFile()
    private val dav = Dav(root, "s", "v", SSLContext.getDefault()) { true }

    private fun removeSafe(f: File) {
        if (!isSymbolicLink(f.toPath())) f.listFiles()?.forEach(::removeSafe)
        f.delete()
    }

    @After fun clean() {
        removeSafe(root)
        removeSafe(outside)
    }

    // The status answered, or 0 when the handler gave up on the connection.
    private fun request(method: String, path: String, headers: Map<String, String> = emptyMap(), body: ByteArray = ByteArray(0), targetDav: Dav = dav): Pair<Int, String> {
        val type = Class.forName(Dav::class.java.name + "\$Body")
        val b = type.getDeclaredConstructor(Dav::class.java, InputStream::class.java, Map::class.java)
            .apply { isAccessible = true }.newInstance(targetDav, body.inputStream(), headers)
        val out = ByteArrayOutputStream()
        try {
            Dav::class.java.getDeclaredMethod("handle", String::class.java, String::class.java, Map::class.java, type, OutputStream::class.java)
                .apply { isAccessible = true }.invoke(targetDav, method, "/s/v/$path", headers, b, out)
        } catch (_: InvocationTargetException) {
            return 0 to ""
        }
        val text = out.toString("UTF-8")
        return text.split(' ')[1].toInt() to text
    }

    private fun transfer(method: String, from: String, to: String, vararg more: Pair<String, String>, targetDav: Dav = dav) =
        request(method, from, mapOf("destination" to "https://phone:1/s/v/$to") + more, targetDav = targetDav).first

    private fun file(path: String, text: String, base: File = root) = File(base, path).apply { parentFile!!.mkdirs(); writeText(text) }

    private fun link(path: String, target: File, base: File = root): File {
        val f = File(base, path)
        f.parentFile!!.mkdirs()
        createSymbolicLink(f.toPath(), target.toPath())
        return f
    }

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

    @Test fun symlinksAreRefusedForReadAndHiddenFromListings() {
        val secret = file("secret.txt", "top-secret", outside)
        file("sub/deep.txt", "deep-secret", outside)
        file("normal.txt", "ok")
        file("sub/inside.txt", "inside")
        link("link-file.txt", secret)
        link("link-dir", outside)
        link("dangling", File(outside, "missing.txt"))
        link("sub/nested-link", outside)

        for (method in listOf("GET", "HEAD", "PROPFIND")) {
            for (path in listOf("link-file.txt", "link-dir", "link-dir/secret.txt", "link-dir/sub/deep.txt", "dangling", "sub/nested-link", "sub/nested-link/secret.txt")) {
                val (code, body) = request(method, path, mapOf("depth" to "1"))
                assertEquals("$method $path", 403, code)
                assertFalse("$method $path leaked secret", body.contains("top-secret"))
                assertFalse("$method $path leaked deep", body.contains("deep-secret"))
            }
        }

        val (rootCode, rootList) = request("PROPFIND", "", mapOf("depth" to "1"))
        assertEquals(207, rootCode)
        assertTrue(rootList.contains("normal.txt"))
        assertTrue(rootList.contains("sub"))
        assertFalse(rootList.contains("link-file.txt"))
        assertFalse(rootList.contains("link-dir"))
        assertFalse(rootList.contains("dangling"))
        assertFalse(rootList.contains("secret.txt"))

        val (subCode, subList) = request("PROPFIND", "sub", mapOf("depth" to "1"))
        assertEquals(207, subCode)
        assertTrue(subList.contains("inside.txt"))
        assertFalse(subList.contains("nested-link"))
        assertFalse(subList.contains("secret.txt"))

        val (getCode, getResp) = request("GET", "normal.txt")
        assertEquals(200, getCode)
        assertTrue(getResp.endsWith("\r\n\r\nok"))
        assertEquals(200, request("HEAD", "normal.txt").first)
    }

    @Test fun symlinksAreRefusedForPutAndMkcol() {
        val secret = file("secret.txt", "sentinel", outside)
        link("link-file.txt", secret)
        link("link-dir", outside)
        link("dangling.txt", File(outside, "dangling-target.txt"))
        link("sub/nested-link", outside)

        assertEquals(403, request("PUT", "link-dir/pwned.txt", mapOf("content-length" to "3"), "bad".toByteArray()).first)
        assertEquals(403, request("PUT", "link-dir/secret.txt", mapOf("content-length" to "3"), "bad".toByteArray()).first)
        assertEquals(403, request("PUT", "link-file.txt", mapOf("content-length" to "3"), "bad".toByteArray()).first)
        assertEquals(403, request("PUT", "dangling.txt", mapOf("content-length" to "3"), "bad".toByteArray()).first)
        assertEquals(403, request("PUT", "sub/nested-link/pwned.txt", mapOf("content-length" to "3"), "bad".toByteArray()).first)
        assertFalse(File(outside, "pwned.txt").exists())
        assertFalse(File(outside, "dangling-target.txt").exists())
        assertEquals("sentinel", secret.readText())

        assertEquals(403, request("MKCOL", "link-dir/newdir").first)
        assertEquals(403, request("MKCOL", "link-dir").first)
        assertEquals(403, request("MKCOL", "dangling.txt").first)
        assertEquals(403, request("MKCOL", "sub/nested-link/newdir").first)
        assertFalse(File(outside, "newdir").exists())
        assertFalse(File(outside, "dangling-target.txt").exists())

        // Normal MKCOL + PUT inside root still work.
        assertEquals(201, request("MKCOL", "normaldir").first)
        assertEquals(201, request("PUT", "normaldir/ok.txt", mapOf("content-length" to "2"), "ok".toByteArray()).first)
        assertEquals("ok", File(root, "normaldir/ok.txt").readText())
    }

    @Test fun deleteNeverFollowsSymlinks() {
        val secret = file("secret.txt", "sentinel", outside)
        val deep = file("sub/deep.txt", "deep-sentinel", outside)
        link("link-dir", outside)
        link("link-file.txt", secret)
        link("dangling", File(outside, "missing"))

        assertEquals(403, request("DELETE", "link-dir").first)
        assertEquals(403, request("DELETE", "link-dir/secret.txt").first)
        assertEquals(403, request("DELETE", "link-file.txt").first)
        assertEquals(403, request("DELETE", "dangling").first)
        assertEquals("sentinel", secret.readText())
        assertEquals("deep-sentinel", deep.readText())

        // Deleting a regular folder that contains symlinks unlinks the symlinks without touching their targets.
        file("holder/inside.txt", "inside")
        link("holder/escaped-dir", outside)
        link("holder/escaped-file", secret)
        link("holder/dangling", File(outside, "missing"))
        assertEquals(204, request("DELETE", "holder").first)
        assertFalse(File(root, "holder").exists())
        assertEquals("sentinel", secret.readText())
        assertEquals("deep-sentinel", deep.readText())
    }

    @Test fun copyAndMoveNeverFollowOrTraverseSymlinks() {
        val secret = file("secret.txt", "sentinel", outside)
        val deep = file("sub/deep.txt", "deep-sentinel", outside)
        file("local.txt", "local")
        link("link-dir", outside)
        link("link-file.txt", secret)
        link("dangling.txt", File(outside, "dangling-out.txt"))

        // COPY / MOVE from symlinks or through symlink directories are refused.
        for (method in listOf("COPY", "MOVE")) {
            assertEquals("$method link-file", 403, transfer(method, "link-file.txt", "out-file.txt"))
            assertEquals("$method link-dir", 403, transfer(method, "link-dir", "out-dir"))
            assertEquals("$method link-dir/secret", 403, transfer(method, "link-dir/secret.txt", "out-secret.txt"))
            assertFalse(File(root, "out-file.txt").exists())
            assertFalse(File(root, "out-dir").exists())
            assertFalse(File(root, "out-secret.txt").exists())
        }

        // COPY / MOVE to symlinks or through symlink directories are refused.
        for (method in listOf("COPY", "MOVE")) {
            assertEquals("$method -> link-dir/injected", 403, transfer(method, "local.txt", "link-dir/injected.txt"))
            assertEquals("$method -> link-file", 403, transfer(method, "local.txt", "link-file.txt"))
            assertEquals("$method -> link-dir", 403, transfer(method, "local.txt", "link-dir"))
            assertEquals("$method -> dangling", 403, transfer(method, "local.txt", "dangling.txt"))
            assertFalse(File(outside, "injected.txt").exists())
            assertFalse(File(outside, "dangling-out.txt").exists())
            assertEquals("sentinel", secret.readText())
            assertEquals("local", File(root, "local.txt").readText())
        }

        // COPY of a regular folder containing nested symlinks copies regular files and skips symlinks.
        file("src-with-links/ok.txt", "ok")
        file("src-with-links/sub/nested.txt", "nested")
        link("src-with-links/escaped-dir", outside)
        link("src-with-links/escaped-file", secret)
        link("src-with-links/sub/dangling", File(outside, "missing"))
        assertEquals(201, transfer("COPY", "src-with-links", "dst-copied"))
        assertEquals("ok", File(root, "dst-copied/ok.txt").readText())
        assertEquals("nested", File(root, "dst-copied/sub/nested.txt").readText())
        assertFalse(File(root, "dst-copied/escaped-dir").exists())
        assertFalse(isSymbolicLink(File(root, "dst-copied/escaped-dir").toPath()))
        assertFalse(File(root, "dst-copied/escaped-file").exists())
        assertFalse(isSymbolicLink(File(root, "dst-copied/escaped-file").toPath()))
        assertFalse(isSymbolicLink(File(root, "dst-copied/sub/dangling").toPath()))
        assertEquals("sentinel", secret.readText())
        assertEquals("deep-sentinel", deep.readText())

        // Overwriting a regular folder that holds a nested symlink unlinks the symlink without wiping outside.
        file("src-plain/fresh.txt", "fresh")
        file("old-dst/old.txt", "old")
        link("old-dst/escaped-dir", outside)
        assertEquals(204, transfer("COPY", "src-plain", "old-dst"))
        assertEquals("fresh", File(root, "old-dst/fresh.txt").readText())
        assertFalse(File(root, "old-dst/old.txt").exists())
        assertFalse(isSymbolicLink(File(root, "old-dst/escaped-dir").toPath()))
        assertEquals("sentinel", secret.readText())
        assertEquals("deep-sentinel", deep.readText())
    }

    @Test fun rootItselfBehindSymlinkStillWorksWhileInnerSymlinksAreBlocked() {
        val realRoot = createTempDirectory("dav-real-root").toFile()
        val symHolder = createTempDirectory("dav-sym-holder").toFile()
        val symRoot = File(symHolder, "sdcard")
        createSymbolicLink(symRoot.toPath(), realRoot.toPath())
        val symDav = Dav(symRoot, "s", "v", SSLContext.getDefault()) { true }
        try {
            val secret = file("secret.txt", "sentinel", outside)
            link("escape", outside, realRoot)

            assertEquals(201, request("MKCOL", "photos", targetDav = symDav).first)
            assertEquals(201, request("PUT", "photos/a.txt", mapOf("content-length" to "5"), "hello".toByteArray(), targetDav = symDav).first)
            val (getCode, getBody) = request("GET", "photos/a.txt", targetDav = symDav)
            assertEquals(200, getCode)
            assertTrue(getBody.endsWith("\r\n\r\nhello"))
            assertEquals(201, transfer("COPY", "photos/a.txt", "photos/b.txt", targetDav = symDav))
            assertEquals(201, transfer("MOVE", "photos/b.txt", "photos/c.txt", targetDav = symDav))
            assertEquals(204, request("DELETE", "photos/c.txt", targetDav = symDav).first)

            // Symlink strictly inside symRoot is still rejected.
            assertEquals(403, request("GET", "escape/secret.txt", targetDav = symDav).first)
            assertEquals(403, request("DELETE", "escape", targetDav = symDav).first)
            assertEquals("sentinel", secret.readText())
        } finally {
            removeSafe(symHolder)
            removeSafe(realRoot)
        }
    }
}
