// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the phone remembers: its identity, the computers it paired with (hosts) and its settings.
package com.twindesk.android

import android.content.Context
import android.os.Build
import android.provider.Settings
import com.twindesk.android.embedded.EmbeddedNetwork
import com.twindesk.android.embedded.stableNode
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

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
) {
    internal fun sameSavedPair(other: Host) =
        id == other.id && fp == other.fp && token == other.token && os == other.os && diagnosticOs == other.diagnosticOs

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
    val deviceName: String
        get() = prefs.getString("deviceName", null)?.takeIf { it.isNotBlank() }
            ?: Settings.Global.getString(ctx.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() && it != Build.MODEL }
            ?: runCatching { Settings.Secure.getString(ctx.contentResolver, "bluetooth_name") }.getOrNull()?.takeIf { it.isNotBlank() }
            ?: marketName()
            ?: Build.MODEL

    private fun marketName(): String? = runCatching {
        val sp = Class.forName("android.os.SystemProperties")
        val get = sp.getMethod("get", String::class.java)
        listOf("ro.product.marketname", "ro.product.vendor.marketname", "ro.config.marketing_name")
            .map { get.invoke(null, it) as String }.firstOrNull { it.isNotBlank() }
    }.getOrNull()

    fun setDeviceName(name: String) = prefs.edit().putString("deviceName", name.trim().take(64)).apply()

    // key: "hosts" (computers), or "peerHosts" (phones this one connects to, Peer.kt).
    fun hosts(key: String = "hosts"): List<Host> = try {
        val a = JSONArray(prefs.getString(key, "[]"))
        (0 until a.length()).map { Host.from(a.getJSONObject(it)) }
    } catch (e: Exception) {
        emptyList()
    }

    internal fun savedPair(host: Host, key: String = "hosts"): Host? =
        hosts(key).firstOrNull(host::sameSavedPair)

    @Synchronized
    fun saveHosts(list: List<Host>, key: String = "hosts") {
        val encoded = jsonArray(list.map { it.json() }).toString()
        synchronized(widgetPairLock) {
            val edit = prefs.edit().putString(key, encoded)
            if (key == "hosts") {
                for (h in hosts(key)) {
                    if (list.none { it.id == h.id && it.fp == h.fp }) LockVault(ctx).forget(h.id)
                    if (h.os == "mac" && list.none {
                            h.sameWidgetPair(it) && (h.embeddedNode == null || h.embeddedNode == it.embeddedNode)
                        }) edit.remove(widgetPairKey(h.id))
                }
            }
            edit.apply()
        }
    }

    // Widgets hold a random reference that disappears in the same preferences edit as the old
    // saved pair. Renames and route/address updates keep it.
    internal fun bindWidgetPair(host: Host): String? = synchronized(widgetPairLock) {
        if (host.fp.isBlank() || host.token.isBlank() || hosts().none { it.sameWidgetPair(host) }) return null
        val key = widgetPairKey(host.id)
        prefs.getString(key, null) ?: Proto.randomHex(16).also { prefs.edit().putString(key, it).apply() }
    }

    internal fun widgetPair(id: String, revision: String): Host? = synchronized(widgetPairLock) {
        if (prefs.getString(widgetPairKey(id), null) != revision) return null
        hosts().firstOrNull { it.id == id && it.os == "mac" && it.fp.isNotBlank() && it.token.isNotBlank() }
    }

    internal fun hasWidgetPair(id: String, revision: String) =
        prefs.getString(widgetPairKey(id), null) == revision

    companion object {
        private const val PREFS = "twindesk"
        private const val PROFILE_APPS_CONSENT = "profileApps.consent"
        private const val PROFILE_APPS_REVISION = "profileApps.revision"
        private const val PROFILE_APPS_HOST = "profileApps.host"
        private const val PROFILE_APPS_FP = "profileApps.fp"
        private const val PROFILE_APPS_PAIR = "profileApps.pair"
        private val widgetPairLock = Any()
        private val profileAppsLock = Any()
        private fun widgetPairKey(id: String) = "widget.pair.$id"

        internal fun cableOnly(ctx: Context) =
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(Core.CABLE_ONLY, false)
    }

    @Synchronized
    fun putHost(h: Host, key: String = "hosts", verifiedNode: String? = null) {
        val old = hosts(key)
        val changedPair = key == "hosts" && old.any { it.id == h.id && !it.sameSavedPair(h) }
        if (changedPair) prefs.edit().remove("taskAlerts.${h.id}").apply()
        val binding = if (key == "hosts" && h.os == "mac") verifiedNode ?:
            old.find { it.id == h.id && it.fp == h.fp && it.os == h.os }?.embeddedNode else null
        saveHosts(listOf(h.copy(embeddedNode = binding)) + old.filter { it.id != h.id }, key)
        // After the pair is replaced: a grant for the old pairing must not survive into the new one.
        if (changedPair) clearProfileConsentFor(h.id)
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
        if (key == "hosts") prefs.edit().remove("taskAlerts.$id").apply()
        // Remove the pair before clearing its grant: a late grant callback then finds no saved
        // pair to authorize, instead of writing between the clear and the removal.
        saveHosts(hosts(key).filter { it.id != id }, key)
        if (key == "hosts") clearProfileConsentFor(id)
    }

    // Settings: one boolean per switch.
    fun flag(key: String, default: Boolean): Boolean = prefs.getBoolean(key, default)
    internal fun setEmbeddedEnabled(on: Boolean) = prefs.edit().putBoolean(EmbeddedNetwork.ENABLED, on).commit()

    fun setFlag(key: String, on: Boolean) = prefs.edit().putBoolean(key, on).apply()

    // General › Permissions › Apps from work and clone profiles: one grant for the saved Mac pair
    // it was given on. A new grant gets a fresh consent identity and revision, and a changed pair
    // needs a new grant. The grant records the whole saved-pair identity (not just id and
    // fingerprint), so a re-pair with the same id and fingerprint but a fresh token cannot
    // inherit it. A consent identity stays put while the catalog revision rotates, so
    // `shownConsent` binds an "off" tap to the grant that was actually on screen even after a
    // package change, but not to a later replacement.
    internal fun setProfileAppsConsent(on: Boolean, host: Host?, shownConsent: String? = null): Boolean = synchronized(profileAppsLock) {
        if (!on) {
            if (shownConsent == null || consentIdLocked() != shownConsent) return@synchronized false
            if (!storedPairMatchesLocked(host)) return@synchronized false
            clearProfileConsentLocked()
            return@synchronized true
        }
        if (host == null || host.id.isEmpty() || host.fp.isEmpty() || host.token.isEmpty()) return@synchronized false
        if (host.os != "mac") return@synchronized false
        // Only the exact saved pairing may gain consent: Forget and re-pair leave no match.
        if (hosts().none { it.sameSavedPair(host) }) return@synchronized false
        if (profileConsentLocked(host) != null) return@synchronized false
        prefs.edit().putString(PROFILE_APPS_CONSENT, Proto.randomHex(16))
            .putString(PROFILE_APPS_REVISION, Proto.randomHex(16))
            .putString(PROFILE_APPS_HOST, host.id).putString(PROFILE_APPS_FP, host.fp)
            .putString(PROFILE_APPS_PAIR, pairKey(host)).apply()
        true
    }

    // A digest, not the pairing token itself: the grant still names one exact saved pair
    // (including its token, OS and diagnostic role) without keeping a copy of the token.
    private fun pairKey(host: Host): String = MessageDigest.getInstance("SHA-256").digest(
        listOf(host.id, host.fp, host.token, host.os, host.diagnosticOs.orEmpty())
            .joinToString("\u0000").toByteArray()
    ).hex()

    private fun storedPairMatchesLocked(host: Host?): Boolean {
        if (host == null || host.id.isEmpty() || host.fp.isEmpty()) return false
        return prefs.getString(PROFILE_APPS_HOST, null) == host.id &&
            prefs.getString(PROFILE_APPS_FP, null) == host.fp &&
            prefs.getString(PROFILE_APPS_PAIR, null) == pairKey(host)
    }

    private fun profileConsentLocked(host: Host?): String? {
        if (host == null || host.id.isEmpty() || host.fp.isEmpty()) return null
        val revision = prefs.getString(PROFILE_APPS_REVISION, null) ?: return null
        return revision.takeIf { storedPairMatchesLocked(host) }
    }

    // The identity of one consent, unchanged by a catalog rotation. A grant saved before this
    // identity existed adopts its first revision once, so its switch still turns off.
    private fun consentIdLocked(): String? {
        val revision = prefs.getString(PROFILE_APPS_REVISION, null) ?: return null
        prefs.getString(PROFILE_APPS_CONSENT, null)?.let { return it }
        return revision.also { prefs.edit().putString(PROFILE_APPS_CONSENT, it).apply() }
    }

    internal fun profileConsentId(host: Host?): String? = synchronized(profileAppsLock) {
        if (!storedPairMatchesLocked(host)) return@synchronized null
        consentIdLocked()
    }

    // The saved Mac that owns the current grant, even while disconnected or while another Mac is
    // connected: the person must always be able to turn a saved grant off.
    internal fun profileGrantHost(): Host? = synchronized(profileAppsLock) {
        val id = prefs.getString(PROFILE_APPS_HOST, null) ?: return@synchronized null
        val fp = prefs.getString(PROFILE_APPS_FP, null) ?: return@synchronized null
        val pair = prefs.getString(PROFILE_APPS_PAIR, null) ?: return@synchronized null
        hosts().firstOrNull { it.id == id && it.fp == fp && pairKey(it) == pair }
    }

    private fun clearProfileConsentLocked() {
        prefs.edit().remove(PROFILE_APPS_CONSENT).remove(PROFILE_APPS_REVISION).remove(PROFILE_APPS_HOST)
            .remove(PROFILE_APPS_FP).remove(PROFILE_APPS_PAIR).apply()
    }

    internal fun profileConsent(host: Host?): String? = synchronized(profileAppsLock) { profileConsentLocked(host) }

    // A profile or package change retires the published catalog without a new grant. The expected
    // revision makes compare and rotate one operation: a replacement grant is left alone.
    internal fun rotateProfileAppsConsent(host: Host?, expectedRevision: String? = null): String? = synchronized(profileAppsLock) {
        val current = profileConsentLocked(host) ?: return@synchronized null
        if (expectedRevision != null && current != expectedRevision) return@synchronized null
        Proto.randomHex(16).also { prefs.edit().putString(PROFILE_APPS_REVISION, it).apply() }
    }

    internal fun <T> withProfileConsent(host: Host?, use: (String?) -> T): T = synchronized(profileAppsLock) {
        use(profileConsentLocked(host))
    }

    // Make the final check and queue operation atomic with a local consent change.
    internal fun publishProfileApps(host: Host?, revision: String, publish: () -> Boolean): Boolean =
        synchronized(profileAppsLock) { profileConsentLocked(host) == revision && publish() }

    private fun clearProfileConsentFor(id: String) = synchronized(profileAppsLock) {
        if (prefs.getString(PROFILE_APPS_HOST, null) == id) clearProfileConsentLocked()
    }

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
}
