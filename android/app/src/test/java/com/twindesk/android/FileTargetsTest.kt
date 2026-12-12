// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.MatrixCursor
import android.net.Uri
import android.provider.OpenableColumns
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver
import java.util.concurrent.ExecutorService

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class FileTargetsTest {
    private val offer = JSONObject("""{"targets":[{"id":"mac-b","name":"Desk Mac"}]}""")
    private val item = Files.Item(Uri.parse("content://share/file"), "picture.jpg", 4)
    private val host = Host("mac-a", "Connected Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)

    @Test fun providerNamesKeepTheirExtensionInSingleFileOffersAndBatchLabels() = withCore { core ->
        val pdf = "a".repeat(196) + ".pdf"
        val cases = listOf(
            pdf to pdf,
            "a".repeat(197) + ".pdf" to pdf,
            "a".repeat(200) + ".pdf" to pdf,
            "a".repeat(195) + "📄x.pdf" to "a".repeat(195) + ".pdf",
            "a".repeat(194) + "📄x.pdf" to "a".repeat(194) + "📄.pdf",
            "a".repeat(199) + "📄" to "a".repeat(199),
            "a".repeat(181) + "." + "b".repeat(19) to "a".repeat(180) + "." + "b".repeat(19),
            "a".repeat(181) + "." + "b".repeat(20) to "a".repeat(181) + "." + "b".repeat(18),
            "." + "a".repeat(200) to "." + "a".repeat(199),
            " dir/a:b\\c\n.pdf " to "dir_a_b_c_.pdf",
            ".." to "file",
        )
        val authority = "com.twindesk.test.filenames"
        val provider = object : ContentProvider() {
            override fun onCreate() = true
            override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?) =
                MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply {
                    addRow(arrayOf<Any>(cases[uri.lastPathSegment!!.toInt()].first, 4L))
                }
            override fun getType(uri: Uri): String? = null
            override fun insert(uri: Uri, values: ContentValues?): Uri? = null
            override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
            override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
        }
        provider.attachInfo(core.ctx, ProviderInfo().apply { this.authority = authority })
        ShadowContentResolver.registerProviderInternal(authority, provider)
        val socket = RecordingSocket()
        connect(core, socket)
        val names = cases.indices.map { index ->
            val file = core.files.describe(listOf(Uri.parse("content://$authority/$index"))).single()
            val batch = "batch-$index"
            assertTrue(core.files.send(listOf(file), "send", batch))
            val sent = socket.frames.map(::JSONObject).single {
                it.optString("t") == Proto.T.FILE_OFFER && it.optString("batch") == batch
            }
            assertEquals(file.name, sent.getString("name"))
            assertEquals(file.name, sent.getString("rel"))
            assertEquals(file.name, core.files.sending.single { it.id == batch }.name)
            file.name
        }
        assertEquals(cases.map { it.second }, names)
    }

    @Test fun chooserUsesTheCurrentMacFirstAndRoutesOffersOnlyAfterExplicitChoice() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        assertTrue(core.files.onMessage("files.targets", offer, route))
        val targets = core.files.shareDestinations()
        assertEquals(listOf("Connected Mac", "Desk Mac"), targets.map { it.name })
        assertTrue(core.files.send(listOf(item), "send", destination = targets[1]))
        val sent = socket.frames.map(::JSONObject).single { it.optString("t") == Proto.T.FILE_OFFER }
        assertEquals("mac-b", sent.getString("to"))
        assertTrue(core.files.waiting.isEmpty())

        core.files.onMessage(Proto.T.FILE_REFUSE, msg(Proto.T.FILE_REFUSE, "id" to sent.getString("id")), route)
        assertTrue(core.files.sending.isEmpty())
        assertTrue(core.files.recent.last().contains("Desk Mac"))
        assertTrue(core.files.waiting.isEmpty())

        val current = core.files.shareDestinations().first()
        assertTrue(core.files.send(listOf(item), "send", destination = current))
        val local = socket.frames.map(::JSONObject).last { it.optString("t") == Proto.T.FILE_OFFER }
        assertFalse(local.has("to"))
        connect(core, RecordingSocket())
        core.files.destinationRouteChanged()
        assertTrue(core.files.sending.isEmpty())
        assertTrue(core.files.waiting.isEmpty())
    }

    @Test fun invalidListsAndRetiredChoicesCannotSendOrEnterTheOfflineQueue() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        assertNull(parseFileTargets(JSONObject("""{"targets":[{"id":"mac-b","name":"Desk"},{"id":"mac-b","name":"Other"}]}"""), route))
        assertNull(parseFileTargets(JSONObject("""{"targets":[{"id":"mac-a","name":"Self"}]}"""), route))
        assertNull(parseFileTargets(JSONObject("""{"targets":[{"id":"mac-b","name":3}]}"""), route))
        val tooMany = org.json.JSONArray((0..16).map { JSONObject().put("id", "mac-$it").put("name", "Desk $it") })
        assertNull(parseFileTargets(JSONObject().put("targets", tooMany), route))

        core.files.onMessage("files.targets", offer, route)
        val choice = core.files.shareDestinations()[1]
        val replacement = RecordingSocket()
        connect(core, replacement)
        assertEquals(1, core.files.shareDestinations().size)
        assertFalse(core.files.send(listOf(item), "send", destination = choice))
        core.files.onMessage("files.targets", offer, route)
        assertEquals(1, core.files.shareDestinations().size)
        core.link.javaClass.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "idle")
        assertFalse(core.files.send(listOf(item), "send", destination = choice))
        assertTrue(core.files.waiting.isEmpty())
        val types = replacement.frames.map { JSONObject(it).optString("t") }
        assertTrue("Unexpected file traffic on the replacement route: $types",
            types.none { it.startsWith("file.") || it.startsWith("files.") })
    }

    private fun connect(core: Core, socket: RecordingSocket) {
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
    }

    private fun withCore(block: (Core) -> Unit) {
        val context = RuntimeEnvironment.getApplication()
        val core = core(context)
        try { block(core) } finally {
            core.files.onClosed()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
        }
    }
}
