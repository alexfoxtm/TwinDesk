// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the phone remembers: its identity, the computers it paired with (hosts) and its settings.
package com.twindesk.android

import android.content.ContentResolver
import android.content.Context
import android.database.ContentObserver
import android.os.Build
import android.provider.Settings
import com.twindesk.android.embedded.EmbeddedNetwork
import com.twindesk.android.embedded.stableNode
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONArray
import org.json.JSONObject

// A paired computer this phone connects to (it hosts the session).
data class Host(
    val id: String,
    var name: String,
    val os: String,
    var address: String,
    var port: Int,
    val fp: String,
    val token: String,
    var lastSeen: Long,
    var tail: List<String> = emptyList(), // its Tailscale addresses (Tailnet.kt)
    var relay: RelayInfo? = null, // its own relay, if it has one (Relay.kt)
    @Volatile var embeddedNode: String? = null,
    val diagnosticOs: String? = null,
    // The pairing's lifetime id: made when a person pairs two devices, kept through a token
    // renewal, and gone with Forget or a new pairing. What is remembered per pairing follows it.
    var pairLifetime: String = "",
) {
    internal fun sameSavedPair(other: Host) =
        id == other.id && fp == other.fp && token == other.token && os == other.os && diagnosticOs == other.diagnosticOs

    internal fun sameLifetime(other: Host) =
        id == other.id && pairLifetime.isNotEmpty() && pairLifetime == other.pairLifetime

    internal fun sameEmbeddedPair(other: Host) = os == "mac" && other.os == "mac" &&
        id == other.id && fp == other.fp && token == other.token && embeddedNode == other.embeddedNode

    internal fun sameWidgetPair(other: Host) =
        os == "mac" && other.os == "mac" && id == other.id && fp == other.fp && token == other.token

    fun json(): JSONObject = JSONObject()
        .put("id", id).put("name", name).put("os", os).put("address", address)
        .put("port", port).put("fp", fp).put("token", token).put("lastSeen", lastSeen)
        .apply { if (tail.isNotEmpty()) put("tail", JSONArray(tail)) }
        .apply { relay?.let { put("relay", it.json()) } }
        .apply { embeddedNode?.let { put("embeddedNode", it) } }
        .apply { diagnosticOs?.let { put("diagnosticOs", it) } }
        .apply { if (pairLifetime.isNotEmpty()) put("pairLifetime", pairLifetime) }

    companion object {
        internal fun diagnosticRole(os: Any?): String? = when (os) {
            "mac", "linux", "win" -> os as String
            else -> null
        }

        fun from(o: JSONObject) = Host(
            o.getString("id"), o.optString("name", "Mac"), o.optString("os", "mac"), o.optString("address"),
            o.optInt("port", Proto.PORT), o.getString("fp"), o.getString("token"), o.optLong("lastSeen"),
            Tailnet.clean(o.optJSONArray("tail")),
            RelayInfo.from(o.optJSONObject("relay")),
            o.optString("embeddedNode").takeIf(stableNode::matches),
            diagnosticRole(o.opt("diagnosticOs")),
            o.optString("pairLifetime"),
        )
    }
}

class Store(private val ctx: Context) {
    private val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // Every feature is off until it's turned on: a switch that was never saved is off (a fresh
    // install has them all off; an update keeps what was saved).

    val deviceId: String = prefs.getString("deviceId", null) ?: Proto.randomHex(16).also {
        prefs.edit().putString("deviceId", it).apply()
    }

    // The phone's own name as people know it (Settings › About › Device name). Some phones (MIUI)
    // leave that as the model number ("M2010J19CG") and keep the real one ("POCO M3") as the
    // Bluetooth name and the marketing name.
    private val resolver by lazy { ctx.applicationContext.contentResolver }
    val deviceName: String
        get() = prefs.getString("deviceName", null)?.takeIf { it.isNotBlank() }
            ?: SystemName.get(resolver)

    // One observer for the application, including short-lived widget stores.
    private object SystemName : ContentObserver(null) {
        private var observed: ContentResolver? = null
        private var cached: String? = null

