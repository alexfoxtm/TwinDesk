// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Environment
import okhttp3.WebSocket
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.nio.file.Files.createSymbolicLink
import java.nio.file.Files.isSymbolicLink
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import kotlin.io.path.ExperimentalPathApi
import kotlin.io.path.deleteRecursively

// An upload into a phone folder (Files on the computer, FsBrowse.expect) never truncates, replaces
// or deletes a file already there, at any depth: each file gets a name nothing else has.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE, shadows = [ShadowEnvironmentManager::class])
class FsBrowseUploadTest {
    private val host = Host("mac-a", "Mac A", "mac", "192.0.2.1", 4321, "fp-a", "token-a", 0)
    private val old = "the original bytes".toByteArray()
    private val new = "bytes from the computer, longer than the original".toByteArray()

    // One connected phone with a folder of its own on the storage.
    private class Rig(val core: Core, val socket: RecordingSocket, val top: File) {
        // What a batch goes into.
        val dir = File(top, "in").apply { assertTrue(mkdirs()) }

        fun drain() {
            (core.files.read("io") as ExecutorService).submit {}.get(20, TimeUnit.SECONDS)
        }

        // The computer's Upload into `dir`, through FsBrowse as fs.expect does it.
        fun upload(batch: String) = FsBrowse(core).expect(batch, "${top.name}/${dir.name}")

        fun send(t: String, vararg fields: Pair<String, Any?>) {
            core.files.onMessage(t, msg(t, *fields))
            drain()
        }

        fun offer(id: String, rel: String, size: Int) =
            send(Proto.T.FILE_OFFER, "id" to id, "name" to rel.substringAfterLast('/'), "rel" to rel,
                "size" to size, "drop" to "send", "batch" to "b", "count" to 1, "bytes" to size)

        fun chunk(id: String, data: ByteArray, seq: Int = 0) =
            send(Proto.T.FILE_CHUNK, "id" to id, "seq" to seq, "data" to Base64.getEncoder().encodeToString(data))

        fun end(id: String, data: ByteArray) = send(Proto.T.FILE_END, "id" to id, "sha256" to Proto.sha256(data).hex())

        fun frames(t: String) = socket.frames.map(::JSONObject).filter { it.optString("t") == t }

        // Every entry under the folder: a file's bytes, or "dir".
        fun snapshot(): Map<String, String> = dir.walkTopDown().drop(1).associate {
            it.relativeTo(dir).path to if (it.isDirectory) "dir" else String(it.readBytes())
        }

        fun put(path: String, bytes: ByteArray) = File(dir, path).apply { parentFile!!.mkdirs(); writeBytes(bytes) }

        // Model /sdcard behind a symlink, with the outside fixtures still in this test's sandbox.
        fun browse(root: File): FsBrowse {
            val via = createSymbolicLink(top.resolve("via").toPath(), root.parentFile!!.toPath())
            return FsBrowse(core).apply { write("root", via.resolve(root.name).toFile()) }
        }
    }

    @OptIn(ExperimentalPathApi::class)
    private fun withRig(block: Rig.() -> Unit) {
        val core = core(RuntimeEnvironment.getApplication())
        val top = File(Environment.getExternalStorageDirectory(), "up-${UUID.randomUUID()}")
        try {
            val socket = RecordingSocket()
            connect(core, socket, host)
            Rig(core, socket, top).block()
        } finally {
            dispose(core)
            top.toPath().deleteRecursively()
        }
    }

    private fun connect(core: Core, socket: RecordingSocket, host: Host) {
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
    }

