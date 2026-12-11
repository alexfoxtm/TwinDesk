// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

// Connection's row for a cable session whose computer is missing from a live LAN scan.
// Discovery.list() is empty when the scan is off and when the computer is absent. USB cable
// only stops the scan, so an empty list must not warn by itself. discoveryRunning is
// Discovery.running. hostId is Link.host.id, the same id a beacon stores in Discovery.found.
internal fun showUsbWifiHint(
    wired: Boolean,
    discoveryRunning: Boolean,
    hostId: String?,
    nearbyIds: Iterable<String>,
): Boolean {
    if (!wired || !discoveryRunning) return false
    val id = hostId?.takeIf { it.isNotEmpty() } ?: return false
    return nearbyIds.none { it == id }
}