        @Synchronized override fun onChange(selfChange: Boolean) { cached = null }

        @Synchronized fun get(resolver: ContentResolver): String {
            if (observed === resolver) cached?.let { return it }
            else {
                try {
                    resolver.registerContentObserver(Settings.Global.getUriFor(Settings.Global.DEVICE_NAME), false, this)
                    resolver.registerContentObserver(Settings.Secure.getUriFor("bluetooth_name"), false, this)
                    observed = resolver
                } catch (_: SecurityException) {
                    resolver.unregisterContentObserver(this)
                    return read(resolver)
                }
            }
            return read(resolver).also { cached = it }
        }

        private fun read(resolver: ContentResolver) =
            Settings.Global.getString(resolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() && it != Build.MODEL }
                ?: runCatching { Settings.Secure.getString(resolver, "bluetooth_name") }.getOrNull()?.takeIf { it.isNotBlank() }
                ?: marketName()
                ?: Build.MODEL

        private fun marketName(): String? = runCatching {
            val sp = Class.forName("android.os.SystemProperties")
            val get = sp.getMethod("get", String::class.java)
            listOf("ro.product.marketname", "ro.product.vendor.marketname", "ro.config.marketing_name")
                .map { get.invoke(null, it) as String }.firstOrNull { it.isNotBlank() }
        }.getOrNull()
    }

    fun setDeviceName(name: String) = prefs.edit().putString("deviceName", name.trim().take(64)).apply()

    // Most callers need only the first match. Copy each host once per returned list,
    // so edits survive a second traversal of that list but never reach the cache.
    private class HostSnapshot(private val source: List<Host>) {
        fun forRead(): List<Host> = object : AbstractList<Host>() {
            private val copies = arrayOfNulls<Host>(source.size)
            override val size get() = copies.size
            override fun get(index: Int): Host = synchronized(copies) {
                copies[index] ?: source[index].copy().also { copies[index] = it }
            }
        }
    }

    // A concurrent read can publish after invalidation. Always check the exact stored JSON.
    private class CachedHosts(val raw: String, val snapshot: HostSnapshot)
    private val cachedHosts = ConcurrentHashMap<String, CachedHosts>()

    // Network callbacks may hold the EmbeddedNetwork monitor while stopEmbedded holds Store.
    fun hosts(key: String = "hosts"): List<Host> = try {
        val raw = prefs.getString(key, "[]") ?: "[]"
        val cached = cachedHosts[key]?.takeIf { it.raw == raw } ?: run {
            val list = decodeHosts(raw)
            if (list.any { it.pairLifetime.isEmpty() }) backfillHosts(key)
            else CachedHosts(raw, HostSnapshot(list))
        }.also { cachedHosts[key] = it }
        cached.snapshot.forRead()
    } catch (e: Exception) {
        emptyList()
    }

    private fun decodeHosts(raw: String): List<Host> {
        val a = JSONArray(raw)
        return (0 until a.length()).map {
            Host.from(a.getJSONObject(it)).apply {
                if (tail.isNotEmpty()) tail = java.util.Collections.unmodifiableList(tail)
            }
        }
    }

    private fun backfillHosts(key: String): CachedHosts = synchronized(this) {
        // Another reader may already have assigned lifetimes, or a writer replaced the list.
        val raw = prefs.getString(key, "[]") ?: "[]"
        val list = decodeHosts(raw)
        if (list.none { it.pairLifetime.isEmpty() }) return@synchronized CachedHosts(raw, HostSnapshot(list))
        for (h in list) if (h.pairLifetime.isEmpty()) h.pairLifetime = Proto.randomHex(16)
        val encoded = jsonArray(list.map { it.json() }).toString()
        cachedHosts.remove(key)
        prefs.edit().putString(key, encoded).commit()
        CachedHosts(encoded, HostSnapshot(list))
    }

    internal fun savedPair(host: Host, key: String = "hosts"): Host? =
        hosts(key).firstOrNull(host::sameSavedPair)

