// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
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
    val allowed = LinkedHashMap<String, String>()
    val rejected = HashSet<String>()
    for (i in 0 until array.length()) {
        val entry = array.optJSONObject(i) ?: continue
        val key = entry.opt("key") as? String ?: continue
        val kind = entry.opt("kind") as? String ?: continue
        if (!profileAccessKey.matches(key) || (kind != "managed" && kind != "clone") || key in rejected) continue
        if (allowed.containsKey(key)) {
            allowed.remove(key)
            rejected.add(key)
        } else allowed[key] = kind
    }
    return allowed
}

// A pause can arrive while app details are read. Sample again when an observed event landed
// during the read, and withhold the catalog rather than publish rows that may already be stale.
internal fun stableProfileSample(read: () -> List<ProfileRow>, generation: () -> Long, attempts: Int = 3): List<ProfileRow>? {
    repeat(attempts) {
        val before = generation()
        val rows = read()
        if (generation() == before) return rows
    }
    return null
}

// A dirty bit set while one check runs gets its own trailing read instead of being dropped.
internal fun stableProfileCheck(read: () -> List<ProfileRow>, dirty: () -> Boolean, attempts: Int = 3): List<ProfileRow>? {
    repeat(attempts) {
        val rows = read()
        if (!dirty()) return rows
    }
    return null
}

