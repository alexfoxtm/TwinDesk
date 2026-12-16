// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The header under the rail (MainActivity.render): the status line above the page, the computer line
// under the logo, the connection dot's colour and spoken state, and whether that status is announced.
// Pure values, so what a push changes can be checked without a view: a ping moves only the link line
// (its ms), never the status or the dot, and the link line is never a live region.
package com.twindesk.tv

internal data class Chrome(val status: String, val link: String, val dot: Int, val dotState: String, val live: Boolean)

internal object ChromeLine {
    val GREEN = 0xFF34C759.toInt()
    val AMBER = 0xFFFFB020.toInt()
    val GREY = 0xFF6E6E76.toInt()

    fun of(
        pairingName: String?, phonePairName: String?, connected: Boolean, phoneConnected: Boolean, connecting: Boolean,
        message: String, discoveryError: String, hostName: String?, rttMs: Long?, phoneName: String,
    ): Chrome {
        val pairing = pairingName != null || phonePairName != null
        val status = when {
            pairingName != null -> "Pairing with $pairingName"
            phonePairName != null -> "Pairing with $phonePairName"
            connected -> ""
            connecting -> "Connecting to ${hostName ?: "your computer"}…"
            message.isNotEmpty() -> message
            discoveryError.isNotEmpty() -> discoveryError
            else -> "Not connected. Open TwinDesk on your computer, on the same network as this TV."
        }
        val link = when {
            connected -> (hostName ?: "Connected") + (rttMs?.let { ", $it ms" } ?: "")
            phoneConnected -> phoneName
            pairing -> "Pairing"
            connecting -> "Connecting…"
            else -> "Not connected"
        }
        val dot = when { connected || phoneConnected -> GREEN; connecting || pairing -> AMBER; else -> GREY }
        val dotState = when {
            connected || phoneConnected -> "Connected"
            pairing -> "Pairing"
            connecting -> "Connecting"
            else -> "Not connected"
        }
        // Only a pairing result or an error is announced: the ping line changes every second.
        val live = pairing || message.isNotEmpty() || discoveryError.isNotEmpty()
        return Chrome(status, link, dot, dotState, live)
    }
}
