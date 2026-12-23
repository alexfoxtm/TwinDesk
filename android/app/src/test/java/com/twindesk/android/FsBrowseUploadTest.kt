// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentUris
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.net.Uri
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver
import java.io.File
import java.io.IOException
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit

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
        // What a batch goes into; `outside` is its sibling, not part of the folder.
        val dir = File(top, "in").apply { assertTrue(mkdirs()) }
        val outside = File(top, "outside").apply { assertTrue(mkdirs()) }

        fun drain() {
            (core.files.read("io") as ExecutorService).submit {}.get(20, TimeUnit.SECONDS)
        }

        // The computer's Upload into `dir`, through FsBrowse as fs.expect does it.
        fun upload(batch: String) = FsBrowse(core).expect(batch, "${top.name}/${dir.name}")

        fun send(t: String, vararg fields: Pair<String, Any?>) {
            core.files.onMessage(t, msg(t, *fields))
            drain()
        }

        fun offer(id: String, rel: String, size: Int, batch: String = "b", count: Int = 1) =
            send(Proto.T.FILE_OFFER, "id" to id, "name" to rel.substringAfterLast('/'), "rel" to rel,
                "size" to size, "drop" to "send", "batch" to batch, "count" to count, "bytes" to size * count)

        fun chunk(id: String, data: ByteArray, seq: Int = 0) =
            send(Proto.T.FILE_CHUNK, "id" to id, "seq" to seq, "data" to Base64.getEncoder().encodeToString(data))

        fun end(id: String, data: ByteArray) = send(Proto.T.FILE_END, "id" to id, "sha256" to Proto.sha256(data).hex())

        fun frames(t: String) = socket.frames.map(::JSONObject).filter { it.optString("t") == t }

        // Every entry under the folder: a file's bytes, or "dir".
        fun snapshot(at: File = dir): Map<String, String> = at.walkTopDown().drop(1).associate {
            it.relativeTo(at).path to if (it.isDirectory) "dir" else String(it.readBytes())
        }

        fun put(path: String, bytes: ByteArray) = File(dir, path).apply { parentFile!!.mkdirs(); writeBytes(bytes) }
    }

    private fun withRig(block: Rig.() -> Unit) {
        val core = core(RuntimeEnvironment.getApplication())
        val top = File(Environment.getExternalStorageDirectory(), "up-${UUID.randomUUID()}")
        try {
            val socket = RecordingSocket()
            connect(core, socket, host)
            Rig(core, socket, top).block()
        } finally {
            dispose(core)
            top.deleteRecursively()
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

    @Test fun anOfferOfANameInASubfolderLeavesTheOriginalAlone() = withRig {
        val original = put("Docs/report.txt", old)
        upload("b")
        offer("1", "Docs/report.txt", new.size)
        assertEquals(1, frames(Proto.T.FILE_ACCEPT).size)
        assertArrayEquals(old, original.readBytes())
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

    @Test fun everyWayOfCuttingAnUploadRemovesOnlyTheNewFile() {
        val half = new.copyOf(new.size / 2)
        val ways = linkedMapOf<String, Rig.() -> Unit>(
            "file.cancel" to { send(Proto.T.FILE_CANCEL, "id" to "1") },
            "batch cancel from the computer" to {
                val route = core.link.currentTrustedRoute()
                assertNotNull(route)
                core.files.onMessage(Proto.T.FILE_CANCEL, msg(Proto.T.FILE_CANCEL, "id" to "1", "batch" to "b"), route)
                drain()
            },
            "pause" to { send(Proto.T.FILE_CANCEL, "id" to "1", "pause" to true) },
            "cancel here" to { core.files.cancel("b"); drain() },
            "out-of-order chunk" to { chunk("1", half, seq = 5) },
            "wrong checksum" to { chunk("1", new.copyOfRange(half.size, new.size), seq = 1); end("1", old) },
            "disconnect" to { core.files.onClosed(); drain() },
        )
        for ((way, cut) in ways) withRig {
            put("Docs/report.txt", old)
            val before = snapshot()
            upload("b")
            offer("1", "Docs/report.txt", new.size)
            chunk("1", half)
            assertEquals("$way: the new file is there before the cut", before.size + 1, snapshot().size)
            cut()
            assertEquals(way, before, snapshot())
        }
    }

    @Test fun twoOffersOfOnePathGetTwoFiles() = withRig {
        val a = "first file".toByteArray()
        val b = "second one".toByteArray()
        upload("b")
        offer("1", "Docs/a.txt", a.size, count = 2)
        offer("2", "Docs/a.txt", b.size, count = 2)
        chunk("1", a.copyOf(4))
        chunk("2", b.copyOf(4))
        chunk("1", a.copyOfRange(4, a.size), seq = 1)
        chunk("2", b.copyOfRange(4, b.size), seq = 1)
        end("1", a)
        end("2", b)
        assertArrayEquals(a, File(dir, "Docs/a.txt").readBytes())
        assertArrayEquals(b, File(dir, "Docs/a 2.txt").readBytes())
    }

    @Test fun oddNamesAndAFolderAtTheNameAreNumberedToo() = withRig {
        val names = linkedMapOf(".env" to ".env 2", "archive.tar.gz" to "archive.tar 2.gz", "README" to "README 2", "name." to "name 2.")
        for (n in names.keys) put("Docs/$n", old)
        put("Docs/folder/kept.txt", old)
        upload("b")
        val all = names + ("folder" to "folder 2")
        var id = 0
        for (n in all.keys) {
            id++
            offer("$id", "Docs/$n", new.size, count = all.size)
            chunk("$id", new)
            end("$id", new)
        }
        for ((n, numbered) in all) assertArrayEquals(n, new, File(dir, "Docs/$numbered").readBytes())
        for (n in names.keys) assertArrayEquals(n, old, File(dir, "Docs/$n").readBytes())
        assertArrayEquals(old, File(dir, "Docs/folder/kept.txt").readBytes())
    }

    @Test fun linksOutOfTheFolderAreNeverFollowed() = withRig {
        File(outside, "x.txt").writeBytes(old)
        java.nio.file.Files.createSymbolicLink(File(dir, "link").toPath(), outside.toPath())
        java.nio.file.Files.createSymbolicLink(File(dir, "dangling.txt").toPath(), File(outside, "nothing.txt").toPath())
        val before = snapshot(outside)
        upload("b")
        offer("1", "link/x.txt", new.size, count = 3)
        offer("2", "link/sub/y.txt", new.size, count = 3)
        assertEquals(listOf("1", "2"), frames(Proto.T.FILE_REFUSE).map { it.getString("id") })
        offer("3", "dangling.txt", new.size, count = 3)
        chunk("3", new)
        end("3", new)
        assertArrayEquals(new, File(dir, "dangling 2.txt").readBytes())
        assertEquals("nothing outside the folder changed", before, snapshot(outside))
    }

    @Test fun aLateFastFileOpenDoesNotBringACancelledFileBack() = withRig {
        upload("b")
        offer("1", "Docs/a.txt", new.size)
        val inc = (core.files.read("incoming") as Map<*, *>)["1"] as Files.Incoming
        send(Proto.T.FILE_CANCEL, "id" to "1")
        val positional = Files::class.java.getDeclaredMethod("positional", Files.Incoming::class.java).apply { isAccessible = true }
        try {
            positional.invoke(core.files, inc)
            fail("positional opened a cancelled file")
        } catch (e: java.lang.reflect.InvocationTargetException) {
            assertTrue("${e.cause}", e.cause is IOException)
            assertTrue(e.cause!!.message, e.cause!!.message in listOf("cancelled", "closed"))
        }
        assertFalse(File(dir, "Docs/a.txt").exists())
    }

    // FileClip's copy: two names that clean to one must both arrive.
    @Test fun twoNamesThatCleanToOneBothArriveInAFolderTarget() = withRig {
        val a = "colon".toByteArray()
        val b = "underscore".toByteArray()
        var ok: Boolean? = null
        core.files.expect("b", Files.Target(false, dir) { ok = it.ok })
        offer("1", "a:b.txt", a.size, count = 2)
        offer("2", "a_b.txt", b.size, count = 2)
        chunk("1", a)
        end("1", a)
        chunk("2", b)
        end("2", b)
        assertEquals(true, ok)
        assertEquals(mapOf("a_b.txt" to "colon", "a_b 2.txt" to "underscore"), snapshot())
    }

    // Numbered on a filesystem that folds case (the phone's storage), its own name on one that doesn't.
    @Test fun aNameThatDiffersOnlyInCaseLeavesTheOriginalAlone() = withRig {
        val original = put("report.txt", old)
        upload("b")
        offer("1", "Report.txt", new.size)
        chunk("1", new)
        end("1", new)
        assertArrayEquals(old, original.readBytes())
        val numbered = File(dir, "Report 2.txt")
        assertArrayEquals(new, (if (numbered.exists()) numbered else File(dir, "Report.txt")).readBytes())
    }

    @Test fun aFileWhereAParentFolderShouldBeIsRefused() = withRig {
        val file = put("Docs", old)
        upload("b")
        offer("1", "Docs/report.txt", new.size)
        assertEquals("1", frames(Proto.T.FILE_REFUSE).single().getString("id"))
        assertArrayEquals(old, file.readBytes())
        assertFalse(frames(Proto.T.FS_DONE).single().getBoolean("ok"))
    }

    @Test fun onlyACollidingNameIsChanged() = withRig {
        put("a.txt", old)
        upload("b")
        offer("1", "a.txt", new.size, count = 2)
        offer("2", "New/b.txt", new.size, count = 2)
        for (id in listOf("1", "2")) { chunk(id, new); end(id, new) }
        assertEquals(mapOf("a.txt" to String(old), "a 2.txt" to String(new), "New" to "dir", "New/b.txt" to String(new)), snapshot())
    }

    // MediaStore's Downloads collection, kept small: each row writes to a file of its own.
    private class Downloads(private val store: File) : ContentProvider() {
        val rows = LinkedHashMap<Uri, ContentValues>()
        private var next = 1L
        override fun onCreate() = true
        override fun insert(uri: Uri, values: ContentValues?): Uri {
            val row = ContentUris.withAppendedId(uri, next++)
            rows[row] = ContentValues(values ?: ContentValues())
            return row
        }
        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor = ParcelFileDescriptor.open(
            File(store, uri.lastPathSegment!!), ParcelFileDescriptor.MODE_READ_WRITE or ParcelFileDescriptor.MODE_CREATE)
        override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = if (rows.remove(uri) != null) 1 else 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int {
            val row = rows[uri] ?: return 0
            if (values != null) row.putAll(values)
            return 1
        }
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null
        override fun getType(uri: Uri): String? = null
    }

    @Test fun aDownloadsUploadKeepsItsFolderAndACancelRemovesItsRow() = withRig {
        val downloads = Downloads(outside)
        downloads.attachInfo(core.ctx, ProviderInfo().apply { authority = MediaStore.AUTHORITY })
        ShadowContentResolver.registerProviderInternal(MediaStore.AUTHORITY, downloads)
        core.files.expect("b", Files.Target(true))
        offer("1", "Docs/a.txt", new.size)
        val row = downloads.rows.values.single()
        assertEquals("Download/TwinDesk/Docs/", row.getAsString(MediaStore.Downloads.RELATIVE_PATH))
        assertEquals("a.txt", row.getAsString(MediaStore.Downloads.DISPLAY_NAME))
        chunk("1", new.copyOf(4))
        send(Proto.T.FILE_CANCEL, "id" to "1")
        assertTrue(downloads.rows.isEmpty())
    }

    @Test fun concurrentReservationsOfOneNameGetDistinctFiles() = withRig {
        val pool = java.util.concurrent.Executors.newFixedThreadPool(16)
        try {
            val go = java.util.concurrent.CountDownLatch(1)
            val jobs = List(16) {
                pool.submit<String> {
                    go.await()
                    val (f, ch) = Files.createNew(dir, listOf("x.txt"))
                    ch.close()
                    f.name
                }
            }
            go.countDown()
            val names = jobs.map { it.get(20, TimeUnit.SECONDS) }
            assertEquals(16, names.toSet().size)
            assertEquals(names.toSet(), dir.list()!!.toSet())
        } finally {
            pool.shutdownNow()
        }
    }

    @Test fun createNewNumbersNamesAndRefusesBadPaths() = withRig {
        fun made(vararg rel: String): String {
            val (f, ch) = Files.createNew(dir, rel.toList())
            ch.close()
            return f.relativeTo(dir).path
        }
        fun refused(at: File, rel: List<String>): String? = try {
            Files.createNew(at, rel).second.close()
            fail("accepted $rel in $at")
            null
        } catch (e: IOException) {
            e.message
        }
        assertEquals("a.txt", made("a.txt"))
        assertEquals("a 2.txt", made("a.txt"))
        assertEquals("a 3.txt", made("a.txt"))
        assertEquals("d/e/f.txt", made("d", "e", "f.txt"))
        val before = snapshot()
        assertEquals("invalid path", refused(dir, emptyList()))
        for (bad in listOf("", ".", "..", "a/b", "a\\b", "a\u0001b")) {
            assertEquals(bad, "invalid path", refused(dir, listOf(bad)))
            assertEquals(bad, "invalid path", refused(dir, listOf(bad, "f.txt")))
        }
        assertEquals("target missing", refused(File(dir, "a.txt"), listOf("f.txt")))
        assertEquals("target missing", refused(File(dir, "gone"), listOf("f.txt")))
        assertEquals(before, snapshot())
    }
}
