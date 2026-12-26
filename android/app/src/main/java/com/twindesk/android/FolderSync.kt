// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One folder from this phone copied one way into one folder on the paired Mac
// (mac/drop.js handles it). The person picks the phone folder with Android's folder
// picker; only a read grant to that tree is kept, and every file is read through the
// content resolver. A file is offered with its relative path, size and SHA-256. The Mac
// stages it, checks it, and publishes it; the same bytes there are acknowledged without
// an upload. Nothing runs in the background: a pass starts while the app is in front,
// on approval, on an eligible reconnect, or from Sync now.
package com.twindesk.android

import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Log
import org.json.JSONObject
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

class FolderSync(core: Core) : Feature(core) {
    private class Doc(val uri: Uri, val id: String, val name: String, val dir: Boolean, val size: Long, val modified: Long, val virtual: Boolean)

    private val cr = core.ctx.contentResolver
    private val store = core.store
    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "td-fsync").apply { isDaemon = true } }
    private val running = AtomicBoolean(false)
    private val waiting = ConcurrentHashMap<String, CompletableFuture<Boolean>>()
    private val waitLock = Any() // a waiter is queued and released under this
    // One wait's liveness, on the monotonic clock: the last progress (or file.end), and whether
    // file.end already went. Every upload route reports its bytes through Files.sentBytes.
    private class Activity(val done: CompletableFuture<Boolean>) {
        val last = AtomicLong(System.nanoTime())
        val ended = AtomicBoolean(false)
        @Volatile var why = "" // the Mac's reason for not taking the file
    }
    private val activity = ConcurrentHashMap<String, Activity>()
    // The wait's bounds. An unanswered offer, or an upload that stops advancing, is retired after
    // idleNanos; once file.end went, the Mac's final answer gets ackNanos of its own. Tests
    // shorten them; a healthy transfer that keeps advancing is never retired by the idle bound.
    internal var idleNanos = TimeUnit.SECONDS.toNanos(120)
    internal var ackNanos = TimeUnit.SECONDS.toNanos(120)
    // Bumped (under waitLock) by every cancel or explicit Cancel. A pass captures it when it
    // starts and may offer nothing once it has moved on, and a restart asked for under an older
    // generation is retired: a cancelled transfer must not start again behind the tap.
    @Volatile private var passGen = 0

    @Volatile private var grant = ""
    @Volatile private var grantSocket: Any? = null
    @Volatile private var phase = "idle"
    @Volatile private var note = ""
    @Volatile var skipped = 0; private set
    @Volatile var current = ""; private set
    @Volatile var copied = 0; private set

    init {
        core.files.folderSyncRefused = { id, why -> activity[id]?.why = why }
        core.files.folderSyncHook = { id, ok, _ ->
            waiting.remove(id)?.complete(ok)
            activity.remove(id)
        }
        // Progress on any route resets the idle clock; file.end switches the wait to its ack bound.
        core.files.folderSyncActivity = { id, ended ->
            activity[id]?.let { a ->
                if (ended) a.ended.set(true)
                a.last.set(System.nanoTime())
            }
        }
    }

    // ---- what the page shows ----

    fun tree(): Uri? = store.prefsString(TREE, "").takeIf { it.isNotEmpty() }?.let { Uri.parse(it) }

    fun access(): Boolean {
        val t = tree() ?: return false
        return cr.persistedUriPermissions.any { it.uri == t && it.isReadPermission }
    }

    fun on(): Boolean = store.flag(ON, false) && tree() != null && access()

    fun peer(): Boolean = core.link.connected && core.link.host?.os == "mac" && core.link.peerFolderSync

    fun hint(name: String): String = when {
        tree() == null -> tr("Choose a folder on the phone.")
        !access() -> tr("TwinDesk can’t read that folder any more. Choose it again.")
        !core.link.connected -> tr("Connect to {name} to copy it.", "name" to name)
        !peer() -> tr("Update TwinDesk on {name} to copy a folder.", "name" to name)
        !on() -> tr("Off.")
        phase == "waiting" -> tr("Waiting for {name}…", "name" to name)
        phase == "copying" -> tr("Copying {file}. {skipped} skipped.", "file" to current, "skipped" to skipped)
        phase == "denied" -> tr("Turn on Folder sync on {name} first.", "name" to name)
        note.isNotEmpty() -> note
        else -> tr("Ready. Changes on this phone replace the Mac files; deletions here leave the Mac copies.")
    }

    fun state(): String = phase

    // ---- the person's choices ----

    fun choose(uri: Uri) {
        runCatching { cr.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        store.setPrefsString(TREE, uri.toString())
        store.setPrefsString(SEL, Proto.randomHex(8))
        reset()
        if (store.flag(ON, false)) announce()
        core.changed()
    }

    fun setOn(on: Boolean) {
        if (on && (tree() == null || !access())) return
        store.setFlag(ON, on)
        if (!on) withdraw(tr("Off."))
        else announce()
        core.changed()
    }

    // No grant yet (the Mac had not approved this folder, or it was revoked): ask again.
    fun syncNow() {
        if (grant.isEmpty()) announce()
        else startPass()
    }

    // The window came back: a pass may start now (it never runs while hidden).
    fun foreground() {
        if (!on() || !peer()) return
        if (grant.isEmpty()) announce()
        else startPass()
    }

    // The window left: the file on its way stops now, but the Mac's grant stays for the resume.
    fun background() {
        if (grant.isEmpty()) return
        cancelActive(grant)
        if (phase == "copying") phase = "idle"
        core.changed()
    }

    // The person cancelled the file on its way (the Files page or the notification). This pass
    // may offer nothing more, and a restart queued before the tap is retired, so nothing starts
    // behind the cancelled transfer. A resume or Sync now after it asks again, as its own pass.
    fun onCancel() {
        synchronized(waitLock) {
            passGen++
            restart = false
        }
    }

    // ---- the Mac's grant ----

    private fun sel(): String {
        val saved = store.prefsString(SEL, "")
        if (saved.isNotEmpty()) return saved
        val fresh = Proto.randomHex(8)
        store.setPrefsString(SEL, fresh)
        return fresh
    }

    private fun announce() {
        if (!on() || !peer() || core.link.ble) return
        val socket = core.link.sessionMarker() ?: return
        reset()
        grantSocket = socket
        phase = "waiting"
        note = ""
        core.link.sendFor(socket, msg(Proto.T.FOLDER_SYNC, "sel" to sel(), "on" to true))
        core.changed()
    }

    // Off, or the grant taken back: tell the Mac on the socket that granted it, and stop the
    // file on its way. The old socket's grant is never reused.
    private fun withdraw(why: String) {
        val socket = grantSocket
        if (grant.isNotEmpty() && socket != null) {
            core.link.sendFor(socket, msg(Proto.T.FOLDER_SYNC, "sel" to sel(), "on" to false))
        }
        stop(why)
    }

    override fun onWelcome(host: Host) {
        reset()
        if (on() && host.os == "mac" && core.link.peerFolderSync) announce()
    }

    override fun onClosed() {
        reset()
        phase = "idle"
        core.changed()
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != Proto.T.FOLDER_SYNC) return false
        val answer = m.optString("sel")
        if (answer.isNotEmpty() && answer != sel()) return true
        if (m.optBoolean("on")) {
            val token = m.optString("grant")
            val socket = core.link.sessionMarker()
            if (token.isNotEmpty() && socket != null) {
                grant = token
                grantSocket = socket
                startPass()
            }
        } else {
            stop(when (m.optString("why")) {
                "not_approved", "off" -> tr("Turn on Folder sync on {name} first.", "name" to (core.host?.name ?: ""))
                "folder" -> tr("Choose a folder on {name} first.", "name" to (core.host?.name ?: ""))
                else -> tr("Waiting for {name}…", "name" to (core.host?.name ?: ""))
            })
        }
        return true
    }

    private fun reset() {
        cancelActive(grant)
        grant = ""
        grantSocket = null
    }

    // Stop the files offered under this grant: the upload thread sees them gone and sends no
    // more, its file.end included. The grant's other files are untouched.
    private fun cancelActive(g: String) {
        synchronized(waitLock) {
            passGen++
            for (f in waiting.values) f.complete(false)
            waiting.clear()
            activity.clear()
        }
        if (g.isNotEmpty()) core.files.cancelFolderSync(g)
        current = ""
    }

    private fun stop(why: String) {
        reset()
        note = why
        phase = "idle"
        core.changed()
    }

    private fun current(g: String, socket: Any?): Boolean =
        grant == g && grantSocket != null && grantSocket === socket && core.link.sessionMarker() === socket &&
            core.link.connected && on() && MainActivity.shown

    // ---- the pass ----

    @Volatile private var restart = false
    private var restartGen = 0 // the pass generation that asked for the restart

    private fun startPass() {
        if (!on() || grant.isEmpty() || !MainActivity.shown) { synchronized(waitLock) { restart = false }; return }
        if (!running.compareAndSet(false, true)) {
            synchronized(waitLock) { restart = true; restartGen = passGen } // resume when this pass ends
            return
        }
        // The generation is this pass's own: a cancel after it makes the pass stale, and the
        // restart below only runs if no cancel retired it since it was asked for.
        val gen = synchronized(waitLock) { restart = false; passGen }
        val g = grant
        val socket = grantSocket
        io.execute {
            try { copyPass(g, socket, gen) }
            catch (e: Exception) { Log.w("TwinDesk", "folder sync: ${e.message}") }
            finally {
                running.set(false)
                current = ""
                if (phase == "copying") phase = "idle"
                core.changed()
                val again = synchronized(waitLock) {
                    val go = restart && restartGen == passGen
                    restart = false
                    go
                }
                if (again) startPass()
            }
        }
    }

    // The pass generation is still the live one (no cancel or explicit Cancel since it began).
    private fun live(gen: Int): Boolean = gen == passGen

    private fun copyPass(g: String, socket: Any?, gen: Int) {
        val root = tree() ?: return
        if (!current(g, socket) || !live(gen)) return
        phase = "copying"
        skipped = 0
        copied = 0
        note = ""
        core.changed()
        walk(root, DocumentsContract.getTreeDocumentId(root), "", g, socket, gen, PassHasher())
        core.changed()
    }

    private fun walk(root: Uri, docId: String, prefix: String, g: String, socket: Any?, gen: Int, hasher: PassHasher): Boolean {
        if (!current(g, socket) || !live(gen)) return false
        val names = HashSet<String>()
        for (doc in children(root, docId)) {
            if (!current(g, socket) || !live(gen)) return false
            val rel = if (prefix.isEmpty()) doc.name else "$prefix/${doc.name}"
            if (ignored(doc.name) || !safe(doc.name)) { skipped++; continue }
            val key = java.text.Normalizer.normalize(doc.name, java.text.Normalizer.Form.NFC).lowercase()
            if (!names.add(key)) { skipped++; continue } // case or normalization collision
            if (doc.dir) {
                if (!doc.virtual && !walk(root, doc.id, rel, g, socket, gen, hasher)) return false
                continue
            }
            if (doc.virtual) { skipped++; continue }
            current = rel
            core.changed()
            val sha = read(doc, hasher) ?: run { skipped++; continue } // unreadable, or changed while read
            if (!current(g, socket)) return false
            val sent = sendOne(doc, rel, sha, g, socket, gen)
            if (sent == null) { // the Mac did not take this one: the next may still go
                if (!current(g, socket) || !live(gen)) return false
                skipped++
                continue
            }
            if (!sent) return false
            copied++
            core.changed()
        }
        return true
    }

    private fun children(root: Uri, docId: String): List<Doc> {
        val out = ArrayList<Doc>()
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(root, docId)
        val cols = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED, DocumentsContract.Document.COLUMN_FLAGS,
        )
        runCatching {
            cr.query(uri, cols, null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val id = c.getString(0) ?: continue
                    val name = c.getString(1) ?: continue
                    val mime = c.getString(2) ?: continue
                    val dir = mime == DocumentsContract.Document.MIME_TYPE_DIR
                    val size = if (c.isNull(3)) -1L else c.getLong(3)
                    val modified = if (c.isNull(4)) -1L else c.getLong(4)
                    val flags = if (c.isNull(5)) 0 else c.getInt(5)
                    val virtual = (flags and DocumentsContract.Document.FLAG_VIRTUAL_DOCUMENT) != 0
                    out.add(Doc(DocumentsContract.buildDocumentUriUsingTree(root, id), id, name, dir, size, modified, virtual))
                }
            }
        }
        return out
    }

    // The depth-first walk reads one stream at a time. Only the scratch bytes are shared
    // within a pass, so a failed read cannot leave digest state for the next file.
    internal class PassHasher {
        private val buf = ByteArray(256 * 1024)

        fun hash(input: InputStream, size: Long): String? {
            val md = MessageDigest.getInstance("SHA-256")
            var n = 0L
            while (true) {
                val r = input.read(buf)
                if (r < 0) break
                md.update(buf, 0, r)
                n += r
            }
            return if (n == size) md.digest().toHexString() else null
        }
    }

    private fun read(doc: Doc, hasher: PassHasher): String? {
        if (doc.size < 0) return null
        val sha = runCatching {
            cr.openInputStream(doc.uri)?.use { hasher.hash(it, doc.size) }
        }.getOrNull() ?: return null
        // Changed during the read: defer it to the next pass.
        val now = stat(doc.uri) ?: return null
        if (now.first != doc.size || now.second != doc.modified) return null
        return sha
    }

    private fun stat(uri: Uri): Pair<Long, Long>? = runCatching {
        cr.query(uri, arrayOf(DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED), null, null, null)?.use { c ->
            if (!c.moveToFirst()) return null
            (if (c.isNull(0)) -1L else c.getLong(0)) to (if (c.isNull(1)) -1L else c.getLong(1))
        }
    }.getOrNull()

    // true: on the Mac. null: refused for what this file is, so only it is skipped. false: the pass ends.
    private fun sendOne(doc: Doc, rel: String, sha: String, g: String, socket: Any?, gen: Int): Boolean? {
        if (!current(g, socket)) return false
        // This pass began before a cancel: it offers nothing more. The pass a resume or Sync now
        // starts reads the file again.
        if (!live(gen)) return false
        val done = CompletableFuture<Boolean>()
        val made = AtomicBoolean(false)
        var madeId = ""
        val act = Activity(done)
        val ok = core.files.send(
            listOf(Files.Item(doc.uri, doc.name, doc.size, rel)), kind = "folder-sync",
            batch = "fs-${UUID.randomUUID()}", sync = Files.SyncOffer(g, sha),
        ) { id ->
            made.set(true)
            madeId = id
            // Queued only for the pass that is still live: a cancel that cleared the map
            // meanwhile must not leave this waiter behind for its timeout.
            synchronized(waitLock) {
                if (gen != passGen || !current(g, socket)) done.complete(false)
                else {
                    activity[id] = act
                    waiting[id] = done
                }
            }
        }
        if (!ok || !made.get()) {
            forget(madeId, done)
            return false
        }
        // Withdrawn, replaced, hidden or cancelled while the offer went: stop it before it
        // uploads, even if the cancel reached the queue before this offer did.
        if (!current(g, socket) || !live(gen)) {
            core.files.cancelSyncOffer(madeId)
            forget(madeId, done)
            return false
        }
        val result = await(madeId, done)
        forget(madeId, done)
        // Nothing answered in time, or the transfer stopped advancing: retire the offer before
        // this pass ends and a queued restart begins. Otherwise the unanswered copy can still be
        // accepted and uploaded beside the restarted pass's copy of the same file, so two live
        // copies exist and the late one can replace the Mac's file after an explicit Cancel.
        if (result == null) core.files.cancelSyncOffer(madeId)
        if (result == false && act.why in perFile) return null
        return result == true
    }

    private fun forget(id: String, done: CompletableFuture<Boolean>) {
        if (id.isNotEmpty()) waiting.remove(id, done) else waiting.entries.removeIf { it.value === done }
        activity.entries.removeIf { it.value.done === done }
    }

    // The Mac's answer, or the wait's own bound: elapsed monotonic time since the last progress
    // (or since file.end, for the acknowledgement). A transfer that keeps advancing stays owned
    // by this pass however long it takes; one that stops is retired like an unanswered offer.
    private fun await(id: String, done: CompletableFuture<Boolean>): Boolean? {
        while (true) {
            val now = System.nanoTime()
            val a = activity[id]
            val limit = if (a?.ended?.get() == true) ackNanos else idleNanos
            val left = limit - (now - (a?.last?.get() ?: now))
            if (left <= 0) return null
            try {
                return done.get(left, TimeUnit.NANOSECONDS)
            } catch (e: TimeoutException) {
                // Re-read the progress: it may have moved while this slice ran.
            } catch (e: Exception) {
                return null
            }
        }
    }

    // ---- names ----

    private val ignore = listOf(
        Regex("^\\.twindesk$"), Regex("^\\.DS_Store$"), Regex("^\\._"), Regex("^Thumbs\\.db$", RegexOption.IGNORE_CASE),
        Regex("^desktop\\.ini$", RegexOption.IGNORE_CASE), Regex("^Icon\\r$"), Regex("^~\\$"),
        Regex("^\\.~lock\\..*#$"), Regex("\\.(crdownload|part|partial|download)$", RegexOption.IGNORE_CASE),
        Regex("^\\.Trash"), Regex("^\\\$RECYCLE\\.BIN$", RegexOption.IGNORE_CASE), Regex("^System Volume Information$", RegexOption.IGNORE_CASE),
        Regex("^\\.fseventsd$"), Regex("^\\.Spotlight-V100$"),
    )

    private fun ignored(name: String) = ignore.any { it.containsMatchIn(name) } // as r.test there: a prefix or a suffix is enough

    private fun safe(name: String): Boolean =
        name.isNotEmpty() && name != "." && name != ".." && !name.contains('\\') && !name.contains('/') &&
            name.none { it.code < 32 || it.code == 127 } && name.toByteArray(Charsets.UTF_8).size <= 255

    companion object {
        private const val TREE = "folderSyncTree"
        private const val SEL = "folderSyncSel"
        private const val ON = "folderSyncOn"
        // The Mac's reasons (mac/drop.js) that are about one file. Any other one, not_allowed
        // included, is about the grant or the destination, and would meet the next file too.
        private val perFile = setOf("bad_name", "too_big", "checksum mismatch", "size mismatch")
    }
}
