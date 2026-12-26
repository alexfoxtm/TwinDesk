// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files both ways, in the computers' batch protocol (mac/filesend.js, mac/drop.js):
//   in:  file.offer (drop 'send' or 'paste', a batch with folders by `rel`) → file.accept →
//        file.chunk… → file.end {sha256} → file.done; files.done when the whole batch is here.
//        Send files land in Download/TwinDesk (folders kept); a paste we asked for lands where
//        FileClip wants it (the clipboard's cache, or Downloads).
//   out: the same, the other way: offers for every file, chunks one file at a time while the socket
//        has little queued, so pings and input never wait behind a big file.
// Fast files (Link.fx(), the computers' shared/fastfile.js "fx"): on the network or a cable, with a
// computer that gave a token, the bytes go as one plain HTTPS stream instead of base64 file.chunk
// (a third more on the wire, and slower): we PUT what we send, and GET what the computer sends when it
// says file.pull. Anything wrong before a byte went: that file, and the rest of the session's, go as
// file.chunk. An older computer gives no token, so it gets file.chunk as before.
// Fast files v2 (Fx2.kt), with a computer whose files engine is there (welcome {fx2}) and not through
// the cable: a big file as 4 ranges at once, both ways, the ranges' hashes in file.end. Anything wrong
// before a byte went: that file and the rest of the session's go the fx way (fx2Broken). On a Wi-Fi
// Direct group or a hotspot made for the files, the bytes keep it up (Netlink.touch), as chunks do.
package com.twindesk.android

