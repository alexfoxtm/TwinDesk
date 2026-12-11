// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import android.app.PendingIntent
import android.content.ContentResolver
import android.content.ContentUris
import android.database.ContentObserver
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.MediaStore.MediaColumns as C
import okhttp3.WebSocket
import org.json.JSONObject
import java.security.MessageDigest
import java.util.concurrent.Executors

// The operation and the reply callbacks belong to the main thread. File reads are serial and
// cancellable on a worker; the worker may report results only to the operation that started it.
internal class MediaMove(private val core: Core, private val current: (WebSocket, Any) -> Boolean) {
    private data class Entry(val photo: MovePhoto, val sha256: String, val batch: String, var delivered: Boolean = false)
    private class Operation(val id: String, val source: WebSocket, val grant: Any, val ids: List<String>) {
        @Volatile var invalidated = false
        val entries = LinkedHashMap<String, Entry>()
        val batches = HashSet<String>()
        var transferring: String? = null
        var checking = false
        var pending: PendingIntent? = null
        val trashed = HashSet<String>()
        var observer: ContentObserver? = null
        var reconcile: Runnable? = null
    }

    private val cr = core.ctx.contentResolver
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "td-photo-move").apply { isDaemon = true } }
    @Volatile private var operation: Operation? = null
    private var retired: String? = null
    private var expiry: Runnable? = null

    private fun live(op: Operation) = operation === op && !op.invalidated && current(op.source, op.grant)

    fun onMessage(m: JSONObject, source: WebSocket, grant: Any) {
        if (!current(source, grant)) return
        val id = m.opt("op") as? String ?: return
        if (!UUID.matches(id)) return
        val op = operation
        if (op != null && !live(op)) end(op)
        when (m.opt("a")) {
            "get" -> get(m, id, source, grant)
            "trash" -> trash(m, id, source)
            "end" -> operation?.takeIf { it.id == id && it.source === source }?.let(::end)
        }
    }

    private fun get(m: JSONObject, id: String, source: WebSocket, grant: Any) {
        val batch = m.opt("batch") as? String ?: return
        if (!UUID.matches(batch)) return
        fun refused(why: String) = reply(source, id, "get", false, "batch" to batch, "why" to why)
        val ids = m.optJSONArray("ids")
        val selection = (0 until (ids?.length() ?: 0).coerceAtMost(MAX_PHOTOS + 1)).map { ids!!.opt(it) }
        val photoId = m.opt("id") as? String
        if (selection.size !in 1..MAX_PHOTOS || selection.any { it !is String || !PHOTO.matches(it) } ||
            selection.toSet().size != selection.size || photoId !in selection || photoId == null) {
            refused("unverified")
            return
        }
        val active = operation
        if (retired == id || (active != null && (active.id != id || active.source !== source ||
                active.grant !== grant || active.ids != selection))) {
            refused("stale")
            return
        }
        val op = active ?: Operation(id, source, grant, selection.filterIsInstance<String>()).also { operation = it }
        if (op.transferring != null || op.checking || op.pending != null ||
            op.entries[photoId]?.delivered == true || !op.batches.add(batch)) {
            refused("busy")
            return
        }
        op.transferring = batch
        renew(op)
        worker.execute {
            val result = runCatching {
                val photo = movePhoto(cr, photoId) ?: return@runCatching null
                val hash = movePhotoDigest(cr, photo, { live(op) }) ?: return@runCatching null
                Entry(photo, hash, batch)
            }.getOrNull()
            main.post {
                if (!live(op) || op.transferring != batch) return@post
                if (result == null) {
                    op.transferring = null
                    refused("read")
                    return@post
                }
                op.entries[photoId] = result
                val photo = result.photo
                renew(op, maxOf(IDLE_MS, 120_000L + 2_000L * ((photo.size + 999_999) / 1_000_000)))
                val sent = core.files.send(listOf(Files.Item(photo.original, photo.name, photo.size)), "photo-move", batch,
                    photoSocket = source, photoGrant = grant,
                    move = Files.MoveOffer(id, photoId, result.sha256) { ok ->
                        if (live(op) && op.transferring == batch && op.entries[photoId] === result) {
                            op.transferring = null
                            result.delivered = ok
                            renew(op)
                        }
                    })
                if (!sent) {
                    op.transferring = null
                    refused("route")
                }
            }
        }
    }

    private fun trash(m: JSONObject, id: String, source: WebSocket) {
        fun refused(why: String) = reply(source, id, "trash", false, "why" to why)
        val op = operation
        if (op == null || op.id != id || op.source !== source || !live(op)) {
            refused("stale")
            return
        }
        if (op.checking || op.pending != null) return // a request for this operation is already in progress
        val items = m.optJSONArray("items")
        val offered = (0 until (items?.length() ?: 0).coerceAtMost(MAX_PHOTOS + 1)).map { items!!.optJSONObject(it) }
        val entries = op.ids.mapNotNull { photoId -> op.entries[photoId]?.let { photoId to it } }
        val byId = offered.associateBy { it?.opt("id") }
        val verified = entries.size == op.ids.size && offered.size == entries.size && byId.size == entries.size &&
            entries.all { (photoId, entry) ->
                val row = byId[photoId]
                entry.delivered && row != null && row.opt("size").let { it is Number && it.toLong() == entry.photo.size && it.toDouble() == entry.photo.size.toDouble() } &&
                    row.opt("sha256") == entry.sha256
            }
        if (op.transferring != null || !verified) {
            refused("unverified")
            end(op)
            return
        }
        op.checking = true
        renew(op)
        worker.execute {
            val unchanged = runCatching {
                entries.all { (photoId, entry) ->
                    live(op) && movePhoto(cr, photoId) == entry.photo &&
                        movePhotoDigest(cr, entry.photo, { live(op) }) == entry.sha256
                } && entries.all { (photoId, entry) -> live(op) && movePhoto(cr, photoId) == entry.photo }
            }.getOrDefault(false)
            main.post {
                if (!live(op)) return@post
                if (!unchanged) {
                    refused("changed")
                    end(op)
                    return@post
                }
                val pending = requestMediaTrash(cr, entries.map { it.second.photo.uri })
                if (pending == null) {
                    refused("system")
                    end(op)
                    return@post
                }
                op.pending = pending
                if (!live(op)) { end(op); return@post }
                val run = Runnable { reconcile(op) }.also { op.reconcile = it }
                val observer = object : ContentObserver(main) {
                    override fun onChange(selfChange: Boolean) {
                        main.removeCallbacks(run)
                        main.postDelayed(run, 250L)
                    }
                }
                op.observer = observer
                val watching = runCatching {
                    cr.registerContentObserver(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, observer)
                    for ((_, entry) in entries) cr.registerContentObserver(entry.photo.uri, false, observer)
                }.isSuccess
                if (!watching || !Notify.mediaTrash(core.ctx, core.host?.name ?: tr("Your computer"),
                        entries.size, pending, move = true)) {
                    refused("system")
                    end(op)
                    return@post
                }
                if (!live(op) || !reply(source, id, "trash", true, "confirm" to entries.size)) { end(op); return@post }
                renew(op)
            }
        }
    }

    private fun reconcile(op: Operation) {
        if (!live(op) || op.pending == null) return
        val entries = op.entries.filterKeys { it !in op.trashed }
        worker.execute {
            val confirmed = entries.filterValues { entry -> live(op) && isPhotoTrashed(cr, entry.photo.uri) }.keys
            val changed = entries.any { (id, entry) ->
                id !in confirmed && live(op) && runCatching { movePhoto(cr, id) }.getOrNull() != entry.photo
            }
            main.post {
                if (!live(op)) return@post
                val added = confirmed.filter { op.trashed.add(it) }
                if (added.isNotEmpty()) core.link.sendPhoto(msg(Proto.T.MEDIA_DELETE, "ids" to jsonArray(added),
                    "failed" to 0, "confirm" to 0, "action" to "trash"), op.source)
                if (op.trashed.size == op.ids.size) {
                    reply(op.source, op.id, "trash", true, "trashed" to op.ids.size)
                    end(op)
                } else if (changed) {
                    // An edit before notification tap invalidates the pending consent. Android
                    // controls the outcome once its own consent activity has opened.
                    reply(op.source, op.id, "trash", false, "why" to "changed")
                    end(op)
                }
            }
        }
    }

    private fun reply(source: WebSocket, id: String, action: String, ok: Boolean, vararg extra: Pair<String, Any?>): Boolean =
        core.link.sendPhoto(msg(Proto.T.MEDIA_MOVE, "a" to action, "op" to id, "ok" to ok, *extra), source)

    private fun renew(op: Operation, delay: Long = IDLE_MS) {
        expiry?.let(main::removeCallbacks)
        expiry = Runnable { if (operation === op) end(op) }.also { main.postDelayed(it, delay) }
    }

    private fun end(op: Operation) {
        if (operation !== op) return
        operation = null
        retired = op.id
        expiry?.let(main::removeCallbacks)
        expiry = null
        op.transferring?.let { core.files.cancelPhotoMove(it, op.source) }
        op.reconcile?.let(main::removeCallbacks)
        op.observer?.let { runCatching { cr.unregisterContentObserver(it) } }
        op.pending?.let {
            it.cancel()
            Notify.cancelMediaTrash(core.ctx, move = true)
        }
    }

    fun routeChanged() {
        val op = operation?.takeUnless(::live) ?: return
        op.invalidated = true
        if (Looper.myLooper() == Looper.getMainLooper()) end(op) else main.post { end(op) }
    }

    fun stop() {
        operation?.let(::end)
        worker.shutdownNow()
    }

    companion object {
        private const val MAX_PHOTOS = 300
        private const val IDLE_MS = 15 * 60_000L
        private val UUID = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
        private val PHOTO = Regex("i[0-9]{1,18}")
    }
}