    // One saved record, or null when it is not there. Unlike hosts(), a list that cannot be read
    // throws instead of looking empty, so a caller can tell "not paired" from "could not tell".
    internal fun hostFor(id: String, key: String = "hosts"): Host? {
        val a = JSONArray(prefs.getString(key, "[]"))
        for (i in 0 until a.length()) {
            val h = Host.from(a.getJSONObject(i))
            if (h.id == id) return h
        }
        return null
    }

    @Synchronized
    fun saveHosts(list: List<Host>, key: String = "hosts") {
        val encoded = jsonArray(list.map { it.json() }).toString()
        // hosts() can take the store lock for backfill: read it before widgetPairLock (see the order there).
        val old = if (key == "hosts") hosts(key) else emptyList()
        synchronized(widgetPairLock) {
            val edit = prefs.edit().putString(key, encoded)
            if (key == "hosts") {
                for (h in old) {
                    if (list.none { it.id == h.id && it.fp == h.fp }) LockVault(ctx).forget(h.id)
                    // The lifetime, not the token: a renewal keeps the widget's pairing.
                    if (h.os == "mac" && list.none {
                            it.os == h.os && it.fp == h.fp && it.sameLifetime(h) &&
                                (h.embeddedNode == null || h.embeddedNode == it.embeddedNode)
                        }) edit.remove(widgetPairKey(h.id))
                }
            }
            cachedHosts.remove(key)
            edit.apply()
        }
    }

    // Widgets hold a random reference that disappears in the same preferences edit as the old
    // saved pair. Renames and route/address updates keep it.
    internal fun bindWidgetPair(host: Host): String? {
        if (host.fp.isBlank() || host.token.isBlank()) return null
        // hosts() can take the store lock for backfill: read it before widgetPairLock (see the order there).
        if (hosts().none { it.sameWidgetPair(host) }) return null
        return synchronized(widgetPairLock) {
            val key = widgetPairKey(host.id)
            prefs.getString(key, null) ?: Proto.randomHex(16).also { prefs.edit().putString(key, it).apply() }
        }
    }

    internal fun widgetPair(id: String, revision: String): Host? {
        // hosts() can take the store lock for backfill: read it before widgetPairLock (see the order there).
        val host = hosts().firstOrNull { it.id == id && it.os == "mac" && it.fp.isNotBlank() && it.token.isNotBlank() }
        return synchronized(widgetPairLock) {
            if (prefs.getString(widgetPairKey(id), null) != revision) null else host
        }
    }

    internal fun hasWidgetPair(id: String, revision: String) =
        prefs.getString(widgetPairKey(id), null) == revision

    companion object {
        private const val PREFS = "twindesk"
        private const val PROFILE_APPS_REVISION = "profileApps.revision"
        // Lock order for the whole file: the store monitor (backfillHosts(), saveHosts() and their
        // @Synchronized callers) first, widgetPairLock second. No path may take the store lock
        // while it already holds widgetPairLock.
        private val widgetPairLock = Any()
        private val profileAppsLock = Any()
        private fun widgetPairKey(id: String) = "widget.pair.$id"

        internal fun cableOnly(ctx: Context) =
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(Core.CABLE_ONLY, false)
    }

    @Synchronized
    fun putHost(h: Host, key: String = "hosts", verifiedNode: String? = null) {
        val old = hosts(key)
        val prev = old.find { it.id == h.id }
        // The lifetime follows the pairing, not the token. A renewal (the saved record read back
        // with its new token over the authenticated path) carries the same lifetime and keeps it;
        // a first pairing, a new certificate or a record made from scratch gets a new one.
        val lifetime = when {
            prev == null -> h.pairLifetime.ifEmpty { Proto.randomHex(16) }
            h.pairLifetime.isNotEmpty() && h.fp == prev.fp && h.pairLifetime == prev.pairLifetime -> prev.pairLifetime
            prev.sameSavedPair(h) -> prev.pairLifetime
            else -> Proto.randomHex(16)
        }
        val saved = h.copy(pairLifetime = lifetime)
        // A new pairing under the same id inherits nothing of the old one: its alerts, its laptop
        // watch and its shared switches are dropped with the pair they were saved for.
        if (key == "hosts" && prev != null && !prev.sameLifetime(saved)) prefs.edit()
            .remove("taskAlerts.${h.id}").remove("laptopPower.${h.id}").remove("laptopPower.fired.${h.id}")
            .remove("sync.${h.id}").apply()
        val binding = if (key == "hosts" && h.os == "mac") verifiedNode ?:
            old.find { it.id == h.id && it.fp == h.fp && it.os == h.os }?.embeddedNode else null
        saveHosts(listOf(saved.copy(embeddedNode = binding)) + old.filter { it.id != h.id }, key)
    }