import android.app.DownloadManager
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class Files(core: Core) : Feature(core) {
    class Destination internal constructor(val route: Link.TrustedRoute, val id: String, val name: String)
    @Volatile private var shareTargets: List<Destination> = emptyList()

    fun shareDestinations(): List<Destination> {
        val route = core.link.currentTrustedRoute() ?: return emptyList()
        val host = core.host ?: return emptyList()
        return listOf(Destination(route, "", host.name)) +
            shareTargets.filter { it.route.matches(route.marker, route.id, route.fp) }
    }

    private fun destinationCurrent(destination: Destination): Boolean =
        core.link.accepts(destination.route) && (destination.id.isEmpty() ||
            shareTargets.any { it === destination })

    fun destinationRouteChanged() {
        shareTargets = shareTargets.filter { core.link.accepts(it.route) }
        for (batch in outBatches.values) {
            if (batch.route != null && !core.link.accepts(batch.route)) failRouted(batch.id)
        }
    }

    // Where a batch goes: Downloads (with a notification), or a folder of ours (FileClip's copy), or
    // one on the storage the computer chose (FsBrowse: `where` names it). Every folder target
    // reserves a new name (a name already there gets " 2") and never overwrites a file.
    class Target(val toDownloads: Boolean, val dir: File? = null, val where: String = "", val onDone: ((Batch) -> Unit)? = null)

    // `file` is set only by offer() from createNew, for folder targets: abort(), a failed end() and
    // closeKept() delete only a file this transfer created, through deleteIfOurs: `fileKey` says
    // which file that was, as the path may name another by then. A Downloads transfer has `uri` and
    // no `file`, and keepForResume never keeps a folder target.
    class Incoming(val id: String, val batch: String, val name: String, val rel: String, val size: Long, val out: OutputStream, val uri: Uri?, val file: File?) {
        val hash: MessageDigest = MessageDigest.getInstance("SHA-256")
        @Volatile var got = 0L
        var seq = 0
        // Fast files: its bytes come through a GET (pulling); a file.end that overtook them waits.
        var pulling = false
        var heldEnd: JSONObject? = null
        @Volatile var stop: (() -> Unit)? = null // cancels the GET
        // fx2: the ranges' hashes once every one is in (file.end {fx2} must match them).
        @Volatile var fx2Hashes: List<String>? = null
        // Resume (shared/file-resume.js): the leading ranges we proposed, the offset the computer
        // answered with, and the ranges already on disk by index (fx2). A kept file reuses the
        // stream the cut-off transfer opened, and writes through its own descriptor.
        var proposed: List<String>? = null
        @Volatile var resumeOff = 0L
        var kept = false
        var fileKey: Any? = null // of `file` as createNew made it
        var host = ""
        @Volatile var channel: java.nio.channels.FileChannel? = null // read on io, pulls and ranges
        var writer: java.io.Closeable? = null
        val rangeHashes = ConcurrentHashMap<Int, String>()
    }

    class Batch(val id: String, val kind: String, val count: Int, val bytes: Long, val target: Target) {
        val offeredIds = mutableSetOf<String>()
        var priorIds: Set<String> = emptySet() // Needed until a withdrawn retry finishes.
        var done = 0
        var ok = true
        var cancelled = false
        var got = 0L
        val placed = mutableListOf<Pair<Uri, String?>>() // (uri, mime) of each file, in order
        val tops = linkedSetOf<String>()
        val key = (id.hashCode() and 0x7fff)
        var lastNote = 0L
    }

    class Outgoing(val id: String, val uri: Uri, val name: String, val size: Long, val batch: String, val photoBatch: OutBatch? = null, val route: Link.TrustedRoute? = null, val folderSync: Boolean = false, val syncGrant: String? = null, val syncSocket: Any? = null) {
        val photoSocket = photoBatch?.photoSocket
        @Volatile var state = "offered" // offered | accepted | sending | ended (a folder-sync file waiting for file.done)
        var sent = 0L
        // The computer's leading range hashes (file.accept {resume}), until we answer file.resume.
        var resume: List<String>? = null
        var off = 0L // the offset we answered file.resume with
    }

    // owner: the computer this batch was made for, and its pairing lifetime then. A close keeps the
    // rest for that owner only, never for what is connected or saved when the close arrives.
    class OutBatch(val id: String, val kind: String, val name: String, val files: Int, val bytes: Long, val photoSocket: okhttp3.WebSocket? = null, val route: Link.TrustedRoute? = null, val destinationName: String? = null,
                   val ownerId: String = "", val ownerName: String = "", val ownerPair: String = "") {
        @Volatile var cancelId: String? = null
        @Volatile var acknowledged = 0
        val canPause: Boolean get() = kind == "send" && route == null && cancelId != null && acknowledged < files
        var sent = 0L
        var move: MoveOffer? = null
        var photoEndSent = false
        val key = (id.hashCode() and 0x7fff) or 0x8000 // its notification (apart from the incoming ones')
        var shown = false // big enough for one (the progress bar while it goes)
        var lastNote = 0L
    }

    class MoveOffer(val op: String, val photoId: String, val sha256: String, val delivered: (Boolean) -> Unit)

    // A folder-sync offer: the Mac's grant and the source file's digest.
    class SyncOffer(val grant: String, val sha256: String)
    // FolderSync hears each sync file's end: (id, ok, same).
    @Volatile var folderSyncHook: ((String, Boolean, Boolean) -> Unit)? = null
    // (id, reason) just before that hook, when the Mac said why it did not take the file.
    @Volatile var folderSyncRefused: ((String, String) -> Unit)? = null
    // … and each sync file's progress or its file.end: (id, ended). Every upload route reports
    // its bytes through sentBytes, so this is the one progress path for chunk, fx and fx2.
    @Volatile var folderSyncActivity: ((String, Boolean) -> Unit)? = null

    private val awake = Awake(core.ctx) { core.link.nudge() } // the phone stays awake while file bytes move
    val moving: Boolean get() = awake.busy
    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "td-files-in").apply { isDaemon = true } }
    private val pump = Executors.newSingleThreadExecutor { r -> Thread(r, "td-files-out").apply { isDaemon = true } }
    private val pulls = Executors.newCachedThreadPool { r -> Thread(r, "td-files-fx").apply { isDaemon = true } }
    @Volatile private var fxBroken = false // fast files failed before a byte went: file.chunk for the rest of the session
    @Volatile private var fx2Broken = false // fx2 failed before a byte went: the fx way for the rest of the session
    private val ranges = Executors.newCachedThreadPool { r -> Thread(r, "td-files-fx2").apply { isDaemon = true } }
    private val progress = Any() // sentBytes from the ranges' threads
    private val incoming = ConcurrentHashMap<String, Incoming>()
    private val batches = ConcurrentHashMap<String, Batch>()
    // A file a dropped connection cut off, kept for the same computer, relative path and size: its
    // stream stays open and its complete leading ranges are proposed when it is offered again.
    private class Kept(val host: String, val rel: String, val size: Long, val out: OutputStream, val uri: Uri?, val file: File?, val fileKey: Any?, val complete: Int, val at: Long)
    private val kept = ConcurrentHashMap<String, Kept>()
    private fun keptKey(host: String, rel: String, size: Long) = "$host\n$rel\n$size"
    private val expected = ConcurrentHashMap<String, Target>() // batch (fclip id) -> where a paste we asked for goes
    // Only accepted files need a place in the pump's FIFO. Keep offered, sending and
    // ended files indexed until their own terminal event. No I/O while holding this lock.
    internal class OutgoingQueue(private val drain: QueueDrain? = null) {
        private val outgoingById = ConcurrentHashMap<String, Outgoing>()
        private val ready = LinkedHashSet<Outgoing>()

        operator fun get(id: String) = outgoingById[id]
        fun contains(file: Outgoing) = outgoingById[file.id] === file
        @Synchronized fun add(file: Outgoing) { check(outgoingById.putIfAbsent(file.id, file) == null) }
        @Synchronized fun snapshot() = outgoingById.values.toList()

        @Synchronized fun accept(file: Outgoing): Boolean {
            if (!contains(file) || file.state != "offered") return false
            file.state = "accepted"
            return ready.add(file)
        }

        @Synchronized fun next(): Outgoing? {
            val file = ready.firstOrNull() ?: return null
            ready.remove(file)
            file.state = "sending"
            return file
        }

        @Synchronized fun remove(file: Outgoing): Boolean {
            if (!outgoingById.remove(file.id, file)) return false
            ready.remove(file)
            if (file.state == "sending") drain?.signal()
            return true
        }
    }

    private val outgoing = OutgoingQueue(core.link.drain)
    private val outBatches = ConcurrentHashMap<String, OutBatch>()
    private val photoOut = Any() // the photo's offer, bytes, replies and cancellation are ordered on its socket
    private val syncLock = Any() // a folder-sync file's cancel and its file.end are ordered on this
    data class RecentFile(val text: String, val at: Long)
    private val recentFiles = ArrayDeque<RecentFile>()
    fun recentActivity(): List<RecentFile> = synchronized(recentFiles) { recentFiles.toList() }
    val recent: List<String> get() = recentActivity().map { it.text }

    private fun logLine(line: String): Unit = synchronized(recentFiles) {
        recentFiles.addFirst(RecentFile(line, System.currentTimeMillis()))
        if (recentFiles.size > 20) recentFiles.removeLast()
    }
    private val drags = ConcurrentHashMap<String, Int>() // drag id -> files announced (drag.start)
    private data class Retired(val kind: String, val ids: Set<String> = emptySet())
    private val dropped = ConcurrentHashMap<String, Retired>() // Empty IDs mark a batch that cannot be retried.

    // Waiting to send (as the computers' shared/outbox.js): files sent while no computer is connected,
    // a paused batch's rest, and what a dropped connection cut off. They go when that computer
    // connects (Resume for a paused one), the rest of a batch with cont: the first batch's id, so the
    // computer puts it into the same folders. For Files › Keep files to send (files.outboxHours, 0 =
    // off). Saved (files.waiting), so a restart keeps them: what can still be read then goes (the
    // phone's own files, a voice note, a photo); a file another app shared, whose read grant ended
    // with the app, is left out.
    class Waiting(val id: String, val items: List<Item>, val name: String, val cont: String, val host: String, val hostName: String, @Volatile var paused: Boolean, @Volatile var at: Long, val pair: String = "")
    val waiting = java.util.concurrent.CopyOnWriteArrayList<Waiting>()
    // Every change to the waiting list and its saved copy is one critical section, so two
    // flushes at once cannot both take an entry and a Forget cannot race a batch being kept.
    private val waitingLock = Any()

    // The pairing lifetime of a computer's credential: made when a person pairs, kept through a
    // token renewal, gone with Forget or a new pairing. An entry for one pairing never goes to
    // another that takes the same id. An empty token has no pairing.
    private fun pairOf(h: Host): String {
        if (h.token.isEmpty()) return ""
        if (h.pairLifetime.isNotEmpty()) return h.pairLifetime
        // A live Host built elsewhere may not carry it: the saved record for this exact credential does.
        return core.store.hosts().firstOrNull { it.id == h.id && it.fp == h.fp && it.token == h.token }?.pairLifetime.orEmpty()
    }

    // The value an older version saved: a hash of the token. Only to convert its entries once.
    private fun legacyPairOf(h: Host): String {
        if (h.token.isEmpty()) return ""
        val tokenHash = Proto.sha256(h.token.toByteArray()).hex()
        return Proto.sha256(("notif pair:" + tokenHash).toByteArray()).hex()
    }

    // The one comparison the sender and the page share: this entry goes to h only when both the
    // device and its pairing lifetime match.
    internal fun waitingGoes(w: Waiting, h: Host): Boolean = w.host == h.id && w.pair == pairOf(h)

    // The row's own state: no saved pairing for its computer, or one the entry no longer belongs
    // to. It then says "From an earlier pairing" and offers only Remove.
    fun waitingEarlier(w: Waiting): Boolean {
        val h = core.store.hosts().firstOrNull { it.id == w.host } ?: return true
        return !waitingGoes(w, h)
    }

    private fun saveWaiting() {
        val a = org.json.JSONArray()
        for (w in waiting) a.put(JSONObject().put("id", w.id).put("name", w.name).put("cont", w.cont).put("host", w.host).put("hostName", w.hostName)
            .put("pair", w.pair)
            .put("paused", w.paused).put("at", w.at)
            .put("items", org.json.JSONArray(w.items.map { JSONObject().put("uri", it.uri.toString()).put("name", it.name).put("size", it.size).put("rel", it.rel) })))
        core.store.setPrefsString("files.waiting", a.toString())
    }

    private fun readable(u: Uri) = runCatching { core.ctx.contentResolver.openFileDescriptor(u, "r")?.use { true } ?: false }.getOrDefault(false)

    private fun loadWaiting() {
        val a = runCatching { org.json.JSONArray(core.store.prefsString("files.waiting", "[]")) }.getOrNull() ?: return
        val hosts = core.store.hosts() // read first: an older record gets its lifetime id before this
        // Only a list that could be read says "not paired": an unreadable one settles nothing on disk.
        val known = runCatching { core.store.hostFor("") }.isSuccess
        var converted = false
        synchronized(waitingLock) {
            for (i in 0 until a.length()) runCatching {
                val o = a.getJSONObject(i)
                val its = o.getJSONArray("items")
                val items = (0 until its.length()).map { its.getJSONObject(it) }
                    .map { Item(Uri.parse(it.getString("uri")), it.getString("name"), it.getLong("size"), it.optString("rel")) }
                    .filter { readable(it.uri) }
                // An entry saved by an older version names the host only, or the token-derived
                // value. It is converted once, and only for the pairing that record still proves.
                val h = hosts.find { it.id == o.getString("host") }
                val (pair, migrated) = waitingPair(o.optString("pair"), o.has("pair"), h, h?.let { legacyPairOf(it) } ?: "")
                // With no saved computer the entry has no pairing, and the saved copy says so now: left
                // without the field it would be taken for a later pairing's at the next start.
                if (migrated || (known && !o.has("pair"))) converted = true
                if (items.isNotEmpty()) waiting.add(Waiting(o.getString("id"), items, o.optString("name"), o.optString("cont"), o.getString("host"), o.optString("hostName"), o.optBoolean("paused"), o.getLong("at"), pair))
            }
            if (converted) saveWaiting()
        }
        prune()
    }
    // Read once, off the main thread (each file is checked).
    init { Thread { runCatching { loadWaiting(); if (waiting.isNotEmpty()) core.changed() } }.apply { isDaemon = true }.start() }

    private val offered = ConcurrentHashMap<String, Pair<String, String>>() // file id -> (batch, rel), until acknowledgement
    private val outItems = ConcurrentHashMap<String, List<Item>>() // batch -> its items as offered
    private val outCont = ConcurrentHashMap<String, String>() // batch -> the first batch's id
    private val arrived = ConcurrentHashMap<String, MutableSet<String>>() // batch -> rels the computer saved
    val keepHours: Int get() = core.store.prefsString("files.outboxHours", "24").toIntOrNull() ?: 24
    fun setKeepHours(h: Int) { core.store.setPrefsString("files.outboxHours", h.toString()); prune(); core.changed() }

    private fun prune() {
        val now = System.currentTimeMillis()
        val keep = keepHours * 3600_000L
        synchronized(waitingLock) {
            if (waiting.removeIf { now - it.at >= if (it.paused) maxOf(keep, 7 * 86400_000L) else keep }) saveWaiting()
        }
    }

    private fun lastHost(): Host? = core.host ?: core.store.hosts().firstOrNull()

    // A batch on its way stops here; the files that hadn't arrived wait (paused: for Resume).
    // They wait for the computer the batch was made for, and its lifetime then: what is connected
    // or saved now (another computer) must never be taken for the owner.
    private fun keepRest(batch: String, paused: Boolean): Boolean {
        val b = outBatches[batch] ?: return false
        if (b.route != null) return false
        val items = outItems[batch] ?: return false
        val got = arrived[batch] ?: emptySet<String>()
        val rest = items.filter { it.rel.ifEmpty { it.name } !in got }
        if (rest.isEmpty() || (!paused && keepHours <= 0) || b.ownerId.isEmpty()) return false
        synchronized(waitingLock) {
            // Retired at Forget while this close was reading: nothing waits for it.
            if (outBatches[batch] !== b) return false
            waiting.add(Waiting(UUID.randomUUID().toString(), rest, b.name, outCont[batch] ?: batch, b.ownerId, b.ownerName, paused, System.currentTimeMillis(), b.ownerPair))
            saveWaiting()
        }
        return true
    }

    // The notification's or the Files page's Pause: the files on their way stop (file.cancel pause),
    // the rest waits for Resume.
    fun pause(batchId: String) = io.execute {
        val b = outBatches[batchId] ?: return@execute
        synchronized(b) {
            if (outBatches[batchId] !== b || !b.canPause) return@execute
            keepRest(batchId, true)
            outBatches.remove(batchId, b)
        }
        val files = outgoing.snapshot().filter { it.batch == batchId }
        for (f in files) {
            outgoing.remove(f) // its upload thread sees it gone and stops
            core.send(msg(Proto.T.FILE_CANCEL, "id" to f.id, "pause" to true))
        }
        if (files.isEmpty()) b.cancelId?.let {
            core.send(msg(Proto.T.FILE_CANCEL, "id" to it, "batch" to batchId, "pause" to true))
        }
        forgetOut(batchId)
        Notify.files(core.ctx, b.key, tr("Paused: {file}", "file" to b.name), tr("Resume it on the Files page"), null, null, up = true)
        core.changed()
    }

    fun resume(id: String) {
        synchronized(waitingLock) {
            val w = waiting.find { it.id == id } ?: return
            w.paused = false
            w.at = System.currentTimeMillis()
            saveWaiting()
        }
        core.changed()
        if (core.link.connected) core.bg.execute { flush() }
    }

    fun forget(id: String) {
        synchronized(waitingLock) { if (waiting.removeIf { it.id == id }) saveWaiting() }
        core.changed()
    }

    // The computer was forgotten (or refused this phone's pairing): its waiting files go too, from
    // the saved list, so a later pairing that takes its id is offered none of them. The batch it
    // had on its way is retired in the same step, so the close that comes later keeps no remainder
    // for whatever computer is connected then.
    fun forgetHost(id: String) {
        val retired = ArrayList<OutBatch>()
        synchronized(waitingLock) {
            var changed = waiting.removeIf { it.host == id }
            for (b in outBatches.values.filter { it.ownerId == id }) {
                if (outBatches.remove(b.id, b)) {
                    for (f in outgoing.snapshot().filter { it.batch == b.id }) outgoing.remove(f)
                    forgetOut(b.id)
                    retired.add(b)
                    changed = true
                }
            }
            if (changed) saveWaiting()
        }
        for ((k, v) in kept) if (v.host == id && kept.remove(k, v)) closeKept(v)
        for (b in retired) Notify.cancelFiles(core.ctx, b.key)
        core.changed()
    }

    // What waits for the computer connected now goes, oldest first. An entry goes only to the
    // exact pairing that queued it: an id alone is no proof, and an entry saved with no pairing
    // waits for a Remove. Taking an entry is the step that sends it: two flushes at once cannot
    // both send the same one.
    private fun flush() {
        prune()
        val h = core.host ?: return
        val sending = ArrayList<Waiting>()
        synchronized(waitingLock) {
            for (w in waiting.toList()) {
                if (w.paused || !waitingGoes(w, h)) continue
                if (waiting.remove(w)) sending.add(w)
            }
            if (sending.isNotEmpty()) saveWaiting()
        }
        for (w in sending) send(w.items, "send", UUID.randomUUID().toString(), w.cont, waited = w)
        core.changed()
    }

    private fun forgetOut(batch: String) {
        outItems.remove(batch)
        outCont.remove(batch)
        arrived.remove(batch)
        offered.values.removeIf { it.first == batch }
    }

    // A folder-sync file leaves the queue once, under syncLock: a cancel and a file.end can
    // never both win, so a cancelled transfer sends no late end.
    private fun dropSync(file: Outgoing): Boolean = synchronized(syncLock) {
        if (!outgoing.remove(file)) return false
        offered.remove(file.id)
        outBatches.remove(file.batch)
        true
    }

    private fun sendSyncCancel(file: Outgoing) {
        val cancel = msg(Proto.T.FILE_CANCEL, "id" to file.id)
        if (file.syncSocket != null) core.link.sendFor(file.syncSocket, cancel) else core.send(cancel)
    }

    // file.end of a folder-sync file goes only while it is still queued; the cancel takes it
    // under the same lock. Other files keep their own path.
    private fun sendEnd(f: Outgoing, m: JSONObject): Boolean =
        if (!f.folderSync) sendOutgoing(f, m)
        else synchronized(syncLock) { outgoing.contains(f) && sendOutgoing(f, m) }

    // Cancel (the notification, the Files page): keep an offered ID through files.done,
    // even after the upload thread has sent its last file.end.
    fun cancel(batchId: String) {
        val b = outBatches[batchId]
        if (b?.photoSocket != null) {
            if (abortPhoto(b, tell = true)) cancelledSending(b)
            return
        }
        // A folder sync is fenced here, on the caller's thread: the input worker may be held by
        // an unrelated incoming file, and the pump could otherwise publish this file's end after
        // the tap. Only the notification and the log line wait for that worker.
        if (b != null && b.kind == "folder-sync") {
            fenceFolderSync(b)
            return
        }
        io.execute { cancelFiles(batchId) }
    }

    // Cancel for a folder sync, before the slow cleanup: the pass generation moves, then every
    // folder-sync offer still queued is dropped under syncLock (the lock its file.end and pump
    // use), its waiter released, and its id cancelled on the socket that offered it. The Mac's
    // sync entry has no batch, so the cancel is id-only. A later Sync now or resume starts its
    // own pass.
    private fun fenceFolderSync(out: OutBatch) {
        core.folderSync.onCancel()
        val stopped = ArrayList<OutBatch>()
        synchronized(syncLock) {
            for (f in outgoing.snapshot().filter { it.folderSync }) {
                val b = outBatches[f.batch]
                if (!dropSync(f)) continue
                if (b != null) stopped.add(b)
                sendSyncCancel(f)
                folderSyncHook?.invoke(f.id, false, false)
            }
        }
        io.execute {
            for (b in stopped) Notify.cancelFiles(core.ctx, b.key)
            if (stopped.isNotEmpty()) cancelledSending(out) else core.changed()
        }
    }

    private fun cancelledSending(b: OutBatch) {
        logLine(tr("Cancelled sending {file}", "file" to b.name))
        core.changed()
    }

    private fun cancelFiles(batchId: String) {
        if (batchId.isEmpty()) return
        val out = outBatches[batchId]
        if (out != null && out.photoSocket == null && synchronized(out) { outBatches.remove(batchId, out) }) {
            val files = outgoing.snapshot().filter { it.photoSocket == null && it.batch == batchId }
            for (f in files) outgoing.remove(f) // the upload thread sees it gone and stops
            val pending = offered.filterValues { it.first == batchId }.keys
            val ids = (files.map { it.id } + pending).toSet().ifEmpty { setOfNotNull(out.cancelId) }
            for (id in ids) {
                val cancel = msg(Proto.T.FILE_CANCEL, "id" to id, "batch" to batchId)
                if (out.route != null) core.link.sendFor(out.route, cancel)
                else core.send(cancel)
            }
            forgetOut(batchId)
            Notify.cancelFiles(core.ctx, out.key)
            cancelledSending(out)
        }
        batches[batchId]?.let { b ->
            retireIncoming(b)
            b.cancelled = true
            for (f in incoming.values.filter { it.batch == batchId }) abort(f.id, "cancelled here", true)
            while (batches[batchId] === b) fileFinished(b, false) // the files not offered yet: the batch ends now
            Notify.cancelFiles(core.ctx, b.key)
            core.changed()
        }
    }

    fun clearRecent() {
        synchronized(recentFiles) { recentFiles.clear() }
        core.changed()
    }

    fun expect(batch: String, target: Target) {
        expected[batch] = target
    }

    // One line for the ongoing notification while something moves.
    fun activeLine(): String? {
        val inb = batches.values.firstOrNull()
        if (inb != null) return tr("Receiving {files} · {percent}%", "files" to trCount(inb.count, "file"), "percent" to pct(inb.got, inb.bytes))
        val outb = outBatches.values.firstOrNull { it.kind != "backup" } // Photo backup's: quiet
        if (outb != null) return tr("Sending {file} · {percent}%", "file" to outb.name, "percent" to pct(outb.sent, outb.bytes))
        return null
    }

    fun onMessage(t: String, m: JSONObject, route: Link.TrustedRoute?): Boolean {
        if (t == Proto.T.FCLIP_GONE) {
            if (!core.link.accepts(route)) return true
            val batch = m.optString("id")
            io.execute { if (core.link.accepts(route)) withdrawPaste(batch) }
            return false // FileClip also clears the announcement.
        }
        if (t == "files.targets") {
            if (route != null && core.link.accepts(route)) {
                shareTargets = parseFileTargets(m, route).orEmpty()
                core.changed()
            }
            return true
        }
        val batch = if (t == Proto.T.FILES_DONE) outBatches[m.optString("batch")] else null
        val id = m.optString("id")
        val outgoingFile = outgoing[id]
        val owner = batch?.route ?: outgoingFile?.route ?: offered[id]?.let { outBatches[it.first]?.route }
        if (owner != null && (route == null || !owner.matches(route.marker, route.id, route.fp) || !core.link.accepts(owner))) return true
        if (t == Proto.T.FILE_CANCEL && m.opt("batch") is String && m.optString("batch").isNotEmpty()) {
            io.execute {
                if (route != null && core.link.accepts(route)) {
                    val batchId = m.optString("batch")
                    if (m.optBoolean("pause")) pauseIncoming(batchId)
                    else cancelIncomingBatch(batchId, id, route)
                }
            }
            return true
        }
        return onMessage(t, m)
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            Proto.T.FILE_OFFER -> io.execute { offer(m) }
            Proto.T.FILE_CHUNK -> io.execute { chunk(m) }
            Proto.T.FILE_END -> io.execute { end(m) }
            Proto.T.FILE_PULL -> io.execute { pull(m) }
            "file.resume" -> io.execute { resumed(m) }
            Proto.T.FILE_CANCEL -> io.execute {
                if (m.optBoolean("pause")) incoming[m.optString("id")]?.let { f -> pauseIncoming(f.batch) }
                abort(m.optString("id"), "cancelled", false); cancelOut(m.optString("id"))
            }
            Proto.T.FILE_ACCEPT -> {
                val f = outgoing[m.optString("id")]
                if (f != null && f.photoSocket == null) {
                    // The computer kept some leading ranges of this file: check them before skipping.
                    if (!f.folderSync) Fx2.strings(m.optJSONArray("resume"))?.let { f.resume = it }
                    // A late acceptance of a cancelled sync file must not queue an upload.
                    val accepted = if (f.folderSync) synchronized(syncLock) { outgoing.accept(f) } else outgoing.accept(f)
                    if (accepted) pump.execute { pumpNext() }
                }
            }
            Proto.T.FILE_REFUSE -> cancelOut(m.optString("id"), m.optString("why"))
            Proto.T.FILE_DONE -> {
                val id = m.optString("id")
                val sync = outgoing[id]?.takeIf { it.folderSync }
                if (sync != null) {
                    if (dropSync(sync)) {
                        if (!m.optBoolean("ok")) folderSyncRefused?.invoke(id, m.optString("error"))
                        folderSyncHook?.invoke(id, m.optBoolean("ok"), m.optBoolean("same"))
                    }
                    core.changed()
                    return true
                }
                val batch = offered[id]?.let { outBatches[it.first] }
                if (batch != null) synchronized(batch) {
                    val ack = offered.remove(id)
                    if (ack != null && m.optBoolean("ok") && batch.kind == "send" && batch.route == null && outBatches[batch.id] === batch) {
                        val receipts = arrived.getOrPut(batch.id) { ConcurrentHashMap.newKeySet() }
                        receipts.add(ack.second)
                        batch.acknowledged = receipts.size
                        if (!batch.canPause && batch.shown) noteOutgoing(batch)
                        core.changed()
                    }
                }
            }
            Proto.T.FILES_DONE -> outDone(m)
            Proto.T.DRAG_POLICY -> Unit
            // The Mac's pointer crossed onto the phone dragging files: they land in Download/TwinDesk.
            "drag.start" -> {
                val id = m.optString("drag")
                if (id.isNotEmpty()) {
                    drags[id] = m.optInt("files", 0)
                    if (m.optInt("files", 0) == 0) core.send(msg("drag.end", "drag" to id, "result" to "dropped", "where" to "Download/TwinDesk"))
                    else expect(id, Target(true))
                }
            }
            "drag.cancel" -> io.execute {
                val id = m.optString("drag")
                drags.remove(id)
                expected.remove(id)
                for (f in incoming.values.filter { it.batch == id }) abort(f.id, "cancelled", false)
                batches.remove(id)?.let { Notify.cancelFiles(core.ctx, it.key) }
            }
            else -> return false
        }
        return true
    }

    override fun onWelcome(host: Host) {
        shareTargets = emptyList()
        fxBroken = false
        fx2Broken = false
        core.send(msg(Proto.T.DRAG_POLICY, "accept" to true)) // files dragged across the edge go to Downloads
        if (waiting.isNotEmpty()) core.bg.execute { flush() }
    }

    override fun onClosed() {
        shareTargets = emptyList()
        io.execute {
            for (f in incoming.values.toList()) {
                if (keepForResume(f)) keep(f) else abort(f.id, "disconnected", false)
            }
            for (b in batches.values) Notify.cancelFiles(core.ctx, b.key)
            batches.clear()
            expected.clear()
            dropped.clear()
        }
        // Send files cut off: what hadn't arrived goes again when the computer is back.
        for (b in outBatches.values) {
            if (b.photoSocket != null) abortPhoto(b, tell = false)
            else if (b.kind == "send") {
                keepRest(b.id, false)
                Notify.cancelFiles(core.ctx, b.key)
            }
        }
        for (b in outBatches.values) if (b.photoSocket == null && outBatches.remove(b.id, b)) forgetOut(b.id)
        for (f in outgoing.snapshot()) if (f.photoSocket == null) outgoing.remove(f)
        awake.release()
        core.changed()
    }

    // ---- in ----

    private fun refuse(id: String, why: String) { core.send(msg(Proto.T.FILE_REFUSE, "id" to id, "why" to why)) }

    private fun sanitizeSegment(s: String): String {
        var n = wholeChars(s).replace(Regex("[\\u0000-\\u001f/:\\\\]"), "_").trim()
        if (n.isEmpty() || n == "." || n == "..") n = "file"
        return n
    }

    private fun cleanSegment(s: String) = cutName(sanitizeSegment(s))

    private fun offer(m: JSONObject) {
        val id = m.optString("id")
        if (id.isEmpty() || incoming.containsKey(id)) return
        val drop = m.optString("drop")
        if (drop != "send" && drop != "paste" && drop != "drag" && drop != "rezume") return refuse(id, "not_allowed") // rezume: a document taken here (Rezume.kt), only when asked
        val size = m.optLong("size", -1)
        if (size < 0 || size > Proto.FILE_MAX_BYTES) return refuse(id, "too_big")
        val batchId = (if (drop == "drag") m.optString("drag") else m.optString("batch")).ifEmpty { id }
        val retired = dropped[batchId]
        var batch = batches[batchId]
        if (batch == null && retired?.ids?.isEmpty() == true) return refuse(id, "cancelled")
        if (retired?.ids?.contains(id) == true || batch?.priorIds?.contains(id) == true) return refuse(id, "cancelled")
        val rel = m.optString("rel").ifEmpty { m.optString("name") }.split('/').filter { it.isNotEmpty() }.map(::cleanSegment)
        if (rel.isEmpty()) return refuse(id, "bad_name")
        if (batch == null) {
            if (retired != null && drop != retired.kind) return refuse(id, "cancelled")
            val target = expected.remove(batchId) ?: when {
                retired != null -> return refuse(id, "cancelled")
                drop == "send" || drop == "drag" -> Target(true)
                else -> return refuse(id, "not_expected")
            }
            batch = Batch(batchId, drop, m.optInt("count", 1).coerceAtLeast(1), m.optLong("bytes", size), target)
            batches[batchId] = batch
        }
        if (batch.kind != drop || !batch.offeredIds.add(id)) return refuse(id, "bad_message")
        batch.tops.add(rel[0])
        val name = rel.last()
        val relText = rel.joinToString("/")
        val hostId = core.host?.id.orEmpty()
        // The same file, cut off earlier: its bytes are still here, so propose what it has and
        // reuse the file instead of making another.
        val prior = if (hostId.isNotEmpty() && batch.target.toDownloads) {
            pruneKept()
            kept.remove(keptKey(hostId, relText, size))
        } else null
        var reserved: Pair<File, java.nio.channels.FileChannel>? = null // ours until `incoming` holds it
        var reservedKey: Any? = null
        try {
            val inc = if (prior != null) {
                Incoming(id, batchId, name, relText, size, prior.out, prior.uri, prior.file).also { it.kept = true; it.fileKey = prior.fileKey }
            } else if (batch.target.toDownloads) {
                val dir = (listOf("Download", "TwinDesk") + rel.dropLast(1)).joinToString("/") + "/"
                val mime = mimeOf(name)
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, dir)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val uri = core.ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("no space")
                Incoming(id, batchId, name, relText, size, core.ctx.contentResolver.openOutputStream(uri)!!, uri, null)
            } else {
                val (f, ch) = createNew(batch.target.dir!!, rel)
                reserved = f to ch
                reservedKey = fileKeyOf(f)
                Incoming(id, batchId, name, relText, size, java.nio.channels.Channels.newOutputStream(ch), null, f)
                    .also { it.channel = ch; it.fileKey = reservedKey }
            }
            inc.host = hostId
            if (prior != null) inc.proposed = Fx2.propose(size, hashesAt(size, prior.complete) { readerOf(prior.uri, prior.file) })
            incoming[id] = inc
            reserved = null
            val resume = inc.proposed
            val extra: Array<Pair<String, Any?>> = if (resume != null) arrayOf("resume" to JSONArray(resume)) else emptyArray()
            core.send(msg(Proto.T.FILE_ACCEPT, "id" to id, *extra))
            note(batch, true)
        } catch (e: Exception) {
            Log.w("TwinDesk", "offer $name: ${e.message}")
            reserved?.let { (f, ch) ->
                runCatching { ch.close() }
                runCatching { deleteIfOurs(f, reservedKey) }
            }
            refuse(id, "not_allowed")
            fileFinished(batch, false)
        }
    }

    // Reads a file of ours at offsets: (the thing to close, its channel).
    private fun readerOf(uri: Uri?, file: File?): Pair<java.io.Closeable, java.nio.channels.FileChannel>? = try {
        if (uri != null) {
            val pfd = core.ctx.contentResolver.openFileDescriptor(uri, "r") ?: return null
            pfd to java.io.FileInputStream(pfd.fileDescriptor).channel
        } else {
            val raf = java.io.RandomAccessFile(file!!, "r")
            raf to raf.channel
        }
    } catch (e: Exception) { null }

    // The hashes of `count` leading ranges, read at their offsets from an open file.
    private fun hashesAt(size: Long, count: Int, open: () -> Pair<java.io.Closeable, java.nio.channels.FileChannel>?): List<String> {
        if (count <= 0) return emptyList()
        val (close, ch) = open() ?: return emptyList()
        try {
            return Fx2.hashes(size, count) { off, b, len ->
                val bb = java.nio.ByteBuffer.wrap(b, 0, len)
                var done = 0
                while (bb.hasRemaining()) {
                    val n = ch.read(bb, off + done)
                    if (n < 0) break
                    done += n
                }
                done
            }
        } catch (e: Exception) {
            return emptyList()
        } finally {
            runCatching { close.close() }
        }
    }

    private fun chunk(m: JSONObject) {
        val f = incoming[m.optString("id")] ?: return
        if (f.pulling) return abort(f.id, "out of order", true)
        try {
            val data = Base64.getDecoder().decode(m.optString("data"))
            if (m.optInt("seq") != f.seq++ || f.got + data.size > f.size) return abort(f.id, "out of order", true)
            // A proposal the computer did not confirm starts over: its first byte repeats from 0.
            if (f.proposed != null && f.resumeOff == 0L) f.proposed = null
            writeAt(f, data, data.size)
            f.hash.update(data)
            f.got += data.size
            awake.touch()
            batches[f.batch]?.let { it.got += data.size; note(it, false) }
        } catch (e: Exception) {
            abort(f.id, e.message ?: "write failed", true)
        }
    }

    // Writes at the file's current position: the offer's stream, or our own descriptor for a kept
    // file (the stream it opened is left where the cut-off transfer stopped).
    private fun writeAt(f: Incoming, buf: ByteArray, n: Int) {
        if (!f.kept) { f.out.write(buf, 0, n); return }
        val ch = f.channel ?: positional(f).also { f.channel = it.first; f.writer = it.second }.first
        val bb = java.nio.ByteBuffer.wrap(buf, 0, n)
        var pos = f.got
        while (bb.hasRemaining()) pos += ch.write(bb, pos)
    }

    // file.resume {id, off}: the computer checked the ranges we proposed and starts at off. Off is a
    // range boundary; anything else (another offset, or no answer before the first byte) is from 0.
    private fun resumed(m: JSONObject) {
        val f = incoming[m.optString("id")] ?: return
        val proposed = f.proposed ?: return
        val off = m.optLong("off", -1)
        val ranges = Fx2.plan(f.size)
        val k = ranges.indexOfFirst { it.off >= off }
        if (off <= 0 || k < 1 || k > proposed.size || ranges.getOrNull(k)?.off != off) { f.proposed = null; return }
        // The kept prefix goes into the whole-file digest too (file.end's sha256 is of the whole file).
        if (!hashPrefix(f, off)) { f.hash.reset(); f.proposed = null; return }
        f.resumeOff = off
        f.got = off
    }

    // Feeds the bytes before `off` into the whole-file digest; false when the file is short.
    private fun hashPrefix(f: Incoming, off: Long): Boolean {
        val (close, ch) = readerOf(f.uri, f.file) ?: return false
        try {
            val buf = ByteArray(256 * 1024)
            var pos = 0L
            while (pos < off) {
                val bb = java.nio.ByteBuffer.wrap(buf, 0, minOf(buf.size.toLong(), off - pos).toInt())
                var n = 0
                while (bb.hasRemaining()) {
                    val r = ch.read(bb, pos + n)
                    if (r < 0) return false
                    n += r
                }
                f.hash.update(buf, 0, n)
                pos += n
            }
            return true
        } catch (e: Exception) {
            return false
        } finally {
            runCatching { close.close() }
        }
    }

    private fun end(m: JSONObject) {
        val f = incoming[m.optString("id")] ?: return
        if (f.pulling) { f.heldEnd = m; return } // the GET is still bringing the last bytes
        incoming.remove(f.id)
        val batch = batches[f.batch]
        val h2 = f.fx2Hashes
        val ok = f.got == f.size && if (h2 != null) Fx2.same(m.optJSONArray("fx2"), h2) else f.hash.digest().hex() == m.optString("sha256")
        runCatching { f.writer?.close() }
        runCatching { f.out.close() }
        runCatching { f.channel?.close() }
        if (!ok) {
            f.uri?.let { runCatching { core.ctx.contentResolver.delete(it, null, null) } }
            deleteIfOurs(f.file, f.fileKey)
            core.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to false, "error" to "checksum"))
            batch?.let { fileFinished(it, false) }
            return
        }
        if (f.uri != null) {
            core.ctx.contentResolver.update(f.uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
            batch?.placed?.add(f.uri to mimeOf(f.name))
        } else if (f.file != null) {
            // (only FileClip's folder is shared through the FileProvider; a folder on the storage isn't)
            runCatching { FileProvider.getUriForFile(core.ctx, "${core.ctx.packageName}.files", f.file) }.getOrNull()?.let { batch?.placed?.add(it to mimeOf(f.name)) }
        }
        core.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to true, "path" to (batch?.target?.where?.ifEmpty { null } ?: "Download/TwinDesk") + "/${f.rel}"))
        batch?.let { fileFinished(it, true) }
    }

    private fun pauseIncoming(batchId: String) {
        val b = batches[batchId] ?: return
        if (b.kind != "send") return
        if (!batches.remove(batchId, b)) return
        for (f in incoming.values.filter { it.batch == batchId }) abort(f.id, "cancelled", false)
        Notify.cancelFiles(core.ctx, b.key)
        val what = if (b.tops.size == 1) b.tops.first() else trCount(b.tops.size, "item")
        logLine(tr("{what} from {from}: paused", "what" to what, "from" to (core.host?.name ?: tr("your computer"))))
        core.changed()
    }

    private fun withdrawPaste(batch: String) {
        val active = batches[batch]
        val old = dropped[batch]
        if ((active?.kind ?: old?.kind) != "paste") return
        if (active != null && old != null && old.ids.isNotEmpty()) active.priorIds = old.ids
        dropped[batch] = Retired("paste")
        expected.remove(batch)
    }

    private fun retireIncoming(b: Batch) {
        val old = dropped[b.id]
        if (old != null && old.ids.isEmpty()) return
        val ids = if (b.kind == "paste" || b.kind == "rezume") old?.ids.orEmpty() + b.offeredIds else emptySet()
        dropped[b.id] = Retired(b.kind, ids)
    }

    private fun cancelIncomingBatch(batchId: String, id: String, route: Link.TrustedRoute) {
        val b = batches[batchId] ?: return
        if (dropped[batchId]?.ids?.contains(id) == true || id in b.priorIds) return
        if ((b.kind == "paste" || b.kind == "rezume") && id !in b.offeredIds) return
        if (b.kind == "drag" || incoming[id]?.let { it.batch != batchId } == true) return
        if (!batches.remove(batchId, b)) return
        retireIncoming(b)
        for (f in incoming.values.filter { it.batch == batchId }) abort(f.id, "cancelled", false)
        b.ok = false
        b.cancelled = true
        logLine(tr("Cancelled receiving {files}", "files" to trCount(b.count, "file")))
        core.link.sendFor(route, msg(Proto.T.FILES_DONE, "batch" to batchId, "ok" to false, "cancelled" to true, "files" to b.placed.size))
        Notify.cancelFiles(core.ctx, b.key)
        b.target.onDone?.invoke(b)
        core.changed()
    }

    private fun abort(id: String, why: String, tell: Boolean) {
        val f = incoming.remove(id) ?: return
        f.stop?.invoke()
        runCatching { f.writer?.close() }
        runCatching { f.out.close() }
        runCatching { f.channel?.close() }
        f.uri?.let { runCatching { core.ctx.contentResolver.delete(it, null, null) } }
        deleteIfOurs(f.file, f.fileKey)
        if (tell) core.send(msg(Proto.T.FILE_CANCEL, "id" to id))
        Log.w("TwinDesk", "file ${f.name}: $why")
        batches[f.batch]?.let { fileFinished(it, false) }
    }

    // Keeping a cut-off receive: only a Send (or a drag into Downloads) that has a complete leading
    // range to propose, for a computer we know.
    private fun keepForResume(f: Incoming): Boolean {
        if (f.host.isEmpty()) return false
        val b = batches[f.batch] ?: return false
        if (b.cancelled || !b.target.toDownloads || (b.kind != "send" && b.kind != "drag")) return false
        return completeOf(f) > 0
    }

    private fun completeOf(f: Incoming): Int {
        if (f.rangeHashes.isNotEmpty()) {
            var k = 0
            while (f.rangeHashes.containsKey(k)) k++
            return k
        }
        return Fx2.complete(f.size, f.got)
    }

    // The file stays open for the same computer, relative path and size.
    private fun keep(f: Incoming) {
        incoming.remove(f.id)
        val key = keptKey(f.host, f.rel, f.size)
        val old = kept.put(key, Kept(f.host, f.rel, f.size, f.out, f.uri, f.file, f.fileKey, completeOf(f), System.currentTimeMillis()))
        if (old != null) closeKept(old)
        pruneKept()
    }

    private fun closeKept(k: Kept) {
        runCatching { k.out.close() }
        k.uri?.let { runCatching { core.ctx.contentResolver.delete(it, null, null) } }
        deleteIfOurs(k.file, k.fileKey)
    }

    private fun pruneKept() {
        val cutoff = System.currentTimeMillis() - KEPT_MS
        for ((key, v) in kept) if (v.at < cutoff && kept.remove(key, v)) closeKept(v)
        while (kept.size > KEPT_MAX) {
            val oldest = kept.entries.minByOrNull { it.value.at } ?: break
            if (kept.remove(oldest.key, oldest.value)) closeKept(oldest.value)
        }
    }

    // file.pull from the computer (fast files): GET the bytes of a file we accepted. Answered
    // {failed} when we can't, and the computer sends it as file.chunk.
    private fun pull(m: JSONObject) {
        val id = m.optString("id")
        if (m.has("fx2")) return pull2(id, m.optLong("size", -1))
        val f = incoming[id]
        val fx = if (fxBroken) null else core.link.fx()
        // A resumed file already has bytes: the plain fx path always starts at 0, so it restarts.
        if (f == null || fx == null || f.pulling || (f.got > 0 && f.proposed == null) || f.seq > 0) { core.send(msg(Proto.T.FILE_PULL, "id" to id, "failed" to true)); return }
        f.pulling = true
        pulls.execute { download(f, fx) }
    }

    private fun download(f: Incoming, fx: Link.Fx) {
        // The plain fx stream starts at 0: a resume it cannot honour starts over (the kept bytes go).
        if (f.proposed != null) { f.proposed = null; f.resumeOff = 0; f.got = 0; f.hash.reset(); f.seq = 0 }
        var error: String? = null
        var wrote = false
        var unsent = 0L
        try {
            val body: java.io.InputStream = if (fx.plain != null) {
                val b = FxHttp.get(fx.address, fx.plain.port, Proto.FX_PATH + Uri.encode(f.id), fx.plain.token) { sock ->
                    f.stop = { runCatching { sock.close() } }
                    if (incoming[f.id] !== f) runCatching { sock.close() }
                }
                if (b.code != 200) { b.close(); throw IOException("HTTP ${b.code}") }
                b
            } else {
                val call = fx.client.newCall(Request.Builder().url(fx.base + Uri.encode(f.id)).header(Proto.FX_HEADER, fx.token).build())
                f.stop = { call.cancel() }
                if (incoming[f.id] !== f) call.cancel()
                val res = call.execute()
                if (res.code != 200) { res.close(); throw IOException("HTTP ${res.code}") }
                res.body.byteStream()
            }
            run {
                body.use { s ->
                    val buf = ByteArray(256 * 1024)
                    while (true) {
                        val n = s.read(buf)
                        if (n < 0) break
                        if (incoming[f.id] !== f) throw IOException("cancelled")
                        if (f.got + n > f.size) throw IOException("more than offered")
                        wrote = true
                        writeAt(f, buf, n)
                        f.hash.update(buf, 0, n)
                        f.got += n
                        unsent += n
                        if (unsent >= 1024 * 1024) { val d = unsent; unsent = 0; io.execute { gotBytes(f, d) } }
                    }
                }
            }
        } catch (e: Exception) {
            error = e.message ?: "transfer failed"
        }
        val d = unsent
        io.execute {
            if (d > 0) gotBytes(f, d)
            pulled(f, error, wrote)
        }
    }

    // ---- fx2: in ----

    // file.pull {fx2, size}: GET its ranges at once, each written at its offset. Answered {failed,
    // fx2} when we can't (before a byte): the computer sends it the fx way.
    private fun pull2(id: String, size: Long) {
        val f = incoming[id]
        val fx = if (fxBroken || fx2Broken) null else core.link.fx()
        val port = fx?.let { if (it.plain != null && it.plain.fx2Port > 0) it.plain.fx2Port else it.fx2Port } ?: 0
        if (f == null || fx == null || port == 0 || f.pulling || (f.got > 0 && f.proposed == null) || f.seq > 0 || size != f.size) {
            core.send(msg(Proto.T.FILE_PULL, "id" to id, "failed" to true, "fx2" to 1))
            return
        }
        f.pulling = true
        pulls.execute { download2(f, fx, port) }
    }

    // Writes at offsets into the file the offer opened: a Downloads row gets a second descriptor (the
    // stream the offer opened writes nothing then, and closing it truncates nothing), a folder
    // file the channel the offer reserved it with.
    private fun positional(f: Incoming): Pair<java.nio.channels.FileChannel, java.io.Closeable> {
        if (f.uri != null) {
            val pfd = core.ctx.contentResolver.openFileDescriptor(f.uri, "rw") ?: throw IOException("can’t open it")
            return java.io.FileOutputStream(pfd.fileDescriptor).channel to pfd
        }
        // The offer's own channel: never open the path again, which would bring back a cancelled file.
        // Nothing to close here: end() and abort() close it.
        val ch = f.channel ?: throw IOException("closed")
        if (incoming[f.id] !== f || !ch.isOpen) throw IOException("cancelled")
        return ch to java.io.Closeable { }
    }

    private fun download2(f: Incoming, fx: Link.Fx, port: Int) {
        val plan = Fx2.plan(f.size)
        // The ranges before the answered offset are already here: they are not asked for or written again.
        val off = f.resumeOff
        val keptCount = if (off > 0) plan.indexOfFirst { it.off >= off }.let { if (it < 0) plan.size else it } else 0
        val got = java.util.concurrent.atomic.AtomicLong(0)
        val dead = java.util.concurrent.atomic.AtomicBoolean(false)
        val stops = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()
        // A range's socket or call: closed when the file stops (one at once when it already has).
        val stopWith: (() -> Unit) -> Unit = { s -> stops.add(s); if (dead.get()) runCatching { s() } }
        val stopAll = { dead.set(true); for (s in stops) runCatching { s() } }
        f.stop = stopAll
        var error: String? = null
        val hashes = arrayOfNulls<String>(plan.size)
        if (keptCount > 0) f.proposed?.let { p -> for (i in 0 until minOf(keptCount, p.size)) { hashes[i] = p[i]; f.rangeHashes[i] = p[i] } }
        var opened: Pair<java.nio.channels.FileChannel, java.io.Closeable>? = null
        try {
            val (ch, _) = positional(f).also { opened = it }
            val todo = Fx2.from(f.size, off)
            val jobs = todo.map { r ->
                ranges.submit<String> {
                    val md = MessageDigest.getInstance("SHA-256")
                    var pos = r.off
                    var left = r.len
                    val path = Fx2.path(f.id, r, f.size)
                    val body: java.io.InputStream = if (fx.plain != null && fx.plain.fx2Port > 0) {
                        if (dead.get()) throw IOException("stopped")
                        val b = FxHttp.get(fx.address, port, path, fx.plain.token) { sock -> stopWith { sock.close() }; if (incoming[f.id] !== f) sock.close() }
                        if (b.code != 200) { b.close(); throw IOException("HTTP ${b.code}") }
                        b
                    } else {
                        val h = if (fx.address.contains(':')) "[${fx.address}]" else fx.address
                        if (dead.get()) throw IOException("stopped")
                        val call = fx.client.newCall(Request.Builder().url("https://$h:$port$path").header(Proto.FX_HEADER, fx.token).build())
                        stopWith { call.cancel() }
                        if (incoming[f.id] !== f) call.cancel()
                        val res = call.execute()
                        if (res.code != 200) { res.close(); throw IOException("HTTP ${res.code}") }
                        res.body.byteStream()
                    }
                    body.use { s ->
                        val buf = ByteArray(256 * 1024)
                        var unsent = 0L
                        while (true) {
                            val n = s.read(buf)
                            if (n < 0) break
                            if (incoming[f.id] !== f || dead.get()) throw IOException("cancelled")
                            if (n > left) throw IOException("more than offered")
                            val bb = java.nio.ByteBuffer.wrap(buf, 0, n)
                            while (bb.hasRemaining()) pos += ch.write(bb, pos)
                            md.update(buf, 0, n)
                            left -= n
                            got.addAndGet(n.toLong())
                            unsent += n
                            if (unsent >= 1024 * 1024) { val d = unsent; unsent = 0; io.execute { gotBytes(f, d) } }
                        }
                        if (unsent > 0) { val d = unsent; io.execute { gotBytes(f, d) } }
                    }
                    if (left != 0L) throw IOException("the transfer stopped")
                    md.digest().hex().also { f.rangeHashes[r.i] = it }
                }
            }
            for ((i, j) in jobs.withIndex()) {
                try {
                    hashes[todo[i].i] = j.get()
                } catch (e: java.util.concurrent.ExecutionException) {
                    stopAll() // the other ranges stop too
                    for (k in jobs) runCatching { k.get() } // … and write nothing more (the fx way may follow)
                    throw (e.cause ?: e)
                }
            }
            ch.force(false)
        } catch (e: Throwable) {
            error = e.message ?: "transfer failed"
        } finally {
            opened?.let { runCatching { it.second.close() } }
        }
        val wrote = got.get() > 0
        io.execute {
            if (error == null) {
                f.got = f.size
                f.fx2Hashes = hashes.map { it!! }
            }
            pulled2(f, error, wrote)
        }
    }

    private fun pulled2(f: Incoming, error: String?, wrote: Boolean) {
        f.pulling = false
        f.stop = null
        if (incoming[f.id] !== f) return // cancelled meanwhile
        if (error != null) {
            Log.w("TwinDesk", "fast file (fx2) ${f.name}: $error")
            if (wrote) return abort(f.id, error, true)
            fx2Broken = true
            core.send(msg(Proto.T.FILE_PULL, "id" to f.id, "failed" to true, "fx2" to 1)) // nothing came: the computer sends it the fx way
            return
        }
        f.heldEnd?.let { f.heldEnd = null; end(it) }
    }

    private fun gotBytes(f: Incoming, n: Long) {
        awake.touch()
        core.net.touch("files") // a Wi-Fi Direct group made for files stays up while they move
        batches[f.batch]?.let { it.got += n; note(it, false) }
    }

    private fun pulled(f: Incoming, error: String?, wrote: Boolean) {
        f.pulling = false
        f.stop = null
        if (incoming[f.id] !== f) return // cancelled meanwhile
        if (error != null) {
            Log.w("TwinDesk", "fast file ${f.name}: $error")
            if (wrote) return abort(f.id, error, true)
            fxBroken = true
            core.send(msg(Proto.T.FILE_PULL, "id" to f.id, "failed" to true)) // nothing came: the computer sends it as file.chunk
            return
        }
        f.heldEnd?.let { f.heldEnd = null; end(it) }
    }

    private fun fileFinished(b: Batch, ok: Boolean) {
        b.done++
        if (!ok) b.ok = false
        if (b.done < b.count) return
        batches.remove(b.id)
        val where = b.target.where.ifEmpty { "Download/TwinDesk" }
        if (drags.remove(b.id) != null) core.send(msg("drag.end", "drag" to b.id, "result" to if (b.ok) "dropped" else "failed", "where" to where))
        else core.send(msg(Proto.T.FILES_DONE, "batch" to b.id, "ok" to b.ok, "where" to where, "files" to b.done))
        val from = core.host?.name ?: tr("your computer")
        val what = if (b.tops.size == 1) b.tops.first() else trCount(b.tops.size, "item")
        logLine(when {
            b.cancelled -> tr("Cancelled receiving {files}", "files" to trCount(b.count, "file"))
            b.ok -> tr("Received {what} from {from}", "what" to what, "from" to from)
            else -> tr("Some of {what} from {from}", "what" to what, "from" to from)
        })
        if (b.target.onDone != null) {
            Notify.cancelFiles(core.ctx, b.key)
            b.target.onDone.invoke(b)
            if (b.target.where.isNotEmpty()) Notify.files(core.ctx, b.key, if (b.ok) tr("{what} from {from}", "what" to what, "from" to from) else tr("Some files didn’t arrive from {from}", "from" to from), tr("In {where}", "where" to b.target.where), null, null)
        } else {
            val open = receivedFilesIntent(b.placed) { uri ->
                if (b.target.toDownloads) placedDownloadFolder(uri) else ""
            }
            Notify.files(core.ctx, b.key, if (b.ok) tr("{what} from {from}", "what" to what, "from" to from) else tr("Some files didn’t arrive from {from}", "from" to from), if (b.ok) tr("In Downloads › TwinDesk. Tap to open.") else tr("{what} is incomplete", "what" to what), null, open)
        }
        core.changed()
    }

    private fun placedDownloadFolder(uri: Uri): String = runCatching {
        // MediaStore can rewrite directory names when placing a file. Use the saved path.
        val columns = arrayOf(MediaStore.Downloads.RELATIVE_PATH, MediaStore.Downloads.VOLUME_NAME)
        core.ctx.contentResolver.query(uri, columns, null, null, null)?.use { row ->
            if (row.moveToFirst() && row.getString(1) == MediaStore.VOLUME_EXTERNAL_PRIMARY) {
                row.getString(0)?.removeSuffix("/")
            } else null
        }
    }.getOrNull().orEmpty()

    private fun note(b: Batch, force: Boolean) {
        val now = System.currentTimeMillis()
        if (!force && now - b.lastNote < 500) return
        b.lastNote = now
        if (b.target.onDone != null && b.target.where.isEmpty()) Notify.fclipProgress(core.ctx, tr("Copying {files} from {name}", "files" to trCount(b.count, "file"), "name" to (core.host?.name ?: tr("your computer"))), pct(b.got, b.bytes))
        else Notify.files(core.ctx, b.key, tr("Receiving {files} from {name}", "files" to trCount(b.count, "file"), "name" to (core.host?.name ?: tr("your computer"))), "${pct(b.got, b.bytes)}%", pct(b.got, b.bytes), null, cancel = b.id)
        core.changed()
    }

    // ---- out ----

    // rel: where it goes, folders kept (FsBrowse's folders); empty: the name alone.
    data class Item(val uri: Uri, val name: String, val size: Long, val rel: String = "")

    // Keys include generated names too, so a literal "photo 2.jpg" reserves its slot.
    internal class OfferNames {
        private val next = HashMap<String, Int>()

        fun unique(name: String): String {
            var i = next.putIfAbsent(name, 2) ?: return name
            val stem = name.substringBeforeLast('.')
            val ext = name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }
            var candidate: String
            do { candidate = "$stem ${i++}$ext" } while (next.putIfAbsent(candidate, 2) != null)
            next[name] = i
            return candidate
        }
    }

    private fun outgoingName(raw: String): String {
        val name = sanitizeSegment(raw)
        if (name.length <= 200) return name
        // Reserve the Mac's 20-unit allowance only for a complete extension. A leading dot belongs to the stem.
        val dot = name.lastIndexOf('.')
        val extension = if (dot > 0 && name.length - dot in 2..20) name.substring(dot) else ""
        var end = 200 - extension.length
        if (Character.isSurrogatePair(name[end - 1], name[end])) end--
        return name.substring(0, end) + extension
    }

    fun describe(uris: List<Uri>): List<Item> = uris.mapNotNull { uri ->
        runCatching {
            core.ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (!c.moveToFirst()) return@use null
                val name = c.getString(0) ?: uri.lastPathSegment ?: "file"
                val size = if (c.isNull(1)) -1L else c.getLong(1)
                Item(uri, outgoingName(name), size)
            }
        }.getOrNull()
    }.map { if (it.size >= 0) it else it.copy(size = sizeByReading(it.uri)) }

    private fun sizeByReading(uri: Uri): Long = runCatching {
        core.ctx.contentResolver.openInputStream(uri)!!.use { s -> var n = 0L; val b = ByteArray(65536); while (true) { val r = s.read(b); if (r < 0) break; n += r }; n }
    }.getOrDefault(0L)

    // Offer every file now (kind 'send' = Send to computer, 'paste' = the computer pasted what we copied).
    // Not connected, for Send files: kept for the computer last connected (Waiting, above), when that's on.
    fun send(
        items: List<Item>, kind: String, batch: String = UUID.randomUUID().toString(), cont: String = "",
        photoSocket: okhttp3.WebSocket? = null, photoGrant: Any? = null,
        destination: Destination? = null,
        move: MoveOffer? = null, sync: SyncOffer? = null,
        waited: Waiting? = null, // the waiting entry these files are from (flush): they go to its pairing only
        onSyncId: ((String) -> Unit)? = null,
    ): Boolean {
        if (items.isEmpty() || (move != null && (kind != "photo-move" || photoSocket == null))) return false
        if (destination != null && (kind != "send" || photoSocket != null || cont.isNotEmpty() || !destinationCurrent(destination))) return false
        if (photoSocket != null && (!core.link.photoRoute(photoSocket) || items.size != 1)) return false
        val owner = core.host // read once: the computer this batch is for, kept for however it ends
        // A Forget or another computer may have come since flush took the entry: it goes back to
        // waiting while its pairing is still saved, and nowhere otherwise.
        if (waited != null && (!core.link.connected || owner == null || !waitingGoes(waited, owner))) {
            synchronized(waitingLock) {
                if (core.store.hosts().none { waitingGoes(waited, it) }) return false
                waiting.add(waited)
                saveWaiting()
            }
            core.changed()
            return true
        }
        if (!core.link.connected || (kind == "send" && destination == null && owner == null)) {
            if (destination != null) return false
            val h = owner ?: lastHost()
            if (kind != "send" || h == null || keepHours <= 0) return false
            synchronized(waitingLock) {
                waiting.add(Waiting(UUID.randomUUID().toString(), items, if (items.size == 1) items[0].name else trCount(items.size, "item"), "", h.id, h.name, false, System.currentTimeMillis(), pairOf(h)))
                saveWaiting()
            }
            core.changed()
            return true
        }
        val names = OfferNames()
        val unique = items.map { if ('/' in it.rel) it else it.copy(name = names.unique(it.name)) }
        val bytes = unique.sumOf { it.size }
        val tops = unique.map { it.rel.ifEmpty { it.name }.substringBefore('/') }.toSet()
        val out = OutBatch(batch, kind, if (tops.size == 1) tops.first() else trCount(tops.size, "item"), unique.size, bytes, photoSocket, destination?.route, destination?.name,
            owner?.id.orEmpty(), owner?.name.orEmpty(), owner?.let { pairOf(it) }.orEmpty())
        out.move = move
        if (photoSocket == null) outBatches[batch] = out
        if (kind == "send" && destination == null) {
            outItems[batch] = unique
            if (cont.isNotEmpty()) outCont[batch] = cont
        }
        val more: Array<Pair<String, Any?>> = listOfNotNull(
            if (cont.isNotEmpty()) "cont" to cont else null,
            destination?.id?.takeIf { it.isNotEmpty() }?.let { "to" to it },
        ).toTypedArray()
        unique.forEachIndexed { index, it ->
            if (destination != null && (outBatches[batch] !== out || !destinationCurrent(destination))) {
                cancelFiles(batch)
                return false
            }
            val id = UUID.randomUUID().toString()
            val rel = it.rel.ifEmpty { it.name }
            val file = Outgoing(id, it.uri, it.name, it.size, batch, out.takeIf { photoSocket != null }, destination?.route, folderSync = sync != null, syncGrant = sync?.grant, syncSocket = if (sync != null) core.link.sessionMarker() else null)
            val offer = msg(Proto.T.FILE_OFFER, "id" to id, "name" to it.name, "size" to it.size, "drop" to kind, "batch" to batch, "rel" to rel, "index" to index, "count" to unique.size, "bytes" to bytes, *more)
            if (sync != null) {
                offer.put("grant", sync.grant)
                offer.put("sha256", sync.sha256)
            }
            if (move != null) {
                offer.put("op", move.op)
                offer.put("photoId", move.photoId)
                offer.put("sha256", move.sha256)
            }
            if (photoSocket == null) {
                val sent = synchronized(out) {
                    if (outBatches[batch] !== out) return false
                    if (out.cancelId == null) out.cancelId = id
                    outgoing.add(file)
                    offered[id] = batch to rel
                    // Forget and disconnect can retire this batch while the offer is built.
                    if (outBatches[batch] !== out) {
                        outgoing.remove(file)
                        offered.remove(id)
                        return false
                    }
                    sendOutgoing(file, offer)
                }
                if (!sent && destination != null) {
                    cancelFiles(batch)
                    return false
                }
                if (sent && sync != null) onSyncId?.invoke(id)
            } else synchronized(photoOut) {
                if (photoGrant == null || photoGrant !== core.hub.photoSaveGrant || !core.link.photoRoute(photoSocket)
                    || outBatches.putIfAbsent(batch, out) != null) return false
                out.cancelId = id
                outgoing.add(file)
                if (!core.link.sendPhoto(offer, photoSocket)) {
                    abortPhoto(out, tell = false)
                    return false
                }
            }
        }
        core.changed()
        return true
    }

    private fun sendOutgoing(file: Outgoing, m: JSONObject): Boolean {
        file.route?.let { return core.link.sendFor(it, m) }
        // A folder-sync file stopped (withdrawn, hidden or replaced) sends no more, its file.end included.
        if (file.folderSync && !outgoing.contains(file)) return false
        val socket = file.photoSocket ?: return core.send(m)
        return synchronized(photoOut) {
            val sent = core.hub.photoSaveGrant != null && outgoing.contains(file) && core.link.sendPhoto(m, socket)
            if (sent && file.photoBatch?.move != null && m.optString("t") == Proto.T.FILE_END) file.photoBatch.photoEndSent = true
            sent
        }
    }

    fun onPhotoReply(t: String, m: JSONObject, source: okhttp3.WebSocket): Boolean {
        if (t != Proto.T.FILE_ACCEPT && t != Proto.T.FILE_REFUSE && t != Proto.T.FILE_CANCEL && t != Proto.T.FILES_DONE) return false
        return synchronized(photoOut) {
            val file = if (t == Proto.T.FILES_DONE) null else outgoing[m.optString("id")]?.takeIf { it.photoSocket != null }
            val b = (if (t == Proto.T.FILES_DONE) outBatches[m.optString("batch")] else file?.photoBatch) ?: return false
            val socket = b.photoSocket ?: return false
            if (socket !== source || !core.link.photoRoute(source)) return true
            when (t) {
                Proto.T.FILE_ACCEPT -> if (file != null && outgoing.accept(file)) {
                    pump.execute { pumpNext() }
                }
                Proto.T.FILE_REFUSE, Proto.T.FILE_CANCEL -> {
                    if (abortPhoto(b, tell = false)) b.move?.delivered?.invoke(false)
                }
                Proto.T.FILES_DONE -> if (removePhoto(b, tell = false)) {
                    val move = b.move
                    if (move == null) outDone(m, b)
                    else {
                        move.delivered(b.photoEndSent && m.opt("ok") == true && m.opt("files") == 1)
                        if (b.shown) Notify.cancelFiles(core.ctx, b.key)
                        core.changed()
                    }
                }
            }
            true
        }
    }

    fun cancelPhotoMove(batch: String, source: okhttp3.WebSocket) = synchronized(photoOut) {
        val b = outBatches[batch]
        if (b?.move != null && b.photoSocket === source) abortPhoto(b, tell = true)
    }

    fun photoRouteChanged() = synchronized(photoOut) {
        for (b in outBatches.values) {
            val socket = b.photoSocket ?: continue
            if (core.hub.photoSaveGrant == null || !core.link.photoRoute(socket)) abortPhoto(b, tell = true)
        }
    }

    // Used under photoOut. Keep the item through file.end so failures and cancellation can still find it.
    private fun removePhoto(b: OutBatch, tell: Boolean): Boolean {
        val socket = b.photoSocket ?: return false
        if (!outBatches.remove(b.id, b)) return false
        val file = b.cancelId?.let { outgoing[it] }?.takeIf { it.photoBatch === b }
        if (file != null) {
            outgoing.remove(file)
            if (tell) core.link.sendPhoto(msg(Proto.T.FILE_CANCEL, "id" to file.id), socket)
        }
        return true
    }

    private fun abortPhoto(b: OutBatch, tell: Boolean): Boolean = synchronized(photoOut) {
        if (!removePhoto(b, tell)) return false
        if (b.shown) Notify.cancelFiles(core.ctx, b.key)
        core.changed()
        true
    }

    private fun failOutgoingFile(file: Outgoing) {
        if (file.folderSync) {
            if (dropSync(file)) {
                sendSyncCancel(file)
                folderSyncHook?.invoke(file.id, false, false) // FolderSync stops this pass now, not after its timeout
            }
            return
        }
        val batch = outBatches[file.batch] ?: return
        synchronized(batch) {
            if (outBatches[file.batch] === batch && outgoing.remove(file)) {
                offered.remove(file.id)
                core.send(msg(Proto.T.FILE_CANCEL, "id" to file.id))
            }
        }
    }

    private fun pumpNext() {
        while (true) {
            val f = outgoing.next() ?: return
            // Save As uses only chunks on the socket that requested it.
            val fx = if (fxBroken || f.photoSocket != null || f.route != null) null else core.link.fx()
            val port2 = fx?.let { if (it.plain != null && it.plain.fx2Port > 0) it.plain.fx2Port else it.fx2Port } ?: 0
            var resumedOff = 0L
            if (fx != null && port2 > 0 && !fx2Broken) {
                val r = resumeFor(f)
                resumedOff = r.first
                val hashes = try {
                    upload2(f, fx, port2, resumedOff, r.second)
                } catch (e: NotSeekable) {
                    null // this file can't be read at offsets: the fx way, this file only
                } catch (e: Early) {
                    Log.w("TwinDesk", "fast file (fx2) ${f.name}: ${e.message}: the fx way for this session")
                    fx2Broken = true
                    null
                } catch (e: Exception) {
                    if (f.photoBatch?.move != null) Log.w("TwinDesk", "Photo Move transfer interrupted")
                else Log.w("TwinDesk", "send ${f.name}: ${e.message}")
                    failOutgoingFile(f)
                    continue
                }
                if (hashes != null) {
                    sendEnd(f, msg(Proto.T.FILE_END, "id" to f.id, "sha256" to Fx2.joined(hashes), "fx2" to org.json.JSONArray(hashes)))
                    sentEnd(f)
                    continue
                }
            }
            if (fx != null && resumedOff == 0L) {
                // The plain fx path always starts at 0: a proposal is answered with a restart.
                if (f.resume != null) { f.resume = null; sendOutgoing(f, msg("file.resume", "id" to f.id, "off" to 0)) }
                val sha = try {
                    upload(f, fx)
                } catch (e: Early) {
                    Log.w("TwinDesk", "fast file ${f.name}: ${e.message}: file.chunk for this session")
                    fxBroken = true
                    null
                } catch (e: Exception) {
                    Log.w("TwinDesk", "send ${f.name}: ${e.message}")
                    failOutgoingFile(f)
                    continue
                }
                if (sha != null) {
                    sendEnd(f, msg(Proto.T.FILE_END, "id" to f.id, "sha256" to sha))
                    sentEnd(f)
                    continue
                }
            }
            val md = MessageDigest.getInstance("SHA-256")
            var seq = 0
            // The computer checked the ranges it kept: start after them, with the first chunk saying
            // where (its receiver repeats the offset before it writes). The skipped bytes are hashed
            // too: file.end's sha256 is of the whole file.
            val start = resumeForChunks(f)
            try {
                core.ctx.contentResolver.openInputStream(f.uri)!!.use { s ->
                    var skip = start
                    val skipBuf = ByteArray(Proto.FILE_CHUNK_BYTES)
                    while (skip > 0) {
                        val n = s.read(skipBuf, 0, minOf(skipBuf.size.toLong(), skip).toInt())
                        if (n <= 0) throw IOException("the file shrank")
                        md.update(skipBuf, 0, n)
                        skip -= n
                    }
                    val buf = ByteArray(Proto.FILE_CHUNK_BYTES)
                    while (true) {
                        val room = core.link.drain.await(1024 * 1024L) {
                            when {
                                !outgoing.contains(f) -> -1L
                                f.photoSocket != null -> if (core.link.photoRoute(f.photoSocket)) core.link.queuedFor(f.photoSocket) else -1L
                                else -> core.link.fileQueued(f.route)
                            }
                        }
                        if (!room) {
                            if (Thread.currentThread().isInterrupted) throw InterruptedException()
                            if (f.photoSocket == null && f.route == null) return
                            throw IOException("cancelled")
                        }
                        val n = s.readNBytesCompat(buf)
                        if (n <= 0) break
                        md.update(buf, 0, n)
                        val extra: Array<Pair<String, Any?>> = if (seq == 0 && start > 0) arrayOf("off" to start) else emptyArray()
                        val sent = sendOutgoing(f, msg(Proto.T.FILE_CHUNK, "id" to f.id, "seq" to seq++, "data" to Base64.getEncoder().encodeToString(buf.copyOf(n)), *extra))
                        if (!sent && (f.photoSocket != null || f.route != null)) throw IOException("disconnected")
                        if (f.photoSocket == null) sentBytes(f, n)
                        else synchronized(photoOut) { if (outgoing.contains(f)) sentBytes(f, n) }
                    }
                }
                val sent = sendEnd(f, msg(Proto.T.FILE_END, "id" to f.id, "sha256" to md.digest().hex()))
                if (!sent && (f.photoSocket != null || f.route != null)) throw IOException("disconnected")
            } catch (e: Exception) {
                Log.w("TwinDesk", "send ${f.name}: ${e.message}")
                if (f.route != null) failRouted(f.batch)
                else if (f.photoSocket == null) failOutgoingFile(f)
                else f.photoBatch?.let { batch ->
                    if (abortPhoto(batch, tell = true)) batch.move?.let { move -> android.os.Handler(android.os.Looper.getMainLooper()).post { move.delivered(false) } }
                }
            }
            if (f.photoSocket == null) sentEnd(f)
            if (Thread.currentThread().isInterrupted) return
        }
    }

    // After file.end. A folder-sync file stays in outgoing (ended, so the pump skips it) until
    // its file.done or refusal: FolderSync waits for that answer before the next file, and the
    // FILE_DONE branch finds it only there. Anything else is finished here.
    private fun sentEnd(f: Outgoing) {
        if (f.folderSync && outgoing.contains(f)) {
            f.state = "ended"
            folderSyncActivity?.invoke(f.id, true)
        } else outgoing.remove(f)
    }

    private class Early(message: String) : IOException(message)
    private class NotSeekable(message: String) : IOException(message)

    // The computer's proposal for a file we send, checked against our own ranges: the offset to
    // resume at (a boundary) and our hashes before it. The readable local length must be the offered
    // size (shared/file-resume.js verify), or the answer is 0: one mismatch, another transfer's
    // hashes, or a file we can't read at offsets is 0 too.
    private fun resumeFor(f: Outgoing): Pair<Long, List<String>> {
        val proposed = f.resume ?: return 0L to emptyList()
        f.resume = null
        var local = -1L
        var ours: List<String> = emptyList()
        val open = readerOf(f.uri, null)
        if (open != null) {
            val (close, ch) = open
            try {
                local = runCatching { ch.size() }.getOrDefault(-1L)
                if (local == f.size) {
                    ours = Fx2.hashes(f.size, proposed.size) { off, b, len ->
                        val bb = java.nio.ByteBuffer.wrap(b, 0, len)
                        var done = 0
                        while (bb.hasRemaining()) {
                            val n = ch.read(bb, off + done)
                            if (n < 0) break
                            done += n
                        }
                        done
                    }
                }
            } finally {
                runCatching { close.close() }
            }
        }
        val off = Fx2.resumeOffset(size = f.size, local = local, proposed = proposed, ours = ours)
        f.off = off
        if (off > 0) {
            f.sent += off
            outBatches[f.batch]?.let { it.sent += off }
        }
        // The computer waits for this answer: a length we cannot use is still answered, with 0.
        sendOutgoing(f, msg("file.resume", "id" to f.id, "off" to off))
        return off to if (off > 0) ours else emptyList()
    }

    private fun resumeForChunks(f: Outgoing): Long {
        if (f.resume != null) return resumeFor(f).first
        return f.off // already answered for an fx2 try that fell back
    }

    // fx2: PUT its ranges at once, each read at its offset; the ranges' hashes for file.end.
    // Early: nothing went. NotSeekable: this file can't be read at offsets (a stream, not a file).
    // off (with kept, the hashes before it) is what the computer verified it already has: those
    // ranges are neither read nor sent.
    private fun upload2(f: Outgoing, fx: Link.Fx, port: Int, off: Long, before: List<String>): List<String> {
        val pfd = runCatching { core.ctx.contentResolver.openFileDescriptor(f.uri, "r") }.getOrNull() ?: throw NotSeekable("no descriptor")
        pfd.use {
            val ch = java.io.FileInputStream(pfd.fileDescriptor).channel
            val len = runCatching { ch.size() }.getOrDefault(-1L)
            if (len != f.size) throw NotSeekable("not a file of its size")
            val plan = Fx2.plan(f.size)
            val sent = java.util.concurrent.atomic.AtomicLong(0)
            val dead = java.util.concurrent.atomic.AtomicBoolean(false)
            val stops = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()
            val stopWith: (() -> Unit) -> Unit = { s -> stops.add(s); if (dead.get()) runCatching { s() } }
            val todo = Fx2.from(f.size, off)
            val jobs = todo.map { r ->
                ranges.submit<String> {
                    val md = MessageDigest.getInstance("SHA-256")
                    val pumpTo: (java.io.OutputStream) -> Unit = { out ->
                        val buf = ByteArray(256 * 1024)
                        val bb = java.nio.ByteBuffer.wrap(buf)
                        var pos = r.off
                        val end = r.off + r.len
                        while (pos < end) {
                            if (!outgoing.contains(f) || dead.get()) throw IOException("cancelled")
                            bb.clear()
                            bb.limit(minOf(buf.size.toLong(), end - pos).toInt())
                            val n = ch.read(bb, pos)
                            if (n < 0) throw IOException("the file shrank")
                            md.update(buf, 0, n)
                            out.write(buf, 0, n)
                            pos += n
                            sent.addAndGet(n.toLong())
                            synchronized(progress) { sentBytes(f, n) }
                        }
                    }
                    val path = Fx2.path(f.id, r, f.size)
                    if (dead.get()) throw IOException("stopped")
                    val code = if (fx.plain != null && fx.plain.fx2Port > 0) {
                        FxHttp.put(fx.address, port, path, fx.plain.token, r.len, { sock -> stopWith { sock.close() } }, pumpTo)
                    } else {
                        val body = object : RequestBody() {
                            override fun contentType() = "application/octet-stream".toMediaType()
                            override fun contentLength() = r.len
                            override fun isOneShot() = true
                            override fun writeTo(sink: BufferedSink) = pumpTo(sink.outputStream())
                        }
                        val h = if (fx.address.contains(':')) "[${fx.address}]" else fx.address
                        val call = fx.client.newCall(Request.Builder().url("https://$h:$port$path").header(Proto.FX_HEADER, fx.token).put(body).build())
                        stopWith { call.cancel() }
                        call.execute().use { it.code }
                    }
                    if (code != 200) throw IOException("HTTP $code")
                    md.digest().hex()
                }
            }
            val out = arrayOfNulls<String>(plan.size)
            for (i in before.indices) out[i] = before[i]
            for ((i, j) in jobs.withIndex()) {
                try {
                    out[todo[i].i] = j.get()
                } catch (e: java.util.concurrent.ExecutionException) {
                    dead.set(true)
                    for (s in stops) runCatching { s() } // the other ranges stop too
                    for (k in jobs) runCatching { k.get() } // … and are done before the next file
                    val why = e.cause?.message ?: "no answer"
                    if (sent.get() == 0L && outgoing.contains(f)) throw Early(why)
                    throw IOException(why)
                }
            }
            return out.map { it!! }
        }
    }

    // PUT the file to the computer (fast files); its SHA-256 for file.end. Early: nothing went.
    private fun upload(f: Outgoing, fx: Link.Fx): String {
        val md = MessageDigest.getInstance("SHA-256")
        var sent = 0L
        // The file's bytes into `out`, hashed as they go.
        val pumpTo: (java.io.OutputStream) -> Unit = { out ->
            core.ctx.contentResolver.openInputStream(f.uri)!!.use { s ->
                val buf = ByteArray(256 * 1024)
                while (true) {
                    if (!outgoing.contains(f)) throw IOException("cancelled")
                    val n = s.read(buf)
                    if (n < 0) break
                    if (sent + n > f.size) throw IOException("the file grew")
                    md.update(buf, 0, n)
                    out.write(buf, 0, n)
                    sent += n
                    sentBytes(f, n)
                }
            }
        }
        val path = Uri.encode(f.id)
        try {
            val code = if (fx.plain != null) {
                FxHttp.put(fx.address, fx.plain.port, Proto.FX_PATH + path, fx.plain.token, f.size, {}, pumpTo)
            } else {
                val body = object : RequestBody() {
                    override fun contentType() = "application/octet-stream".toMediaType()
                    override fun contentLength() = f.size
                    override fun isOneShot() = true
                    override fun writeTo(sink: BufferedSink) = pumpTo(sink.outputStream())
                }
                val req = Request.Builder().url(fx.base + path).header(Proto.FX_HEADER, fx.token).put(body).build()
                fx.client.newCall(req).execute().use { it.code }
            }
            if (code != 200) throw if (sent == 0L) Early("HTTP $code") else IOException("HTTP $code")
        } catch (e: Early) {
            throw e
        } catch (e: IOException) {
            if (sent == 0L && outgoing.contains(f)) throw Early(e.message ?: "no answer")
            throw e
        }
        if (sent != f.size) throw IOException("the file shrank")
        return md.digest().hex()
    }

    private fun sentBytes(f: Outgoing, n: Int) {
        f.sent += n
        if (f.folderSync) folderSyncActivity?.invoke(f.id, false)
        awake.touch()
        core.net.touch("files") // a Wi-Fi Direct group made for files stays up while they move
        val b = outBatches[f.batch] ?: return
        b.sent += n
        val now = System.currentTimeMillis()
        if (now - b.lastNote < 250 && b.sent < b.bytes) return
        b.lastNote = now
        core.changed()
        if (b.bytes > 5L * 1024 * 1024) noteOutgoing(b)
    }

    private fun noteOutgoing(b: OutBatch) {
        b.shown = true
        Notify.files(core.ctx, b.key, tr("Sending {file} to {name}", "file" to b.name, "name" to (core.host?.name ?: tr("your computer"))), "${pct(b.sent, b.bytes)}%", pct(b.sent, b.bytes), null, up = true, cancel = b.id, pause = if (b.canPause) b.id else null)
        if (outBatches[b.id] == null) Notify.cancelFiles(core.ctx, b.key) // cancelled meanwhile
    }

    private fun failRouted(batchId: String) {
        val batch = outBatches[batchId] ?: return
        if (batch.route == null || !outBatches.remove(batchId, batch)) return
        for (file in outgoing.snapshot().filter { it.batch == batchId }) {
            outgoing.remove(file)
            sendOutgoing(file, msg(Proto.T.FILE_CANCEL, "id" to file.id))
        }
        forgetOut(batchId)
        outDone(msg(Proto.T.FILES_DONE, "ok" to false), batch)
    }

    private fun cancelOut(id: String, why: String = "") {
        offered.remove(id)
        val file = outgoing[id]?.takeIf { it.photoSocket == null } ?: return
        if (file.folderSync) {
            if (dropSync(file)) {
                if (why.isNotEmpty()) folderSyncRefused?.invoke(id, why)
                folderSyncHook?.invoke(id, false, false)
            }
            return
        }
        if (file.route != null) failRouted(file.batch)
        else outgoing.remove(file)
    }

    // FolderSync withdrew its grant or left the window: stop the sync files on their way for it,
    // so their upload threads send no more file.end. Manual transfers are untouched.
    fun cancelFolderSync(grant: String) {
        for (file in outgoing.snapshot()) {
            if (!file.folderSync || file.syncGrant != grant) continue
            if (dropSync(file)) sendSyncCancel(file)
        }
        core.changed()
    }

    // One folder-sync offer went after its pass generation was retired: take exactly that file
    // out and tell the Mac by id, so a late acceptance cannot upload it. No hook: its waiter is
    // already released, and a newer pass under the same grant keeps its own files.
    fun cancelSyncOffer(id: String) {
        if (id.isEmpty()) return
        val sync = outgoing[id]?.takeIf { it.folderSync } ?: return
        val b = outBatches[sync.batch]
        if (dropSync(sync)) {
            sendSyncCancel(sync)
            // Its progress notification goes too: its Cancel would target a batch that no
            // longer exists while the restarted pass uploads the same file.
            if (b != null) Notify.cancelFiles(core.ctx, b.key)
        }
        core.changed()
    }

    private fun outDone(m: JSONObject) {
        val b = outBatches[m.optString("batch")] ?: return
        if (b.photoSocket != null || !synchronized(b) { outBatches.remove(b.id, b) }) return
        for (f in outgoing.snapshot()) if (f.photoSocket == null && f.batch == b.id) outgoing.remove(f)
        forgetOut(b.id)
        outDone(m, b)
    }

    private fun outDone(m: JSONObject, b: OutBatch) {
        val to = b.destinationName ?: core.host?.name ?: tr("your computer")
        if (b.shown) Notify.files(core.ctx, b.key, if (m.optBoolean("ok")) tr("Sent {file}", "file" to b.name) else tr("Some files weren’t delivered"), tr("On {name}", "name" to to), null, null, up = true)
        logLine(if (m.optBoolean("ok")) tr("Sent {file} to {name}", "file" to b.name, "name" to to) else tr("{file} didn’t all arrive on {name}", "file" to b.name, "name" to to))
        core.changed()
    }

    val sending: List<OutBatch> get() = outBatches.values.filter { it.kind != "backup" } // Photo backup's aren't shown
    val receiving: List<Batch> get() = batches.values.toList()

    companion object {
        // A cut-off receive kept for a resume: a day, and at most this many.
        private const val KEPT_MS = 24 * 3600_000L
        private const val KEPT_MAX = 8
        private const val NAMES_MAX = 10_000

        private data class Hint(val next: Int, val modified: java.nio.file.attribute.FileTime)
        private val hints = object : LinkedHashMap<Triple<File, String, String>, Hint>(128, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Triple<File, String, String>, Hint>) = size > 128
        }

        // A new, empty file at dir/rel, open for writing. A name already taken (file, folder or
        // link) gets " 2", " 3"…: CREATE_NEW is atomic, so nothing there is opened or truncated.
        // The parent folders are made, and must stay inside dir.
        internal fun createNew(dir: File, rel: List<String>): Pair<File, java.nio.channels.FileChannel> {
            if (rel.isEmpty() || rel.any { s -> s.isEmpty() || s == "." || s == ".." || s.any { it == '/' || it == '\\' || it < ' ' } })
                throw IOException("invalid path")
            if (!dir.isDirectory) throw IOException("target missing")
            val base = dir.canonicalFile
            val canonical = if (rel.size == 1) base else {
                val parent = File(dir, rel.dropLast(1).joinToString("/"))
                if (!parent.canonicalFile.toPath().startsWith(base.toPath())) throw IOException("outside the folder")
                if (!parent.isDirectory) parent.mkdirs()
                if (!parent.isDirectory) throw IOException("not a folder")
                parent.canonicalFile.also { if (!it.toPath().startsWith(base.toPath())) throw IOException("outside the folder") }
            }
            val name = rel.last()
            val dot = name.lastIndexOf('.')
            val (stem, ext) = if (dot > 0) name.substring(0, dot) to name.substring(dot) else name to ""
            val key = Triple(canonical, stem, ext)
            // A directory change can mean a hole. Even with coarse timestamps or racing
            // writers, try the original first and wrap once through every numbered slot.
            val hint = synchronized(hints) { hints[key] }
            fun modified() = runCatching { java.nio.file.Files.getLastModifiedTime(canonical.toPath()) }.getOrNull()
            val start = if (hint != null && hint.modified == modified()) hint.next else 2
            for (probe in 0 until NAMES_MAX) {
                val i = if (probe == 0) 1 else 2 + (start - 2 + probe - 1) % (NAMES_MAX - 1)
                val end = " $i$ext"
                val candidate = File(canonical, if (i == 1) name else cutBytes(stem, FILE_NAME_BYTES - end.toByteArray().size) + end)
                // A positive probe only skips a collision. Only CREATE_NEW can claim a name.
                if (i == 1 && hint != null && java.nio.file.Files.exists(candidate.toPath(), java.nio.file.LinkOption.NOFOLLOW_LINKS)) continue
                try {
                    val channel = java.nio.channels.FileChannel.open(candidate.toPath(),
                        java.nio.file.StandardOpenOption.CREATE_NEW, java.nio.file.StandardOpenOption.WRITE)
                    val stamp = modified()
                    if (stamp != null) synchronized(hints) { hints[key] = Hint(if (i == NAMES_MAX) 2 else i + 1, stamp) }
                    return candidate to channel
                } catch (e: java.nio.file.FileAlreadyExistsException) { // kotlin.io's is another class
                    continue
                }
            }
            throw IOException("no free name")
        }

        // The identity of what the path names now. A link is itself, not the file it points to.
        private fun fileKeyOf(file: File): Any? = runCatching {
            java.nio.file.Files.readAttributes(file.toPath(), java.nio.file.attribute.BasicFileAttributes::class.java,
                java.nio.file.LinkOption.NOFOLLOW_LINKS).fileKey()
        }.getOrNull()

        // Deletes the path only while it still names the file with this key. Renamed away or
        // replaced, or with no key to compare, it is left as it is.
        private fun deleteIfOurs(file: File?, key: Any?) {
            if (file != null && key != null && fileKeyOf(file) == key) file.delete()
        }

        fun mimeOf(name: String): String =
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"

        fun plural(n: Int, what: String) = "$n $what${if (n == 1) "" else "s"}"
        fun pct(a: Long, b: Long) = if (b <= 0) 100 else ((a * 100) / b).toInt().coerceIn(0, 100)

        // The pairing a saved waiting entry goes to, and whether it was converted. The released app
        // wrote the host id and no pair field at all: the saved record for that host is the only
        // pairing it can mean, so it is adopted once. An entry the new app wrote with an empty
        // pair stays empty (it waits for a Remove), and a token-derived value converts only for
        // the record that still proves it.
        fun waitingPair(saved: String, hasPairField: Boolean, host: Host?, legacy: String): Pair<String, Boolean> {
            if (!hasPairField && host != null && host.pairLifetime.isNotEmpty()) return host.pairLifetime to true
            if (saved.isNotEmpty() && host != null && host.pairLifetime.isNotEmpty() && saved == legacy) return host.pairLifetime to true
            return saved to false
        }
    }
}

