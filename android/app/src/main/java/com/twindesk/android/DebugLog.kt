// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.SystemClock
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.util.UUID

/** Only writes fixed app events. No logcat, exception text, peer properties or message data. */
class DebugLog(private val core: Core) {
    enum class Event {
        APP_STARTED, SHARING_ENABLED, COMPUTER_CONNECTED, COMPUTER_DISCONNECTED, CONNECTION_LOST,
        SESSION_REPLACED, PAIR_REVOKED,
    }

    private val files = DiagnosticFiles(File(core.ctx.noBackupFilesDir, "diagnostics"))
    private val gate = Any()
    private val consent = DiagnosticConsent(core.store.flag("diagnosticLog", true)) {
        core.store.commitFlag("diagnosticLog", it)
    }
    private var busy = false
    private var windowStart = 0L
    private var requests = 0
    private var nextEvent = 0L
    private var advertised: Pair<Any, String?>? = null
    val enabled: Boolean get() = consent.grant != null
    val failedSetting: Boolean? get() = consent.failedSetting

    init { record(Event.APP_STARTED) }

    fun setEnabled(on: Boolean) {
        synchronized(gate) {
            consent.set(on, ::publishGrant)
            nextEvent = 0L
        }
        if (on && enabled) record(Event.SHARING_ENABLED)
        core.changed()
    }

    fun routeChanged() = synchronized(gate) { publishGrant() }

    // Enqueue each transition on the primary socket in order, independently of phone-info refreshes.
    private fun publishGrant() {
        val route = core.link.currentTrustedRoute() ?: run { advertised = null; return }
        val tenure = core.link.widgetRouteRevision
        val grant = consent.grant.takeIf { current(route) }
        if (advertised == (tenure to grant)) return
        if (grant == null && advertised?.first !== tenure) { advertised = null; return }
        val message = msg(Proto.T.PHONE_DBG_GRANT, "grant" to (grant ?: JSONObject.NULL))
        if (core.link.widgetRouteRevision === tenure && core.link.sendFor(route, message)) advertised = tenure to grant
    }

    fun record(event: Event) {
        val generation = synchronized(gate) {
            val active = consent.grant ?: return
            val now = SystemClock.elapsedRealtime()
            if (now < nextEvent) return
            nextEvent = now + EVENT_INTERVAL_MS
            active
        }
        val at = System.currentTimeMillis()
        core.bg.execute {
            synchronized(gate) {
                if (generation == consent.grant) runCatching { files.append(at, event) }
            }
        }
    }

    fun onRequest(route: Link.TrustedRoute?, m: JSONObject) {
        val req = (m.opt("req") as? String)?.takeIf(REQUEST_ID::matches) ?: return
        val op = m.opt("op") as? String ?: return
        if (op != "files" && op != "read") return
        val (generation, epoch) = synchronized(gate) {
            val active = consent.grant ?: return
            val now = SystemClock.elapsedRealtime()
            val tenure = core.link.widgetRouteRevision
            if (busy || m.opt("grant") != active || advertised != (tenure to active) || !current(route)) return
            if (now >= windowStart + 1_000L) {
                windowStart = now
                requests = 0
            }
            if (requests >= REQUESTS_PER_SECOND) return
            busy = true
            requests++
            active to tenure
        }
        core.bg.execute {
            try {
                if (generation != consent.grant || epoch !== core.link.widgetRouteRevision || !current(route)) return@execute
                val answer = runCatching { answer(op, m) }.getOrElse { JSONObject().put("error", "log unavailable") }
                answer.put("t", Proto.T.PHONE_DBG_RES).put("req", req).put("grant", generation).put("op", op)
                synchronized(core.store) {
                    synchronized(gate) {
                        if (generation == consent.grant && epoch === core.link.widgetRouteRevision && current(route)) {
                            core.link.sendFor(route, answer)
                        }
                    }
                }
            } finally {
                synchronized(gate) { busy = false }
            }
        }
    }

    private fun current(route: Link.TrustedRoute?): Boolean {
        val host = core.link.host ?: return false
        return host.os in COMPUTER_OS && host.token.isNotEmpty() && core.link.acceptsDiagnostic(route) &&
            core.store.hosts().any { it.id == host.id && it.fp == host.fp && it.token == host.token && it.os == host.os }
    }

    private fun answer(op: String, m: JSONObject): JSONObject = when (op) {
        "files" -> JSONObject().put("files", JSONArray().apply {
            for ((name, size) in files.list()) put(JSONObject().put("name", name).put("size", size))
        })
        "read" -> {
            val name = m.opt("name") as? String ?: error("name")
            val from = m.opt("from") as? Int ?: error("from")
            val len = m.opt("len") as? Int ?: error("len")
            val (size, bytes) = files.read(name, from, len)
            JSONObject().put("name", name).put("from", from).put("len", bytes.size)
                .put("size", size).put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
        }
        else -> JSONObject().put("error", "unknown op")
    }

    private companion object {
        val REQUEST_ID = Regex("[A-Za-z0-9_-]{1,64}")
        val COMPUTER_OS = setOf("mac", "linux", "win")
        const val REQUESTS_PER_SECOND = 8
        const val EVENT_INTERVAL_MS = 250L
    }
}

internal class DiagnosticConsent(initiallyEnabled: Boolean, private val persist: (Boolean) -> Boolean) {
    @Volatile var grant: String? = if (initiallyEnabled) newGrant() else null
        private set
    @Volatile var failedSetting: Boolean? = null
        private set

    // The caller serializes changes and sends the grant transitions on the current socket.
    fun set(on: Boolean, changed: () -> Unit) {
        if ((grant != null) == on && failedSetting == null) return
        if (!on) {
            grant = null
            changed()
        }
        val saved = runCatching { persist(on) }.getOrDefault(false)
        failedSetting = if (saved) null else on
        if (saved && on) {
            grant = newGrant()
            changed()
        }
    }

    private fun newGrant() = UUID.randomUUID().toString().replace("-", "")
}

internal class DiagnosticFiles(private val dir: File) {
    @Synchronized fun append(at: Long, event: DebugLog.Event) {
        val line = "$at ${event.name}\n".toByteArray(Charsets.UTF_8)
        dir.mkdirs()
        val active = File(dir, NAMES[0])
        if (active.length() + line.size > MAX_BYTES) {
            val older = File(dir, NAMES[1])
            val oldest = File(dir, NAMES[2])
            if (oldest.exists() && !oldest.delete()) return
            if (older.exists() && !older.renameTo(oldest)) return
            if (!active.renameTo(older)) return
        }
        active.appendBytes(line)
    }

    @Synchronized fun list(): List<Pair<String, Long>> = NAMES.mapNotNull { name ->
        File(dir, name).takeIf { it.isFile && it.length() in 1..MAX_BYTES.toLong() }?.let { name to it.length() }
    }

    @Synchronized fun read(name: String, from: Int, len: Int): Pair<Long, ByteArray> {
        require(name in NAMES && from in 0..MAX_BYTES && len in 1..MAX_BYTES)
        return RandomAccessFile(File(dir, name), "r").use { file ->
            val size = file.length()
            require(size <= MAX_BYTES && from <= size)
            val bytes = ByteArray(minOf(len, size.toInt() - from))
            file.seek(from.toLong())
            file.readFully(bytes)
            size to bytes
        }
    }

    companion object {
        const val MAX_BYTES = 64 * 1024
        private val NAMES = listOf("TwinDesk.log", "TwinDesk.log.1", "TwinDesk.log.2")
    }
}
