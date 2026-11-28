// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.json.JSONObject

private val FILE_TARGET_ID = Regex("[A-Za-z0-9._-]{1,64}")

// A connected computer advertises its eligible desktop destinations on the authenticated control route.
internal fun parseFileTargets(message: JSONObject, route: Link.TrustedRoute): List<Files.Destination>? {
    val targets = message.optJSONArray("targets") ?: return null
    if (targets.length() > 16) return null
    val ids = mutableSetOf<String>()
    val result = mutableListOf<Files.Destination>()
    for (i in 0 until targets.length()) {
        val target = targets.optJSONObject(i) ?: return null
        val id = target.opt("id") as? String ?: return null
        val name = target.opt("name") as? String ?: return null
        if (!FILE_TARGET_ID.matches(id) || id == route.id || !ids.add(id) ||
            name.isBlank() || name.length > 128 || name.any { it.isISOControl() }) return null
        result.add(Files.Destination(route, id, name))
    }
    return result
}
