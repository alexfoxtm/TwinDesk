// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the TV remembers: its identity, the computers it paired with and its two settings.
package com.twindesk.tv

import android.content.ContentResolver
import android.content.Context
import android.database.ContentObserver
import android.os.Build
import android.provider.Settings
import com.twindesk.android.Proto
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONArray
import org.json.JSONObject

// A paired computer (it hosts the session, as for a phone).
data class Host(
    val id: String,
    var name: String,
    val os: String,
    var address: String,
    var port: Int,
    val fp: String,
    val token: String,
) {
    fun json(): JSONObject = JSONObject().put("id", id).put("name", name).put("os", os)
        .put("address", address).put("port", port).put("fp", fp).put("token", token)

    companion object {
        fun from(o: JSONObject) = Host(
            o.getString("id"), o.optString("name", "Computer"), o.optString("os", "mac"),
            o.optString("address"), o.optInt("port", Proto.PORT), o.getString("fp"), o.getString("token"),
        )
    }
}

class Store(private val ctx: Context) {
    private val prefs = ctx.getSharedPreferences("twindesk-tv", Context.MODE_PRIVATE)

    val deviceId: String = prefs.getString("deviceId", null) ?: Proto.randomHex(16).also {
        prefs.edit().putString("deviceId", it).apply()
    }

    // The TV's name as people know it (Settings › Device preferences › About › Device name).
    private val resolver by lazy { ctx.applicationContext.contentResolver }
    val deviceName: String
        get() = if (Build.VERSION.SDK_INT < 25) Build.MODEL else SystemName.get(resolver)

    // Observe the system name once for the application.
    private object SystemName : ContentObserver(null) {
        private var observed: ContentResolver? = null
        private var cached: String? = null

        @Synchronized override fun onChange(selfChange: Boolean) { cached = null }

        @Synchronized fun get(resolver: ContentResolver): String {
            if (observed === resolver) cached?.let { return it }
            else {
                try {
                    resolver.registerContentObserver(Settings.Global.getUriFor(Settings.Global.DEVICE_NAME), false, this)
                    observed = resolver
                } catch (_: SecurityException) {
                    resolver.unregisterContentObserver(this)
                    return read(resolver)
                }
            }
            return read(resolver).also { cached = it }
        }

        private fun read(resolver: ContentResolver) =
            Settings.Global.getString(resolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() }
                ?: Build.MODEL
    }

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

    fun hosts(): List<Host> = runCatching {
        val raw = prefs.getString("hosts", "[]") ?: "[]"
        val cached = cachedHosts["hosts"]?.takeIf { it.raw == raw } ?: run {
            val a = JSONArray(raw)
            val list = (0 until a.length()).mapNotNull { runCatching { Host.from(a.getJSONObject(it)) }.getOrNull() }
            CachedHosts(raw, HostSnapshot(list)).also { cachedHosts["hosts"] = it }
        }
        cached.snapshot.forRead()
    }.getOrDefault(emptyList())

    // The newest first: the one Connect goes to when the app opens.
    @Synchronized fun putHost(h: Host) {
        val list = listOf(h) + hosts().filter { it.id != h.id }
        cachedHosts.remove("hosts")
        prefs.edit().putString("hosts", JSONArray(list.take(10).map { it.json() }).toString()).apply()
    }

    @Synchronized fun forgetHost(id: String) {
        val kept = hosts().filter { it.id != id }
        cachedHosts.remove("hosts")
        prefs.edit().putString("hosts", JSONArray(kept.map { it.json() }).toString()).apply()
    }

    // The computer's sound here (audio m2w): on, as a TV is a speaker; the computer still decides to send it.
    var sound: Boolean
        get() = prefs.getBoolean("sound", true)
        set(v) = prefs.edit().putBoolean("sound", v).apply()

    // Screen › Mirror or Extend: what Show screen starts with.
    var mode: String
        get() = prefs.getString("mode", "mirror") ?: "mirror"
        set(v) = prefs.edit().putString("mode", v).apply()

    // Values shared with the computer (pair.sync {key, value}, as the phone's): res, the picture's
    // Resolution (0: the screen's own, 1080, 1440, 2160), and pace, its Smoothness (fast, smooth, steady).
    fun value(key: String, def: String): String = prefs.getString("value.$key", def) ?: def
    fun setValue(key: String, v: String) = prefs.edit().putString("value.$key", v).apply()

    // Sound › Volume, 0 to 100 (the page's own volume, over the TV's).
    var volume: Int
        get() = prefs.getInt("volume", 100)
        set(v) = prefs.edit().putInt("volume", v.coerceIn(0, 100)).apply()

    // Open the computer's screen here when it starts sharing to this TV: on.
    var autoShow: Boolean
        get() = prefs.getBoolean("autoShow", true)
        set(v) = prefs.edit().putBoolean("autoShow", v).apply()

    // Connect to the last computer when the app opens: on.
    var autoConnect: Boolean
        get() = prefs.getBoolean("autoConnect", true)
        set(v) = prefs.edit().putBoolean("autoConnect", v).apply()
}
