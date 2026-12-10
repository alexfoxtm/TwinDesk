// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// MirrorDrag.kt: a gesture reads only the one file it holds, and sends its name and bytes (never a
// path) as phone.drag.file. No name or no data clears what the computer kept.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.util.Base64
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class MirrorDragTest {
    private class HeldProvider(private val root: File) : ContentProvider() {
        data class Entry(val name: String, val bytes: ByteArray)
        val entries = LinkedHashMap<Uri, Entry>()
        val opened = ArrayList<Uri>()
        var declaredSize: Long? = null

        fun add(name: String, bytes: String): Uri = add(name, bytes.toByteArray())
        fun add(name: String, bytes: ByteArray): Uri {
            val uri = Uri.parse("content://held/${entries.size}")
            entries[uri] = Entry(name, bytes)
            return uri
        }

        override fun onCreate() = true
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor {
            val e = entries[uri]
            val name: String? = e?.name
            val size: Long = declaredSize ?: e?.bytes?.size?.toLong() ?: -1L
            return MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply {
                addRow(arrayOf<Any?>(name, size))
            }
        }
        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            opened += uri
            val e = entries[uri] ?: throw java.io.FileNotFoundException("$uri")
            val f = File(root, "held-${opened.size}").apply { writeBytes(e.bytes) }
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)
        }
        override fun getType(uri: Uri): String? = null
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
    }

    @Test fun oneFileIsReadAndSentAsItsNameAndBytes() = withCore { core, provider ->
        val socket = RecordingSocket()
        connect(core, socket)
        val first = provider.add("report.txt", "hello")
        val other = provider.add("other.txt", "not this one")

        core.mirrorDrag.hold(first)

        val sent = socket.frames.map(::JSONObject).single { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        assertEquals("report.txt", sent.getString("name"))
        assertEquals("hello", String(Base64.decode(sent.getString("data"), Base64.DEFAULT)))
        assertFalse(sent.has("path"))
        assertFalse(sent.toString().contains(other.toString()))
        assertEquals(listOf(first), provider.opened)

        // The gesture ended: the computer lets go of it.
        core.mirrorDrag.clear()
        val cleared = socket.frames.map(::JSONObject).last { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        assertFalse(cleared.has("name"))
        assertFalse(cleared.has("data"))
    }

    @Test fun aFolderNameTooBigOrMissingFileHoldsNothing() = withCore { core, provider ->
        val socket = RecordingSocket()
        connect(core, socket)
        val badName = provider.add("../escape.txt", "bytes")
        core.mirrorDrag.hold(badName)
        assertTrue(provider.opened.isEmpty())

        val big = provider.add("big.bin", "small really")
        provider.declaredSize = MirrorDrag.MAX_DATA + 1L
        core.mirrorDrag.hold(big)
        assertTrue(provider.opened.isEmpty())

        core.mirrorDrag.hold(null)
        assertTrue(provider.opened.isEmpty())
        val sent = socket.frames.map(::JSONObject).filter { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        assertEquals(3, sent.size)
        assertTrue(sent.all { !it.has("name") && !it.has("data") })
    }

    @Test fun theRawCapFitsOneMessageOnceBase64AndJsonAreAdded() {
        // data is base64: four bytes for every three. The name and the JSON around it come on top.
        val encoded = 4L * ((MirrorDrag.MAX_DATA + 2) / 3)
        assertTrue("$encoded plus the envelope must fit ${Proto.MAX_PAYLOAD}", encoded + 4096 <= Proto.MAX_PAYLOAD)
    }

    @Test fun aFileAtTheRawCapIsSentUnderTheSocketLimit() = withCore { core, provider ->
        val socket = RecordingSocket()
        connect(core, socket)
        val atCap = provider.add("at-cap.bin", ByteArray(MirrorDrag.MAX_DATA))

        core.mirrorDrag.hold(atCap)

        val sent = socket.frames.map(::JSONObject).single { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        assertTrue(sent.has("data"))
        assertEquals(listOf(atCap), provider.opened)
        assertTrue(sent.toString().toByteArray(Charsets.UTF_8).size <= Proto.MAX_PAYLOAD)
    }

    @Test fun aFileOverTheRawCapHoldsNothingAndIsNotQueued() = withCore { core, provider ->
        val socket = RecordingSocket()
        connect(core, socket)

        // One byte over the cap: refused before the URI is opened.
        provider.declaredSize = MirrorDrag.MAX_DATA + 1L
        core.mirrorDrag.hold(provider.add("over.bin", "small really"))
        assertTrue(provider.opened.isEmpty())

        // The old 16 MB raw cap fits the socket only before base64: still refused, never sent.
        provider.declaredSize = Proto.MAX_PAYLOAD - 1L
        core.mirrorDrag.hold(provider.add("old-cap.bin", "small really"))
        assertTrue(provider.opened.isEmpty())

        val sent = socket.frames.map(::JSONObject).filter { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        assertEquals(2, sent.size)
        assertTrue(sent.all { !it.has("name") && !it.has("data") })
    }

    private fun connect(core: Core, socket: RecordingSocket) {
        val host = Host("mac-a", "Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
    }

    private fun withCore(block: (Core, HeldProvider) -> Unit) {
        val app = RuntimeEnvironment.getApplication()
        val root = File(app.cacheDir, "mirror-drag-${System.nanoTime()}").apply { mkdirs() }
        val provider = HeldProvider(root)
        provider.attachInfo(app, ProviderInfo().apply { authority = "held" })
        ShadowContentResolver.registerProviderInternal("held", provider)
        val core = core(app)
        try {
            block(core, provider)
        } finally {
            core.bg.shutdownNow()
            core.bg.awaitTermination(2, TimeUnit.SECONDS)
            core.timers.shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
            root.deleteRecursively()
        }
    }
}
