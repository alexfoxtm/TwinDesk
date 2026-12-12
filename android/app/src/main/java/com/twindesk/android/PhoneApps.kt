// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.app.ActivityManager
import android.content.pm.LauncherApps
import android.content.pm.LauncherUserInfo
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.UserHandle
import android.os.UserManager
import android.provider.Settings
import android.util.Base64
import android.util.Log
import androidx.annotation.RequiresApi
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicLong

internal const val PROFILE_APPS_CAP = "apps.profiles"

// Grid-only: a notification never carries a profile serial or revision in this change.
private const val PROFILE_NOTIFICATION_ENRICHMENT = false

// Discovery is available on API 35 or later, and only with a current grant for this Mac (Store).
internal fun profileCatalogAvailable(): Boolean = Build.VERSION.SDK_INT >= 35
internal fun profileNotificationAvailable(): Boolean = PROFILE_NOTIFICATION_ENRICHMENT && profileCatalogAvailable()

// The Mac asks for profile inventory with the numeric marker, never the string "1".
private fun profileWindowsMarker(value: Any?): Boolean = when (value) {
    is Int -> value == 1
    is Long -> value == 1L
    is Double -> value == 1.0
    else -> false
}

private val profileAccessKey = Regex("[1-9][0-9]{0,9}")

// The Mac's additional trusted filter: at most eight canonical serial/kind entries. A duplicate,
// ambiguous or malformed entry authorizes nothing. Missing or empty means no profile app details.
internal fun profileAccessFilter(value: Any?): Map<String, String> {
    val array = value as? JSONArray ?: return emptyMap()
    if (array.length() > 8) return emptyMap()
    // Count canonical keys before validating a kind: a key with a valid entry and a second
    // malformed one is ambiguous and must authorize nothing, in either order.
    val entries = ArrayList<Pair<String, String?>>()
    for (i in 0 until array.length()) {
        val entry = array.optJSONObject(i) ?: continue
        val key = entry.opt("key") as? String ?: continue
        if (!profileAccessKey.matches(key)) continue
        entries.add(key to (entry.opt("kind") as? String))
    }
    val counts = entries.groupingBy { it.first }.eachCount()
    val allowed = LinkedHashMap<String, String>()
    for ((key, kind) in entries) {
        if (counts[key] != 1 || (kind != "managed" && kind != "clone")) continue
        allowed[key] = kind
    }
    return allowed
}

// A pause can arrive while app details are read. Repeat a read that raced an event and withhold
// the catalog rather than publish rows that may already be stale. Authority is checked around
// each attempt: a retired grant reads nothing more. The returned generation is the one the rows
// were validated at, so a caller about to send can compare once more.
internal data class ProfileRead(val rows: List<ProfileRow>, val generation: Long)

internal fun stableProfile(read: () -> List<ProfileRow>, generation: () -> Long,
    authorized: () -> Boolean = { true }, attempts: Int = 3): ProfileRead? {
    repeat(attempts) {
        if (!authorized()) return null
        val before = generation()
        val rows = read()
        val after = generation()
        if (!authorized()) return null
        if (after == before) return ProfileRead(rows, after)
    }
    return null
}

internal fun stableProfileSample(read: () -> List<ProfileRow>, generation: () -> Long,
    authorized: () -> Boolean = { true }, attempts: Int = 3): List<ProfileRow>? =
    stableProfile(read, generation, authorized, attempts)?.rows

@RequiresApi(35)
private class LauncherProfileSource(ctx: Context, private val pkg: String? = null,
    private val stillAuthorized: () -> Boolean = { true }) : ProfileSource<UserHandle> {
    private val launcher = checkNotNull(ctx.getSystemService(LauncherApps::class.java))
    private val users = checkNotNull(ctx.getSystemService(UserManager::class.java))

    override fun me(): UserHandle = Process.myUserHandle()
    override fun profiles(): List<UserHandle> = launcher.profiles
    override fun serial(handle: UserHandle): Long = users.getSerialNumberForUser(handle)
    override fun info(handle: UserHandle): Pair<String?, Long>? =
        launcher.getLauncherUserInfo(handle)?.let { it.userType to it.userSerialNumber.toLong() }
    override fun quiet(handle: UserHandle): Boolean = users.isQuietModeEnabled(handle)
    override fun unlocked(handle: UserHandle): Boolean = users.isUserUnlocked(handle)
    override fun running(handle: UserHandle): Boolean = users.isUserRunning(handle)
    override fun authorized(): Boolean = stillAuthorized()
    // The parent user is the one this process runs in. Android gives a foreground or
    // foreground-service importance only while that user is the visible one; after a user
    // switch the process is cached even though its profiles stay running and readable.
    override fun foreground(): Boolean = runCatching {
        val info = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(info)
        info.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND_SERVICE
    }.getOrDefault(false)
    override fun apps(handle: UserHandle): List<ProfileAppRow> {
        if (!stillAuthorized()) throw ProfileAuthorityLost()
        return launcher.getActivityList(pkg, handle).map {
            ProfileAppRow(it.componentName.packageName, it.label.toString(), it.componentName.flattenToShortString())
        }
    }
}

