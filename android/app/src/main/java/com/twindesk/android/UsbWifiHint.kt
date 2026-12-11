// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

// Connection's row for a cable session whose computer is missing from a live LAN scan.
// Discovery.list() is empty when the scan is off and when the computer is absent. USB cable
// only stops the scan, so an empty list must not warn by itself. discoveryRunning is
// Discovery.running. hostId is Link.host.id, the same id a beacon stores in Discovery.found.
// lanBlocked is Discovery.lanBlocked, passed from MainActivity's Connection page. Android is
// refusing TwinDesk's packets, so an empty list is not a different Wi-Fi. LanBlockedNote on
// that same page is the message for the block. This row stays hidden then: it would tell
// someone to join a Wi-Fi they are already on.
internal fun showUsbWifiHint(
    wired: Boolean,
    discoveryRunning: Boolean,
    hostId: String?,
    nearbyIds: Iterable<String>,
    lanBlocked: Boolean,
): Boolean {
    if (!wired || !discoveryRunning || lanBlocked) return false
    val id = hostId?.takeIf { it.isNotEmpty() } ?: return false
    return nearbyIds.none { it == id }
}
