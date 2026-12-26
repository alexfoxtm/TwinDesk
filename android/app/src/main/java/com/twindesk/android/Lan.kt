// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A computer's LAN addresses (welcome "lan" and "lanPort", shared/lanaddrs.js, #287): on a network that
// drops broadcasts (campus, office, guest Wi-Fi), discovery never sees the computer, so a session that
// came through Bluetooth stayed there. With these the phone dials the computer on the Wi-Fi itself, the
// addresses that share this phone's network first; a dial that fails leaves the session on Bluetooth.
package com.twindesk.android

import org.json.JSONArray

object Lan {
    private const val MAX = 3

    fun isPrivate(a: String): Boolean {
        val o = v4Octets(a) ?: return false
        val b1 = o[0]
        val b2 = o[1]
        return b1 == 10 || (b1 == 172 && b2 in 16..31) || (b1 == 192 && b2 == 168)
    }

    // 169.254.1.0 to 169.254.254.255 (RFC 3927): two devices on a network with no DHCP server (from PR #294).
    fun isLinkLocal(a: String): Boolean {
        val o = v4Octets(a) ?: return false
        return o[0] == 169 && o[1] == 254 && o[2] in 1..254 && o[3] in 0..255
    }

    private fun usable(a: String) = isPrivate(a) || isLinkLocal(a)

    fun clean(a: JSONArray?): List<String> {
        if (a == null) return emptyList()
        return clean((0 until a.length()).map { a.optString(it) })
    }

    fun clean(a: List<String>): List<String> = a.filter { usable(it) }.distinct().take(MAX)

    // This phone's private and link-local IPv4 addresses now (its Wi-Fi's).
    fun mine(): List<String> = runCatching {
        java.net.NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().filter { it.isUp && !it.isLoopback }
            .flatMap { n -> n.inetAddresses.toList().mapNotNull { it.hostAddress?.substringBefore('%') } }
            .filter { usable(it) }
    }.getOrDefault(emptyList())

    // The computer's addresses this phone may reach: on its network (the first two parts alike: a /16 or
    // narrower, as most LANs), nearest first. None when the phone has no private address (mobile data).
    fun reachable(lan: List<String>, mine: List<String> = mine()): List<String> {
        if (mine.isEmpty()) return emptyList()
        val first = ArrayList<String>()
        val second = ArrayList<String>()
        for (a in lan) {
            var near = false
            var close = false
            for (m in mine) {
                if (!near && prefixDot(a, m, twoOctetPrefixLen(m))) near = true
                if (!close && prefixDot(a, m, threeOctetPrefixLen(m))) close = true
            }
            if (!near) continue
            if (close) first.add(a) else second.add(a)
        }
        if (first.isEmpty()) return if (second.isEmpty()) emptyList() else second
        if (second.isNotEmpty()) first.addAll(second)
        return first
    }

    // Same addresses the old matcher accepted, including one trailing line break (`$` matches before it).
    private fun v4Octets(a: String): IntArray? {
        var i = 0
        val out = IntArray(4)
        for (part in 0..3) {
            if (i >= a.length || a[i] !in '0'..'9') return null
            var v = 0
            var digits = 0
            while (i < a.length && a[i] in '0'..'9') {
                digits++
                if (digits > 3) return null
                v = v * 10 + (a[i] - '0')
                i++
            }
            out[part] = v
            if (part < 3) {
                if (i >= a.length || a[i] != '.') return null
                i++
            }
        }
        if (!oneLineEnd(a, i)) return null
        return out
    }

    private fun oneLineEnd(s: String, i: Int): Boolean {
        val left = s.length - i
        if (left == 0) return true
        if (left == 2 && s[i] == '\r' && s[i + 1] == '\n') return true
        if (left != 1) return false
        val c = s[i]
        return c == '\n' || c == '\r' || c == '\u0085' || c == '\u2028' || c == '\u2029'
    }

    private fun twoOctetPrefixLen(s: String): Int {
        var dots = 0
        for (i in s.indices) if (s[i] == '.') {
            dots++
            if (dots == 2) return i
        }
        return s.length
    }

    private fun threeOctetPrefixLen(s: String): Int {
        val i = s.lastIndexOf('.')
        return if (i < 0) s.length else i
    }

    private fun prefixDot(a: String, p: String, prefixLen: Int): Boolean {
        val need = prefixLen + 1
        if (a.length < need || p.length < prefixLen) return false
        for (i in 0 until prefixLen) if (a[i] != p[i]) return false
        return a[prefixLen] == '.'
    }
}
