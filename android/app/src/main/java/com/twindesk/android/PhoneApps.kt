// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.Intent
import android.content.pm.ResolveInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Drawable
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.security.MessageDigest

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

internal fun phoneAppsResponse(
    version: String, known: String?, requestId: String? = null, budget: Int = APP_PAYLOAD_BUDGET,
    rows: () -> List<PhoneAppRow>, icon: ((Int, Int) -> String)? = null,
): JSONObject {
    val response = msg(Proto.T.PHONE_APPS, "version" to version)
    if (requestId != null) response.put("requestId", requestId)
    if (known == version) return response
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

private fun iconBytes(image: String): Int =
    JSONObject().put("icon", image).toString().toByteArray(Charsets.UTF_8).size - 1 // braces replaced by a comma

class Apps(core: Core) : Feature(core) {
    private data class Request(val route: Link.TrustedRoute, val version: String?, val id: String?, val compact: Boolean)
    private var pending: Request? = null
    private var running = false

    fun onMessage(t: String, m: JSONObject, route: Link.TrustedRoute?): Boolean {
        if (t != Proto.T.PHONE_APPS_LIST) return false
        if (route != null && core.link.accepts(route)) {
            val id = (m.opt("requestId") as? String)?.takeIf { it.length in 1..64 }
            enqueue(Request(route, m.opt("version") as? String, id, m.opt("compact") == true))
        }
        return true
    }

    @Synchronized private fun enqueue(request: Request) {
        pending = request
        if (!running) next()
    }

    @Synchronized private fun next() {
        val request = pending
        running = request != null
        if (request == null) return
        pending = null
        core.bg.execute {
            try { respond(request) } finally { next() }
        }
    }

    private fun respond(request: Request) {
        if (!core.link.accepts(request.route)) return
        val pm = core.ctx.packageManager
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = pm.queryIntentActivities(main, 0)
            .filter { it.activityInfo.packageName != core.ctx.packageName && it.activityInfo.packageName.length <= 200 }
            .distinctBy { it.activityInfo.packageName }.take(2000)
        val icons = !core.link.ble && !request.compact
        // If a package changes while making its response, the next request recomputes this digest.
        val config = core.ctx.resources.configuration
        val metadata = apps.map {
            if (!core.link.accepts(request.route)) return
            it.metadata()
        }
        val version = phoneAppsVersion(listOf("budget-v1", config.locales.toLanguageTags(), config.uiMode.toString(),
            config.densityDpi.toString(), config.colorMode.toString(), icons.toString()), metadata)
        val response = phoneAppsResponse(version, request.version, request.id, rows = {
            apps.map { ri ->
                val id = ri.activityInfo.packageName
                val name = runCatching { ri.loadLabel(pm).toString().take(100) }.getOrDefault(id)
                PhoneAppRow(id, name)
            }
        }, icon = if (!icons) null else { index, share ->
            if (core.link.accepts(request.route)) runCatching {
                val drawable = apps[index].loadIcon(pm)
                val full = icon(drawable, 96)
                if (iconBytes(full) <= share && full.length < ICON_FIELD_BUDGET) full else icon(drawable, 48)
            }.getOrDefault("") else ""
        })
        if (!core.link.accepts(request.route)) return
        val sent = core.link.sendFor(request.route, response)
        if (!sent) Log.w("PhoneApps", "Inventory response was not queued")
    }

    @Suppress("DEPRECATION")
    private fun ResolveInfo.metadata(): List<String> {
        val activity = activityInfo
        val pm = core.ctx.packageManager
        val pkg = runCatching { pm.getPackageInfo(activity.packageName, 0) }.getOrNull()
        return listOf(activity.packageName, activity.name, pkg?.lastUpdateTime.toString(),
            pkg?.longVersionCode.toString(), labelRes.toString(), activity.labelRes.toString(),
            nonLocalizedLabel.toString(), iconResource.toString(), activity.applicationInfo.icon.toString())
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