// Thrown just before a costly read whose grant was retired; profileEntries drops that profile
// and the sampler's authority check abandons the catalog.
private class ProfileAuthorityLost : Exception()

// Metadata and resources are read off the UI and link threads. Matching versions need no bitmaps.
internal fun phoneAppsVersion(configuration: List<String>, packages: List<List<String>>): String {
    val digest = MessageDigest.getInstance("SHA-256")
    fun field(value: String) {
        val bytes = value.toByteArray()
        digest.update(bytes.size.toString().toByteArray())
        digest.update(':'.code.toByte())
        digest.update(bytes)
    }
    configuration.forEach(::field)
    packages.sortedBy { it.first() }.forEach { it.forEach(::field) }
    return digest.digest().hex()
}

// Leave room in the WebSocket queue for other features and bound the desktop IPC response too.
private const val APP_PAYLOAD_BUDGET = Proto.MAX_PAYLOAD / 4
private const val ICON_FIELD_BUDGET = 60_000
internal data class PhoneAppRow(val id: String, val name: String)
internal data class ProfileAppsInventory(val revision: String, val rows: JSONArray, val entries: List<ProfileRow> = emptyList())

internal fun phoneAppsResponse(
    version: String, known: String?, requestId: String? = null, budget: Int = APP_PAYLOAD_BUDGET,
    rows: () -> List<PhoneAppRow>, icon: ((Int, Int) -> String)? = null,
    profiles: ProfileAppsInventory? = null,
): JSONObject {
    val response = msg(Proto.T.PHONE_APPS, "version" to version)
    if (requestId != null) response.put("requestId", requestId)
    if (profiles == null && known == version) return response
    if (profiles != null) response.put("profiles", profiles.rows).put("profileRevision", profiles.revision)
    val apps = JSONArray()
    response.put("apps", apps)
    val entries = rows().map { row -> JSONObject().put("id", row.id).put("name", row.name) }
    entries.forEach { apps.put(it) }
    // All bounded launcher IDs and labels fit by themselves. Spend only the remaining bytes on icons.
    var remaining = budget - response.toString().toByteArray(Charsets.UTF_8).size
    if (icon != null) for ((index, app) in entries.withIndex()) {
        if (remaining <= 0) break
        val share = remaining / (entries.size - index)
        val image = icon(index, share)
        if (image.isEmpty() || image.length >= ICON_FIELD_BUDGET) continue
        val extra = iconBytes(image)
        if (extra > remaining) continue
        app.put("icon", image)
        remaining -= extra
    }
    return response
}

internal fun profileAppsPayload(profiles: List<ProfileRow>, budget: Int = APP_PAYLOAD_BUDGET / 4): JSONArray {
    val rows = jsonArray(profiles.map { profile ->
        JSONObject().put("key", profile.key).put("kind", profile.kind).put("state", profile.state).apply {
            if (profile.state == "ready") put("apps", jsonArray(profile.apps.map { app ->
                JSONObject().put("id", app.id).put("name", app.name).put("comp", app.comp)
            }))
        }
    })
    // Each reply is a full snapshot. Withhold the profile catalog if it cannot fit as a whole.
    return if (rows.toString().toByteArray(Charsets.UTF_8).size <= budget) rows else JSONArray()
}

private fun iconBytes(image: String): Int =
    JSONObject().put("icon", image).toString().toByteArray(Charsets.UTF_8).size - 1 // braces replaced by a comma

private val appsLogId = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
private fun phoneAppsLogId(id: String?): String = id?.takeIf(appsLogId::matches) ?: "-"
internal fun phoneAppsLogId(m: JSONObject): String = phoneAppsLogId(m.opt("requestId") as? String)