private data class MovePhoto(val uri: Uri, val name: String, val size: Long, val modified: Long, val generation: Long) {
    // A redacted export can have the same length as the original. Both reads and the send
    // require original bytes, while the system Trash request uses the plain item URI.
    val original: Uri get() = MediaStore.setRequireOriginal(uri)
}

private fun movePhoto(cr: ContentResolver, id: String): MovePhoto? {
    val row = id.drop(1).toLong()
    val aggregate = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, row)
    // MediaStore applies the caller's current full/selected-photo access to this exact image row.
    // Use the row's concrete volume for the read and Trash rather than a synthetic external ID.
    val columns = arrayOf(C.VOLUME_NAME, C.DISPLAY_NAME, C.SIZE, C.DATE_MODIFIED, C.GENERATION_MODIFIED, C.IS_TRASHED, C.IS_PENDING)
    return cr.query(aggregate, columns, null, null, null)?.use { c ->
        if (!c.moveToFirst() || (0..6).any(c::isNull) || c.getInt(5) != 0 || c.getInt(6) != 0) return@use null
        val volume = c.getString(0)
        val size = c.getLong(2)
        if (volume.isBlank() || size <= 0 || size > Proto.FILE_MAX_BYTES) return@use null
        val uri = ContentUris.withAppendedId(MediaStore.Images.Media.getContentUri(volume), row)
        MovePhoto(uri, c.getString(1), size, c.getLong(3), c.getLong(4))
    }
}

private fun movePhotoDigest(cr: ContentResolver, photo: MovePhoto, live: () -> Boolean): String? {
    if (!live()) return null
    val digest = MessageDigest.getInstance("SHA-256")
    val bytes = ByteArray(64 * 1024)
    var size = 0L
    cr.openInputStream(photo.original)?.use { input ->
        while (live()) {
            val n = input.read(bytes)
            if (n < 0) return if (size == photo.size) digest.digest().hex() else null
            size += n
            if (size > photo.size) return null
            digest.update(bytes, 0, n)
        }
    }
    return null
}

private fun isPhotoTrashed(cr: ContentResolver, uri: Uri): Boolean = runCatching {
    val args = Bundle().apply { putInt(MediaStore.QUERY_ARG_MATCH_TRASHED, MediaStore.MATCH_INCLUDE) }
    cr.query(uri, arrayOf(C.IS_TRASHED), args, null)?.use { c -> c.moveToFirst() && c.getInt(0) == 1 } == true
}.getOrDefault(false)
