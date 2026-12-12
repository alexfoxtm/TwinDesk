// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

internal data class ProfileAppRow(val id: String, val name: String, val comp: String)
internal data class ProfileRow(val key: String, val kind: String, val state: String, val apps: List<ProfileAppRow>)

// A production source must use only handles exposed to the ordinary app by LauncherApps.
internal interface ProfileSource<H> {
    fun me(): H
    fun profiles(): List<H>
    fun serial(handle: H): Long
    fun info(handle: H): Pair<String?, Long>?
    fun quiet(handle: H): Boolean
    fun unlocked(handle: H): Boolean
    fun running(handle: H): Boolean
    fun apps(handle: H): List<ProfileAppRow>

    // The parent user (the one this process runs in) is the visible one. A user switch away
    // leaves its profiles running and readable, so it invalidates an earlier eligibility sample.
    fun foreground(): Boolean = true

    // The grant this read was authorized under still holds. Checked before every app read,
    // because consent, route tenure or the saved pair can change while the catalog is read.
    fun authorized(): Boolean = true
}

private const val MAX_PROFILE_SERIAL = 9_999_999_999L
private val profilePackage = Regex("[A-Za-z]\\w*(\\.[A-Za-z_]\\w*)+")
private val profileComponent = Regex("[\\w.]+/[\\w.$]+")

internal fun profileKind(type: String?): String? = when (type) {
    "android.os.usertype.profile.MANAGED" -> "managed"
    "android.os.usertype.profile.CLONE" -> "clone"
    else -> null // Private and vendor-specific profile types are outside the supported surface.
}

// allowed is the Mac's separately verified profile filter (serial to kind). It can only remove
// app details: a visible profile outside it is listed as locked, and its app list is never read.
internal fun <H> profileEntries(src: ProfileSource<H>, sdk: Int, switchOn: Boolean, ownPackage: String,
    allowed: Map<String, String> = emptyMap()): List<ProfileRow> {
    if (sdk < 35 || !switchOn) return emptyList()
    fun parentReady(): Boolean = try {
        src.foreground()
    } catch (_: Exception) {
        false
    }
    val (own, visible) = try {
        if (!parentReady()) return emptyList()
        src.me() to src.profiles()
    } catch (_: Exception) {
        return emptyList()
    }
    val handlesBySerial = visible.distinct().filter { it != own }.mapNotNull { handle ->
        try {
            src.serial(handle).takeIf { it in 1..MAX_PROFILE_SERIAL }?.let { it to handle }
        } catch (_: Exception) {
            null
        }
    }.groupBy({ it.first }, { it.second })
    return handlesBySerial.asSequence().mapNotNull { (serial, handles) ->
        val handle = handles.singleOrNull() ?: return@mapNotNull null
        try {
            val info = src.info(handle) ?: return@mapNotNull null
            val kind = profileKind(info.first) ?: return@mapNotNull null
            if (info.second != serial) return@mapNotNull null
            // Storage unlock is not a separate work-challenge unlock, so the Mac's verified
            // filter, a running user, the parent user's foreground state and the live grant are
            // required as well before app details are read.
            val verified = allowed[serial.toString()] == kind && parentReady() && src.authorized()
            val state = when {
                src.quiet(handle) -> "paused"
                !src.unlocked(handle) -> "locked"
                !src.running(handle) -> "locked"
                !verified -> "locked"
                else -> "ready"
            }
            // Re-ask immediately before the costly enumeration: consent or the route can be
            // retired after this row's state was classified.
            val apps = if (state == "ready" && src.authorized()) src.apps(handle)
                .filter { it.id != ownPackage && it.id.length <= 200 && profilePackage.matches(it.id) }
                .groupBy { it.id }
                .values.asSequence()
                .mapNotNull { rows ->
                    rows.distinctBy { it.comp }.singleOrNull()?.takeIf {
                        it.comp.startsWith("${it.id}/") && profileComponent.matches(it.comp)
                    }
                }
                .take(2000)
                .map { it.copy(name = it.name.take(100).ifEmpty { it.id }) }
                .toList() else emptyList()
            ProfileRow(serial.toString(), kind, state, apps)
        } catch (_: Exception) {
            null // Access can disappear between calls. Discard the profile without exposing exception text.
        }
    }.take(8).toList()
}

// Labels can change without moving an app; the key, kind, state and exact launcher components
// decide whether a published snapshot still describes this phone.
internal fun profileCatalogChanged(before: List<ProfileRow>, after: List<ProfileRow>): Boolean =
    profileCatalogKey(before) != profileCatalogKey(after)

private fun profileCatalogKey(rows: List<ProfileRow>): List<List<Any?>> = rows.sortedBy { it.key }.map { row ->
    listOf<Any?>(row.key, row.kind, row.state, row.apps.map { it.id to it.comp }.sortedBy { it.first })
}

internal fun notifProfile(entries: List<ProfileRow>, posterSerial: Long?): String? {
    if (posterSerial == null || posterSerial !in 1..MAX_PROFILE_SERIAL) return null
    return entries.singleOrNull { it.key == posterSerial.toString() }
        ?.takeIf { it.state == "ready" && (it.kind == "managed" || it.kind == "clone") }?.key
}