internal fun receivedFilesIntent(placed: List<Pair<Uri, String?>>, folderFor: (Uri) -> String): Intent {
    if (placed.size == 1) return Notify.viewIntent(placed[0].first, placed[0].second)

    val downloads = Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    var folder: String? = null
    for ((uri, _) in placed) {
        val path = folderFor(uri)
        val absolute = path.startsWith('/') || (path.getOrNull(1) == ':' && path.getOrNull(2) == '/')
        if (path.isBlank() || absolute || ".." in path || '\\' in path || path.any(Char::isISOControl)) return downloads

        // A batch with nested or sibling folders opens the nearest common parent.
        var common = folder ?: path
        while (common != path && !path.startsWith("$common/")) {
            common = common.substringBeforeLast('/', "")
            if (common.isEmpty()) return downloads
        }
        folder = common
    }
    if (folder == null) return downloads
    val uri = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:$folder")
    return Intent(Intent.ACTION_VIEW).setDataAndType(uri, DocumentsContract.Document.MIME_TYPE_DIR)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}

// A file name holds 255 bytes of UTF-8: 127 Cyrillic letters, or 85 Chinese characters.
private const val FILE_NAME_BYTES = 255

// The start of s that fits in max bytes, never half of a surrogate pair.
private fun cutBytes(s: String, max: Int): String {
    var left = max
    var i = 0
    while (i < s.length) {
        val next = i + Character.charCount(s.codePointAt(i))
        left -= s.substring(i, next).toByteArray().size
        if (left < 0) break
        i = next
    }
    return s.substring(0, i)
}

