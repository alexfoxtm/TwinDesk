// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.os.Looper
import okhttp3.WebSocket
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.lang.reflect.Proxy
import java.nio.file.Files.createSymbolicLink
import java.nio.file.Files.createTempDirectory
import java.nio.file.Files.isSymbolicLink
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit

// The computer's offer id names the folder its files are copied into (FileClip): only a plain id
// is taken, and nothing outside the clipboard cache is ever cleared or written.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class FileClipTest {
    private val host = Host("mac-a", "Mac A", "mac", "192.0.2.1", 4321, "fp-a", "token-a", 0)

    private class Rig(val core: Core, val socket: RecordingSocket) {
        val clip = File(core.ctx.cacheDir, "clip")

        fun offer(id: Any?) {
            val m = msg(Proto.T.FCLIP_OFFER, "items" to JSONArray().put(JSONObject().put("name", "a.txt")),
                "files" to 1, "bytes" to 5)
            if (id != null) m.put("id", id)
            assertTrue(core.fclip.onMessage(Proto.T.FCLIP_OFFER, m))
        }

        fun drain() {
            (core.files.read("io") as ExecutorService).submit {}.get(20, TimeUnit.SECONDS)
            shadowOf(Looper.getMainLooper()).idle()
        }

        fun send(t: String, vararg fields: Pair<String, Any?>) {
            core.files.onMessage(t, msg(t, *fields))
            drain()
        }

        fun pastes() = socket.frames.map(::JSONObject).filter { it.optString("t") == Proto.T.FCLIP_PASTE }
    }

    private fun withRig(block: Rig.() -> Unit) {
        val core = core(RuntimeEnvironment.getApplication())
        try {
            val socket = RecordingSocket()
            Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
            Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
            Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
            Rig(core, socket).block()
        } finally {
            core.files.onClosed()
            val io = core.files.read("io") as ExecutorService
            io.shutdown()
            io.awaitTermination(20, TimeUnit.SECONDS)
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
            File(core.ctx.cacheDir, "clip").deleteRecursively()
        }
    }

    // Robolectric cannot parse the FileProvider paths from a Config.NONE manifest, so seed its
    // path cache for the app's authority.
    @Suppress("UNCHECKED_CAST")
    private fun withFileProvider(block: () -> Unit) {
        val authority = RuntimeEnvironment.getApplication().packageName + ".files"
        val strategy = Class.forName("androidx.core.content.FileProvider\$PathStrategy")
        val paths = Proxy.newProxyInstance(strategy.classLoader, arrayOf(strategy)) { _, method, args ->
            when (method.name) {
                "getUriForFile" -> Uri.parse("content://$authority/clip/" + (args[0] as File).name)
                "getFileForUri" -> null
                else -> error(method.name)
            }
        }
        val cache = androidx.core.content.FileProvider::class.java.getDeclaredField("sCache")
            .apply { isAccessible = true }.get(null) as HashMap<String, Any>
        synchronized(cache) { cache[authority] = paths }
        try {
            block()
        } finally {
            synchronized(cache) { cache.remove(authority) }
        }
    }

    @Test fun aCopyLandsInTheOffersOwnFolder() = withFileProvider {
        withRig {
            val id = UUID.randomUUID().toString()
            val data = "hello".toByteArray()
            offer(id)
            core.fclip.fetch(id, false)
            assertEquals(id, pastes().single().getString("id"))
            send(Proto.T.FILE_OFFER, "id" to "1", "name" to "a.txt", "rel" to "a.txt", "size" to data.size,
                "drop" to "paste", "batch" to id, "count" to 1, "bytes" to data.size)
            send(Proto.T.FILE_CHUNK, "id" to "1", "seq" to 0, "data" to Base64.getEncoder().encodeToString(data))
            send(Proto.T.FILE_END, "id" to "1", "sha256" to Proto.sha256(data).hex())
            assertArrayEquals(data, File(clip, "$id/a.txt").readBytes())
            val cm = core.ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            assertEquals("a.txt", cm.primaryClip!!.getItemAt(0).uri.lastPathSegment)
        }
    }

    // Clip keeps received pictures in clip/pictures while Recent lists them: a file copy clears the
    // older offers only, and an offer cannot take that folder's name.
    @Test fun aCopyKeepsTheReceivedPictures() = withRig {
        val picture = File(clip, "pictures/one.png").apply { parentFile!!.mkdirs(); writeText("picture") }
        val old = File(clip, "old-offer/old.txt").apply { parentFile!!.mkdirs(); writeText("old") }

        offer("next-1")
        core.fclip.fetch("next-1", false)
        assertTrue("a picture still listed in Recent was deleted", picture.exists())
        assertEquals("picture", picture.readText())
        assertFalse("the older offer stayed", old.parentFile!!.exists())
        assertTrue(File(clip, "next-1").isDirectory)

        offer("pictures")
        core.fclip.fetch("pictures", false)
        assertEquals("an offer took the pictures' folder", 1, pastes().size)
        assertEquals("picture", picture.readText())
        assertTrue(File(clip, "next-1").isDirectory)
    }

    // Only the real folder is kept: a link under that name is unlinked, never followed.
    @Test fun aLinkNamedPicturesIsUnlinkedNotKept() = withRig {
        val outside = createTempDirectory("fclip-pictures").toFile()
        val link = File(clip, "pictures")
        try {
            val sentinel = File(outside, "sentinel.txt").apply { writeText("outside") }
            clip.mkdirs()
            createSymbolicLink(link.toPath(), outside.toPath())
            offer("next-1")
            core.fclip.fetch("next-1", false)
            assertFalse(isSymbolicLink(link.toPath()))
            assertEquals("outside", sentinel.readText())
        } finally {
            if (isSymbolicLink(link.toPath())) link.delete()
            outside.deleteRecursively()
        }
    }

    @Test fun aBadIdOrARedirectedCacheDoesNothing() = withRig {
        val outside = createTempDirectory("fclip-outside").toFile()
        try {
            val kept = File(clip, "keep-1/kept.txt").apply { parentFile!!.mkdirs(); writeText("cached") }
            val sentinel = File(outside, "sentinel.txt").apply { writeText("outside") }
            offer("keep-1")
            val previous = core.fclip.incoming!!
            for (bad in listOf(null, JSONObject.NULL, 7, "", "..", "a/b", "a.b", "a b", "é", "a".repeat(129))) {
                offer(bad)
                assertSame("id $bad", previous, core.fclip.incoming)
            }

            fun refused(id: String) {
                offer(id)
                val status = core.fclip.status
                val asked = pastes().size
                core.fclip.fetch(id, false)
                assertEquals(id, core.fclip.incoming?.id)
                assertEquals(status, core.fclip.status)
                assertEquals(asked, pastes().size)
                assertEquals("outside", sentinel.readText())
                assertEquals(listOf("sentinel.txt"), outside.list()!!.toList())
            }

            // The offer's own folder leads out of the cache.
            val link = File(clip, "redirected")
            createSymbolicLink(link.toPath(), outside.toPath())
            refused("redirected")
            assertEquals("cached", kept.readText())

            // Later copies clear the old ones, the link included, and nothing it leads to.
            for ((n, id) in listOf("next-1", "next-2").withIndex()) {
                offer(id)
                core.fclip.fetch(id, false)
                assertEquals(n + 1, pastes().size)
                assertTrue(File(clip, id).isDirectory)
                assertEquals("outside", sentinel.readText())
                assertEquals(listOf("sentinel.txt"), outside.list()!!.toList())
            }
            assertFalse(kept.exists())
            assertFalse(isSymbolicLink(link.toPath()))

            // The clipboard cache itself leads out of the cache.
            assertTrue(clip.deleteRecursively())
            createSymbolicLink(clip.toPath(), outside.toPath())
            refused("plain-id")
            assertTrue(clip.delete())
        } finally {
            // Unlink first: a recursive delete would follow a link left behind by a failure.
            for (f in listOf(clip, File(clip, "redirected"))) if (isSymbolicLink(f.toPath())) f.delete()
            outside.deleteRecursively()
        }
    }
}
