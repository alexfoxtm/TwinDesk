// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// History: what was copied (both ways) and the computer's notifications shown here, for this
// session — and, with Keep history on (off at first), kept across restarts for a day, a week, 30
// days or a year, encrypted with a key in Android's Keystore (made when it's turned on; no
// permission, no prompt). Read only when a history is first looked at. Each has its own view,
// opened from its page or an Overview shortcut (Tiles.kt: clipHistory, notifHistory); the pages
// keep their Recent lists at the bottom as before. As the computers' History (shared/histkeeper.js).
package com.twindesk.android

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.OutputStream
import java.security.KeyStore
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class History internal constructor(private val core: Core, private val keyProvider: (() -> SecretKey)? = null) {
    // dir: "in" from the computer, "out" to it (the clipboard); a notification has its app.
    data class Entry(val at: Long, val text: String, val dir: String = "", val app: String = "", val title: String = "", val id: String = "", val sourceId: String = "", val sourceName: String = "", val truncated: Boolean? = null) {
        // Older entries at the limit may already be a prefix.
        val clipCopyable: Boolean get() = !(truncated ?: (text.length >= CLIP_LIMIT))
    }

    companion object {
        val view = mutableStateOf<String?>(null) // the history open: "clip" or "notifs"
        val DAYS = listOf(1, 7, 30, 365)
        private const val MAX = 1000
        private const val CLIP_LIMIT = 20_000
        private const val DAY = 86_400_000L
        private const val ALIAS = "twindesk.history"

        internal fun notifTime(message: JSONObject, receivedAt: Long): Long {
            val at = (message.opt("at") as? Number)?.toDouble() ?: return receivedAt
            // Check before truncating so a fractional future millisecond can't pass.
            return if (at >= 1 && at <= receivedAt) at.toLong() else receivedAt
        }

        internal fun insertNotif(list: MutableList<Entry>, entry: Entry) {
            if (entry.id.isNotEmpty()) {
                if (list.any { it.id == entry.id && it.at > entry.at }) return
                list.removeAll { it.id == entry.id }
            }
            val index = list.indexOfFirst { it.at <= entry.at }
            list.add(if (index < 0) list.size else index, entry)
            if (list.size > MAX) list.removeAt(list.lastIndex)
        }

        internal fun mergeNotifs(list: MutableList<Entry>, kept: List<Entry>, now: Long, savedAt: Long = 0L) {
            // Anonymous posts use the saved-history fallback key only during restore.
            fun key(e: Entry) = "${e.at}:${e.dir}:${e.sourceId}:${e.text}"
            val anonymous = list.filter { it.id.isEmpty() }.mapTo(HashSet(), ::key)
            // Trust an ahead file clock only if a post fits even the longest retention window.
            // Shift the whole snapshot back together so no post gets younger than it was at save.
            val rollback = now > 0 && savedAt > now && savedAt < Long.MAX_VALUE &&
                kept.any { it.at in (savedAt - DAYS.last() * DAY)..savedAt }
            val offset = if (rollback) savedAt - now else 0L
            // A future timestamp alone can't supersede an ID already valid on this clock.
            val knownIds = if (rollback) (list + kept).filter { it.at in 1..now && it.id.isNotEmpty() }
                .mapTo(HashSet()) { it.id } else emptySet()
            for (post in kept) {
                if (post.at <= 0 || (post.at > now && post.id in knownIds)) continue
                val entry = if (rollback) post.copy(at = post.at - offset) else post
                if (entry.at in 1..now && (entry.id.isNotEmpty() || anonymous.add(key(entry)))) list.add(entry)
            }
            // Stable sorting keeps the session copy first on ties, even with an unordered old file.
            list.sortByDescending { it.at }
            val seen = HashSet<String>()
            list.removeAll { it.id.isNotEmpty() && !seen.add(it.id) }
            if (list.size > MAX) list.subList(MAX, list.size).clear()
        }
    }

    // The History monitor orders restore, edits, invalidation and publication. Each store has
    // one writer, even when flushNow races the two bg threads. Never wait for it under History.
    private inner class Store(what: String) {
        val entries = ArrayList<Entry>()
        var revision by mutableLongStateOf(0L)
        val file = File(core.ctx.filesDir, "history-$what.enc")
        val tmp = File(file.path + ".tmp")
        private var dirty = false
        private var pending: ScheduledFuture<*>? = null
        private var deadline = 0L
        private var ticket = 0L
        private var epoch = 0L

        fun schedule(retry: Boolean = false) {
            // A continuous stream must not defer persistence indefinitely.
            val now = System.nanoTime()
            if (pending == null) deadline = now + TimeUnit.SECONDS.toNanos(2)
            if (deadline - now <= 0) return // the scheduled writer is already due
            dirty = true
            pending?.cancel(false)
            val current = ++ticket
            val delay = minOf(TimeUnit.MILLISECONDS.toNanos(300), deadline - now)
            pending = core.bg.schedule({ flush(current, retry) }, delay, TimeUnit.NANOSECONDS)
        }

        fun discard() {
            pending?.cancel(false)
            pending = null
            ticket++
            epoch++
            dirty = false
            file.delete()
            tmp.delete()
        }

        @Synchronized fun flush(expected: Long? = null, retry: Boolean = false) {
            val snapshot: List<Entry>
            val owner: Long
            synchronized(this@History) {
                if (!dirty || (expected != null && expected != ticket) || !save) return
                pending?.cancel(false)
                pending = null
                ticket++
                dirty = false
                owner = epoch
                snapshot = entries.toList()
            }
            try {
                val bytes = encode(snapshot)
                // Open under the same lock as discard. Unlinking an open tmp is safe on Android.
                val secret: SecretKey
                val out = synchronized(this@History) {
                    if (owner != epoch) return
                    secret = key()
                    tmp.outputStream()
                }
                out.use { seal(bytes, secret, it) }
                synchronized(this@History) {
                    if (owner == epoch) check(tmp.renameTo(file))
                }
            } catch (_: Exception) {
                synchronized(this@History) {
                    if (owner != epoch) return
                    tmp.delete()
                    // Retry a transient failure once. Keep it dirty for flushNow or the next edit.
                    dirty = true
                    if (!retry && pending == null) schedule(retry = true)
                }
            }
        }
    }

    private val clips = Store("clip")
    private val notifications = Store("notifs")
    private var loaded = false
    @Volatile var error = ""; private set

    // exitTwinDesk sets this before scheduling process death. SharedPreferences holds listeners
    // weakly, so keep ours for the lifetime of this Core.
    private val exitListener = SharedPreferences.OnSharedPreferenceChangeListener { prefs, name ->
        if (name == "exited" && prefs.getBoolean(name, false)) flushNow()
    }
    init {
        core.ctx.getSharedPreferences("twindesk", Context.MODE_PRIVATE).registerOnSharedPreferenceChangeListener(exitListener)
    }

    val save: Boolean get() = core.store.flag("history.save", false)
    val days: Int get() = core.store.prefsString("history.days", "7").toIntOrNull()?.takeIf { it in DAYS } ?: 7

    fun setSave(on: Boolean) {
        synchronized(this) {
            if (on) {
                if (save) return
                runCatching { key() }.onFailure { error = it.message ?: "Keystore" }.onSuccess {
                    core.store.setFlag("history.save", true)
                    loaded = true // what's here now is kept from now on
                    prune()
                    if (clips.entries.isNotEmpty()) clips.schedule()
                    if (notifications.entries.isNotEmpty()) notifications.schedule()
                }
            } else {
                // Keep the session lists, but invalidate both writers before deleting the key.
                core.store.setFlag("history.save", false)
                clips.discard()
                notifications.discard()
                runCatching { KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(ALIAS) }
            }
        }
        core.changed()
    }

    fun setDays(d: Int) {
        if (d !in DAYS) return
        synchronized(this) {
            load()
            core.store.setPrefsString("history.days", d.toString())
            prune()
            if (save) {
                clips.schedule()
                notifications.schedule()
            }
        }
        core.changed()
    }

    val clipRevision: Long @Synchronized get() { load(); return clips.revision }
    val notifRevision: Long @Synchronized get() { load(); return notifications.revision }
    // Read the observable revision too, so a skipped HistoryCard still sees edits.
    @Synchronized fun clipCount(): Int { load(); clips.revision; return clips.entries.size }
    @Synchronized fun notifCount(): Int { load(); notifications.revision; return notifications.entries.size }
    @Synchronized fun clip(): List<Entry> { load(); return clips.entries.toList() }
    @Synchronized fun notifs(): List<Entry> { load(); return notifications.entries.toList() }

    @Synchronized fun addClip(dir: String, text: String, source: Host? = null) {
        if (text.isBlank()) return
        load()
        val sourceId = source?.id.orEmpty()
        val list = clips.entries
        list.removeAll { it.text == text && it.dir == dir && it.sourceId == sourceId }
        list.add(0, Entry(System.currentTimeMillis(), text.take(CLIP_LIMIT), dir = dir, sourceId = sourceId, sourceName = source?.name.orEmpty(), truncated = text.length > CLIP_LIMIT))
        while (list.size > MAX) list.removeAt(list.lastIndex)
        clips.revision++
        if (save) { prune(); clips.schedule() }
    }

    @Synchronized fun addNotif(id: String, app: String, title: String, body: String, at: Long) {
        load()
        insertNotif(notifications.entries, Entry(at, body.take(2000), app = app, title = title, id = id))
        notifications.revision++
        if (save) { prune(); notifications.schedule() }
    }

    fun clear(what: String) {
        synchronized(this) {
            val store = if (what == "clip") clips else notifications
            store.entries.clear()
            store.revision++
            store.discard()
            if (store === clips) core.clip.history.clear()
        }
        core.changed()
    }

    fun flushNow() {
        clips.flush()
        notifications.flush()
    }

    // The kept ones back, once a session. Always called under the History monitor.
    private fun load() {
        if (loaded) return
        loaded = true
        if (!save) return
        for (store in listOf(clips, notifications)) {
            val f = store.file
            if (!f.exists()) continue
            runCatching {
                val a = JSONArray(String(open(f.readBytes()), Charsets.UTF_8))
                val kept = (0 until a.length()).map { a.getJSONObject(it) }.map {
                    Entry(it.optLong("at"), it.optString("text"), it.optString("dir"), it.optString("app"), it.optString("title"), it.optString("id"), it.optString("sourceId"), it.optString("sourceName"), if (it.isNull("truncated")) null else it.optBoolean("truncated"))
                }
                val list = store.entries
                if (store === notifications) {
                    mergeNotifs(list, kept, System.currentTimeMillis(), f.lastModified())
                } else {
                    val seen = list.map { it.id.ifEmpty { "${it.at}:${it.dir}:${it.sourceId}:${it.text}" } }.toHashSet()
                    list.addAll(kept.filter { seen.add(it.id.ifEmpty { "${it.at}:${it.dir}:${it.sourceId}:${it.text}" }) })
                    list.sortByDescending { it.at }
                }
                store.revision++
            }.onFailure { error = tr("The saved history couldn’t be opened") }
        }
        prune()
    }

    private fun prune() {
        val since = System.currentTimeMillis() - days * DAY
        if (clips.entries.removeAll { it.at < since }) clips.revision++
        if (notifications.entries.removeAll { it.at < since }) notifications.revision++
    }

    internal fun encode(list: List<Entry>): ByteArray = JSONArray(list.map { e ->
        JSONObject().put("at", e.at).put("text", e.text).put("dir", e.dir).put("app", e.app).put("title", e.title).put("id", e.id).put("sourceId", e.sourceId).put("sourceName", e.sourceName).put("truncated", e.truncated)
    }).toString().toByteArray(Charsets.UTF_8)

    // ---- the Keystore key (AES-256-GCM, never leaves the Keystore) ----

    private fun key(): SecretKey {
        keyProvider?.let { return it() }
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        g.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return g.generateKey()
    }

    private fun seal(b: ByteArray, secret: SecretKey, out: OutputStream) {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, secret)
        out.write(c.iv)
        out.write(c.doFinal(b))
    }

    private fun open(b: ByteArray): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b, 0, 12))
        return c.doFinal(b, 12, b.size - 12)
    }
}
