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
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class FolderSync(core: Core) : Feature(core) {
    private class Doc(val uri: Uri, val id: String, val name: String, val dir: Boolean, val size: Long, val modified: Long, val virtual: Boolean)
    private class Read(val sha: String, val size: Long)

    private val cr = core.ctx.contentResolver
    private val store = core.store
    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "td-fsync").apply { isDaemon = true } }
    private val running = AtomicBoolean(false)
    private val waiting = ConcurrentHashMap<String, CompletableFuture<Boolean>>()
    private val waitLock = Any() // a waiter is queued and released under this
    private var passGen = 0 // bumped by every cancel: a waiter queued for an older pass is released at once

    @Volatile private var grant = ""
    @Volatile private var grantSocket: Any? = null
    @Volatile private var phase = "idle"
    @Volatile private var note = ""
    @Volatile var skipped = 0; private set
    @Volatile var current = ""; private set
    @Volatile var copied = 0; private set

    init { core.files.folderSyncHook = { id, ok, _ -> waiting.remove(id)?.complete(ok) } }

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

    private fun startPass() {
        if (!on() || grant.isEmpty() || !MainActivity.shown) { restart = false; return }
        if (!running.compareAndSet(false, true)) { restart = true; return } // resume when this pass ends
        restart = false
        val g = grant
        val socket = grantSocket
        io.execute {
            try { copyPass(g, socket) }
            catch (e: Exception) { Log.w("TwinDesk", "folder sync: ${e.message}") }
            finally {
                running.set(false)
                current = ""
                if (phase == "copying") phase = "idle"
                core.changed()
                if (restart) { restart = false; startPass() }
            }
        }
    }

    private fun copyPass(g: String, socket: Any?) {
        val root = tree() ?: return
        if (!current(g, socket)) return
        phase = "copying"
        skipped = 0
        copied = 0
        note = ""
        core.changed()
        walk(root, DocumentsContract.getTreeDocumentId(root), "", g, socket)
        core.changed()
    }

    private fun walk(root: Uri, docId: String, prefix: String, g: String, socket: Any?): Boolean {
        if (!current(g, socket)) return false
        val names = HashSet<String>()
        for (doc in children(root, docId)) {
            if (!current(g, socket)) return false
            val rel = if (prefix.isEmpty()) doc.name else "$prefix/${doc.name}"
            if (ignored(doc.name) || !safe(doc.name)) { skipped++; continue }
            val key = java.text.Normalizer.normalize(doc.name, java.text.Normalizer.Form.NFC).lowercase()
            if (!names.add(key)) { skipped++; continue } // case or normalization collision
            if (doc.dir) {
                if (!doc.virtual && !walk(root, doc.id, rel, g, socket)) return false
                continue
            }
            if (doc.virtual) { skipped++; continue }
            current = rel
            core.changed()
            val read = read(doc) ?: run { skipped++; continue } // unreadable, or changed while read
            if (!current(g, socket)) return false
            if (!sendOne(doc, rel, read, g, socket)) return false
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

    private fun read(doc: Doc): Read? {
        if (doc.size < 0) return null
        val md = MessageDigest.getInstance("SHA-256")
        var n = 0L
        runCatching {
            cr.openInputStream(doc.uri)?.use { input ->
                val buf = ByteArray(256 * 1024)
                while (true) {
                    val r = input.read(buf)
                    if (r < 0) break
                    md.update(buf, 0, r)
                    n += r
                }
            } ?: return null
        }.getOrElse { return null }
        if (n != doc.size) return null
        // Changed during the read: defer it to the next pass.
        val now = stat(doc.uri) ?: return null
        if (now.first != doc.size || now.second != doc.modified) return null
        return Read(md.digest().hex(), n)
    }

    private fun stat(uri: Uri): Pair<Long, Long>? = runCatching {
        cr.query(uri, arrayOf(DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED), null, null, null)?.use { c ->
            if (!c.moveToFirst()) return null
            (if (c.isNull(0)) -1L else c.getLong(0)) to (if (c.isNull(1)) -1L else c.getLong(1))
        }
    }.getOrNull()

    private fun sendOne(doc: Doc, rel: String, read: Read, g: String, socket: Any?): Boolean {
        if (!current(g, socket)) return false
        val done = CompletableFuture<Boolean>()
        val made = AtomicBoolean(false)
        val gen = synchronized(waitLock) { passGen }
        val ok = core.files.send(
            listOf(Files.Item(doc.uri, doc.name, read.size, rel)), kind = "folder-sync",
            batch = "fs-${UUID.randomUUID()}", sync = Files.SyncOffer(g, read.sha),
        ) { id ->
            made.set(true)
            // Queued only for the pass that is still live: a cancel that cleared the map
            // meanwhile must not leave this waiter behind for its 120-second timeout.
            synchronized(waitLock) {
                if (gen != passGen || !current(g, socket)) done.complete(false)
                else waiting[id] = done
            }
        }
        if (!ok || !made.get()) {
            waiting.entries.removeIf { it.value === done }
            return false
        }
        // Withdrawn, replaced or hidden while the offer went: stop it before it uploads.
        if (!current(g, socket)) {
            core.files.cancelFolderSync(g)
            waiting.entries.removeIf { it.value === done }
            return false
        }
        val result = try { done.get(120, TimeUnit.SECONDS) } catch (e: Exception) { null }
        waiting.entries.removeIf { it.value === done }
        return result == true
    }

    // ---- names ----

    private val ignore = listOf(
        Regex("^\\.twindesk$"), Regex("^\\.DS_Store$"), Regex("^\\._"), Regex("^Thumbs\\.db$", RegexOption.IGNORE_CASE),
        Regex("^desktop\\.ini$", RegexOption.IGNORE_CASE), Regex("^Icon\\r$"), Regex("^~\\$"),
        Regex("^\\.~lock\\..*#$"), Regex("\\.(crdownload|part|partial|download)$", RegexOption.IGNORE_CASE),
        Regex("^\\.Trash"), Regex("^\\\$RECYCLE\\.BIN$", RegexOption.IGNORE_CASE), Regex("^System Volume Information$", RegexOption.IGNORE_CASE),
        Regex("^\\.fseventsd$"), Regex("^\\.Spotlight-V100$"),
    )

    private fun ignored(name: String) = ignore.any { it.matches(name) }

    private fun safe(name: String): Boolean =
        name.isNotEmpty() && name != "." && name != ".." && !name.contains('\\') && !name.contains('/') &&
            name.none { it.code < 32 || it.code == 127 } && name.toByteArray(Charsets.UTF_8).size <= 255

    companion object {
        private const val TREE = "folderSyncTree"
        private const val SEL = "folderSyncSel"
        private const val ON = "folderSyncOn"
    }
}
