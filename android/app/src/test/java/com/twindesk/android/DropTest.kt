// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.graphics.Bitmap
import android.net.Uri
import okhttp3.WebSocket
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.nio.file.Files.createSymbolicLink
import java.nio.file.Files.isSymbolicLink
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.ScheduledThreadPoolExecutor

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class DropTest {
    @Test fun optInConversationPersistsLocalItemsAndReceivesOnlyVisibleItems() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        assertFalse(core.drop.on)
        assertFalse(core.drop.post("*", "Before opt-in"))
        core.drop.setOn(true)
        assertTrue(core.drop.post("*", "Hello from Galaxy"))
        waitUntil { socket.frames.map(::JSONObject).any { it.optString("t") == Drop.MSG } }
        val own = core.drop.view().single()
        assertEquals("*", own.to)
        assertEquals(core.store.deviceId, own.from)

        val incoming = JSONObject().put("id", "incoming-1").put("from", "mac-a").put("name", "Mac").put("os", "mac")
            .put("at", System.currentTimeMillis()).put("to", core.store.deviceId).put("text", "Hello from Mac")
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", incoming), route)
        waitUntil { core.drop.view().size == 2 }
        assertEquals(1, core.drop.unread())
        waitUntil { socket.frames.map(::JSONObject).any { it.optString("t") == Drop.ACK } }
        val receipt = socket.frames.map(::JSONObject).single { it.optString("t") == Drop.ACK }
        assertEquals("incoming-1", receipt.getString("id"))
        assertEquals("mac-a", receipt.getString("to"))
        assertEquals(core.store.deviceId, receipt.getString("by"))
        val saved = JSONObject(File(core.ctx.filesDir, "drop/room.json").readText()).getJSONArray("items")
        assertTrue((0 until saved.length()).any { saved.getJSONObject(it).optString("id") == "incoming-1" })

        core.drop.onMessage(Drop.MSG, JSONObject().put("item", incoming), route)
        waitUntil { socket.frames.map(::JSONObject).count { it.optString("t") == Drop.ACK } == 2 }
        assertEquals(1, core.drop.unread())
        assertEquals(2, core.drop.view().size)

        socket.frames.clear()
        core.drop.onMessage(Drop.HI, JSONObject().put("ids", JSONArray()), route)
        waitUntil { socket.frames.map(::JSONObject).any { it.optString("t") == Drop.MSGS } }
        val answers = socket.frames.map(::JSONObject).filter { it.optString("t") == Drop.MSGS }
            .flatMap { message -> val items = message.getJSONArray("items"); (0 until items.length()).map(items::getJSONObject) }
        assertEquals(listOf(own.id), answers.map { it.getString("id") })
        assertEquals(listOf(core.store.deviceId), answers.map { it.getString("from") })

        val source = File(core.ctx.cacheDir, "drop-source.txt").apply { writeText("Drop file bytes") }
        core.drop.postFiles("*", listOf(Uri.fromFile(source)))
        waitUntil { core.drop.view().any { it.file != null } }
        val file = core.drop.view().single { it.file != null }
        assertEquals("Drop file bytes", core.drop.fileOf(file)?.readText())
        waitUntil { socket.frames.map(::JSONObject).any { it.optString("t") == Drop.MSG && it.optJSONObject("item")?.optJSONObject("file") != null } }
        val wireFile = socket.frames.map(::JSONObject).last { it.optString("t") == Drop.MSG }.getJSONObject("item").getJSONObject("file")
        assertEquals("Drop file bytes", String(android.util.Base64.decode(wireFile.getString("data"), android.util.Base64.DEFAULT)))
        source.delete()

        core.drop.onMessage(Drop.WHO, JSONObject().put("members", JSONArray().put(
            JSONObject().put("id", "mac-a").put("name", "Mac").put("os", "mac").put("online", true))), route)
        assertTrue(core.drop.post("mac-a", "Targeted receipt test"))
        val addressed = core.drop.view().single { it.text == "Targeted receipt test" }
        assertFalse(addressed.delivered)
        assertTrue(core.drop.retry(addressed.id))
        waitUntil { socket.frames.map(::JSONObject).count { it.optString("t") == Drop.MSG && it.optJSONObject("item")?.optString("id") == addressed.id } == 2 }
        assertEquals(1, core.drop.view().count { it.id == addressed.id })
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", JSONObject(incoming.toString()).put("id", "incoming-later")), route)
        waitUntil { core.drop.view().any { it.id == "incoming-later" } }
        assertEquals(1, core.drop.unread())
        val ack = JSONObject().put("id", addressed.id).put("to", core.store.deviceId).put("by", "mac-a")
        core.drop.onMessage(Drop.ACK, ack, route)
        waitUntil { addressed.delivered }
        assertFalse(core.drop.canRetry(addressed))
        assertFalse(core.drop.retry(addressed.id))
        assertEquals("A delivery receipt must not mark incoming messages as read", 1, core.drop.unread())
        core.drop.view() // wait for the receipt transaction to finish saving
        val reopened = Drop(core)
        assertTrue(reopened.view().single { it.id == addressed.id }.delivered)
        reopened.onClosed()
    }

    @Test @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun batchReceiptsSeeTheFinalRoomAndThumbnailsEvictBySize() = withCore { core ->
        val socket = RecordingSocket()
        var firstSnapshot: List<String>? = null
        connect(core, object : WebSocket by socket {
            override fun send(text: String): Boolean {
                if (firstSnapshot == null && JSONObject(text).optString("t") == Drop.ACK)
                    firstSnapshot = Drop(core).view().map { it.id }
                return socket.send(text)
            }
        })
        val route = requireNotNull(core.link.currentTrustedRoute())
        core.drop.setOn(true)
        val image = Bitmap.createBitmap(900, 900, Bitmap.Config.ARGB_8888)
        val png = java.io.ByteArrayOutputStream().also { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
        val file = JSONObject().put("name", "image.png").put("mime", "image/png").put("size", png.size())
            .put("data", android.util.Base64.encodeToString(png.toByteArray(), android.util.Base64.NO_WRAP))
        fun message(n: Int) = JSONObject().put("id", "picture-$n").put("from", "mac-a").put("at", n + 1)
            .put("to", core.store.deviceId)
        val batch = JSONArray()
        repeat(8) { batch.put(message(it).put("file", file)) }
        batch.put(message(0).put("gone", true))
        batch.put(message(8).put("to", "*").put("text", "Everyone"))
        core.drop.onMessage(Drop.MSGS, JSONObject().put("items", batch), route)
        fun receipts() = socket.frames.map(::JSONObject).filter { it.optString("t") == Drop.ACK }
        waitUntil { receipts().size >= 7 }
        val items = core.drop.view()
        assertEquals((1..8).map { "picture-$it" }, firstSnapshot)
        assertEquals((1..7).map { "picture-$it" }, receipts().map { it.getString("id") })
        val pictures = items.filter { it.file != null }
        for (item in pictures) assertNotNull(core.drop.thumb(item))
        assertNull(core.drop.cachedThumb(pictures.first()))
        val last = pictures.last()
        assertSame(core.drop.thumb(last), core.drop.cachedThumb(last))
        core.drop.clear()
        assertNull(core.drop.cachedThumb(last))
    }

    @Test fun failedBatchFlushSendsNoReceiptsAndInvalidBase64NeverEntersTheRoom() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        val tmp = File(core.ctx.filesDir, "drop/room.json.tmp")
        assertTrue(tmp.mkdirs())
        core.drop.setOn(true)
        val batch = JSONArray()
        for ((index, data) in listOf("A", "A===", "YQ=", "=YQ=", "Y=Q=", "YQ==\n", "Y Q==", "YQ==!", "YĀ", "YQ", "YQ==").withIndex()) {
            batch.put(JSONObject().put("id", "payload-$index").put("from", "mac-a").put("at", index + 1)
                .put("to", core.store.deviceId).put("file", JSONObject().put("name", "a.txt").put("size", 1).put("data", data)))
        }
        val message = JSONObject().put("items", batch)
        core.drop.onMessage(Drop.MSGS, message, route)
        waitUntil { core.drop.view().any { it.id == "payload-10" } && (core.bg as ScheduledThreadPoolExecutor).activeCount == 0 }
        val expected = listOf("payload-9", "payload-10")
        assertEquals(expected, core.drop.view().map { it.id })
        assertTrue(socket.frames.none { JSONObject(it).optString("t") == Drop.ACK })
        assertTrue(tmp.delete())
        core.drop.onMessage(Drop.MSGS, message, route)
        fun receipts() = socket.frames.map(::JSONObject).filter { it.optString("t") == Drop.ACK }
        waitUntil { receipts().size >= 2 }
        assertEquals(expected, receipts().map { it.getString("id") })
        assertEquals(expected, Drop(core).view().map { it.id })
    }

    @Test fun unsafeAttachmentPathsAreRejectedOnReceiveAndReload() = withCore { core ->
        fun item(id: String, name: String) = JSONObject().put("id", id).put("from", "mac-a")
            .put("at", 1L).put("to", core.store.deviceId)
            .put("file", JSONObject().put("name", name).put("size", 1).put("data", "YQ=="))
        val batch = JSONArray()
        for (id in listOf("../outside", "sub/path", "sub\\path", "a".repeat(64) + "/bad"))
            batch.put(item(id, "test.txt"))
        for ((i, name) in listOf("../outside", "sub/path", "sub\\path", ".", "..", "a".repeat(200) + "/bad").withIndex())
            batch.put(item("unsafe-$i", name))
        val id = "12345678-abcd-1234-abcd-123456789012"
        batch.put(item(id, "report.pdf"))
        val room = File(core.ctx.filesDir, "drop/room.json")
        room.parentFile!!.mkdirs()
        room.writeText(JSONObject().put("items", batch).toString())
        assertEquals(id, Drop(core).view().single().id)
        assertTrue(room.delete())

        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        core.drop.setOn(true)
        core.drop.onMessage(Drop.MSGS, JSONObject().put("items", batch), route)
        waitUntil { socket.frames.map(::JSONObject).any { it.optString("t") == Drop.ACK && it.optString("id") == id } }
        val received = core.drop.view().single()
        assertEquals("a", core.drop.fileOf(received)!!.readText())
        for (name in listOf("../outside", "sub\\path", ".", "..", "a\u0085b")) {
            received.file = Drop.FileInfo(name, 1, "text/plain")
            assertNull(core.drop.fileOf(received))
        }
    }

    @Test fun deletingAnAttachmentLeavesSymlinkTargetsUntouched() = withCore { core ->
        core.drop.setOn(true)
        val outside = File(core.ctx.cacheDir, "outside").apply { mkdirs() }
        val keep = File(outside, "keep.txt").apply { writeText("keep") }
        core.drop.postFiles("*", listOf(Uri.fromFile(keep), Uri.fromFile(keep)))
        waitUntil { core.drop.view().size == 2 }
        val (item, other) = core.drop.view()
        val file = requireNotNull(core.drop.fileOf(item))
        val dir = file.parentFile!!
        assertEquals("keep", file.readText())
        assertTrue(file.delete())
        createSymbolicLink(file.toPath(), keep.toPath())
        createSymbolicLink(File(dir, "nested").toPath(), outside.toPath())
        assertNull(core.drop.fileOf(item))
        core.drop.del(item.id, false)
        assertFalse(dir.exists())
        assertEquals("keep", keep.readText())

        val second = requireNotNull(core.drop.fileOf(other))
        assertTrue(second.delete())
        assertTrue(second.parentFile!!.delete())
        val link = createSymbolicLink(second.parentFile!!.toPath(), outside.toPath())
        assertNull(core.drop.fileOf(other))
        core.drop.del(other.id, false)
        assertFalse(isSymbolicLink(link))
        assertEquals("keep", keep.readText())
    }

    @Test fun receivedFileNameDropsBidiAndInvisibleMarksAndMapsControls() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        core.drop.setOn(true)
        val bytes = "keep these bytes".toByteArray()
        val item = JSONObject().put("id", "name-test-1").put("from", "mac-a").put("name", "Mac").put("os", "mac")
            .put("at", System.currentTimeMillis()).put("to", core.store.deviceId)
            .put("file", JSONObject().put("name", "invoice\u202Efdp\u200B.txt\u007F")
                .put("size", bytes.size).put("mime", "text/plain")
                .put("data", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)))
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", item), route)
        waitUntil { core.drop.view().any { it.file != null } }
        val received = core.drop.view().single { it.file != null }
        assertEquals("invoicefdp.txt_", received.file!!.name)
        assertArrayEquals(bytes, core.drop.fileOf(received)!!.readBytes())
    }

    // 176 letters and ".pdf" pass a cut at 200 characters but are 356 bytes, and Android stores 255. The
    // Mac running this may store more, so the length itself is checked.
    @Test fun aLongCyrillicFileNameIsStoredAndAcknowledged() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        core.drop.setOn(true)
        val bytes = "keep these bytes".toByteArray()
        fun receive(id: String, name: String): Drop.Item {
            core.drop.onMessage(Drop.MSG, JSONObject().put("item", JSONObject().put("id", id).put("from", "mac-a").put("name", "Mac").put("os", "mac")
                .put("at", System.currentTimeMillis()).put("to", core.store.deviceId)
                .put("file", JSONObject().put("name", name).put("size", bytes.size).put("mime", "application/pdf")
                    .put("data", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)))), route)
            waitUntil { socket.frames.map(::JSONObject).any { it.optString("t") == Drop.ACK && it.optString("id") == id } }
            return core.drop.view().single { it.id == id }
        }
        for ((id, name) in listOf("long-cyrillic" to "\u0416".repeat(176) + ".pdf", "long-cjk" to "\u6f22".repeat(196) + ".pdf")) {
            val item = receive(id, name)
            val saved = item.file!!.name
            assertTrue("${utf8(saved)} bytes", utf8(saved) <= 255)
            assertTrue(saved, saved.endsWith(".pdf") && name.startsWith(saved.removeSuffix(".pdf")))
            assertArrayEquals(bytes, core.drop.fileOf(item)!!.readBytes())
        }
        for ((id, name) in listOf("ascii-200" to "a".repeat(196) + ".pdf", "cyrillic-fits" to "\u0416".repeat(120) + ".pdf", "short-name" to "report.pdf"))
            assertEquals(name, receive(id, name).file!!.name)

        // The cut at 200 characters lands inside the emoji, or the sender's own cut left half of one. Half
        // an emoji is saved as "?", so the name would not read back.
        for ((id, name, kept) in listOf(
            Triple("half-end", "a".repeat(199) + "\ud83d\ude00", "a".repeat(199)),
            Triple("half-start", "\ude00report.pdf", "report.pdf"),
            Triple("half-middle", "report\ud83d.pdf", "report.pdf"),
            Triple("half-space", "report \ud83d", "report"),
            Triple("half-only", "\ud83d", "file"),
            Triple("whole-emoji", "a".repeat(198) + "\ud83d\ude00", "a".repeat(198) + "\ud83d\ude00"),
        )) assertEquals(kept, receive(id, name).file!!.name)

        // A name saved here is read back as it is, not dropped as an unsafe one.
        assertEquals(core.drop.view().map { it.file!!.name }, Drop(core).view().map { it.file!!.name })
    }

    @Test fun aLongReceivedNameIsCutByBytesAndKeepsItsExtension() = withCore { core ->
        val clean = Files::class.java.getDeclaredMethod("cleanSegment", String::class.java).apply { isAccessible = true }
        fun cut(name: String) = clean.invoke(core.files, name) as String
        val dir = File(core.ctx.cacheDir, "long-names").apply { deleteRecursively(); mkdirs() }
        try {
            val long = cut("\u0416".repeat(176) + ".pdf")
            assertTrue("${utf8(long)} bytes", utf8(long) <= 255)
            assertTrue(long, long.endsWith(".pdf"))
            // Three of one name: the second and third get " 2" and " 3", still within the limit.
            // 126 letters and ".md" are exactly 255 bytes, a name that fits only without a number.
            for (name in listOf(long, "\u0416".repeat(126) + ".md")) {
                assertEquals(name, cut(name))
                val made = List(3) { Files.createNew(dir, listOf(name)).also { (_, channel) -> channel.close() }.first.name }
                assertEquals(name, made[0])
                assertEquals(3, made.toSet().size)
                for (n in made) assertTrue("${utf8(n)} bytes: $n", utf8(n) <= 255)
                assertTrue(made[1], made[1].endsWith(" 2." + name.substringAfterLast('.')))
            }
            for (name in listOf("a".repeat(200), "a".repeat(196) + ".pdf", "report.pdf", "\u0416".repeat(120) + ".pdf")) assertEquals(name, cut(name))

            // An emoji is two UTF-16 units and four bytes, so a cut can land inside it.
            for (pad in 0..3) for (name in listOf("a".repeat(196 + pad) + "\ud83d\ude00\ud83d\ude00", "a".repeat(pad) + "\ud83d\ude00".repeat(90) + ".jpg")) {
                val c = cut(name)
                assertEquals("cut inside an emoji: $c", c, String(c.toByteArray(Charsets.UTF_8), Charsets.UTF_8))
                assertTrue(utf8(c) <= 255)
            }
            // Half an emoji from the sender goes before the name is checked, so it cannot hide a "..".
            assertEquals("report.pdf", cut("report\ud83d.pdf"))
            assertEquals("file", cut("\ud83d.."))
            // Nor can a cut leave one: these pass the check, and only the cut and its trim make them ".." and ".".
            val gap = " ".repeat(220)
            for (dots in listOf("..", ".")) assertEquals("file", cut("$dots${gap}x"))
            assertEquals("...", cut("...${gap}x")) // an ordinary name, as it is when it fits
            assertEquals("...", cut("..."))
            assertEquals("file", cutName("${gap}x")) // nothing left
        } finally { dir.deleteRecursively() }
    }

    private fun utf8(s: String) = s.toByteArray(Charsets.UTF_8).size

    @Test fun retiredRoutesAndInvalidDestinationsNeverBroadcastOrWriteReceivedItems() = withCore { core ->
        val old = RecordingSocket()
        connect(core, old)
        val route = requireNotNull(core.link.currentTrustedRoute())
        core.drop.setOn(true)
        assertFalse(core.drop.post("../invalid", "Never broadcast this"))
        assertFalse(core.drop.post("unknown-target", "Never broadcast this either"))
        assertTrue(core.drop.view().isEmpty())

        core.drop.onMessage(Drop.WHO, JSONObject().put("members", JSONArray().put(
            JSONObject().put("id", "mac-a").put("name", "Mac").put("os", "mac").put("online", true))), route)
        assertTrue(core.drop.post("mac-a", "Still awaiting receipt"))
        val addressed = core.drop.view().single()

        val replacement = RecordingSocket()
        connect(core, replacement)
        core.drop.linkChanged()
        replacement.frames.clear()
        val incoming = JSONObject().put("id", "incoming-2").put("from", "mac-a").put("name", "Mac").put("os", "mac")
            .put("at", System.currentTimeMillis()).put("to", core.store.deviceId).put("text", "Late packet")
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", incoming), route)
        val current = requireNotNull(core.link.currentTrustedRoute())
        val wrong = JSONObject().put("id", addressed.id).put("to", core.store.deviceId).put("by", "wrong-device")
        core.drop.onMessage(Drop.ACK, wrong, current)
        core.drop.onMessage(Drop.ACK, JSONObject(wrong.toString()).put("by", "mac-a"), route)
        core.drop.onMessage(Drop.ACK, JSONObject(wrong.toString()).put("by", "mac-a").put("to", "someone-else"), current)
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", JSONObject(incoming.toString()).put("id", "incoming-3").put("to", "another-phone")), current)
        val oversized = JSONObject(incoming.toString()).put("id", "incoming-4")
            .put("file", JSONObject().put("name", "huge.bin").put("size", Drop.MAX_FILE + 1).put("data", ""))
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", oversized), current)
        val valid = JSONObject(incoming.toString()).put("id", "incoming-5").put("from", "relayed-author")
        val pending = File(core.ctx.filesDir, "drop/room.json.tmp")
        pending.parentFile!!.mkdirs()
        pending.deleteRecursively()
        assertTrue(pending.mkdir())
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", valid), current)
        waitUntil { core.drop.view().any { it.id == "incoming-5" } }
        assertTrue(replacement.frames.none { JSONObject(it).optString("t") == Drop.ACK })
        assertTrue(pending.delete())
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", JSONObject(valid.toString()).put("text", "Changed duplicate")), current)
        core.drop.block("blocked-mac", true, "Blocked")
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", JSONObject(valid.toString()).put("id", "incoming-6").put("from", "blocked-mac")), current)
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", JSONObject(valid.toString()).put("id", "incoming-7").put("to", "*")), current)
        waitUntil { core.drop.view().any { it.id == "incoming-7" } }
        // Occupy both bg workers together so neither can still be processing an
        // earlier message when we check for forbidden receipts.
        val workers = (core.bg as ScheduledThreadPoolExecutor).corePoolSize
        val drained = CyclicBarrier(workers + 1)
        repeat(workers) { core.bg.execute { drained.await(2, TimeUnit.SECONDS) } }
        drained.await(2, TimeUnit.SECONDS)
        assertFalse(addressed.delivered)
        assertFalse("A replacement session has no advertised recipient", core.drop.retry(addressed.id))
        assertEquals(listOf(addressed.id, "incoming-5", "incoming-7").toSet(), core.drop.view().map { it.id }.toSet())
        assertTrue(replacement.frames.none { JSONObject(it).optString("t") == Drop.ACK })
        assertTrue(replacement.frames.none { JSONObject(it).optString("t") == Drop.MSG })
        val hi = JSONObject().put("ids", JSONArray().put("incoming-5").put("incoming-7").put(addressed.id))
        core.drop.onMessage(Drop.HI, hi, current)
        waitUntil { replacement.frames.any { JSONObject(it).optString("t") == Drop.ACK } }
        val recovered = replacement.frames.map(::JSONObject).single { it.optString("t") == Drop.ACK }
        assertEquals("incoming-5", recovered.getString("id"))
        assertEquals("relayed-author", recovered.getString("to"))
        assertEquals(2, core.drop.unread())
        core.drop.setOn(false)
        core.drop.onMessage(Drop.MSG, JSONObject().put("item", incoming), current)
    }

    private fun connect(core: Core, socket: WebSocket) {
        val host = Host("mac-a", "Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
    }

    private fun waitUntil(check: () -> Boolean) {
        val end = System.nanoTime() + 2_000_000_000
        while (!check()) {
            assertTrue("Timed out waiting for Drop", System.nanoTime() < end)
            Thread.sleep(1)
        }
    }

    private fun withCore(block: (Core) -> Unit) {
        val context = RuntimeEnvironment.getApplication()
        val room = File(context.filesDir, "drop")
        room.deleteRecursively()
        val core = core(context)
        try { block(core) } finally {
            core.drop.onClosed()
            core.bg.shutdownNow()
            core.bg.awaitTermination(2, TimeUnit.SECONDS)
            core.timers.shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
            room.deleteRecursively()
        }
    }
}
