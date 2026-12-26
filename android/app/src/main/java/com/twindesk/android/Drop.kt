// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drop (shared/drop.js): one conversation with every TwinDesk device. This phone keeps what it may see (to
// everyone, to it, from it) in its own folder, and the computer it's connected to passes the rest on to
// the mesh. Written while away, a message waits here and goes when a computer connects: each side says
// which ids it has (drop.hi) and the other sends what's missing (drop.msgs).
//   drop.hi {ids, gone, since?} ↔ ; drop.msgs {items} ↔ ; drop.msg {item} ↔ ; drop.del {id, from, at, to} ↔
//   drop.who {} → ; drop.who {members} ← : who the To picker offers (the computer first)
// item: {id, from, name, os, at, to: "*" | id, text?, file?: {name, size, mime, data (base64)}}
package com.twindesk.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.util.LruCache
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.nio.file.Files.isSymbolicLink
import java.nio.file.Path
import java.util.UUID

class Drop(core: Core) : Feature(core) {
    companion object {
        const val HI = "drop.hi"
        const val MSGS = "drop.msgs"
        const val MSG = "drop.msg"
        const val DEL = "drop.del"
        const val WHO = "drop.who"
        const val ACK = "drop.ack"
        private val MESSAGE_TYPES = setOf(HI, MSGS, MSG, DEL, WHO, ACK)
        private val MEMBER_OS = setOf("mac", "win", "linux", "android", "ios", "ipados")
        const val MAX_FILE = 5 * 1024 * 1024
        const val MAX_TEXT = 8000
        private const val KEEP = 300
        private const val KEEP_BYTES = 100L * 1024 * 1024
        private const val HI_IDS = 300
        private const val BATCH = 6 * 1024 * 1024
        // A picture is read whole even when it is over MAX_FILE (a camera photo), up to this; more is too large.
        private const val MAX_PICTURE = 64 * 1024 * 1024
        private val IMAGE = Regex("^image/(png|jpe?g|gif|webp|bmp|heic|tiff?)$")
        private val PLAIN_IMAGE = Regex("^image/(jpe?g|png|gif)$", RegexOption.IGNORE_CASE)
        private val TIFF = Regex("^image/tiff?$")
        private val LEADING_DOTS = Regex("^\\.+")

        private val INVISIBLE = Regex("[\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069\\ufeff\\u061c]")
        private val FORBIDDEN = Regex("[\\\\/:*?\"<>|\\u0000-\\u001f\\u007f-\\u009f]")

        // Bidi overrides and invisible marks are removed first, as shared/drop.js does, so a name cannot
        // read as a different one ("Report\u202efdp.exe" showing as "Reportexe.pdf"). DEL joins the controls.
        internal fun safeName(n: String) = wholeChars(n)
            .replace(INVISIBLE, "")
            .replace(FORBIDDEN, "_")
            .trim().replace(LEADING_DOTS, "_").ifEmpty { "file" }.let(::cutName)

        // A picture as a JPEG of at most `max` bytes, as the iPhone does (ios/TwinDesk/Core/Drop.swift jpeg()):
        // the long side from 4096 down by a quarter at a time while it is at least 1024, quality 85, until it
        // fits. The camera's rotation is applied and a transparent picture goes on white. null: the platform
        // cannot decode it (HEIC on a phone without the codec, a damaged file, not a picture) or nothing fits.
        internal fun jpeg(bytes: ByteArray, max: Int = MAX_FILE): ByteArray? = runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null
            val turn = runCatching {
                when (android.media.ExifInterface(java.io.ByteArrayInputStream(bytes))
                    .getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL)) {
                    android.media.ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                    android.media.ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                    android.media.ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                    else -> 0f
                }
            }.getOrDefault(0f)
            var side = 4096
            while (side >= 1024) {
                val long = maxOf(bounds.outWidth, bounds.outHeight)
                var sample = 1
                while (long / (sample * 2) >= side) sample *= 2
                val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
                    ?: return@runCatching null
                var bmp: Bitmap = decoded
                val at = maxOf(bmp.width, bmp.height)
                if (at > side) bmp = Bitmap.createScaledBitmap(bmp, maxOf(1, bmp.width * side / at), maxOf(1, bmp.height * side / at), true)
                if (turn != 0f) bmp = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, android.graphics.Matrix().apply { postRotate(turn) }, true)
                if (bmp.hasAlpha()) {
                    val flat = Bitmap.createBitmap(bmp.width, bmp.height, Bitmap.Config.ARGB_8888)
                    android.graphics.Canvas(flat).apply { drawColor(android.graphics.Color.WHITE); drawBitmap(bmp, 0f, 0f, null) }
                    bmp = flat
                }
                val out = java.io.ByteArrayOutputStream()
                val done = bmp.compress(Bitmap.CompressFormat.JPEG, 85, out)
                if (!done) return@runCatching null
                if (out.size() <= max) return@runCatching out.toByteArray()
                side = side * 3 / 4
            }
            null
        }.getOrNull()
        private const val CH = "drop"
        private const val NOTE_ID = 22
        private val ID = Regex("^[A-Za-z0-9_.:-]{1,64}$")
        private val ITEM_ID = Regex("^[A-Za-z0-9_-]{8,64}$")
        private val BASE64 = BooleanArray(128).apply {
            for (c in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/") this[c.code] = true
        }

        // Android accepts unpadded final groups of two or three characters. If padding
        // is present it must complete the group. Base64.DEFAULT alone skips junk.
        internal fun isValidBase64(encoded: String): Boolean {
            var end = encoded.length
            if (end > ((MAX_FILE + 2) / 3) * 4 || end % 4 == 1) return false
            if (end > 0 && encoded[end - 1] == '=') {
                if (end % 4 != 0) return false
                end -= if (encoded[end - 2] == '=') 2 else 1
            }
            for (i in 0 until end) {
                val c = encoded[i].code
                if (c >= BASE64.size || !BASE64[c]) return false
            }
            return true
        }
    }

    class FileInfo(val name: String, val size: Long, val mime: String) {
        val image get() = mime.matches(IMAGE)
    }
    class Item(val id: String, val from: String, val name: String, val os: String, val at: Long, val to: String,
               var text: String, var file: FileInfo?, var gone: Boolean, var hid: Boolean, val k: Long,
               @Volatile var delivered: Boolean = false)
    class Member(val id: String, val name: String, val os: String, val online: Boolean)

    private val root = File(core.ctx.filesDir, "drop")
    private val roomFile = File(root, "room.json")
    private val items = ArrayList<Item>()
    private val byId = HashMap<String, Item>()
    private var k = 0L
    private var readK = 0L
    private var loaded = false
    @Volatile private var onFlag = false // off on a new install
    private val blocked = LinkedHashMap<String, String>()
    @Volatile var members: List<Member> = emptyList(); private set
    @Volatile var note: String = ""; private set
    private val thumbs = object : LruCache<Item, Bitmap>(20 * 1024 * 1024) {
        override fun sizeOf(key: Item, value: Bitmap) = value.allocationByteCount
    }
    private val brokenThumbs = LruCache<Item, Boolean>(32)
    private val me get() = core.store.deviceId
    private data class Owner(val route: Link.TrustedRoute, val generation: Long)
    @Volatile private var route: Link.TrustedRoute? = null
    @Volatile private var generation = 0L

    private fun current(owner: Owner): Boolean =
        on && owner.generation == generation && core.link.accepts(owner.route)

    private fun owner(): Owner? = route?.takeIf { core.link.accepts(it) && on }?.let { Owner(it, generation) }

    @Synchronized private fun send(owner: Owner, message: JSONObject): Boolean =
        current(owner) && core.link.sendFor(owner.route, message)

    @Synchronized fun linkChanged() {
        val next = core.link.currentTrustedRoute()
        val previous = route
        if (next == null && previous == null ||
            next != null && previous != null && previous.matches(next.marker, next.id, next.fp)) return
        route = next
        generation++
        members = emptyList()
        if (next != null && on) hello()
    }

    private fun destination(to: String): Boolean =
        to == "*" || ID.matches(to) && members.any { it.id == to && it.online } && owner() != null


    // ---- the room on disk ----

    @Synchronized private fun load() {
        if (loaded) return
        loaded = true
        runCatching {
            val j = JSONObject(roomFile.readText())
            k = j.optLong("k"); readK = j.optLong("read"); onFlag = j.optBoolean("on", false)
            j.optJSONObject("blocked")?.let { b -> b.keys().forEach { blocked[it] = b.optString(it) } }
            val a = j.optJSONArray("items") ?: JSONArray()
            for (i in 0 until a.length()) {
                val x = a.optJSONObject(i) ?: continue
                val id = x.opt("id") as? String ?: continue
                if (!ITEM_ID.matches(id) || byId.containsKey(id)) continue
                val file = if (x.has("file")) {
                    val f = x.optJSONObject("file") ?: continue
                    val name = f.opt("name") as? String ?: continue
                    val size = f.optLong("size", -1)
                    if (name != safeName(name) || size !in 0..MAX_FILE.toLong()) continue
                    FileInfo(name, size, f.str("mime", 100))
                } else null
                val it = Item(id, x.str("from", 64), x.str("name", 64), x.str("os", 10), x.optLong("at"), x.str("to", 64).ifEmpty { "*" },
                    x.str("text", MAX_TEXT), file,
                    x.optBoolean("gone"), x.optBoolean("hid"), x.optLong("k"), x.optBoolean("delivered"))
                if (ID.matches(it.from) && (it.to == "*" || ID.matches(it.to)) && mine(it.to, it.from) && it.at > 0) {
                    items.add(it); byId[it.id] = it
                }
            }
            items.sortWith(compareBy<Item>({ it.at }, { it.id }))
        }
    }

    private var saving = false
    @Synchronized private fun save() {
        if (saving) return
        saving = true
        core.bg.schedule({
            synchronized(this) {
                // An immediate receipt flush may already have saved these changes.
                if (saving) {
                    saving = false
                    flush()
                }
            }
        }, 300, java.util.concurrent.TimeUnit.MILLISECONDS)
    }

    @Synchronized private fun flush(): Boolean {
        val a = JSONArray()
        for (x in items) a.put(JSONObject().put("id", x.id).put("from", x.from).put("name", x.name).put("os", x.os).put("at", x.at).put("to", x.to).put("k", x.k).apply {
            if (x.text.isNotEmpty()) put("text", x.text)
            x.file?.let { put("file", JSONObject().put("name", it.name).put("size", it.size).put("mime", it.mime)) }
            if (x.gone) put("gone", true)
            if (x.hid) put("hid", true)
            if (x.delivered && x.from == me && x.to != "*") put("delivered", true)
        })
        val b = JSONObject(); blocked.forEach { (id, n) -> b.put(id, n) }
        return runCatching {
            root.mkdirs()
            val tmp = File(root, "room.json.tmp")
            tmp.outputStream().use { output ->
                output.write(JSONObject().put("v", 1).put("k", k).put("read", readK).put("on", onFlag).put("blocked", b).put("items", a).toString().toByteArray(Charsets.UTF_8))
                output.fd.sync()
            }
            if (!tmp.renameTo(roomFile)) throw IOException("Could not save Drop history")
            saving = false
            true
        }.getOrDefault(false)
    }

    // Keep the last component unresolved so cleanup can unlink a replaced item directory.
    private fun itemDir(id: String): Path? {
        val files = File(root, "files")
        if (!ITEM_ID.matches(id) || isSymbolicLink(root.toPath()) || isSymbolicLink(files.toPath())) return null
        return files.canonicalFile.toPath().resolve(id)
    }

    fun fileOf(x: Item): File? = runCatching {
        val name = x.file?.name ?: return null
        if (name != safeName(name)) return null
        val dir = itemDir(x.id) ?: return null
        val path = dir.resolve(name)
        if (isSymbolicLink(dir) || isSymbolicLink(path)) return null
        path.toFile().takeIf { it.canonicalFile.toPath().parent == dir }
    }.getOrNull()

    private fun safeDelete(f: File, base: Path) {
        if (isSymbolicLink(f.toPath())) {
            if (f.parentFile?.canonicalFile?.toPath()?.startsWith(base) != true) return
        } else {
            val path = f.canonicalFile.toPath()
            if (path == base || !path.startsWith(base)) return
            if (f.isDirectory) f.listFiles()?.forEach { safeDelete(it, base) }
        }
        f.delete()
    }

    private fun dropFile(x: Item) {
        runCatching { itemDir(x.id)?.let { safeDelete(it.toFile(), it.parent) } }
        thumbs.remove(x)
        brokenThumbs.remove(x)
    }

    private fun insert(it: Item) {
        var i = items.size
        while (i > 0 && (items[i - 1].at > it.at || (items[i - 1].at == it.at && items[i - 1].id > it.id))) i--
        items.add(i, it); byId[it.id] = it
        var bytes = items.sumOf { x -> x.file?.size ?: 0L }
        while (items.size > KEEP || (bytes > KEEP_BYTES && items.isNotEmpty())) {
            val x = items.removeAt(0); byId.remove(x.id); bytes -= x.file?.size ?: 0L; dropFile(x)
        }
    }

    // ---- who sees what ----

    private fun mine(to: String, from: String) = to == "*" || to == me || from == me
    private fun shown(x: Item) = !x.hid && !x.gone && mine(x.to, x.from) && !(x.from != me && blocked.containsKey(x.from))

    val on: Boolean get() { load(); return onFlag && core.moduleOn("drop") && "drop" !in Modules.off(core.store) }

    fun setOn(v: Boolean) {
        synchronized(this) { load(); onFlag = v; generation++; save() }
        if (v) { linkChanged(); hello() }
        else { members = emptyList(); Notify.nm(core.ctx).cancel(NOTE_ID) }
        core.changed()
    }

    fun block(id: String, v: Boolean, name: String) {
        synchronized(this) { load(); if (v) blocked[id] = name.take(64) else blocked.remove(id); save() }
        core.changed()
    }

    fun blockedList(): List<Pair<String, String>> = synchronized(this) { load(); blocked.entries.map { it.key to it.value } }

    fun view(): List<Item> = synchronized(this) { load(); items.filter { shown(it) }.takeLast(300) }

    fun unread(): Int = synchronized(this) { if (!loaded) load(); if (!onFlag) 0 else items.count { it.k > readK && it.from != me && shown(it) } }

    fun read() {
        val changed = synchronized(this) { load(); if (readK != k) { readK = k; save(); true } else false }
        if (changed) { Notify.nm(core.ctx).cancel(NOTE_ID); core.changed() }
    }

    // ---- the link ----

    override fun onWelcome(host: Host) { linkChanged() }
    override fun onClosed() {
        synchronized(this) { route = null; generation++; members = emptyList() }
    }

    private fun hello() {
        val owner = owner() ?: return
        val (ids, gone, since) = synchronized(this) {
            val list = items.takeLast(HI_IDS)
            Triple(list.map { it.id }, list.filter { it.gone }.map { it.id }, if (list.size == HI_IDS) list[0].at else 0L)
        }
        send(owner, JSONObject().put("t", HI).put("ids", JSONArray(ids)).put("gone", JSONArray(gone)).apply {
            if (since > 0) put("since", since)
        })
        send(owner, JSONObject().put("t", WHO))
    }

    fun ask() { owner()?.let { send(it, JSONObject().put("t", WHO)) } }

    override fun onMessage(t: String, m: JSONObject): Boolean = onMessage(t, m, null)

    fun onMessage(t: String, m: JSONObject, incoming: Link.TrustedRoute?): Boolean {
        if (t !in MESSAGE_TYPES) return false
        val owner = owner() ?: return true
        if (incoming == null || !owner.route.matches(incoming.marker, incoming.id, incoming.fp) || !current(owner)) return true
        when (t) {
            ACK -> core.bg.execute {
                val changed = synchronized(this) {
                    if (!current(owner)) return@execute
                    val id = m.opt("id") as? String ?: return@execute
                    val to = m.opt("to") as? String ?: return@execute
                    val by = m.opt("by") as? String ?: return@execute
                    val item = byId[id] ?: return@execute
                    if (!ITEM_ID.matches(id) || !ID.matches(by) || to != me || item.from != me || item.to == "*" ||
                        item.to != by || item.gone || item.hid || item.delivered) return@execute
                    item.delivered = true
                    if (!flush()) {
                        item.delivered = false
                        return@execute
                    }
                    true
                }
                if (changed) core.changed()
            }
            HI -> core.bg.execute { if (current(owner)) answer(m, owner) }
            WHO -> {
                val a = m.optJSONArray("members") ?: return true
                if (a.length() > 128) return true
                val list = ArrayList<Member>()
                val ids = HashSet<String>()
                for (i in 0 until a.length()) {
                    val item = a.optJSONObject(i) ?: return true
                    val id = item.opt("id") as? String ?: return true
                    val name = item.opt("name") as? String ?: return true
                    val os = item.opt("os") as? String ?: return true
                    if (!ID.matches(id) || id == me || !ids.add(id) || name.isBlank() ||
                        name.length > 128 || name.any { it.isISOControl() } || os !in MEMBER_OS) return true
                    list.add(Member(id, name, os, item.optBoolean("online")))
                }
                synchronized(this) { if (current(owner)) members = list }
                core.changed()
            }
            MSGS -> core.bg.execute {
                val a = m.optJSONArray("items") ?: return@execute
                if (a.length() > 150) return@execute
                val pending = ArrayList<Item>(a.length())
                var any = false
                try {
                    for (i in 0 until a.length()) {
                        if (!current(owner)) break
                        a.optJSONObject(i)?.let { any = take(it, owner, pending) || any }
                    }
                } finally {
                    // Keep the accepted prefix even if this route closed mid-batch.
                    if (pending.isNotEmpty()) acknowledge(pending, owner, persistBatch = true)
                }
                if (any) core.changed()
            }
            MSG -> core.bg.execute { m.optJSONObject("item")?.let { if (take(it, owner)) core.changed() } }
            DEL -> core.bg.execute { if (take(JSONObject(m.toString()).put("gone", true), owner)) core.changed() }
        }
        return true
    }

    private fun answer(m: JSONObject, owner: Owner) {
        val have = HashSet<String>()
        m.optJSONArray("ids")?.let { a -> for (i in 0 until minOf(a.length(), HI_IDS * 2)) have.add(a.optString(i)) }
        val buried = HashSet<String>()
        m.optJSONArray("gone")?.let { a -> for (i in 0 until minOf(a.length(), HI_IDS)) buried.add(a.optString(i)) }
        val since = m.optLong("since")
        val lack = synchronized(this) {
            load()
            // The old route can close after retaining an item but before its receipt arrives.
            if (have.isNotEmpty()) {
                acknowledge(items.filter { it.id in have && it.id !in buried }, owner)
            }
            items.filter { it.from == me && !it.hid && (it.id !in have || (it.gone && it.id !in buried)) && it.at >= since }.takeLast(150)
        }
        var batch = JSONArray()
        var size = 0
        for (x in lack) {
            if (!current(owner)) return
            val w = wire(x) ?: continue
            val n = w.optJSONObject("file")?.optString("data")?.length ?: (200 + x.text.length)
            if (batch.length() > 0 && size + n > BATCH) {
                if (!send(owner, JSONObject().put("t", MSGS).put("items", batch))) return
                batch = JSONArray(); size = 0
            }
            batch.put(w); size += n
        }
        if (batch.length() > 0) send(owner, JSONObject().put("t", MSGS).put("items", batch))
    }

    private fun wire(x: Item): JSONObject? {
        if (x.from != me) return null
        val w = JSONObject().put("id", x.id).put("from", x.from).put("name", x.name).put("os", x.os).put("at", x.at).put("to", x.to)
        if (x.gone) return w.put("gone", true)
        if (x.text.isNotEmpty()) w.put("text", x.text)
        x.file?.let { f ->
            val file = fileOf(x) ?: return null
            if (file.length() != f.size || f.size !in 0..MAX_FILE.toLong()) return null
            val bytes = runCatching { file.readBytes() }.getOrNull() ?: return null
            w.put("file", JSONObject().put("name", f.name).put("size", f.size).put("mime", f.mime).put("data", Base64.encodeToString(bytes, Base64.NO_WRAP)))
        }
        return w
    }

    // A receipt means the complete valid item is saved here. Reading it is independent.
    @Synchronized private fun acknowledge(items: List<Item>, owner: Owner, persistBatch: Boolean = false) {
        if (!current(owner) && !persistBatch) return
        val retained = items.filter { item ->
            val file = item.file
            item.to == me && item.from != me && byId[item.id] === item && shown(item) &&
                (file == null || fileOf(item)?.let { it.isFile && it.length() == file.size } == true)
        }
        if (retained.isEmpty() && !persistBatch) return
        if (!flush()) {
            if (persistBatch) save()
            return
        }
        for (item in retained) {
            if (!send(owner, JSONObject().put("t", ACK).put("id", item.id).put("to", item.from).put("by", me))) return
        }
    }

    // An item from the computer: kept the first time, when this phone may see it. True when the room changed.
    private fun take(j: JSONObject, owner: Owner, batch: MutableList<Item>? = null): Boolean {
        val id = j.opt("id") as? String ?: return false
        val from = j.opt("from") as? String ?: return false
        val at = j.optLong("at")
        val to = j.opt("to") as? String ?: return false
        if (!ITEM_ID.matches(id) || !ID.matches(from) || at <= 0 || (to != "*" && !ID.matches(to)) || !mine(to, from)) return false
        val gone = j.optBoolean("gone")
        val fresh: Item
        synchronized(this) {
            if (!current(owner)) return false
            load()
            var info: FileInfo? = null
            var data: ByteArray? = null
            if (j.has("file") && j.optJSONObject("file") == null) return false
            j.optJSONObject("file")?.let { f ->
                val name = f.opt("name") as? String ?: return false
                if (name == "." || name == ".." || '/' in name || '\\' in name) return false
                val size = f.optLong("size", -1)
                if (size < 0 || size > MAX_FILE) return false
                val encoded = f.opt("data") as? String ?: return false
                if (!isValidBase64(encoded)) return false
                data = runCatching { Base64.decode(encoded, Base64.DEFAULT) }.getOrNull() ?: return false
                if (data!!.size.toLong() != size) return false
                info = FileInfo(safeName(name.take(200)), size, f.str("mime", 100))
            }
            val text = j.str("text", MAX_TEXT)
            if (!gone && text.isEmpty() && info == null) return false
            val old = byId[id]
            if (old != null) {
                if (old.from != from || old.to != to || old.at != at || old.gone || old.hid) return false
                if (!gone) {
                    val sameFile = if (info == null) old.file == null else {
                        val f = old.file
                        f != null && f.name == info!!.name && f.size == info!!.size && f.mime == info!!.mime &&
                            runCatching { fileOf(old)?.readBytes()?.contentEquals(data!!) == true }.getOrDefault(false)
                    }
                    if (old.text == text && sameFile) {
                        if (batch != null) batch.add(old) else acknowledge(listOf(old), owner)
                    }
                    return false
                }
                dropFile(old); old.text = ""; old.file = null; old.gone = true
                if (batch != null) batch.add(old) else save()
                return true
            }
            if (from == me && !gone) return false // ours, gone from here: not back
            fresh = Item(id, from, j.str("name", 64), j.str("os", 10), at, to, if (gone) "" else text, if (gone) null else info, gone, false, ++k)
            if (info != null && !gone) runCatching {
                val file = fileOf(fresh) ?: return false
                file.parentFile?.mkdirs()
                file.outputStream().use { output -> output.write(data!!); output.fd.sync() }
            }.onFailure { return false }
            insert(fresh)
            if (batch != null) batch.add(fresh) else {
                save()
                acknowledge(listOf(fresh), owner)
            }
        }
        if (current(owner) && shown(fresh) && fresh.from != me) announce(fresh)
        return true
    }

    // A pop-up for a new message while TwinDesk isn't on screen.
    private fun announce(x: Item) {
        if (MainActivity.shown) return
        val ctx = core.ctx
        val n = Notify.nm(ctx)
        if (n.getNotificationChannel(CH) == null) n.createNotificationChannel(NotificationChannel(CH, tr("Drop"), NotificationManager.IMPORTANCE_HIGH).apply { description = tr("Messages from your other devices") })
        val open = PendingIntent.getActivity(ctx, NOTE_ID, Intent(ctx, MainActivity::class.java).putExtra("tab", "Drop")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val count = unread()
        runCatching {
            n.notify(NOTE_ID, Notification.Builder(ctx, CH).setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(x.name.ifEmpty { tr("Drop") })
                .setContentText(x.text.ifEmpty { x.file?.name ?: "" })
                .setStyle(Notification.BigTextStyle().bigText(x.text.ifEmpty { x.file?.name ?: "" }))
                .apply { if (count > 1) setNumber(count) }
                .setContentIntent(open).setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).build())
        }
    }

    // ---- this phone ----

    private fun sendItem(it: Item, owner: Owner?) {
        if (owner == null || it.from != me || !current(owner)) return
        val w = wire(it) ?: return
        send(owner, JSONObject().put("t", MSG).put("item", w))
    }

    private fun newItem(to: String, text: String, file: FileInfo?): Item =
        Item(UUID.randomUUID().toString(), me, core.store.deviceName.take(64), Proto.OS, System.currentTimeMillis(), to, text, file, false, false, ++k)

    fun post(to: String, text: String): Boolean {
        val t = text.trim().take(MAX_TEXT)
        if (t.isEmpty() || !on || !destination(to)) return false
        val owner = owner()
        val it = synchronized(this) {
            if (!on || !destination(to) || owner != null && !current(owner)) return false
            newItem(to, t, null).also { insert(it); readK = k; save() }
        }
        core.changed()
        core.bg.execute { sendItem(it, owner) }
        return true
    }

    fun canRetry(item: Item): Boolean = synchronized(this) {
        on && byId[item.id] === item && item.from == me && item.to != "*" && !item.gone && !item.hid &&
            !item.delivered && destination(item.to)
    }

    fun retry(id: String): Boolean {
        val owner = owner() ?: return false
        val item = synchronized(this) { byId[id]?.takeIf { canRetry(it) && current(owner) } } ?: return false
        core.bg.execute {
            synchronized(this) {
                if (canRetry(item) && current(owner)) sendItem(item, owner)
            }
        }
        return true
    }

    fun postFiles(to: String, uris: List<Uri>) {
        if (!on || !destination(to)) { note(tr("Couldn’t send")); return }
        val owner = owner()
        val epoch = generation
        core.bg.execute {
            val big = ArrayList<String>()
            val pictureBig = ArrayList<String>()
            val bad = ArrayList<String>()
            for (u in uris.take(20)) {
                if (!on || generation != epoch || !destination(to) || owner != null && !current(owner)) return@execute
                val cr = core.ctx.contentResolver
                // The provider's display name when it has text. A blank or whitespace name is not a name:
                // it must not replace the filename the URI ends in.
                var name = u.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() } ?: "file"; var size = -1L
                runCatching { cr.query(u, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                    if (c.moveToFirst()) { name = c.getString(0)?.takeIf { it.isNotBlank() } ?: name; size = c.getLong(1) }
                } }
                // A picker asked for */* often reports a generic type; the filename is the better hint then.
                var mime = runCatching { cr.getType(u) }.getOrNull()
                    ?.takeUnless { it.isBlank() || it == "application/octet-stream" } ?: Files.mimeOf(name)
                // Over MAX_FILE only a picture goes on (as a JPEG that fits); anything else is too large.
                val picture = FileInfo(name, 0, mime).image
                val cap = if (picture) MAX_PICTURE else MAX_FILE
                if (size > cap) { if (picture) pictureBig.add(name) else big.add(name); continue }
                // A read that throws, or no stream, is a file that can't be read: named, not posted.
                val read = runCatching { cr.openInputStream(u)?.use { java.io.ByteArrayOutputStream().also { out ->
                    val buffer = ByteArray(64 * 1024)
                    while (out.size() <= cap) {
                        val n = it.read(buffer, 0, minOf(buffer.size, cap + 1 - out.size()))
                        if (n < 0) break
                        if (n == 0) continue
                        out.write(buffer, 0, n)
                    }
                }.toByteArray() } }.getOrNull()
                if (read == null) { bad.add(name); continue }
                if (read.size > cap) { if (picture) pictureBig.add(name) else big.add(name); continue }
                val overLimit = read.size > MAX_FILE
                // JPEG, PNG and GIF already work as-is when they fit. Try other image types even
                // if they lack a Drop preview, and keep the original if conversion fails and it fits.
                val nonPlainImage = mime.startsWith("image/", ignoreCase = true) && !mime.matches(PLAIN_IMAGE)
                val converted = if (overLimit || nonPlainImage) jpeg(read) else null
                if (overLimit && converted == null) {
                    // A TIFF that cannot convert keeps the too-large note, which points at Files.
                    if (mime.matches(TIFF)) big.add(name) else bad.add(name)
                    continue
                }
                if (converted != null) {
                    // Leave room for ".jpg" within safeName's 200 UTF-16 units and keep surrogate pairs whole.
                    // Replace any leading dots exposed by trimming before the extension separator is added.
                    val stem = safeName(name.substringBeforeLast('.', name).take(196))
                        .replace(LEADING_DOTS, "_")
                    var end = stem.length
                    while (end > 0 && stem[end - 1].isSurrogate() &&
                        (end < 2 || !Character.isSurrogatePair(stem[end - 2], stem[end - 1]))) {
                        end--
                    }
                    name = stem.substring(0, end).ifEmpty { "file" } + ".jpg"
                    mime = "image/jpeg"
                }
                val data = converted ?: read
                val info = FileInfo(safeName(name), data.size.toLong(), mime)
                val it = runCatching {
                    synchronized(this) {
                        if (!on || generation != epoch || !destination(to) || owner != null && !current(owner)) return@execute
                        newItem(to, "", info).also { x ->
                            fileOf(x)!!.apply { parentFile?.mkdirs() }.writeBytes(data)
                            insert(x); readK = k; save()
                        }
                    }
                }.getOrElse { note(tr("Couldn’t send")); return@execute }
                sendItem(it, owner)
            }
            note = listOf(
                if (pictureBig.isEmpty()) "" else tr("Too large for Drop (64 MB at most): {names}. Send it from Files instead.", "names" to pictureBig.joinToString(", ")),
                if (big.isEmpty()) "" else tr("Too large for Drop (5 MB at most): {names}. Send it from Files instead.", "names" to big.joinToString(", ")),
                if (bad.isEmpty()) "" else tr("Couldn’t read {names}.", "names" to bad.joinToString(", ")),
            ).filter { it.isNotEmpty() }.joinToString(" ")
            core.changed()
        }
    }

    fun del(id: String, everyone: Boolean) {
        val owner = owner()
        val tomb = synchronized(this) {
            load()
            val x = byId[id] ?: return
            if (x.gone) return
            if (everyone && x.from != me) return
            dropFile(x); x.text = ""; x.file = null
            if (everyone) x.gone = true else x.hid = true
            save()
            if (everyone) JSONObject().put("t", DEL).put("id", x.id).put("from", x.from).put("at", x.at).put("to", x.to) else null
        }
        if (tomb != null && owner != null) send(owner, tomb)
        core.changed()
    }

    fun clear() {
        synchronized(this) { load(); for (x in items) if (shown(x)) { dropFile(x); x.text = ""; x.file = null; x.hid = true }; save() }
        core.changed()
    }

    fun note(text: String) { note = text; core.changed() }

    // LruCache.get is thread-safe. The page can hit memory without waiting for room I/O.
    fun cachedThumb(x: Item): Bitmap? = thumbs.get(x)

    fun thumb(x: Item): Bitmap? {
        cachedThumb(x)?.let { return it }
        if (brokenThumbs.get(x) == true) return null
        val f = synchronized(this) {
            if (byId[x.id] !== x) return null
            fileOf(x) ?: return null
        }
        val b = runCatching {
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(f.path, o)
            var s = 1
            while (o.outWidth / s > 900 || o.outHeight / s > 900) s *= 2
            BitmapFactory.decodeFile(f.path, BitmapFactory.Options().apply { inSampleSize = s })
        }.getOrNull()
        synchronized(this) {
            // An eviction, delete or clear may have raced the decode.
            if (byId[x.id] !== x || x.file == null) return null
            if (b == null) brokenThumbs.put(x, true) else thumbs.put(x, b)
        }
        return b
    }

    fun uriOf(x: Item): Uri? = fileOf(x)?.takeIf { it.exists() }?.let { runCatching { FileProvider.getUriForFile(core.ctx, "${core.ctx.packageName}.files", it) }.getOrNull() }

    fun open(x: Item) {
        val u = uriOf(x) ?: return
        runCatching {
            core.ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_VIEW).setDataAndType(u, x.file!!.mime.ifEmpty { "*/*" })
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), x.file!!.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    fun share(x: Item) {
        val i = Intent(Intent.ACTION_SEND)
        val u = if (x.file != null) uriOf(x) else null
        if (u != null) i.setType(x.file!!.mime.ifEmpty { "*/*" }).putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        else i.setType("text/plain").putExtra(Intent.EXTRA_TEXT, x.text)
        runCatching { core.ctx.startActivity(Intent.createChooser(i, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    // Saved to Download/TwinDesk.
    fun save(x: Item) {
        val f = fileOf(x) ?: return
        val info = x.file ?: return
        core.bg.execute {
            val ok = runCatching {
                val cr = core.ctx.contentResolver
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, info.name)
                    put(MediaStore.Downloads.MIME_TYPE, info.mime.ifEmpty { Files.mimeOf(info.name) })
                    put(MediaStore.Downloads.RELATIVE_PATH, "Download/TwinDesk/")
                }
                values.put(MediaStore.Downloads.IS_PENDING, 1)
                val uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: error("no space")
                try {
                    cr.openOutputStream(uri)!!.use { out -> f.inputStream().use { it.copyTo(out) } }
                    cr.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
                } catch (error: Exception) {
                    runCatching { cr.delete(uri, null, null) }
                    throw error
                }
            }.isSuccess
            note(if (ok) tr("Saved to Download/TwinDesk") else tr("Couldn’t save {name}", "name" to info.name))
        }
    }
}
