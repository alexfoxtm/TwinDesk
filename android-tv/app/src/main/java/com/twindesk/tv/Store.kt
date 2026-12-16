// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the TV remembers: its identity, the computers it paired with and its two settings.
package com.twindesk.tv

import android.content.Context
import android.os.Build
import android.provider.Settings
import com.twindesk.android.Proto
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
    val deviceName: String
        get() = (if (Build.VERSION.SDK_INT >= 25) Settings.Global.getString(ctx.contentResolver, Settings.Global.DEVICE_NAME) else null)?.takeIf { it.isNotBlank() }
            ?: Build.MODEL

    @Synchronized fun hosts(): List<Host> = runCatching {
        val a = JSONArray(prefs.getString("hosts", "[]"))
        (0 until a.length()).mapNotNull { runCatching { Host.from(a.getJSONObject(it)) }.getOrNull() }
    }.getOrDefault(emptyList())

    // The newest first: the one Connect goes to when the app opens. Its settings become the ones read.
    // newPairing: the caller knows this record comes from a pairing just made (not a reconnect or a
    // name/address update), so its settings start fresh. Nothing is remembered between calls.
    @Synchronized fun putHost(h: Host, newPairing: Boolean = false) {
        if (newPairing) clearSettings(h.id)
        activeId = h.id
        val list = listOf(h) + hosts().filter { it.id != h.id }
        prefs.edit().putString("activeId", h.id).putString("hosts", JSONArray(list.take(10).map { it.json() }).toString()).apply()
    }

    @Synchronized fun forgetHost(id: String) {
        clearSettings(id)
        val edit = prefs.edit()
        if (activeId == id) { activeId = ""; edit.remove("activeId") }
        edit.putString("hosts", JSONArray(hosts().filter { it.id != id }.map { it.json() }).toString()).apply()
    }

    // A welcome commits its host record only while it is still that pairing (same id and token):
    // a late answer from a socket of a forgotten or replaced pairing writes nothing back.
    @Synchronized fun touchHost(h: Host): Boolean {
        val saved = hosts().find { it.id == h.id } ?: return false
        if (saved.token != h.token) return false
        putHost(h)
        return true
    }

    // A refused token drops only the credential it answered, never a newer pairing under the same id.
    @Synchronized fun forgetHostIf(h: Host) {
        val saved = hosts().find { it.id == h.id } ?: return
        if (saved.token != h.token) return
        forgetHost(h.id)
    }

    // The settings below belong to one computer (the last one connected or paired), so a new pairing
    // never starts with the old one's choices. Forget and a manual pairing clear them; a reconnect or
    // a renewed token under the same id keeps them.
    @Volatile private var activeId: String = prefs.getString("activeId", "") ?: ""

    private fun clearSettings(id: String) {
        if (id.isEmpty()) return
        val edit = prefs.edit().remove("sound.$id").remove("mode.$id").remove("volume.$id")
        for (k in prefs.all.keys) if (k.startsWith("value.$id.")) edit.remove(k)
        edit.apply()
    }

    // The computer's sound here (audio m2w): on, as a TV is a speaker; the computer still decides to send it.
    var sound: Boolean
        get() = activeId.isEmpty() || prefs.getBoolean("sound.$activeId", true)
        set(v) { if (activeId.isNotEmpty()) prefs.edit().putBoolean("sound.$activeId", v).apply() }

    // Screen › Mirror or Extend: what Show screen starts with.
    var mode: String
        get() = if (activeId.isEmpty()) "mirror" else prefs.getString("mode.$activeId", "mirror") ?: "mirror"
        set(v) { if (activeId.isNotEmpty()) prefs.edit().putString("mode.$activeId", v).apply() }

    // Values shared with the computer (pair.sync {key, value}, as the phone's): res, the picture's
    // Resolution (0: the screen's own, 1080, 1440, 2160), and pace, its Smoothness (fast, smooth, steady).
    fun value(key: String, def: String): String = if (activeId.isEmpty()) def else prefs.getString("value.$activeId.$key", def) ?: def
    fun setValue(key: String, v: String) { if (activeId.isNotEmpty()) prefs.edit().putString("value.$activeId.$key", v).apply() }

    // Sound › Volume, 0 to 100 (the page's own volume, over the TV's).
    var volume: Int
        get() = if (activeId.isEmpty()) 100 else prefs.getInt("volume.$activeId", 100)
        set(v) { if (activeId.isNotEmpty()) prefs.edit().putInt("volume.$activeId", v.coerceIn(0, 100)).apply() }

    // Open the computer's screen here when it starts sharing to this TV: on.
    var autoShow: Boolean
        get() = prefs.getBoolean("autoShow", true)
        set(v) = prefs.edit().putBoolean("autoShow", v).apply()

    // Connect to the last computer when the app opens: on.
    var autoConnect: Boolean
        get() = prefs.getBoolean("autoConnect", true)
        set(v) = prefs.edit().putBoolean("autoConnect", v).apply()

    init { migrate() }

    // The released app kept one set of choices for the TV, not per computer (sound, mode, volume,
    // value.res, value.pace). An update hands them to every computer paired right now, once, then
    // removes them: a computer paired later starts with defaults.
    private fun migrate() {
        val legacy = (listOf("sound", "mode", "volume") + prefs.all.keys.filter { it.startsWith("value.") && !it.removePrefix("value.").contains('.') })
            .filter { prefs.contains(it) }
        if (legacy.isEmpty()) return
        val edit = prefs.edit()
        for (h in hosts()) {
            if ("sound" in legacy) edit.putBoolean("sound.${h.id}", prefs.getBoolean("sound", true))
            if ("mode" in legacy) edit.putString("mode.${h.id}", prefs.getString("mode", "mirror") ?: "mirror")
            if ("volume" in legacy) edit.putInt("volume.${h.id}", prefs.getInt("volume", 100).coerceIn(0, 100))
            for (k in legacy.filter { it.startsWith("value.") }) edit.putString("value.${h.id}.${k.removePrefix("value.")}", prefs.getString(k, "") ?: "")
        }
        for (k in legacy) edit.remove(k)
        edit.apply()
    }
}