// A name without the halves of surrogate pairs a cut by length left in it, here (str) or at the sender:
// they are stored as "?", so the name would not read back. Three routes start with it, before the name
// is checked, so that what is left is what the checks see ("..", leading dots): Files.sanitizeSegment (a
// computer's file offer, a file sent), Drop.safeName (an item received, posted, or read from room.json)
// and Peer.clean (another phone's file offer). LocalSend's cleanSegment and PhotoBackup's safeName have
// rules of their own and don't use it. cutName's own cut is by whole characters.
internal fun wholeChars(s: String): String {
    if (s.none(Char::isSurrogate)) return s
    val out = StringBuilder(s.length)
    var i = 0
    while (i < s.length) {
        val c = s.codePointAt(i)
        if (c !in 0xd800..0xdfff) out.appendCodePoint(c) // a whole pair reads as one character above these
        i += Character.charCount(c)
    }
    return out.toString()
}

// A received name as it can be stored. One that fits stays as it is; a longer one is cut as
// LocalSend's are (Ls.cleanSegment), which keeps its extension and leaves room for a " 2".
// The callers check for "." and ".." before the cut, and "..", spaces and a letter are cut to "..", so what
// the cut leaves is checked here too. One that fits isn't: it is as the caller checked it.
internal fun cutName(name: String): String {
    if (name.length <= 200 && name.toByteArray().size <= FILE_NAME_BYTES) return name
    val dot = name.lastIndexOf('.')
    val ext = if (dot > 0 && name.length - dot <= 16) name.substring(dot) else ""
    val cut = (cutBytes(name.removeSuffix(ext), Ls.MAX_NAME_BYTES - ext.toByteArray().size) + ext).trimEnd()
    return if (cut.isEmpty() || cut == "." || cut == "..") "file" else cut
}

// InputStream.readNBytes(buf, off, len) is API 33: fill the buffer as far as the stream allows.
fun java.io.InputStream.readNBytesCompat(buf: ByteArray): Int {
    var n = 0
    while (n < buf.size) {
        val r = read(buf, n, buf.size - n)
        if (r < 0) break
        n += r
    }
    return n
}