private fun logAppsError(stage: String, id: String, error: Throwable) {
    // Exception messages and causes can include package names or paths.
    val safe = RuntimeException(error.javaClass.simpleName)
    safe.stackTrace = error.stackTrace.take(8).toTypedArray()
    Log.e("PhoneApps", "Inventory error stage=$stage requestId=$id", safe)
}

private val appInfoPackage = Regex("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+")

private fun launcherAppsIntent() = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)

internal fun phoneAppInfoIntent(value: Any?): Intent? {
    val pkg = (value as? String)?.takeIf { it.length <= 200 && appInfoPackage.matches(it) } ?: return null
    return Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", pkg, null))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}

class Apps(core: Core) : Feature(core) {
    internal class ProfileGrant(val route: Link.TrustedRoute, val revision: String, val access: Map<String, String>)
    // One published catalog, named by its exact grant object. A check, a withdrawal and an event
    // all carry it, so work for a retired grant can neither read nor retire its replacement.
    private class ProfileCheck(val grant: ProfileGrant)
    @Volatile private var profileGrant: ProfileGrant? = null
    @Volatile private var profileRows: List<ProfileRow> = emptyList()
    // Incremented by every event before it waits for the catalog lock, so a read can see that an
    // event raced it even while that event is still queued behind the lock.
    private val profileGeneration = AtomicLong()
    private var profileCheck: ProfileCheck? = null
    private var profileWatch: ProfileWatch? = null

    internal fun captureNotificationProfile(): ProfileGrant? {
        val grant = profileGrant ?: return null
        return core.store.withProfileConsent(core.link.host) { revision ->
            grant.takeIf { it === profileGrant && it.revision == revision && core.link.holds(it.route) }
        }
    }

    // General › Permissions: one switch, bound to the Mac, saved pairing and socket tenure that
    // were displayed when it was drawn. A callback delivered after a handoff is refused. "Off"
    // removes only the consent that was on screen, never a replacement one, and still works while
    // disconnected. The consent identity survives a catalog rotation, so a package change cannot
    // strand the switch in a state its own Off tap cannot revoke.
    fun setProfileConsent(on: Boolean, host: Host?, route: Link.TrustedRoute?, shownConsent: String?) {
        val changed = if (on) {
            core.link.onHeldRoute(route) {
                if (host == null || route == null || route.id != host.id || route.fp != host.fp) false
                else core.store.setProfileAppsConsent(true, host)
            } ?: false
        } else core.store.setProfileAppsConsent(false, host, shownConsent)
        if (!changed) {
            // The row may name a grant that has since rotated or been replaced. Redraw from the
            // store instead of leaving a switch whose taps cannot reach the current grant.
            core.changed()
            return
        }
        synchronized(this) { releaseProfileLocked() }
        core.changed()
        core.info.sendInfo(false)
    }

    // A promotion or fallback changes the socket tenure: old catalog work is retired and the Mac
    // hears phone.info again on the new tenure so it can request a fresh catalog.
    fun onRouteResumed() {
        synchronized(this) { releaseProfileLocked() }
    }

    override fun onClosed() {
        synchronized(this) { releaseProfileLocked() }
    }

    // Caller holds this monitor. The running check, if any, sees a mismatched publication and
    // discards its read instead of touching the next grant's state.
    private fun releaseProfileLocked() {
        profileGrant = null
        profileRows = emptyList()
        profileCheck = null
        stopProfileWatch()
    }

    internal fun sendNotification(marker: Any, payload: JSONObject, poster: UserHandle?, pkg: String,
        grant: ProfileGrant?, allowed: () -> Boolean): Boolean {
        if (grant != null && grant.route.marker === marker && core.link.holds(grant.route) &&
            profileNotificationAvailable() && Build.VERSION.SDK_INT >= 35 && payload.opt("user") == "other" && poster != null &&
            core.store.withProfileConsent(core.link.host) { it == grant.revision && profileGrant === grant }) {
            val key = runCatching {
                val source = LauncherProfileSource(core.ctx, pkg) {
                    profileGrant === grant && core.link.holds(grant.route)
                }
                val rows = profileEntries(source, Build.VERSION.SDK_INT, true, core.ctx.packageName, grant.access)
                notifProfile(rows, source.serial(poster))?.takeIf { serial -> // grid-only: never activates
                    rows.any { it.key == serial && it.apps.any { app -> app.id == pkg } }
                }
            }.getOrNull()
            if (key != null) {
                val sent = core.store.withProfileConsent(core.link.host) { revision ->
                    if (revision != grant.revision || profileGrant !== grant || !core.link.holds(grant.route)) {
                        return@withProfileConsent null
                    }
                    if (!allowed()) return@withProfileConsent false
                    payload.put("profile", key).put("profileRevision", grant.revision)
                    core.link.sendFor(grant.route, payload)
                }
                if (sent != null) return sent
            }
        }
        return allowed() && core.link.sendFor(marker, payload)
    }

    fun openInfo(m: JSONObject, route: Link.TrustedRoute?) {
        if (m.has("profile") || !core.link.accepts(route)) return
        val intent = phoneAppInfoIntent(m.opt("package")) ?: return
        val pkg = intent.data?.schemeSpecificPart ?: return
        val ctx = core.ctx
        if (pkg == ctx.packageName) return // The inventory excludes TwinDesk itself.
        val pm = ctx.packageManager
        val app = pm.queryIntentActivities(launcherAppsIntent().setPackage(pkg), 0).firstOrNull() ?: return
        val settings = pm.queryIntentActivities(intent, PackageManager.MATCH_SYSTEM_ONLY or PackageManager.MATCH_DEFAULT_ONLY)
            .firstOrNull()?.activityInfo ?: return
        intent.component = ComponentName(settings.packageName, settings.name)
        val opensDirectly = MainActivity.shown || Settings.canDrawOverlays(ctx)
        val label = if (opensDirectly) null else runCatching { app.loadLabel(pm) }.getOrDefault(pkg)
        if (!core.link.accepts(route)) return
        if (label == null) runCatching { ctx.startActivity(intent) }
        else Notify.appInfo(ctx, label, intent)
    }

    private data class Request(val route: Link.TrustedRoute, val version: String?, val id: String?, val compact: Boolean,
        val profileRevision: String?, val profileAccess: Map<String, String>) {
        val logId get() = phoneAppsLogId(id)
    }
    @Volatile private var pending: Request? = null
    private var running = false

    fun onMessage(m: JSONObject, route: Link.TrustedRoute?) {
        val compact = m.opt("compact") == true
        val accepted = core.link.accepts(route)
        val id = (m.opt("requestId") as? String)?.takeIf { it.length in 1..64 }
        Log.i("PhoneApps", "Inventory request requestId=${phoneAppsLogId(id)} compact=$compact routeAccepted=$accepted")
        if (route == null || !accepted) {
            val reason = if (route == null) "missing-route" else "stale-route"
            Log.w("PhoneApps", "Inventory dropped reason=$reason requestId=${phoneAppsLogId(id)}")
            return
        }
        val profileRevision = if (id != null && m.opt("profiles") == true && profileWindowsMarker(m.opt("profileWindows")) &&
            core.link.host?.os == "mac" && profileCatalogAvailable()) {
            core.store.profileConsent(core.link.host)?.takeIf { revision -> revision == m.opt("profileRevision") }
        } else null
        val profileAccess = if (profileRevision != null) profileAccessFilter(m.opt("profileAccess")) else emptyMap()
        enqueue(Request(route, m.opt("version") as? String, id, compact, profileRevision, profileAccess))
    }

    @Synchronized private fun enqueue(request: Request) {
        pending?.let { Log.i("PhoneApps", "Inventory superseded stage=pending requestId=${it.logId}") }
        pending = request
        if (!running) next()
    }

    @Synchronized private fun next() {
        val request = pending
        running = request != null
        if (request == null) return
        pending = null
        try {
            core.bg.execute {
                try { respond(request) }
                catch (e: Exception) { logAppsError("catalog", request.logId, e) }
                finally { next() }
            }
        } catch (e: RejectedExecutionException) {
            running = false
            logAppsError("worker-dispatch-rejected", request.logId, e)
        }
    }

    private fun working(request: Request, stage: String): Boolean {
        // The captured socket tenure, not only the socket: a fallback can return to the same one.
        if (!core.link.holds(request.route)) {
            Log.w("PhoneApps", "Inventory dropped reason=stale-route stage=$stage requestId=${request.logId}")
            return false
        }
        if (pending == null) return true
        Log.i("PhoneApps", "Inventory superseded stage=$stage requestId=${request.logId}")
        return false
    }

    private fun respond(request: Request) {
        if (!working(request, "worker")) return
        val pm = core.ctx.packageManager
        val apps = pm.queryIntentActivities(launcherAppsIntent(), 0)
            .mapNotNull { app ->
                val id = app?.activityInfo?.packageName ?: return@mapNotNull null
                if (id == core.ctx.packageName || id.length > 200) null else id to app
            }
            .distinctBy { it.first }.take(2000)
        val icons = !core.link.ble && !request.compact
        // If a package changes while making its response, the next request recomputes this digest.
        val config = core.ctx.resources.configuration
        val metadata = apps.map { (id, app) ->
            if (!working(request, "metadata")) return
            app.metadata(id)
        }
        val configuration = listOf("budget-v1", config.locales.toLanguageTags(), config.uiMode.toString(),
            config.densityDpi.toString(), config.colorMode.toString(), icons.toString())
        val personalVersion = phoneAppsVersion(configuration, metadata)
        var labelFailure = false
        var iconFailure = false
        var aborted = false
        // The personal half is prepared before profiles are sampled: the sample is as late as
        // possible, and its send is serialized with the event handler on this monitor.
        val response = phoneAppsResponse(personalVersion,
            if (request.profileRevision != null) null else request.version, request.id, rows = {
            apps.map { (id, app) ->
                if (!working(request, "labels")) {
                    aborted = true
                    return@phoneAppsResponse emptyList()
                }
                val name = runCatching { app.loadLabel(pm).toString().take(100) }.getOrElse {
                    if (!labelFailure) logAppsError("label", request.logId, it)
                    labelFailure = true
                    id
                }
                PhoneAppRow(id, name)
            }
        }, icon = if (!icons) null else { index, share ->
            if (pending == null && core.link.accepts(request.route)) runCatching {
                val drawable = apps[index].second.loadIcon(pm) ?: return@runCatching ""
                val full = icon(drawable, 96)
                if (iconBytes(full) <= share && full.length < ICON_FIELD_BUDGET) full else icon(drawable, 48)
            }.getOrElse {
                if (!iconFailure) logAppsError("icon", request.logId, it)
                iconFailure = true
                ""
            } else ""
        })
        if (aborted || !working(request, "send")) return
        if (request.profileRevision != null) {
            serveProfiles(request, response, personalVersion, configuration, metadata)
            return
        }
        if (!core.link.sendFor(request.route, response)) {
            Log.w("PhoneApps", "Inventory dropped reason=send-rejected requestId=${request.logId}")
        }
    }

    // One sample, its publication and its send happen under this monitor. An event therefore
    // either lands before the sample (and the sample sees it) or waits and becomes a check of
    // the published grant; it cannot slip between the read and the send.
    private fun serveProfiles(request: Request, response: JSONObject, personalVersion: String,
        configuration: List<String>, metadata: List<List<String>>) {
        val revision = request.profileRevision ?: return
        var sent = false
        var failure: String? = null
        synchronized(this) {
            if (!working(request, "profiles")) return
            if (!profileCatalogAvailable() || core.store.profileConsent(core.link.host) != revision) {
                // No publication is retired here: a rotation or an Off already retired it.
            } else if (!ensureProfileWatch()) {
                failure = "watch-unavailable"
            } else {
                val source = LauncherProfileSource(core.ctx, core.ctx.packageName) { requestAuthorized(request) }
                val sample = stableProfile(
                    read = {
                        runCatching {
                            profileEntries(source, Build.VERSION.SDK_INT, true, core.ctx.packageName,
                                request.profileAccess)
                        }.getOrDefault(emptyList())
                    },
                    generation = { profileGeneration.get() },
                    authorized = { requestAuthorized(request) },
                )
                val entries = sample?.rows
                val rows = entries?.let { profileAppsPayload(it) }
                when {
                    sample == null -> failure = "unstable"
                    // An event counted after the sample's own check but before this send.
                    profileGeneration.get() != sample.generation -> failure = "unstable"
                    !requestAuthorized(request) -> failure = "authority-lost"
                    rows == null || (entries?.isNotEmpty() == true && rows.length() == 0) -> failure = "oversize"
                    else -> {
                        val ready = checkNotNull(entries)
                        response.put("profiles", rows).put("profileRevision", revision)
                        response.put("version",
                            phoneAppsVersion(configuration + listOf("profiles-v1", rows.toString()), metadata))
                        val grant = ProfileGrant(request.route, revision, request.profileAccess)
                        sent = core.store.publishProfileApps(core.link.host, revision) {
                            if (!requestAuthorized(request)) return@publishProfileApps false
                            if (!core.link.sendFor(request.route, response)) return@publishProfileApps false
                            profileGrant = grant
                            profileRows = ready
                            // A check still pending for the previous publication must not consume
                            // an event that belongs to this one.
                            profileCheck = null
                            true
                        }
                        if (!sent) failure = "publication-rejected"
                    }
                }
            }
        }
        if (sent) return
        failure?.let { reason ->
            withdrawProfileCatalog(request, reason)
            Log.i("PhoneApps", "Profile catalog withheld reason=$reason requestId=${request.logId}")
        }
        // The personal catalog is independent of the profile half; still answer it.
        if (!working(request, "profiles-fallback")) return
        response.remove("profiles")
        response.remove("profileRevision")
        response.put("version", personalVersion)
        if (!core.link.sendFor(request.route, response)) {
            Log.w("PhoneApps", "Inventory dropped reason=fallback-rejected requestId=${request.logId}")
        }
    }

    private fun requestAuthorized(request: Request): Boolean =
        core.link.holds(request.route) &&
            core.store.profileConsent(core.link.host) == request.profileRevision

    // Observe before sampling and keep observing while a catalog is published. Every event
    // counts before it waits for this monitor, a read that raced one repeats, and a published
    // grant gets its own check.
    private fun ensureProfileWatch(): Boolean = synchronized(this) {
        profileWatch?.let {
            if (it.healthy()) return true
            it.stop()
            profileWatch = null
        }
        val watch = ProfileWatch(core.ctx) { reason -> profileEvent(reason) }
        if (watch.start()) {
            profileWatch = watch
            true
        } else {
            watch.stop()
            false
        }
    }

    private fun stopProfileWatch() {
        profileWatch?.stop()
        profileWatch = null
    }

    private fun profileEvent(reason: String) {
        // Count the event before waiting for the monitor: a read that raced it repeats even
        // while this handler is still queued behind the read's lock.
        profileGeneration.incrementAndGet()
        val check = synchronized(this) {
            val grant = profileGrant ?: return
            // A pending or running check reads after this event and consumes it.
            if (profileCheck != null) return
            ProfileCheck(grant).also { profileCheck = it }
        }
        dispatchProfileCheck(check, reason)
    }

    private fun dispatchProfileCheck(check: ProfileCheck, reason: String) {
        try {
            core.bg.execute { runProfileCheck(check, reason) }
        } catch (_: RejectedExecutionException) {
            synchronized(this) { if (profileCheck === check) profileCheck = null }
        }
    }

    private fun runProfileCheck(check: ProfileCheck, reason: String) {
        var retire: ProfileGrant? = null
        var retireReason = reason
        try {
            synchronized(this) {
                if (profileCheck !== check) return
                val grant = check.grant
                if (!live(grant)) return
                val source = LauncherProfileSource(core.ctx, core.ctx.packageName) { live(grant) }
                val rows = stableProfileSample(
                    read = {
                        runCatching {
                            profileEntries(source, Build.VERSION.SDK_INT, true, core.ctx.packageName, grant.access)
                        }.getOrDefault(emptyList())
                    },
                    generation = { profileGeneration.get() },
                    authorized = { live(grant) },
                )
                if (!live(grant)) return
                if (rows == null) {
                    retire = grant
                    retireReason = "$reason-busy"
                } else if (profileCatalogChanged(profileRows, rows)) {
                    retire = grant
                    retireReason = reason
                }
            }
        } finally {
            synchronized(this) { if (profileCheck === check) profileCheck = null }
            retire?.let { retireProfileCatalog(it, retireReason) }
        }
    }

    // The caller holds this monitor: the grant is the published one, its tenure still holds
    // and the store still carries its revision.
    private fun live(grant: ProfileGrant): Boolean = profileGrant === grant && profileCatalogAvailable() &&
        core.link.holds(grant.route) && core.store.profileConsent(core.link.host) == grant.revision

    // Retire only the publication this failed request was authorized for, on its exact route.
    private fun withdrawProfileCatalog(request: Request, reason: String) {
        val grant = synchronized(this) {
            profileGrant?.takeIf {
                it.revision == request.profileRevision && it.route.marker === request.route.marker &&
                    it.route.revision === request.route.revision
            }
        } ?: return
        retireProfileCatalog(grant, reason)
    }

    internal fun retireProfileCatalog(grant: ProfileGrant, reason: String): Boolean {
        val retired = synchronized(this) {
            if (profileGrant !== grant || !core.link.holds(grant.route)) return false
            // Compare and rotate the expected revision as one operation: a concurrent Off and On
            // creates a replacement grant that this retired read must not invalidate.
            if (core.store.rotateProfileAppsConsent(core.link.host, grant.revision) == null) return false
            releaseProfileLocked()
            true
        }
        if (!retired) return false
        Log.i("PhoneApps", "Profile catalog retired reason=$reason")
        core.changed()
        core.info.sendInfo(false)
        return true
    }

    @Suppress("DEPRECATION")
    private fun ResolveInfo.metadata(id: String): List<String> {
        val activity = activityInfo
        val application = activity?.applicationInfo
        val pm = core.ctx.packageManager
        val pkg = runCatching { pm.getPackageInfo(id, 0) }.getOrNull()
        val resolvedIcon = if (application != null) iconResource.toString() else ""
        return listOf(id, activity?.name.orEmpty(), "${pkg?.lastUpdateTime}",
            "${pkg?.longVersionCode}", labelRes.toString(), "${activity?.labelRes}",
            nonLocalizedLabel?.toString().orEmpty(), resolvedIcon, "${application?.icon}")
    }

    private fun icon(d: Drawable, size: Int): String {
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        d.setBounds(0, 0, size, size)
        d.draw(c)
        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
        return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }
}

// While a profile catalog is published, a package, profile or user change asks for one bounded
// re-read. Registration runs on a known Looper and its success is checked: a watch that covers
// only one event class is not enough, because the other class would then be missed silently.
// With no complete observation the caller withholds the catalog instead of leaving stale rows up.
private class ProfileWatch(ctx: Context, private val event: (String) -> Unit) {
    private val app = ctx.applicationContext
    private val launcher = app.getSystemService(LauncherApps::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val callback = object : LauncherApps.Callback() {
        override fun onPackageAdded(packageName: String, user: UserHandle) = event("package-added")
        override fun onPackageChanged(packageName: String, user: UserHandle) = event("package-changed")
        override fun onPackageRemoved(packageName: String, user: UserHandle) = event("package-removed")
        override fun onPackagesAvailable(packageNames: Array<String>, user: UserHandle, replacing: Boolean) =
            event("packages-available")
        override fun onPackagesUnavailable(packageNames: Array<String>, user: UserHandle, replacing: Boolean) =
            event("packages-unavailable")
        override fun onUserConfigChanged(user: LauncherUserInfo) = event("user-config")
    }
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = event(intent.action.orEmpty())
    }
    private var started = false
    private var callbackRegistered = false
    private var receiverRegistered = false

    fun healthy(): Boolean = callbackRegistered && receiverRegistered

    fun start(): Boolean {
        if (started) return healthy()
        started = true
        // The two-argument registration uses a known Looper: the caller may be an executor
        // thread, where the one-argument form throws on implementations that need a Handler.
        if (launcher != null) callbackRegistered = runCatching {
            launcher.registerCallback(callback, main)
            true
        }.getOrDefault(false)
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_MANAGED_PROFILE_ADDED)
            addAction(Intent.ACTION_MANAGED_PROFILE_REMOVED)
            addAction(Intent.ACTION_MANAGED_PROFILE_AVAILABLE)
            addAction(Intent.ACTION_MANAGED_PROFILE_UNAVAILABLE)
            addAction(Intent.ACTION_USER_UNLOCKED)
            // The parent user can be switched while its profiles stay running and readable.
            addAction(Intent.ACTION_USER_FOREGROUND)
            addAction(Intent.ACTION_USER_BACKGROUND)
        }
        receiverRegistered = runCatching {
            if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
            else @Suppress("DEPRECATION") app.registerReceiver(receiver, filter)
            true
        }.getOrDefault(false)
        return healthy()
    }

    fun stop() {
        if (!started) return
        started = false
        if (callbackRegistered) runCatching { launcher?.unregisterCallback(callback) }
        if (receiverRegistered) runCatching { app.unregisterReceiver(receiver) }
        callbackRegistered = false
        receiverRegistered = false
    }
}
