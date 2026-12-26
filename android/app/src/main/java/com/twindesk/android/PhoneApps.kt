// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.LauncherApps
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Build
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

// Keep discovery and its capability off until exact-user launch and capture policy pass on real devices.
private const val PROFILE_WINDOWS_VERIFIED = false

internal fun profileAppsAvailable(): Boolean = PROFILE_WINDOWS_VERIFIED && Build.VERSION.SDK_INT >= 35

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
internal data class ProfileAppsInventory(val revision: String, val rows: JSONArray)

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

// Android escapes '/' in JSON strings. Some JVM serializers leave it alone.
private val slashExtra = JSONObject.quote("/").length - 3

internal fun iconBytes(image: String): Int {
    // A no-wrap PNG data URL is ASCII. Count the field in place, including the leading comma.
    var bytes = ",\"icon\":\"\"".length + image.length
    for (c in image) {
        if (c == '/') bytes += slashExtra
        else if (c !in ' '..'~' || c == '"' || c == '\\' || c == '<')
            return JSONObject().put("icon", image).toString().toByteArray(Charsets.UTF_8).size - 1
    }
    return bytes
}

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
    internal class ProfileGrant(val route: Link.TrustedRoute, val revision: String)
    @Volatile private var profileGrant: ProfileGrant? = null

    internal fun captureNotificationProfile(): ProfileGrant? {
        val grant = profileGrant ?: return null
        return core.store.withProfileAppsConsent { revision ->
            grant.takeIf { it === profileGrant && it.revision == revision && core.link.accepts(it.route) }
        }
    }

    internal fun sendNotification(marker: Any, payload: JSONObject, poster: UserHandle?, pkg: String,
        grant: ProfileGrant?, allowed: () -> Boolean): Boolean {
        if (grant != null && grant.route.marker === marker && core.link.accepts(grant.route) &&
            profileAppsAvailable() && Build.VERSION.SDK_INT >= 35 && payload.opt("user") == "other" && poster != null &&
            core.store.withProfileAppsConsent { it == grant.revision && profileGrant === grant }) {
            val key = runCatching {
                val source = LauncherProfileSource(core.ctx, pkg)
                val rows = profileEntries(source, Build.VERSION.SDK_INT, true, core.ctx.packageName)
                notifProfile(rows, source.serial(poster))?.takeIf { serial ->
                    rows.any { it.key == serial && it.apps.any { app -> app.id == pkg } }
                }
            }.getOrNull()
            if (key != null) {
                val sent = core.store.withProfileAppsConsent { revision ->
                    if (revision != grant.revision || profileGrant !== grant || !core.link.accepts(grant.route)) {
                        return@withProfileAppsConsent null
                    }
                    if (!allowed()) return@withProfileAppsConsent false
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
        val profileRevision: String?) {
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
        val profileRevision = if (id != null && m.opt("profiles") == true && core.link.host?.os == "mac" &&
            profileAppsAvailable()) {
            core.store.withProfileAppsConsent { it?.takeIf { revision -> revision == m.opt("profileRevision") } }
        } else null
        enqueue(Request(route, m.opt("version") as? String, id, compact, profileRevision))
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
        if (!core.link.accepts(request.route)) {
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
            if (Build.VERSION.SDK_INT < 35 || !core.store.withProfileAppsConsent { it == revision } ||
                !working(request, "profiles")) return
            val ctx = core.ctx
            val entries = runCatching {
                profileEntries(LauncherProfileSource(ctx), Build.VERSION.SDK_INT, true, ctx.packageName)
            }.getOrDefault(emptyList())
            ProfileAppsInventory(revision, profileAppsPayload(entries))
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
            core.store.publishProfileApps(profiles.revision) {
                if (!core.link.sendFor(request.route, response)) return@publishProfileApps false
                profileGrant = ProfileGrant(request.route, profiles.revision)
                true
            }
        }
        if (!sent) Log.w("PhoneApps", "Inventory dropped reason=publication-rejected requestId=${request.logId} routeAccepted=${core.link.accepts(request.route)}")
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