    private fun dispose(core: Core) {
        core.files.onClosed()
        (core.files.read("io") as ExecutorService).submit {}.get(20, TimeUnit.SECONDS)
        core.bg.shutdownNow()
        core.timers.shutdownNow()
        (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
    }

    @Test fun saveSkipsLinksAndDeleteUnlinksOnlyTheLinks() = withRig {
        val root = dir.resolve("shared").apply { mkdir() }
        val browse = browse(root)
        val docs = root.resolve("Docs").apply { mkdir() }
        docs.resolve("note").writeBytes(new)
        val outside = put("outside/sentinel", old)
        createSymbolicLink(docs.resolve("file").toPath(), outside.toPath())
        createSymbolicLink(docs.resolve("folder").toPath(), outside.parentFile!!.toPath())
        val direct = createSymbolicLink(root.resolve("direct").toPath(), outside.parentFile!!.toPath())

        val paths = JSONArray().put("Docs").put("direct")
        browse.save(paths)
        assertEquals(listOf("Docs/note"), frames(Proto.T.FILE_OFFER).map { it.getString("rel") })
        val result = browse.act(JSONObject().put("a", "delete").put("paths", paths))
        assertTrue(result.getBoolean("ok"))
        assertFalse(docs.exists())
        assertFalse(isSymbolicLink(direct))
        assertArrayEquals(old, outside.readBytes())
    }

    @Test fun refusesLinkedSegmentsAndDanglingDestinationsBelowStorage() = withRig {
        val root = dir.resolve("shared").apply { mkdir() }
        val browse = browse(root)
        fun act(action: String, path: String, name: String) =
            browse.act(JSONObject().put("a", action).put("path", path).put("name", name).put("to", name))
        assertTrue(act("mkdir", "", "Docs").getBoolean("ok"))
        val docs = root.resolve("Docs")
        docs.resolve("sub").mkdir()
        root.resolve("note").writeBytes(old)
        createSymbolicLink(root.resolve("alias").toPath(), docs.toPath())
        val dangling = createSymbolicLink(docs.resolve("note").toPath(), dir.resolve("missing").toPath())
        val items = browse.list(JSONObject()).getJSONArray("items")
        assertEquals(setOf("Docs", "note"), (0 until items.length()).map { items.getJSONObject(it).getString("name") }.toSet())
        assertTrue(browse.list(JSONObject().put("path", "alias/sub")).has("error"))
        for (result in listOf(act("mkdir", "alias/sub", "new"), act("move", "note", "alias/sub"),
                act("move", "alias/sub", ""), act("rename", "alias/sub", "other"))) {
            assertFalse(result.getBoolean("ok"))
            assertEquals("Not on this phone’s storage", result.getString("error"))
        }
        assertFalse(browse.act(JSONObject().put("a", "delete").put("paths", JSONArray().put("alias/sub"))).getBoolean("ok"))
        assertTrue(docs.resolve("sub").isDirectory)
        for (result in listOf(act("mkdir", "Docs", "note"), act("rename", "Docs/sub", "note"), act("move", "note", "Docs"))) {
            assertFalse(result.getBoolean("ok"))
            assertEquals("note is already there", result.getString("error"))
        }
        assertTrue(isSymbolicLink(dangling))
        browse.expect("blocked", "alias/sub")
        browse.expect("allowed", "Docs/sub")
        assertEquals(setOf("allowed"), (core.files.read("expected") as Map<*, *>).keys)
    }

    @Test fun aNestedCollisionArrivesUnderTheNextNumber() = withRig {
        val original = put("Docs/report.txt", old)
        upload("b")
        offer("1", "Docs/report.txt", new.size)
        chunk("1", new)
        end("1", new)
        assertArrayEquals(old, original.readBytes())
        assertArrayEquals(new, File(dir, "Docs/report 2.txt").readBytes())
        assertTrue(frames(Proto.T.FILES_DONE).single().getBoolean("ok"))
        assertTrue(frames(Proto.T.FS_DONE).single().getBoolean("ok"))
    }

    @Test fun cancellingANestedCollisionLeavesTheOriginalAndNothingElse() = withRig {
        val original = put("Docs/report.txt", old)
        val before = snapshot()
        upload("b")
        offer("1", "Docs/report.txt", new.size)
        // A refused offer changes nothing either: the transfer must be under way before the cancel.
        assertEquals("1", frames(Proto.T.FILE_ACCEPT).single().getString("id"))
        val half = new.copyOf(new.size / 2)
        chunk("1", half)
        assertArrayEquals(half, File(dir, "Docs/report 2.txt").readBytes())
        assertArrayEquals(old, original.readBytes())
        send(Proto.T.FILE_CANCEL, "id" to "1")
        assertEquals(before, snapshot())
    }

    @Test fun cancellingLeavesAFileThatTookTheUploadsPlace() = withRig {
        replacedMidUpload { send(Proto.T.FILE_CANCEL, "id" to "1") }
    }

    @Test fun aBadChecksumLeavesAFileThatTookTheUploadsPlace() = withRig {
        replacedMidUpload {
            end("1", old)
            val done = frames(Proto.T.FILE_DONE).single()
            assertFalse(done.getBoolean("ok"))
            assertEquals("checksum", done.getString("error"))
        }
    }

    @Test fun aBadChecksumRemovesItsOwnPartial() = withRig {
        put("Docs/report.txt", old)
        val before = snapshot()
        upload("b")
        offer("1", "Docs/report.txt", new.size)
        chunk("1", new.copyOf(new.size / 2))
        assertTrue(File(dir, "Docs/report 2.txt").exists())
        end("1", new)
        assertEquals("checksum", frames(Proto.T.FILE_DONE).single().getString("error"))
        assertEquals(before, snapshot())
    }

    // Part of an upload arrives, its file is renamed aside and another takes the name; then it fails.
    private fun Rig.replacedMidUpload(fail: Rig.() -> Unit) {
        upload("b")
        offer("1", "report.txt", new.size)
        assertEquals("1", frames(Proto.T.FILE_ACCEPT).single().getString("id"))
        val half = new.copyOf(new.size / 2)
        chunk("1", half)
        assertTrue(File(dir, "report.txt").renameTo(File(dir, "moved.txt")))
        put("report.txt", old)
        fail()
        assertArrayEquals(old, File(dir, "report.txt").readBytes())
        assertArrayEquals(half, File(dir, "moved.txt").readBytes())
    }
}