    // Keep the latest endpoint and host ordering. A changed binding uses the normal widget revocation rule.
    @Synchronized
    internal fun refreshMacNode(host: Host, node: String): Boolean {
        val saved = hosts()
        val current = saved.firstOrNull { it.sameSavedPair(host) && it.sameEmbeddedPair(host) }
            ?: return false
        if (current.embeddedNode == node) return true
        current.embeddedNode = node
        saveHosts(saved)
        return true
    }

    @Synchronized
    fun forgetHost(id: String, key: String = "hosts") {
        if (key == "hosts") prefs.edit().remove("taskAlerts.$id").remove("laptopPower.$id")
            .remove("laptopPower.fired.$id").remove("sync.$id").apply()
        saveHosts(hosts(key).filter { it.id != id }, key)
    }

    // Settings: one boolean per switch.
    fun flag(key: String, default: Boolean): Boolean = prefs.getBoolean(key, default)
    internal fun setEmbeddedEnabled(on: Boolean) = prefs.edit().putBoolean(EmbeddedNetwork.ENABLED, on).commit()

    fun setFlag(key: String, on: Boolean) = prefs.edit().putBoolean(key, on).apply()

    internal fun setProfileAppsConsent(on: Boolean) = withProfileAppsConsent { revision ->
        if (on == (revision != null)) return@withProfileAppsConsent
        val edit = prefs.edit()
        if (on) edit.putString(PROFILE_APPS_REVISION, Proto.randomHex(16))
        else edit.remove(PROFILE_APPS_REVISION)
        edit.apply()
    }

    internal fun <T> withProfileAppsConsent(use: (String?) -> T): T = synchronized(profileAppsLock) {
        use(prefs.getString(PROFILE_APPS_REVISION, null))
    }

    // Make the final check and queue operation atomic with a local consent change.
    internal fun publishProfileApps(revision: String, publish: () -> Boolean): Boolean =
        withProfileAppsConsent { it == revision && publish() }

    // General › Charging limit alert: 0 is off, else the battery percentage to alert at.
    internal var chargeLimit: Int
        get() = prefs.getInt("chargeLimit", 0)
        set(percent) { prefs.edit().putInt("chargeLimit", percent).apply() }

    // Cable-only must be on disk before wireless teardown. apply() can die with the process first.
    fun commitFlag(key: String, on: Boolean): Boolean = prefs.edit().putBoolean(key, on).commit()

    fun forgetHostClearingCredentials(id: String, key: String = "hosts") {
        if (key == "hosts") LockVault(ctx).forget(id)
        forgetHost(id, key)
    }

    fun prefsString(key: String, default: String): String = prefs.getString(key, default) ?: default
    fun setPrefsString(key: String, v: String) = prefs.edit().putString(key, v).apply()

    fun prefsSet(key: String): Set<String> = prefs.getStringSet(key, emptySet()) ?: emptySet()
    fun setPrefsSet(key: String, v: Set<String>) = prefs.edit().putStringSet(key, v).apply()

    // Two-way switches remembered per pair (pair.sync), as JSON by host id.
    fun pairSync(hostId: String): JSONObject? = prefs.getString("sync.$hostId", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun setPairSync(hostId: String, v: JSONObject) = prefs.edit().putString("sync.$hostId", v.toString()).apply()

    // The same, only while that computer is still saved: a message already queued when it was
    // forgotten must not write its switches back.
    @Synchronized
    internal fun keepPairSync(hostId: String, v: JSONObject) {
        if (hosts().any { it.id == hostId }) setPairSync(hostId, v)
    }
}