@RequiresApi(35)
private class LauncherProfileSource(ctx: Context, private val pkg: String? = null) : ProfileSource<UserHandle> {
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
    override fun apps(handle: UserHandle): List<ProfileAppRow> = launcher.getActivityList(pkg, handle).map {
        ProfileAppRow(it.componentName.packageName, it.label.toString(), it.componentName.flattenToShortString())
    }
}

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
    @Volatile private var profileGrant: ProfileGrant? = null
    @Volatile private var profileRows: List<ProfileRow> = emptyList()
    @Volatile private var profileGeneration = 0L
    private var profileCheckPending = false
    private var profileCheckDirty = false
    private var profileWatch: ProfileWatch? = null

    internal fun captureNotificationProfile(): ProfileGrant? {
        val grant = profileGrant ?: return null
        return core.store.withProfileConsent(core.link.host) { revision ->
            grant.takeIf { it === profileGrant && it.revision == revision && core.link.accepts(it.route) }
        }
    }

    // General › Permissions: one switch, bound to the Mac, saved pairing and socket tenure that
    // were displayed when it was drawn. A callback delivered after a handoff is refused. "Off"
    // removes only the grant that was on screen, never a replacement one, and still works while
    // disconnected.
    fun setProfileConsent(on: Boolean, host: Host?, route: Link.TrustedRoute?, shownRevision: String?) {
        val changed = if (on) {
            core.link.onHeldRoute(route) {
                if (host == null || route == null || route.id != host.id || route.fp != host.fp) false
                else core.store.setProfileAppsConsent(true, host)
            } ?: false
        } else core.store.setProfileAppsConsent(false, host, shownRevision)
        if (!changed) return
        synchronized(this) {
            profileGrant = null
            profileRows = emptyList()
            stopProfileWatch()
        }
        core.changed()
        core.info.sendInfo(false)
    }

    // A promotion or fallback changes the socket tenure: old catalog work is retired and the Mac
    // hears phone.info again on the new tenure so it can request a fresh catalog.
    fun onRouteResumed() {
        synchronized(this) {
            profileGrant = null
            profileRows = emptyList()
            stopProfileWatch()
        }
    }

    override fun onClosed() {
        synchronized(this) {
            profileGrant = null
            profileRows = emptyList()
            stopProfileWatch()
        }
    }

    internal fun sendNotification(marker: Any, payload: JSONObject, poster: UserHandle?, pkg: String,
        grant: ProfileGrant?, allowed: () -> Boolean): Boolean {
        if (grant != null && grant.route.marker === marker && core.link.accepts(grant.route) &&
            profileNotificationAvailable() && Build.VERSION.SDK_INT >= 35 && payload.opt("user") == "other" && poster != null &&
            core.store.withProfileConsent(core.link.host) { it == grant.revision && profileGrant === grant }) {
            val key = runCatching {
                val source = LauncherProfileSource(core.ctx, pkg)
                val rows = profileEntries(source, Build.VERSION.SDK_INT, true, core.ctx.packageName, grant.access)
                notifProfile(rows, source.serial(poster))?.takeIf { serial -> // grid-only: never activates
                    rows.any { it.key == serial && it.apps.any { app -> app.id == pkg } }
                }
            }.getOrNull()
            if (key != null) {
                val sent = core.store.withProfileConsent(core.link.host) { revision ->
                    if (revision != grant.revision || profileGrant !== grant || !core.link.accepts(grant.route)) {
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
        val profiles = request.profileRevision?.let { revision ->
            if (!profileCatalogAvailable() || core.store.profileConsent(core.link.host) != revision ||
                !working(request, "profiles")) return
            val ctx = core.ctx
            // Observe before sampling: an event during the read bumps the generation and the
            // sample is repeated, so a pause between enumeration and publication cannot slip by.
            if (!ensureProfileWatch()) {
                withdrawProfileCatalog(revision, "watch-unavailable")
                return@let null
            }
            val entries = stableProfileSample(
                read = {
                    runCatching {
                        profileEntries(LauncherProfileSource(ctx), Build.VERSION.SDK_INT, true, ctx.packageName,
                            request.profileAccess)
                    }.getOrDefault(emptyList())
                },
                generation = { profileGeneration },
            )
            if (entries == null) {
                withdrawProfileCatalog(revision, "unstable")
                return@let null
            }
            if (!working(request, "profiles-final") || core.store.profileConsent(core.link.host) != revision) return
            ProfileAppsInventory(revision, profileAppsPayload(entries), entries)
        }
        if (profiles == null && request.profileRevision != null) synchronized(this) {
            if (profileGrant == null) stopProfileWatch()
        }
        val configuration = listOf("budget-v1", config.locales.toLanguageTags(), config.uiMode.toString(),
            config.densityDpi.toString(), config.colorMode.toString(), icons.toString())
        val version = phoneAppsVersion(if (profiles == null) configuration else configuration + listOf("profiles-v1", profiles.rows.toString()), metadata)
        var labelFailure = false
        var iconFailure = false
        var aborted = false
        val response = phoneAppsResponse(version, request.version, request.id, rows = {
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
        }, profiles = profiles)
        if (aborted || !working(request, "send")) return
        val sent = if (profiles == null) core.link.sendFor(request.route, response) else synchronized(this) {
            if (!working(request, "profile-send")) return
            core.store.publishProfileApps(core.link.host, profiles.revision) {
                if (!core.link.sendFor(request.route, response)) return@publishProfileApps false
                profileGrant = ProfileGrant(request.route, profiles.revision, request.profileAccess)
                profileRows = profiles.entries
                true
            }
        }
        if (!sent) {
            synchronized(this) { if (profileGrant == null) stopProfileWatch() }
            Log.w("PhoneApps", "Inventory dropped reason=publication-rejected requestId=${request.logId} routeAccepted=${core.link.accepts(request.route)}")
        }
    }

    // Observe before sampling and keep observing while a catalog is published. Every event bumps
    // the generation a sample checks, and a published grant gets one bounded re-read.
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
        profileGeneration++
        profileGrant?.let { checkProfiles(it, reason) }
    }

    private fun checkProfiles(grant: ProfileGrant, reason: String) {
        synchronized(this) {
            if (profileCheckPending) {
                // A trailing read after the running check instead of dropping this event.
                profileCheckDirty = true
                return
            }
            profileCheckPending = true
        }
        try {
            core.bg.execute {
                try {
                    val rows = stableProfileCheck(
                        read = {
                            synchronized(this) { profileCheckDirty = false }
                            runCatching {
                                profileEntries(LauncherProfileSource(core.ctx), Build.VERSION.SDK_INT, true,
                                    core.ctx.packageName, grant.access)
                            }.getOrDefault(emptyList())
                        },
                        dirty = { synchronized(this) { profileCheckDirty } },
                    )
                    // The exact grant object and its tenure, not just the revision: a newer
                    // publication under the same revision must not be retired by this read.
                    if (!profileCatalogAvailable() || profileGrant !== grant || !core.link.holds(grant.route) ||
                        core.store.profileConsent(core.link.host) != grant.revision) return@execute
                    if (rows == null) retireProfileCatalog(grant, "$reason-busy")
                    else if (profileCatalogChanged(profileRows, rows)) retireProfileCatalog(grant, reason)
                } finally {
                    synchronized(this) {
                        profileCheckPending = false
                        if (profileCheckDirty) profileGrant?.let { checkProfiles(it, "$reason-trailing") }
                    }
                }
            }
        } catch (_: RejectedExecutionException) {
            synchronized(this) { profileCheckPending = false }
        }
    }

    private fun withdrawProfileCatalog(revision: String, reason: String) {
        synchronized(this) {
            if (profileGrant?.revision == revision) {
                profileGrant = null
                profileRows = emptyList()
                stopProfileWatch()
            }
        }
        if (core.store.profileConsent(core.link.host) == revision && core.store.rotateProfileAppsConsent(core.link.host) != null) {
            Log.i("PhoneApps", "Profile catalog withdrawn reason=$reason")
            core.info.sendInfo(false)
        }
    }

    internal fun retireProfileCatalog(grant: ProfileGrant, reason: String): Boolean = synchronized(this) {
        if (profileGrant !== grant || !core.link.holds(grant.route)) return@synchronized false
        if (core.store.rotateProfileAppsConsent(core.link.host) == null) return@synchronized false
        profileGrant = null
        profileRows = emptyList()
        stopProfileWatch()
        Log.i("PhoneApps", "Profile catalog retired reason=$reason")
        core.info.sendInfo(false)
        true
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

// While a profile catalog is published, a package or profile change only asks for one bounded
// re-read. Registration runs on a known Looper and its success is checked: with no observation
// at all the caller withdraws the catalog instead of leaving stale rows up.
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

    fun healthy(): Boolean = callbackRegistered || receiverRegistered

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
