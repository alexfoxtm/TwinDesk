// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Messages on the computer (Hub.kt): the phone's conversations (SMS and MMS) read from Android's
// message store, new ones as they come (sms.new), and texts sent from the computer through this
// phone (sms.send), pictures and group texts as MMS (MmsPdu.kt). Made only while Messages is on:
// the store's observer and the "sent" receiver are registered then and gone with it. Needs
// TwinDesk with notifications (the SMS permissions).
package com.twindesk.android

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.core.content.ContextCompat
import android.database.ContentObserver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.ContactsContract
import android.telephony.SmsManager
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

// route: the authenticated route whose hub.policy turned Messages on. Observer output and carrier
// send results go only to it (a replacement link gets none of this instance's provider output).
class Messages(
    private val hub: Hub,
    private val core: Core,
    internal val route: Link.TrustedRoute? = null,
    private val smsRole: () -> Boolean = { smsRoleHeld(core.ctx) },
) {
    private val ctx = core.ctx
    private val cr = ctx.contentResolver
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var observer: ContentObserver? = null
    private var receiver: BroadcastReceiver? = null
    // The newest message time (ms) already told about, and which rows at exactly that time were.
    private val told = CarrierWatermark()
    private var checking = false
    private var req = 0
    private val names = HashMap<String, String>() // address -> contact name ("" when none)
    private val photos = HashMap<String, String>() // address -> the contact's photo, a small JPEG data: URL ("" when none)
    private class ChatMatchRequest(val ref: String, val plan: SensitiveNotif.Plan, val candidates: List<MessageChat.Candidate>) {
        var sent: List<String>? = null // only touched on Hub's query thread
    }
    @Volatile private var chatMatchRequest: ChatMatchRequest? = null
    // A dispatched send's ref -> the route that asked for it (its sms.sent goes only there).
    private val sendRoutes = java.util.concurrent.ConcurrentHashMap<String, Link.TrustedRoute>()

    fun start() {
        if (observer != null || !hub.granted(Manifest.permission.READ_SMS)) return
        val o = object : ContentObserver(main) {
            override fun onChange(selfChange: Boolean) {
                // A burst of changes (a message arriving touches several tables): one look, a moment later.
                if (checking) return
                checking = true
                main.postDelayed({ checking = false; hub.run { check() } }, 600)
            }
        }
        observer = o
        hub.run {
            told.reset(maxOf(latest("content://sms", 1), latest("content://mms", 1000)).takeIf { it > 0 } ?: System.currentTimeMillis())
            // Rows already in the store at that very time were never news: remember them, unsent.
            while (carrierSince(told.at).count { told.admit(it.optString("id"), it.optLong("at")) } > 0) Unit
        }
        cr.registerContentObserver(Uri.parse("content://mms-sms/"), true, o)
        val r = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                if (i.action == MMS_SENT) {
                    i.getStringExtra("file")?.let { f -> runCatching { java.io.File(mmsDir(), f).delete() } }
                    val route = i.getStringExtra("ref")?.let { sendRoutes.remove(it) }
                    val error = when (resultCode) {
                        Activity.RESULT_OK -> null
                        SmsManager.MMS_ERROR_NO_DATA_NETWORK -> "Mobile data is off"
                        SmsManager.MMS_ERROR_INVALID_APN, SmsManager.MMS_ERROR_CONFIGURATION_ERROR -> "The phone isn't set up for MMS"
                        SmsManager.MMS_ERROR_HTTP_FAILURE -> "Rejected by the carrier"
                        SmsManager.MMS_ERROR_UNABLE_CONNECT_MMS, SmsManager.MMS_ERROR_IO_ERROR, SmsManager.MMS_ERROR_RETRY -> "Couldn't reach the carrier"
                        else -> "Not sent"
                    }
                    core.link.sendFor(route, msg(Proto.T.SMS_SENT, "ref" to i.getStringExtra("ref"), "ok" to (error == null), "error" to error))
                    return
                }
                if (!i.getBooleanExtra("last", false) && resultCode == Activity.RESULT_OK) return
                val ref = i.getStringExtra("ref")
                val route = ref?.let { if (i.getBooleanExtra("last", false)) sendRoutes.remove(it) else sendRoutes[it] }
                val error = when (resultCode) {
                    Activity.RESULT_OK -> null
                    SmsManager.RESULT_ERROR_NO_SERVICE -> "No service"
                    SmsManager.RESULT_ERROR_RADIO_OFF -> "Airplane mode is on"
                    else -> "Not sent"
                }
                core.link.sendFor(route, msg(Proto.T.SMS_SENT, "ref" to ref, "ok" to (error == null), "error" to error))
            }
        }
        receiver = r
        ContextCompat.registerReceiver(ctx, r, IntentFilter(SENT).apply { addAction(MMS_SENT) }, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    fun stop() {
        observer?.let { runCatching { cr.unregisterContentObserver(it) } }
        receiver?.let { runCatching { ctx.unregisterReceiver(it) } }
        observer = null
        chatMatchRequest = null
        sendRoutes.clear()
        receiver = null
        main.removeCallbacksAndMessages(null)
        synchronized(names) { names.clear() }
    }

    private fun latest(uri: String, scale: Long): Long = runCatching {
        cr.query(Uri.parse(uri), arrayOf("date"), null, null, "date DESC")?.use { c -> if (c.moveToFirst()) c.getLong(0) * scale else 0L } ?: 0L
    }.getOrDefault(0L)

    // Something changed in the store: messages newer than the last one told about go to the computer.
    // Distinct rows sharing the newest time each go once (an SMS and an MMS, or a burst within a ms).
    private fun check() {
        if (observer == null) return
        // Reconcile even when the written row precedes the sms.new watermark.
        runCatching { refreshChatMatches() }
        for (m in carrierSince(told.at).sortedBy { it.optLong("at") }) {
            if (!told.admit(m.optString("id"), m.optLong("at"))) continue
            core.link.sendFor(route, msg(Proto.T.SMS_NEW, "thread" to m.remove("thread"), "msg" to m))
        }
    }

    // Rows at or after a time (ms), oldest first: SMS by the ms, MMS by the second.
    private fun carrierSince(at: Long): List<JSONObject> {
        val found = ArrayList<JSONObject>()
        cr.query(Uri.parse("content://sms"), SMS_COLS, "date >= ? AND type != 3", arrayOf(at.toString()), "date ASC")?.use { c ->
            while (c.moveToNext() && found.size < 20) {
                if (told.told("s" + c.getLong(0), c.getLong(3))) continue
                found.add(smsRow(c).build())
            }
        }
        cr.query(Uri.parse("content://mms"), MMS_COLS, "date >= ? AND msg_box != 3", arrayOf((at / 1000).toString()), "date ASC")?.use { c ->
            while (c.moveToNext() && found.size < 40) {
                if (told.told("m" + c.getLong(0), c.getLong(1) * 1000)) continue
                found.add(mmsRow(c).build())
            }
        }
        return found
    }

    fun matchChat(m: JSONObject, route: Link.TrustedRoute?) {
        if (observer == null || !hub.granted(Manifest.permission.READ_SMS)) return
        val plan = core.notifs.messageMatchPlan(route) ?: return
        val ref = m.str("ref", 24)
        val items = m.optJSONArray("items") ?: return
        if (ref.isEmpty()) return
        val candidates = (0 until minOf(items.length(), 120)).mapNotNull { i ->
            val item = items.optJSONObject(i) ?: return@mapNotNull null
            val id = item.optString("id")
            val match = item.optString("match")
            val at = item.optLong("at")
            if (at > 0 && DIGEST.matches(id) && DIGEST.matches(match)) MessageChat.Candidate(id, at, match) else null
        }.distinctBy { it.id }
        val request = ChatMatchRequest(ref, plan, candidates)
        chatMatchRequest = request
        hub.run { if (chatMatchRequest === request) runCatching { refreshChatMatches() } }
    }

    private fun refreshChatMatches() {
        val request = chatMatchRequest ?: return
        fun current() = observer != null && request === chatMatchRequest && core.notifs.messageMatchAllowed(request.plan)
        if (!current()) return
        val rows = ArrayList<MessageChat.Row>()
        val candidates = request.candidates
        if (candidates.isNotEmpty()) {
            val country = MessageChat.simCountry(ctx)
            fun addRow(at: Long, address: String?, out: Boolean, text: String, mms: Boolean) {
                val raw = MessageChat.fingerprint(address, out, text) ?: return
                val normalized = MessageChat.fingerprint(MessageChat.e164(address, country), out, text)
                // Existing notification projections may still have their original address digest.
                rows.add(MessageChat.Row(at, raw, mms, normalized))
            }
            fun queryDates(uri: String, cols: Array<String>, dates: List<Long>, where: String, row: (android.database.Cursor) -> Unit) {
                val holes = dates.joinToString(",") { "?" }
                cr.query(Uri.parse(uri), cols, "date IN ($holes) AND $where", dates.map(Long::toString).toTypedArray(), null)
                    ?.use { c -> while (c.moveToNext()) { if (!current()) return; row(c) } }
            }
            queryDates("content://sms", SMS_COLS, candidates.map { it.at }.distinct(), "type IN (1, 2)") { c ->
                addRow(c.getLong(3), c.getString(1), c.getInt(4) == 2, c.getString(2).orEmpty(), mms = false)
            }
            val peers = HashMap<Long, String?>()
            queryDates("content://mms", MMS_COLS, candidates.map { it.at / 1000 }.distinct(), "msg_box IN (1, 2) AND m_type IN (128, 132)") { c ->
                val out = c.getInt(2) == 2
                val detail = mmsDetail(c.getLong(0), !out)
                if (!detail.attachment) {
                    val peer = threadPeer(c.getLong(3), peers)
                    val address = if (out) detail.recipients.singleOrNull()
                        ?.takeIf { MessageChat.sameDestination(it, peer, country) }
                    else if (MessageChat.incomingMmsParticipants(detail.from, detail.recipients, country).size == 1)
                        MessageChat.incomingMmsAddress(detail.from, peer, country)
                    else null
                    addRow(c.getLong(1) * 1000, address, out, detail.text, mms = true)
                }
            }
        }
        val ids = MessageChat.matches(candidates, rows)
        if (current() && request.sent != ids && core.link.sendFor(request.plan.recipient.marker, msg("chat.match", "ref" to request.ref, "ids" to jsonArray(ids)))) {
            request.sent = ids
        }
    }

    // Conversations, newest first: {id, addrs, name, snippet, at, unread}.
    fun threads(n: Int, country: String? = null): JSONArray {
        val want = n.coerceIn(1, 300)
        val out = runCatching { conversations(want, country != null) }.getOrNull() ?: scan(want, country.orEmpty())
        if (country != null) out.forEach { row ->
            val addrs = row.getJSONArray("addrs")
            if (!row.optBoolean("group") && addrs.length() == 1) {
                MessageChat.e164(addrs.optString(0), country)?.let { row.put("e164", it) }
            }
        }
        return jsonArray(out)
    }

    // Android's conversation list (most phones).
    private fun conversations(n: Int, includeIdentity: Boolean): List<JSONObject>? {
        val addrs = HashMap<String, String>()
        cr.query(Uri.parse("content://mms-sms/canonical-addresses"), arrayOf("_id", "address"), null, null, null)?.use { c ->
            while (c.moveToNext()) addrs[c.getString(0)] = c.getString(1) ?: ""
        }
        val out = ArrayList<JSONObject>()
        cr.query(Uri.parse("content://mms-sms/conversations?simple=true"), arrayOf("_id", "date", "recipient_ids", "snippet", "read"), null, null, "date DESC")?.use { c ->
            while (c.moveToNext() && out.size < n) {
                val recipients = (c.getString(2) ?: "").split(' ').filter(String::isNotEmpty)
                val list = recipients.mapNotNull { addrs[it]?.takeIf { a -> a.isNotBlank() } }
                if (list.isEmpty()) continue
                out.add(thread(c.getLong(0), list, c.getString(3) ?: "", c.getLong(1), c.getInt(4) == 0)
                    .apply {
                        if (includeIdentity && recipients.size > 1) put("group", true)
                        // A member without an address: the computer must not send to the rest alone.
                        if (list.size < recipients.size) put("group", true).put("unresolved", true)
                    })
            }
        } ?: return null
        return out
    }

    // Where that list isn't offered (some Samsung phones): the newest message of each thread.
    private fun scan(n: Int, country: String): List<JSONObject> {
        // The provider can return hundreds of older MMS threads. Resolve their parts,
        // participants and contact photos only for the newest threads we will send.
        class Preview(val at: Long, var unread: Boolean, val build: (Boolean) -> JSONObject)
        val seen = LinkedHashMap<Long, Preview>()
        cr.query(Uri.parse("content://sms"), arrayOf("thread_id", "address", "body", "date", "read"), "type != 3", null, "date DESC")?.use { c ->
            var rows = 0
            while (c.moveToNext() && seen.size < n && rows++ < 5000) {
                val id = c.getLong(0)
                if (id in seen) { if (c.getInt(4) == 0) seen[id]?.unread = true; continue }
                val addr = c.getString(1).orEmpty()
                val snippet = c.getString(2).orEmpty().take(160)
                val at = c.getLong(3)
                seen[id] = Preview(at, c.getInt(4) == 0) { unread -> thread(id, listOf(addr), snippet, at, unread) }
            }
        }
        cr.query(Uri.parse("content://mms"), arrayOf("thread_id", "_id", "date", "read", "msg_box"), "msg_box != 3", null, "date DESC")?.use { c ->
            var rows = 0
            while (c.moveToNext() && rows++ < 500) {
                val id = c.getLong(0)
                val at = c.getLong(2) * 1000
                val t = seen[id]
                if (t != null && t.at >= at) continue
                val mid = c.getLong(1)
                val incoming = c.getInt(4) == 1
                seen[id] = Preview(at, c.getInt(3) == 0) { unread ->
                    mmsThread(id, mmsDetail(mid, incoming), incoming, country, at, unread)
                }
            }
        }
        return seen.values.sortedByDescending { it.at }.take(n).map { it.build(it.unread) }
    }

    private fun mmsThread(id: Long, m: Mms, incoming: Boolean, country: String, at: Long, unread: Boolean): JSONObject {
        // Inbound TO is normally this handset. Only FROM can establish the sender. This app
        // has no trustworthy line identity for the handset (no phone-number permission), so
        // an inbound group's members are withheld and it is marked unresolved: the computer
        // refuses it rather than send to a subset that may still include this handset.
        val members = m.recipients.size + m.unnamed
        val addrs = if (!incoming) m.recipients
            else if (m.unnamed > 0 && members > 1) emptyList()
            else MessageChat.incomingMmsParticipants(m.from, m.recipients, country)
        return thread(id, addrs, m.text.ifEmpty { if (m.images > 0) "Picture" else "" }, at, unread)
            .apply {
                if (incoming && members > 1) {
                    put("group", true)
                    if (addrs.size < 2) put("unresolved", true)
                }
            }
    }

    private fun thread(id: Long, addrs: List<String>, snippet: String, at: Long, unread: Boolean) = JSONObject()
        .put("id", id.toString()).put("addrs", jsonArray(addrs)).put("name", addrs.map { name(it).ifEmpty { it } }.joinToString(", "))
        .put("snippet", snippet.take(160)).put("at", at).put("unread", unread)
        .apply { if (addrs.size == 1) photo(addrs[0]).takeIf { it.isNotEmpty() }?.let { put("photo", it) } } // the computer shows it in the list

    // A contact's photo for the conversation list: 64 px, kept for next time.
    private fun photo(addr: String): String {
        if (addr.isEmpty() || !hub.granted(Manifest.permission.READ_CONTACTS)) return ""
        synchronized(photos) { photos[addr]?.let { return it } }
        val p = runCatching {
            val uri = cr.query(Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(addr)), arrayOf(ContactsContract.PhoneLookup.PHOTO_THUMBNAIL_URI), null, null, null)
                ?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: return@runCatching ""
            val b = Bitmaps.decode(cr, Uri.parse(uri), Bitmaps.ICON) ?: return@runCatching ""
            val small = android.graphics.Bitmap.createScaledBitmap(b, 64, 64, true)
            val out = java.io.ByteArrayOutputStream()
            small.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, out)
            "data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
        }.getOrDefault("")
        synchronized(photos) { if (photos.size > 500) photos.clear(); photos[addr] = p }
        return p
    }

    // One conversation's messages, newest first, older than `before`: {id, before, items, more}.
    fun thread(m: JSONObject): JSONObject {
        val id = m.str("id", 20).toLongOrNull() ?: return msg(Proto.T.SMS_THREAD, "id" to m.str("id", 20), "items" to JSONArray(), "more" to false)
        val before = m.optLong("before", 0L).let { if (it <= 0) Long.MAX_VALUE else it }
        val n = m.optInt("n", 50).coerceIn(1, 200)
        // Snapshot the rows in one pass. Only the page we send needs contact lookups,
        // MMS parts and addresses. The extra row from either store only establishes "more".
        val rows = ArrayList<MessageRow>()
        cr.query(Uri.parse("content://sms"), SMS_COLS, "thread_id = ? AND date < ? AND type != 3", arrayOf(id.toString(), before.toString()), "date DESC")?.use { c ->
            while (rows.size <= n && c.moveToNext()) rows.add(smsRow(c))
        }
        // MMS times are whole seconds: the last one that starts before `before`, its own second included.
        cr.query(Uri.parse("content://mms"), MMS_COLS, "thread_id = ? AND date <= ? AND msg_box != 3", arrayOf(id.toString(), ((before - 1) / 1000).toString()), "date DESC")?.use { c ->
            var count = 0
            while (count++ <= n && c.moveToNext()) {
                val row = mmsRow(c)
                if (row.at < before) rows.add(row)
            }
        }
        rows.sortByDescending { it.at } // stable: SMS precedes MMS on a tie
        val items = JSONArray()
        for (row in rows.take(n)) items.put(row.build().apply { remove("thread") })
        return msg(Proto.T.SMS_THREAD, "id" to id.toString(), "before" to m.optLong("before", 0L), "items" to items, "more" to (rows.size > n))
    }

    private class MessageRow(val at: Long, val build: () -> JSONObject)

    private fun smsRow(c: android.database.Cursor): MessageRow {
        val id = c.getLong(0)
        val addr = c.getString(1).orEmpty()
        val body = c.getString(2).orEmpty().take(5000)
        val at = c.getLong(3)
        val type = c.getInt(4)
        val thread = c.getLong(5)
        return MessageRow(at) {
            JSONObject().put("id", "s$id").put("thread", thread.toString()).put("body", body)
                .put("at", at).put("out", type != 1).put("from", if (type == 1) addr else "").put("fromName", if (type == 1) name(addr) else "")
                .put("status", when (type) { 4, 6 -> "sending"; 5 -> "failed"; else -> "" })
        }
    }

    private fun mmsRow(c: android.database.Cursor): MessageRow {
        val id = c.getLong(0)
        val at = c.getLong(1) * 1000
        val box = c.getInt(2)
        val thread = c.getLong(3)
        return MessageRow(at) {
            val d = mmsDetail(id, box == 1)
            val parts = JSONArray()
            d.parts.forEach { (pid, type) -> parts.put(JSONObject().put("id", "p$pid").put("type", type)) }
            JSONObject().put("id", "m$id").put("thread", thread.toString()).put("body", d.text.take(5000)).put("at", at)
                .put("out", box != 1).put("from", d.from).put("fromName", if (d.from.isNotEmpty()) name(d.from) else "")
                .put("status", when (box) { 4 -> "sending"; 5 -> "failed"; else -> "" }).put("parts", parts).put("attachments", d.attachments)
                .apply { if (d.attachment && d.parts.isEmpty()) put("attachment", true) } // video, audio, a contact card…
        }
    }

    private class Mms(val text: String, val parts: List<Pair<Long, String>>, val from: String, val recipients: List<String>, val attachment: Boolean, val unnamed: Int, val attachments: JSONArray) {
        val images get() = parts.size
    }

    // What the phone's own conversation store proves about one thread. A client-supplied member
    // list is not proof: Group refuses a subset, Unavailable means this store cannot be queried.
    internal sealed class RecipientProof {
        class One(val address: String) : RecipientProof()
        object Group : RecipientProof()
        object Unavailable : RecipientProof()
    }

    internal fun recipientProof(threadId: Long): RecipientProof {
        if (threadId <= 0) return RecipientProof.Group
        val ids = try {
            val cursor = cr.query(Uri.parse("content://mms-sms/conversations?simple=true"), arrayOf("recipient_ids"), "_id = ?", arrayOf(threadId.toString()), null)
                ?: return RecipientProof.Unavailable
            cursor.use { c -> if (c.moveToFirst()) c.getString(0).orEmpty() else "" }
        } catch (_: Exception) {
            return RecipientProof.Unavailable
        }
        val parts = ids.split(' ').filter { it.isNotBlank() }
        if (parts.size != 1) return RecipientProof.Group
        val raw = try {
            val cursor = cr.query(Uri.parse("content://mms-sms/canonical-addresses"), arrayOf("address"), "_id = ?", arrayOf(parts[0]), null)
                ?: return RecipientProof.Unavailable
            cursor.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        } catch (_: Exception) {
            return RecipientProof.Unavailable
        }
        val usable = smsAddress(raw.orEmpty())
        return if (usable.isEmpty()) RecipientProof.Group else RecipientProof.One(usable)
    }

    // The one canonical address on a 1:1 thread, or null if the thread is a group or unknown.
    private fun threadPeer(threadId: Long, cache: MutableMap<Long, String?>): String? {
        if (threadId in cache) return cache[threadId]
        val address = runCatching {
            var ids = ""
            cr.query(Uri.parse("content://mms-sms/conversations?simple=true"), arrayOf("recipient_ids"), "_id = ?", arrayOf(threadId.toString()), null)?.use { c ->
                if (c.moveToFirst()) ids = c.getString(0) ?: ""
            }
            val parts = ids.split(' ').filter { it.isNotBlank() }
            if (parts.size != 1) return@runCatching null
            var found: String? = null
            cr.query(Uri.parse("content://mms-sms/canonical-addresses"), arrayOf("address"), "_id = ?", arrayOf(parts[0]), null)?.use { c ->
                if (c.moveToFirst()) found = c.getString(0)?.takeIf { it.isNotBlank() }
            }
            found
        }.getOrNull()
        cache[threadId] = address
        return address
    }

    // An MMS's text, pictures and who sent it (incoming) or the people in it.
    private fun mmsDetail(id: Long, incoming: Boolean): Mms {
        val text = StringBuilder()
        val parts = ArrayList<Pair<Long, String>>()
        var attachment = false
        val attachments = JSONArray()
        val uri = Uri.parse("content://mms/part")
        val args = arrayOf(id.toString())
        val baseColumns = arrayOf("_id", "ct", "text")
        val cursor = try {
            cr.query(uri, baseColumns + arrayOf("name", "fn"), "mid = ?", args, null)
        } catch (_: IllegalArgumentException) {
            cr.query(uri, baseColumns, "mid = ?", args, null)
        } catch (_: android.database.sqlite.SQLiteException) {
            cr.query(uri, baseColumns, "mid = ?", args, null)
        }
        cursor?.use { c ->
            val nameColumn = c.getColumnIndex("name")
            val filenameColumn = c.getColumnIndex("fn")
            while (c.moveToNext()) {
                val ct = c.getString(1) ?: ""
                when {
                    ct == "text/plain" -> c.getString(2)?.let { if (text.isNotEmpty()) text.append('\n'); text.append(it) }
                    ct.startsWith("image/") -> { parts.add(c.getLong(0) to ct); attachment = true }
                    ct != "application/smil" -> {
                        attachment = true
                        val filename = filenameColumn.takeIf { it >= 0 }?.let(c::getString)?.takeIf { it.isNotBlank() }
                            ?: nameColumn.takeIf { it >= 0 }?.let(c::getString).orEmpty()
                        attachments.put(JSONObject().put("part", "p${c.getLong(0)}")
                            .put("name", filename.take(200))
                            .put("mime", ct.take(100)).put("save", false))
                    }
                }
            }
        }
        val senders = linkedSetOf<String>()
        val recipients = linkedSetOf<String>()
        var unnamed = 0
        cr.query(Uri.parse("content://mms/$id/addr"), arrayOf("address", "type"), null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val a = c.getString(0)
                if (a.isNullOrBlank() || a == "insert-address-token") {
                    if (c.getInt(1) != 137) unnamed++ // a recipient the store could not name is still a member
                    continue
                }
                if (c.getInt(1) == 137) senders.add(a) else recipients.add(a) // 137: from; 151: to
            }
        }
        val from = if (incoming) senders.singleOrNull().orEmpty() else ""
        return Mms(text.toString(), parts, from, recipients.toList(), attachment, unnamed, attachments)
    }

    // An MMS picture, at most 1024 px, as a data: URL.
    fun part(id: String): String? {
        val pid = id.removePrefix("p").toLongOrNull() ?: return null
        val uri = Uri.parse("content://mms/part/$pid")
        return runCatching {
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            cr.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it, null, o) }
            var sample = 1
            while (maxOf(o.outWidth, o.outHeight) / sample > 1024) sample *= 2
            val b = cr.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }!!
            val out = ByteArrayOutputStream()
            b.compress(Bitmap.CompressFormat.JPEG, 82, out)
            "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        }.getOrNull()
    }

    private fun address(v: String) = v.filter { it.isDigit() || it in "+*#" }.ifEmpty { v.trim() }

    // A SIM picked on the computer (sims()), else the phone's default for texts.
    private fun manager(m: JSONObject): SmsManager {
        val sub = m.optInt("sim", -1).takeIf { id -> id >= 0 && sims().let { l -> (0 until l.length()).any { l.getJSONObject(it).optInt("id") == id } } }
        @Suppress("DEPRECATION")
        return when {
            sub != null && Build.VERSION.SDK_INT >= 31 -> ctx.getSystemService(SmsManager::class.java).createForSubscriptionId(sub)
            sub != null -> SmsManager.getSmsManagerForSubscriptionId(sub)
            Build.VERSION.SDK_INT >= 31 -> ctx.getSystemService(SmsManager::class.java)
            else -> SmsManager.getDefault()
        }
    }

    // A text from the computer, sent by this phone (Android adds it to the conversation). With a
    // picture, or to a group (addrs: everyone in it), an MMS instead (sendMms).
    // Bound to the route that asked: a retired link cannot send, and it is checked again at dispatch.
    fun send(m: JSONObject, route: Link.TrustedRoute?) {
        val ref = m.str("ref", 60)
        val to = address(m.str("to", 60))
        val body = m.str("body", 5000)
        val fail = { why: String -> core.link.sendFor(route, msg(Proto.T.SMS_SENT, "ref" to ref, "ok" to false, "error" to why)); Unit }
        if (!dispatchable(route)) return
        if (!hub.granted(Manifest.permission.SEND_SMS)) return fail("Allow sending messages on the phone")
        // Everyone or nobody: an oversized group, or a member without an address, is never cut down.
        val group = groupOf(m.optJSONArray("addrs")) ?: return fail(GROUP_REFUSED)
        val image = m.str("image", 6_000_000)
        if (image.isNotEmpty() || group.size > 1) return hub.run { runCatching { sendMms(m, ref, group.ifEmpty { listOf(to) }.filter { it.isNotEmpty() }, body, image, route) }.onFailure { fail(it.message ?: "Not sent") } }
        if (to.isEmpty() || body.isBlank()) return fail("Nothing to send")
        runCatching {
            val sm = manager(m)
            val parts = sm.divideMessage(body)
            val sent = ArrayList(parts.indices.map { i ->
                PendingIntent.getBroadcast(
                    ctx, 7000 + (req++ % 1000), Intent(SENT).setPackage(ctx.packageName).putExtra("ref", ref).putExtra("last", i == parts.size - 1),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT,
                )
            })
            if (!dispatchable(route)) return
            sendRoutes[ref] = route!!
            sm.sendMultipartTextMessage(to, null, parts, sent, null)
        }.onFailure { fail(it.message ?: "Not sent") }
    }

    private fun mmsDir() = java.io.File(ctx.cacheDir, "mms").apply { mkdirs() }

    // This instance, still the one Messages' policy in force started, on the route that asked.
    private fun dispatchable(route: Link.TrustedRoute?) = hub.messagesCurrent(this) && core.link.accepts(route)

    private fun groupOf(a: JSONArray?): List<String>? = groupAddresses(a?.let { arr -> (0 until arr.length()).map { arr.optString(it) } }.orEmpty(), ::address)

    // One MMS to everyone in `to`: the text and the picture (a data: URL), the picture shrunk to fit
    // the carrier's limit. Android's result comes to the receiver (MMS_SENT).
    private fun sendMms(m: JSONObject, ref: String, to: List<String>, body: String, image: String, route: Link.TrustedRoute?) {
        val fail = { why: String -> core.link.sendFor(route, msg(Proto.T.SMS_SENT, "ref" to ref, "ok" to false, "error" to why)); Unit }
        if (!dispatchable(route)) return
        if (to.isEmpty() || (body.isBlank() && image.isEmpty())) return fail("Nothing to send")
        val sm = manager(m)
        val text = body.trim()
        var pic: ByteArray? = null
        if (image.isNotEmpty()) {
            val raw = runCatching { Base64.decode(image.substringAfter("base64,", ""), Base64.DEFAULT) }.getOrNull()
            if (raw == null || raw.isEmpty()) return fail("That picture can't be read")
            val budget = (MmsPdu.limit(sm) * 0.9).toInt() - text.toByteArray().size - 2048
            pic = MmsPdu.fit(raw, budget) ?: return fail("That picture is too big for MMS")
        }
        val dir = mmsDir()
        dir.listFiles()?.forEach { if (System.currentTimeMillis() - it.lastModified() > 3_600_000) it.delete() } // left from earlier sends
        val name = "send-" + System.currentTimeMillis() + "-" + (req % 1000) + ".pdu"
        val file = java.io.File(dir, name)
        file.writeBytes(MmsPdu.sendReq(to, text, pic, "T" + java.lang.Long.toHexString(System.nanoTime())))
        val uri = androidx.core.content.FileProvider.getUriForFile(ctx, ctx.packageName + ".files", file)
        val sent = PendingIntent.getBroadcast(
            ctx, 8000 + (req++ % 1000), Intent(MMS_SENT).setPackage(ctx.packageName).putExtra("ref", ref).putExtra("file", name),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT,
        )
        // Checked at the carrier call itself: a queued group MMS whose Messages was switched off since
        // (even on the same socket) never reaches the carrier.
        if (!dispatchable(route)) { file.delete(); return }
        sendRoutes[ref] = route!!
        sm.sendMultimediaMessage(ctx, uri, null, null, sent)
    }

    // A read-state change from the computer: archive a conversation, mark a text read or unread,
    // or mark everything read. Android lets only the default texting app write the SMS provider,
    // so nothing is written (and the reply says so) unless this app already holds that role.
    // TwinDesk never asks for the role here.
    fun readState(m: JSONObject, route: Link.TrustedRoute?) {
        val ref = m.str("ref", 60)
        val asked = m.str("op", 20)
        val op = ReadStateOp.of(asked)
        val thread = m.str("thread", 20).toLongOrNull()
        val id = m.str("id", 40)
        fun reply(ok: Boolean, error: String?) {
            val out = msg(Proto.T.SMS_READ_STATE_DONE, "ref" to ref, "op" to (op?.wire ?: asked),
                "thread" to m.str("thread", 20), "id" to id, "ok" to ok)
            if (error != null) out.put("error", error)
            core.link.sendFor(route, out)
        }
        if (!dispatchable(route)) return
        if (!hub.granted(Manifest.permission.READ_SMS)) return reply(false, "Allow reading messages on the phone")
        val held = smsRole()
        val writes = readStateWrites(held, op, thread, id)
        if (writes.isEmpty()) return reply(false, if (held) "Nothing to change" else ROLE_REQUIRED)
        for (w in writes) {
            val changed = runCatching { cr.update(Uri.parse(w.uri), w.values, w.selection, w.args) }
            if (changed.isFailure) return reply(false, changed.exceptionOrNull()?.message ?: "Not changed")
        }
        reply(true, null)
    }

    // The SIMs a text can go out on, when there's more than one: [{id (subscription), label}].
    @android.annotation.SuppressLint("MissingPermission")
    fun sims(): JSONArray {
        val out = JSONArray()
        if (!hub.granted(Manifest.permission.READ_PHONE_STATE)) return out
        val all = runCatching { ctx.getSystemService(android.telephony.SubscriptionManager::class.java).activeSubscriptionInfoList }.getOrNull().orEmpty()
        if (all.size < 2) return out
        all.forEach { s ->
            val label = listOf(s.displayName?.toString().orEmpty(), "SIM ${s.simSlotIndex + 1}").first { it.isNotBlank() }
            out.put(JSONObject().put("id", s.subscriptionId).put("label", label.take(40)))
        }
        return out
    }

    // An address's contact name ("" when none), remembered while Messages is on.
    private fun name(addr: String): String {
        if (addr.isEmpty() || !hub.granted(Manifest.permission.READ_CONTACTS)) return ""
        synchronized(names) { names[addr]?.let { return it } }
        val n = runCatching {
            cr.query(Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(addr)), arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)
                ?.use { c -> if (c.moveToFirst()) c.getString(0) ?: "" else "" } ?: ""
        }.getOrDefault("")
        synchronized(names) { if (names.size > 2000) names.clear(); names[addr] = n }
        return n
    }

    internal enum class ReadStateOp(val wire: String) {
        ARCHIVE("archive"), READ("read"), UNREAD("unread"), ALL_READ("allRead");
        companion object { fun of(value: String) = entries.firstOrNull { it.wire == value } }
    }

    internal class ProviderWrite(val uri: String, val values: ContentValues, val selection: String? = null, val args: Array<String>? = null)

    companion object {
        internal const val MAX_GROUP = 20
        internal const val GROUP_REFUSED = "Answer group conversations on the phone."
        internal const val ROLE_REQUIRED = "Only the phone's texting app can change read state"

        // The default texting app is the one Android grants SMS-provider writes to.
        internal fun smsRoleHeld(ctx: Context): Boolean = runCatching {
            android.provider.Telephony.Sms.getDefaultSmsPackage(ctx) == ctx.packageName
        }.getOrDefault(false)

        // The provider writes one action needs, in order. No role (or an action that cannot be
        // aimed at a row) means no write at all: the caller never falls back to a narrower update.
        internal fun readStateWrites(roleHeld: Boolean, op: ReadStateOp?, threadId: Long?, messageId: String?): List<ProviderWrite> {
            if (!roleHeld || op == null) return emptyList()
            return when (op) {
                ReadStateOp.ARCHIVE -> threadId?.takeIf { it > 0 }?.let {
                    listOf(ProviderWrite("content://mms-sms/conversations/$it", ContentValues().apply { put("archived", 1) }))
                }.orEmpty()
                ReadStateOp.READ, ReadStateOp.UNREAD -> messageWrite(messageId, op == ReadStateOp.READ)
                // Both stores: a picture message stays unread if only content://sms is written.
                ReadStateOp.ALL_READ -> listOf(
                    ProviderWrite("content://sms", ContentValues().apply { put("read", 1) }, "read = 0", null),
                    ProviderWrite("content://mms", ContentValues().apply { put("read", 1) }, "read = 0", null),
                )
            }
        }

        // One message ("s12" from content://sms, "m12" from content://mms): its read flag only.
        private fun messageWrite(id: String?, read: Boolean): List<ProviderWrite> {
            val value = id?.takeIf { it.length in 2..20 } ?: return emptyList()
            val uri = when (value[0]) { 's' -> "content://sms"; 'm' -> "content://mms"; else -> return emptyList() }
            val row = value.substring(1).toLongOrNull()?.takeIf { it > 0 } ?: return emptyList()
            return listOf(ProviderWrite(uri, ContentValues().apply { put("read", if (read) 1 else 0) }, "_id = ?", arrayOf(row.toString())))
        }

        internal fun smsAddress(v: String) = v.filter { it.isDigit() || it in "+*#" }

        // A peer may send one proven 1:1 address. A group, an unresolved thread, or a requested
        // number that is not that address is refused. Nothing here returns a subset of members.
        internal fun peerDispatchAddress(
            proof: RecipientProof, requested: String, groupClaim: Boolean, legacyWithoutThread: Boolean = false
        ): String? {
            if (groupClaim || proof is RecipientProof.Group) return null
            val asked = smsAddress(requested)
            return when (proof) {
                is RecipientProof.One -> proof.address.takeIf { asked.isNotEmpty() && asked == it }
                RecipientProof.Unavailable -> asked.takeIf { legacyWithoutThread && it.isNotEmpty() }
                RecipientProof.Group -> null
            }
        }

        internal fun peerGroupBlocked(group: Boolean, unresolved: Boolean, addrCount: Int) =
            group || unresolved || addrCount != 1

        // A group's addresses, all of them, or null: more than MAX_GROUP, or one that resolves to nothing.
        internal fun groupAddresses(raw: List<String>, address: (String) -> String): List<String>? {
            if (raw.size > MAX_GROUP) return null
            val out = raw.map { address(it.take(60)) }
            if (out.any { it.isEmpty() }) return null
            return out.distinct()
        }

        private val DIGEST = Regex("[a-f0-9]{64}")
        private const val SENT = "com.twindesk.android.SMS_SENT"
        private const val MMS_SENT = "com.twindesk.android.MMS_SENT"
        private val SMS_COLS = arrayOf("_id", "address", "body", "date", "type", "thread_id")
        private val MMS_COLS = arrayOf("_id", "date", "msg_box", "thread_id")
    }
}

// What sms.new already told: the newest time, and the rows at exactly that time. A later row goes;
// a distinct row at that same time goes; a row already told never goes again.
internal class CarrierWatermark {
    @Volatile var at = 0L
        private set
    private val ids = HashSet<String>()

    @Synchronized fun reset(time: Long) {
        at = time
        ids.clear()
    }

    // Already told, or older than what was told: never news again.
    @Synchronized fun told(id: String, time: Long) = time < at || (time == at && id in ids)

    @Synchronized fun admit(id: String, time: Long): Boolean {
        if (id.isEmpty() || time < at) return false
        if (time > at) {
            at = time
            ids.clear()
        }
        return ids.add(id)
    }
}
