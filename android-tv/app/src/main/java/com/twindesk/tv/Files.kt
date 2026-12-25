// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files both ways, as the phone app's Files.kt without folders' targets, the outbox or fx2: the computer's
// file.offer lands in Downloads › TwinDesk; ours go out from a picker or another app's Share. Each file's
// bytes go as one HTTPS stream on the session's port when the computer gave a token (welcome {fx},
// "fast files", shared/fastfile.js), else as file.chunk on the session. The SHA-256 is checked either way.
// An interrupted file goes on from the ranges both sides checked (FileResume.kt).
package com.twindesk.tv

import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.system.Os
import android.util.Log
import android.webkit.MimeTypeMap
import com.twindesk.android.Proto
import com.twindesk.android.hex
import com.twindesk.android.msg
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

private const val FILE_RESUME = "file.resume" // W->M {id, off}: the sender checked the proposed ranges

class Files(private val tv: Tv) {
    private enum class Disposition { NONE, PARK, ABORT }

    // uri: the MediaStore row (Android 10 and later); file: Downloads/TwinDesk/… itself on Android 8 and 9.
    private class Incoming(val id: String, val batch: String, val name: String, val rel: String, val from: String, val size: Long, val r: FileResume.Receive, val uri: Uri?, val file: java.io.File?) {
        val lock = Any()
        @Volatile var pulling = false
        @Volatile var heldEnd: JSONObject? = null
        var cancelled = false
        var disposition = Disposition.NONE
        var stop: (() -> Unit)? = null
    }
    private class Outgoing(val id: String, val uri: Uri, val name: String, val size: Long) {
        @Volatile var state = "offered"
        @Volatile var resumeAsked: List<String>? = null // file.accept's ranges the Mac kept
        @Volatile var off = 0L // where sending starts after they checked out
    }
    // An interrupted file kept for a later offer of the same rel: its ranges are whole from the start.
    private class Partial(val from: String, val rel: String, val name: String, val size: Long, val off: Long, val hashes: List<String>, val uri: Uri?, val file: java.io.File?)
    private class Batch(val id: String, val count: Int) { var done = 0; var ok = true; var first = "" }

    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "tv-files").apply { isDaemon = true } }
    private val pulls = Executors.newCachedThreadPool { r -> Thread(r, "tv-files-fx").apply { isDaemon = true } }
    private val incoming = ConcurrentHashMap<String, Incoming>()
    // Active fast-file pulls removed from incoming (parked or aborted while pulling); io-only.
    private val draining = HashMap<String, Incoming>()
    private val batches = ConcurrentHashMap<String, Batch>()
    private val outgoing = CopyOnWriteArrayList<Outgoing>()
    // Interrupted files that can go on: keyed by computer, rel and size, newest last (see park).
    private val partials = LinkedHashMap<String, Partial>()
    @Volatile private var fxBroken = false
    internal var pullClient: (() -> Call.Factory?)? = null
    @Volatile var line = ""; private set // what the TV shows: "Receiving 2 files…", "Received photo.jpg"
    val busy get() = incoming.isNotEmpty() || outgoing.isNotEmpty()

    // The latest lines, newest first (the Files tab).
    val recent = java.util.concurrent.CopyOnWriteArrayList<String>()
    private fun note(s: String) {
        line = s
        if (!s.endsWith("…")) { recent.add(0, s); while (recent.size > 8) recent.removeAt(recent.size - 1) }
        tv.changed()
    }

    fun onWelcome() { fxBroken = false }

    fun onClosed() = io.execute {
        // A file with whole ranges at its start waits for the next offer instead of starting over.
        for (f in incoming.values.toList()) park(f)
        incoming.clear()
        draining.clear()
        batches.clear()
        outgoing.clear()
    }

    fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            Proto.T.FILE_OFFER -> io.execute { offer(m) }
            Proto.T.FILE_CHUNK -> io.execute { chunk(m) }
            Proto.T.FILE_END -> io.execute { end(m) }
            Proto.T.FILE_PULL -> io.execute { pull(m) }
            Proto.T.FILE_CANCEL -> cancelled(m.optString("id"), m.optBoolean("pause"))
            FILE_RESUME -> io.execute { incoming[m.optString("id")]?.takeIf { !it.pulling }?.r?.resume(m.optLong("off", 0)) }
            Proto.T.FILE_ACCEPT -> outgoing.find { it.id == m.optString("id") }?.let {
                it.state = "accepted"
                m.optJSONArray("resume")?.let { a -> it.resumeAsked = (0 until a.length()).map { i -> a.optString(i) } }
                io.execute { pump() }
            }
            Proto.T.FILE_REFUSE -> outgoing.removeAll { it.id == m.optString("id") }
            Proto.T.FILE_DONE, Proto.T.FILES_DONE -> {}
            else -> return false
        }
        return true
    }

    internal fun cancelled(id: String, pause: Boolean) {
        // At once, not on io: pump() holds io for the whole send and looks here before each piece.
        outgoing.removeAll { it.id == id }
        io.execute {
            // Pause keeps the file's whole ranges for the batch that carries on.
            if (pause) incoming[id]?.let { park(it) } else abort(id, "cancelled", false)
        }
    }

    // ---- in ----

    private fun clean(s: String): String {
        var n = s.replace(Regex("[\\u0000-\\u001f/:\\\\]"), "_").trim()
        if (n.isEmpty() || n == "." || n == "..") n = "file"
        return n.take(200)
    }

    private fun mimeOf(name: String) = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"

    private fun offer(m: JSONObject) {
        val id = m.optString("id")
        if (id.isEmpty() || incoming.containsKey(id)) return
        val drop = m.optString("drop")
        if (drop != "send" && drop != "drag") return refuse(id, "not_allowed")
        val size = m.optLong("size", -1)
        if (size < 0 || size > Proto.FILE_MAX_BYTES) return refuse(id, "too_big")
        if (Build.VERSION.SDK_INT < 29 && tv.ctx.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            note("Open TwinDesk TV and allow storage to receive files")
            return refuse(id, "not_allowed")
        }
        val batchId = (if (drop == "drag") m.optString("drag") else m.optString("batch")).ifEmpty { id }
        val raw = m.optString("rel").ifEmpty { m.optString("name") }
        val rel = raw.split('/').filter { it.isNotEmpty() }.map(::clean)
        if (rel.isEmpty()) return refuse(id, "bad_name")
        val batch = batches.getOrPut(batchId) { Batch(batchId, m.optInt("count", 1).coerceAtLeast(1)) }
        val name = rel.last()
        if (batch.first.isEmpty()) batch.first = name
        val from = tv.link.host?.id ?: ""
        val key = partialKey(from, raw, size)
        val kept = if (from.isEmpty()) null else partials[key]
        try {
            val uri: Uri?
            val file: java.io.File?
            if (kept != null) {
                partials.remove(key)
                uri = kept.uri
                file = kept.file
            } else if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mimeOf(name))
                    put(MediaStore.Downloads.RELATIVE_PATH, (listOf("Download", "TwinDesk") + rel.dropLast(1)).joinToString("/") + "/")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                uri = tv.ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IOException("no space")
                file = null
            } else {
                // Android 8 and 9: the folder itself, with the storage permission (asked for in MainActivity).
                @Suppress("DEPRECATION")
                val dir = java.io.File(android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS), (listOf("TwinDesk") + rel.dropLast(1)).joinToString("/"))
                dir.mkdirs()
                var f = java.io.File(dir, name)
                var i = 2
                val dot = name.lastIndexOf('.')
                while (f.exists()) f = java.io.File(dir, if (dot > 0) "${name.substring(0, dot)} ${i++}${name.substring(dot)}" else "$name ${i++}")
                uri = null
                file = f
            }
            val r = FileResume.Receive(size, openSink(uri, file), kept?.hashes ?: emptyList())
            incoming[id] = Incoming(id, batchId, if (uri == null) file!!.name else name, raw, from, size, r, uri, file)
            // The ranges we have whole: the Mac checks them before it skips a byte.
            if (kept != null) tv.send(msg(Proto.T.FILE_ACCEPT, "id" to id, "resume" to org.json.JSONArray(kept.hashes)))
            else tv.send(msg(Proto.T.FILE_ACCEPT, "id" to id))
            note(if (batch.count == 1) "Receiving $name…" else "Receiving ${batch.count} files…")
        } catch (e: Exception) {
            Log.w("TwinDeskTV", "offer $name: ${e.message}")
            if (kept != null) partials[key] = kept
            refuse(id, "not_allowed")
            finished(batch, false)
        }
    }

    private fun openSink(uri: Uri?, file: java.io.File?): FileResume.Sink =
        if (uri != null) MediaSink(tv.ctx.contentResolver.openFileDescriptor(uri, "rw") ?: throw IOException("no file"))
        else FileSink(file ?: throw IOException("no file"))

    // The Downloads entry on Android 10 and later, or the file itself on 8 and 9, read and written
    // at an offset so a resumed file goes on where the Mac checked.
    private class MediaSink(private val pfd: ParcelFileDescriptor) : FileResume.Sink {
        private val fd = pfd.fileDescriptor
        override fun read(off: Long, len: Int): ByteArray? {
            val b = ByteArray(len)
            var n = 0
            while (n < len) {
                val r = Os.pread(fd, b, n, len - n, off + n)
                if (r <= 0) break
                n += r
            }
            return if (n == 0) null else if (n == len) b else b.copyOf(n)
        }
        override fun write(off: Long, b: ByteArray, len: Int) {
            var at = off
            var from = 0
            while (from < len) {
                val n = Os.pwrite(fd, b, from, len - from, at)
                if (n <= 0) throw IOException("write failed")
                from += n
                at += n
            }
        }
        override fun truncate(off: Long) { Os.ftruncate(fd, off) }
        override fun close() { pfd.close() }
    }

    private class FileSink(f: java.io.File) : FileResume.Sink {
        private val raf = java.io.RandomAccessFile(f, "rw")
        override fun read(off: Long, len: Int): ByteArray? {
            raf.seek(off)
            val b = ByteArray(len)
            var n = 0
            while (n < len) { val r = raf.read(b, n, len - n); if (r < 0) break; n += r }
            return if (n == 0) null else if (n == len) b else b.copyOf(n)
        }
        override fun write(off: Long, b: ByteArray, len: Int) { raf.seek(off); raf.write(b, 0, len) }
        override fun truncate(off: Long) { raf.setLength(off) }
        override fun close() { raf.close() }
    }

    // A file that didn't arrive whole: gone again.
    private fun drop(f: Incoming) {
        runCatching { f.r.close() }
        f.uri?.let { runCatching { tv.ctx.contentResolver.delete(it, null, null) } }
        f.file?.delete()
    }

    private fun partialKey(from: String, rel: String, size: Long) = "$from\n$rel\n$size"

    // Keeps an interrupted file's whole leading ranges (cut off after them) for a later offer of
    // the same computer, rel and size. Nothing whole: it is dropped.
    private fun park(f: Incoming) {
        incoming.remove(f.id, f)
        val defer: Boolean
        val cancel: (() -> Unit)?
        synchronized(f.lock) {
            f.cancelled = true
            if (f.disposition == Disposition.NONE) f.disposition = Disposition.PARK
            cancel = f.stop
            defer = f.pulling
        }
        if (defer) draining[f.id] = f
        cancel?.invoke()
        if (defer) return
        finishPark(f)
    }

    private fun finishPark(f: Incoming) {
        val kept = runCatching { f.r.park() }.getOrNull()
        if (kept == null || f.from.isEmpty()) { drop(f); return }
        runCatching { f.r.close() }
        val key = partialKey(f.from, f.rel, f.size)
        partials.remove(key)?.let { discard(it) }
        partials[key] = Partial(f.from, f.rel, f.name, f.size, kept.off, kept.hashes, f.uri, f.file)
        while (partials.size > 8) {
            val oldest = partials.entries.first()
            partials.remove(oldest.key)
            discard(oldest.value)
        }
    }

    private fun discard(p: Partial) {
        p.uri?.let { runCatching { tv.ctx.contentResolver.delete(it, null, null) } }
        p.file?.delete()
    }

    private fun refuse(id: String, why: String) { tv.send(msg(Proto.T.FILE_REFUSE, "id" to id, "why" to why)) }

    private fun chunk(m: JSONObject) {
        val f = incoming[m.optString("id")] ?: return
        if (f.pulling) return abort(f.id, "out of order", true)
        try {
            val data = android.util.Base64.decode(m.optString("data"), android.util.Base64.DEFAULT)
            val off = if (m.has("off")) m.optLong("off") else null
            if (!f.r.chunk(data, m.optInt("seq"), off)) return abort(f.id, "out of order", true)
        } catch (e: Exception) {
            abort(f.id, e.message ?: "write failed", true)
        }
    }

    private fun end(m: JSONObject) {
        val f = incoming[m.optString("id")] ?: return
        if (f.pulling) { f.heldEnd = m; return }
        incoming.remove(f.id)
        val batch = batches[f.batch]
        val ok = f.r.complete() && f.r.digest() == m.optString("sha256").lowercase()
        runCatching { f.r.close() }
        if (!ok) {
            drop(f)
            tv.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to false, "error" to "checksum"))
            batch?.let { finished(it, false) }
            return
        }
        if (f.uri != null) tv.ctx.contentResolver.update(f.uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        else f.file?.let { android.media.MediaScannerConnection.scanFile(tv.ctx, arrayOf(it.path), arrayOf(mimeOf(it.name)), null) }
        tv.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to true, "path" to "Download/TwinDesk/${f.name}"))
        batch?.let { finished(it, true) }
    }

    private fun abort(id: String, why: String, tell: Boolean) {
        val f = incoming.remove(id) ?: draining[id] ?: return
        val defer: Boolean
        val cancel: (() -> Unit)?
        val alreadyAborted: Boolean
        synchronized(f.lock) {
            alreadyAborted = f.disposition == Disposition.ABORT
            f.cancelled = true
            f.disposition = Disposition.ABORT
            cancel = f.stop
            defer = f.pulling
        }
        if (defer) draining[f.id] = f
        cancel?.invoke()
        if (!alreadyAborted) {
            if (tell) tv.send(msg(Proto.T.FILE_CANCEL, "id" to id))
            Log.w("TwinDeskTV", "file ${f.name}: $why")
            batches[f.batch]?.let { finished(it, false) }
        }
        if (defer) return
        if (draining[f.id] === f) draining.remove(f.id)
        drop(f)
    }

    private fun finished(b: Batch, ok: Boolean) {
        b.done++
        if (!ok) b.ok = false
        if (b.done < b.count) return
        batches.remove(b.id)
        tv.send(msg(Proto.T.FILES_DONE, "batch" to b.id, "ok" to b.ok, "where" to "Download/TwinDesk", "files" to b.done))
        note(if (!b.ok) "Some files didn’t arrive" else if (b.count == 1) "Received ${b.first} in Downloads › TwinDesk" else "Received ${b.count} files in Downloads › TwinDesk")
    }

    // file.pull {id}: GET its bytes (fast files). {failed} when we can't: the computer sends file.chunk.
    private fun pull(m: JSONObject) {
        val id = m.optString("id")
        val f = incoming[id]
        val token = tv.link.fxToken
        val end = tv.link.endpoint()
        val client: Call.Factory? = pullClient?.invoke() ?: tv.link.https()
        // A file with kept ranges is not pulled from byte 0: {failed} makes the Mac send it as chunks from the offset.
        if (m.has("fx2") || f == null || fxBroken || token.isEmpty() || end == null || client == null || f.pulling || f.r.got > 0 || f.r.seq > 0 || f.r.pos > 0) {
            tv.send(msg(Proto.T.FILE_PULL, "id" to id, "failed" to true).apply { if (m.has("fx2")) put("fx2", 1) })
            return
        }
        synchronized(f.lock) {
            f.pulling = true
            f.cancelled = false
            f.disposition = Disposition.NONE
            f.stop = null
        }
        try {
            pulls.execute {
                var error: String? = null
                var wrote = false
                var completed = false
                try {
                    if (!synchronized(f.lock) { f.cancelled }) {
                        val h = if (end.first.contains(':')) "[${end.first}]" else end.first
                        val call = client.newCall(Request.Builder().url("https://$h:${end.second}${Proto.FX_PATH}${Uri.encode(f.id)}").header(Proto.FX_HEADER, token).build())
                        val cancelNow = synchronized(f.lock) {
                            f.stop = { call.cancel() }
                            f.cancelled
                        }
                        if (cancelNow) {
                            call.cancel()
                        } else {
                            call.execute().use { res ->
                                if (res.code != 200) throw IOException("HTTP ${res.code}")
                                res.body.byteStream().use { s ->
                                    val buf = ByteArray(256 * 1024)
                                    while (true) {
                                        val n = s.read(buf)
                                        if (n < 0) break
                                        if (synchronized(f.lock) { f.cancelled } || incoming[f.id] !== f) throw IOException("cancelled")
                                        if (f.r.pos + n > f.size) throw IOException("more than offered")
                                        wrote = true
                                        f.r.pulled(buf.copyOf(n))
                                    }
                                }
                            }
                        }
                    }
                    completed = true
                } catch (e: Exception) {
                    error = e.message ?: "transfer failed"
                } finally {
                    if (!completed && error == null) error = "transfer failed"
                    io.execute {
                        if (draining[f.id] === f) draining.remove(f.id)
                        val disposition = synchronized(f.lock) {
                            f.pulling = false
                            f.stop = null
                            f.disposition
                        }
                        when (disposition) {
                            Disposition.PARK -> {
                                f.heldEnd = null
                                finishPark(f)
                            }
                            Disposition.ABORT -> {
                                f.heldEnd = null
                                drop(f)
                            }
                            Disposition.NONE -> {
                                if (error != null) {
                                    if (wrote) return@execute abort(f.id, error, true)
                                    if (incoming[f.id] !== f) return@execute drop(f)
                                    fxBroken = true
                                    tv.send(msg(Proto.T.FILE_PULL, "id" to f.id, "failed" to true))
                                    return@execute
                                }
                                f.heldEnd?.let { f.heldEnd = null; end(it) }
                            }
                        }
                    }
                }
            }
        } catch (e: RuntimeException) {
            synchronized(f.lock) { f.pulling = false }
            throw e
        }
    }

    // ---- out ----

    fun send(uris: List<Uri>) = io.execute {
        if (!tv.link.connected || uris.isEmpty()) return@execute
        val items = uris.mapNotNull { u ->
            runCatching {
                tv.ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                    if (!c.moveToFirst()) null else Triple(u, c.getString(0) ?: "file", if (c.isNull(1)) -1L else c.getLong(1))
                }
            }.getOrNull()?.takeIf { it.third >= 0 }
        }
        if (items.isEmpty()) return@execute
        val batch = UUID.randomUUID().toString()
        val bytes = items.sumOf { it.third }
        items.forEachIndexed { i, (u, name, size) ->
            val id = UUID.randomUUID().toString()
            outgoing.add(Outgoing(id, u, name, size))
            tv.send(msg(Proto.T.FILE_OFFER, "id" to id, "name" to name, "size" to size, "drop" to "send", "batch" to batch, "rel" to name, "index" to i, "count" to items.size, "bytes" to bytes))
        }
        note(if (items.size == 1) "Sending ${items[0].second}…" else "Sending ${items.size} files…")
    }

    private fun pump() {
        while (true) {
            val f = outgoing.firstOrNull { it.state == "accepted" } ?: return
            f.state = "sending"
            val asked = f.resumeAsked
            if (asked != null) {
                f.resumeAsked = null
                val d = try {
                    FileResume.verify(f.size, asked, { off, len -> readAt(f.uri, off, len) }, sizeOf(f.uri))
                } catch (e: Exception) {
                    Log.w("TwinDeskTV", "resume ${f.name}: ${e.message}")
                    FileResume.Checked(0, null)
                }
                f.off = d.off
                // The Mac's kept ranges check out: it writes at the offset, and the checked bytes stay unsent.
                if (d.off > 0) tv.send(msg(FILE_RESUME, "id" to f.id, "off" to d.off))
            }
            val sha = try { if (f.off == 0L && !fxBroken && tv.link.fxToken.isNotEmpty()) upload(f) else null } catch (e: Early) {
                Log.w("TwinDeskTV", "fast file ${f.name}: ${e.message}: file.chunk for this session")
                fxBroken = true
                null
            } catch (e: Exception) {
                Log.w("TwinDeskTV", "send ${f.name}: ${e.message}")
                tv.send(msg(Proto.T.FILE_CANCEL, "id" to f.id))
                if (!outgoing.remove(f)) stopped()
                continue
            }
            if (sha != null) tv.send(msg(Proto.T.FILE_END, "id" to f.id, "sha256" to sha))
            else chunks(f)
            if (!outgoing.remove(f)) stopped() // cancelled meanwhile: not sent
            else if (outgoing.isEmpty()) note("Sent to ${tv.link.host?.name ?: "the computer"}")
        }
    }

    // The computer cancelled the file being sent: no "Sending…" left when it was the last one.
    private fun stopped() { if (outgoing.isEmpty()) { line = ""; tv.changed() } }

    private class Early(message: String) : IOException(message)

    // The source file for the resume check, at an offset.
    private fun readAt(uri: Uri, off: Long, len: Int): ByteArray? {
        tv.ctx.contentResolver.openFileDescriptor(uri, "r")?.use { pfd ->
            val b = ByteArray(len)
            var n = 0
            while (n < len) {
                val r = Os.pread(pfd.fileDescriptor, b, n, len - n, off + n)
                if (r <= 0) break
                n += r
            }
            return if (n == 0) null else if (n == len) b else b.copyOf(n)
        }
        return null
    }

    private fun sizeOf(uri: Uri): Long =
        runCatching { tv.ctx.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize } ?: -1L }.getOrDefault(-1L)

    private fun upload(f: Outgoing): String {
        val token = tv.link.fxToken
        val end = tv.link.endpoint() ?: throw Early("not connected")
        val client = tv.link.https() ?: throw Early("not connected")
        val md = MessageDigest.getInstance("SHA-256")
        var sent = 0L
        val body = object : RequestBody() {
            override fun contentType() = "application/octet-stream".toMediaType()
            override fun contentLength() = f.size
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) {
                tv.ctx.contentResolver.openInputStream(f.uri)!!.use { s ->
                    val buf = ByteArray(256 * 1024)
                    val out = sink.outputStream()
                    while (true) {
                        if (!outgoing.contains(f)) throw IOException("cancelled")
                        val n = s.read(buf)
                        if (n < 0) break
                        if (sent + n > f.size) throw IOException("the file grew")
                        md.update(buf, 0, n)
                        out.write(buf, 0, n)
                        sent += n
                    }
                }
            }
        }
        val h = if (end.first.contains(':')) "[${end.first}]" else end.first
        try {
            val code = client.newCall(Request.Builder().url("https://$h:${end.second}${Proto.FX_PATH}${Uri.encode(f.id)}").header(Proto.FX_HEADER, token).put(body).build()).execute().use { it.code }
            if (code != 200) throw if (sent == 0L) Early("HTTP $code") else IOException("HTTP $code")
        } catch (e: Early) { throw e } catch (e: IOException) {
            if (sent == 0L && outgoing.contains(f)) throw Early(e.message ?: "no answer")
            throw e
        }
        if (sent != f.size) throw IOException("the file shrank")
        return md.digest().hex()
    }

    private fun chunks(f: Outgoing) {
        val md = MessageDigest.getInstance("SHA-256")
        var seq = 0
        try {
            tv.ctx.contentResolver.openInputStream(f.uri)!!.use { s ->
                if (f.off > 0) {
                    // The checked ranges are hashed again (file.end is the whole file's) but not sent.
                    var left = f.off
                    val skip = ByteArray(256 * 1024)
                    while (left > 0) {
                        val n = s.read(skip, 0, minOf(left, skip.size.toLong()).toInt())
                        if (n < 0) throw IOException("the file shrank")
                        md.update(skip, 0, n)
                        left -= n
                    }
                }
                val buf = ByteArray(Proto.FILE_CHUNK_BYTES)
                var first = true
                while (true) {
                    if (!outgoing.contains(f) || !tv.link.connected) return
                    while (tv.link.queued() > 1024 * 1024) Thread.sleep(5)
                    var n = 0
                    while (n < buf.size) { val r = s.read(buf, n, buf.size - n); if (r < 0) break; n += r }
                    if (n <= 0) break
                    md.update(buf, 0, n)
                    val data = android.util.Base64.encodeToString(buf, 0, n, android.util.Base64.NO_WRAP)
                    // The first chunk after a resume says where it starts: the Mac checks it before writing.
                    tv.send(if (first && f.off > 0) msg(Proto.T.FILE_CHUNK, "id" to f.id, "seq" to seq++, "data" to data, "off" to f.off)
                            else msg(Proto.T.FILE_CHUNK, "id" to f.id, "seq" to seq++, "data" to data))
                    first = false
                    if (n < buf.size) break
                }
            }
            tv.send(msg(Proto.T.FILE_END, "id" to f.id, "sha256" to md.digest().hex()))
        } catch (e: Exception) {
            Log.w("TwinDeskTV", "send ${f.name}: ${e.message}")
            tv.send(msg(Proto.T.FILE_CANCEL, "id" to f.id))
        }
    }
}
