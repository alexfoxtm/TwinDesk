// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.runtime.Composable
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import kotlinx.coroutines.flow.MutableStateFlow

internal enum class ConnectionCloseReason {
    LOCAL, INTERRUPTED, ASLEEP, REPLACED, RELEASED, BAD_PAIRING, IDENTITY, VERSION, PAUSED;

    companion object {
        fun from(code: String?, identity: Boolean): ConnectionCloseReason = when {
            identity -> IDENTITY
            code == "local" -> LOCAL
            code == "asleep" -> ASLEEP
            code == "replaced" -> REPLACED
            code == "released" -> RELEASED
            code == "bad_token" -> BAD_PAIRING
            code == "version_mismatch" -> VERSION
            code == "paused" -> PAUSED
            else -> INTERRUPTED
        }
    }
}

internal data class ConnectionCloseObservation(
    val id: String,
    val fingerprint: String,
    val reason: ConnectionCloseReason,
    val at: Long,
)

// One process-local observation. Reconnecting the same pair keeps the reason available;
// selecting another pair discards it before a new dial can publish state.
internal class ConnectionObservations {
    @Volatile private var last: ConnectionCloseObservation? = null

    fun select(id: String, fingerprint: String) {
        if (last?.let { it.id != id || it.fingerprint != fingerprint } == true) last = null
    }

    fun closed(id: String, fingerprint: String, code: String?, identity: Boolean, at: Long) {
        last = ConnectionCloseObservation(id, fingerprint, ConnectionCloseReason.from(code, identity), at)
    }

    fun forPair(id: String, fingerprint: String): ConnectionCloseObservation? =
        last?.takeIf { it.id == id && it.fingerprint == fingerprint }
}

// The Doctor's Check, at most this long (docs/protocol.md "Connection Doctor"). A reply at
// exactly this age is late, the same boundary as the computers (shared/connection-doctor-session.js).
internal const val ROUND_TRIP_CHECK_MS = 5000L

// What the Doctor's round-trip row shows. Published as its own observable value: a Check's
// progress must not go through Link.Events.onChange(), which also nudges the heartbeat.
internal data class RoundTripView(
    val phase: RoundTripCheck.Phase,
    val ms: Long? = null,
    val failure: RoundTripCheck.Failure = RoundTripCheck.Failure.NONE,
)

// One user-requested Check on the live session: a ping whose ts is an opaque token, timed by the
// pong that echoes it, on the exact socket that carried it. The computers do the same
// (shared/connection-doctor-session.js). A token is a string, so a regular heartbeat's numeric ts
// can never be mistaken for it, and no echo ever replaces the passive rttMs.
internal class RoundTripCheck {
    enum class Phase { IDLE, WAITING, MEASURED, FAILED }
    enum class Failure { NONE, TIMEOUT, SEND }

    @Volatile var phase = Phase.IDLE
        private set
    @Volatile var ms: Long? = null
        private set
    @Volatile var failure = Failure.NONE
        private set

    // Read by the Doctor in its own Compose scope. Recomposition of that row is its only effect.
    val view = MutableStateFlow(RoundTripView(Phase.IDLE))

    val waiting get() = phase == Phase.WAITING

    private var token = ""
    private var socket: Any? = null
    private var startedAt = 0L
    private var expiredAt = 0L

    private fun publish() {
        view.value = RoundTripView(phase, ms, failure)
    }

    // false while another Check is still waiting: one Check at a time.
    @Synchronized fun start(socket: Any, token: String, now: Long): Boolean {
        if (phase == Phase.WAITING || token.isEmpty()) return false
        this.token = token
        this.socket = socket
        startedAt = now
        expiredAt = 0L
        ms = null
        failure = Failure.NONE
        phase = Phase.WAITING
        publish()
        return true
    }

    // A pong's echoed ts on the socket it arrived on, at its monotonic arrival. Only this Check's
    // token, on its pinned socket and inside the deadline, is a measurement. A stale, foreign or
    // late echo changes nothing (a late one is the deadline's failure).
    @Synchronized fun pong(ts: Any?, socket: Any, arrivedAt: Long): Boolean {
        if (ts !is String || ts != token) return false
        if (socket !== this.socket) return false
        val elapsed = arrivedAt - startedAt
        if (phase == Phase.WAITING) {
            if (elapsed < 0 || elapsed >= ROUND_TRIP_CHECK_MS) {
                phase = Phase.FAILED
                failure = Failure.TIMEOUT
                publish()
                return true
            }
            ms = elapsed
            phase = Phase.MEASURED
            publish()
            return true
        }
        // The deadline runs on the main looper while this echo is correlated on the socket's own
        // thread. An arrival inside the deadline that is correlated after the timer is still the
        // measurement; exactly the deadline is late either way. Only a timeout can be completed
        // like this, and only on the socket and token the timer already named.
        if (phase == Phase.FAILED && failure == Failure.TIMEOUT && expiredAt > 0L &&
            arrivedAt < expiredAt && elapsed >= 0 && elapsed < ROUND_TRIP_CHECK_MS) {
            ms = elapsed
            failure = Failure.NONE
            phase = Phase.MEASURED
            publish()
            return true
        }
        return false
    }

    // The deadline fired at `now`: it owns the Check only if it is still the same one on the same
    // socket. `now` lets a timely echo correlated after it still win (pong); a two-argument call
    // carries no instant and keeps the deadline's result.
    @Synchronized fun expire(socket: Any, token: String, now: Long = 0L): Boolean {
        if (phase != Phase.WAITING || socket !== this.socket || token != this.token) return false
        expiredAt = now
        phase = Phase.FAILED
        failure = Failure.TIMEOUT
        publish()
        return true
    }

    // The ping could not be written: say so instead of falling back to the passive reading.
    @Synchronized fun sendFailed(): Boolean {
        if (phase != Phase.WAITING) return false
        phase = Phase.FAILED
        failure = Failure.SEND
        publish()
        return true
    }

    // The Doctor left the screen: a waiting Check is dropped. A finished result stays.
    @Synchronized fun cancel(): Boolean {
        if (phase != Phase.WAITING) return false
        phase = Phase.IDLE
        socket = null
        token = ""
        expiredAt = 0L
        publish()
        return true
    }

    // The route is gone or replaced: nothing from it stays on screen.
    @Synchronized fun clear() {
        phase = Phase.IDLE
        ms = null
        failure = Failure.NONE
        socket = null
        token = ""
        expiredAt = 0L
        publish()
    }
}

// A pong's echoed ts for the passive round trip: only the heartbeat's number is a sample. An
// opaque string is a Check's echo (this phone's or a computer's) and never replaces it.
internal fun passiveRtt(receivedAt: Long, ts: Any?): Long? = (ts as? Number)?.let { maxOf(0, receivedAt - it.toLong()) }

internal fun doctorTransport(core: Core): String {
    val link = core.link
    val endpoint = if (link.connected) link.endpoint() else null
    return when {
        !link.connected -> tr("Not connected")
        link.wired -> "USB"
        link.embedded -> tr("TwinDesk Network")
        link.ble -> tr("Bluetooth")
        endpoint?.first == "127.0.0.1" && endpoint.second in Relay.ports -> tr("Your own relay")
        Tailnet.isTailnet(endpoint?.first.orEmpty()) -> "Tailscale"
        else -> tr(core.net.via)
    }
}

internal fun doctorFeaturePermission(connected: Boolean, enabled: Boolean?, permission: String?): String = when {
    !connected -> "Not connected"
    enabled == null -> "Unknown"
    !enabled -> "Settings on the computer"
    permission == "ok" -> "Ready"
    permission == "partial" -> "Limited"
    permission == "none" -> "Not supported"
    permission == "ask" -> "Allow Messages access in Android settings"
    else -> "Unknown"
}

// Only observations from the primary authenticated route are shown as current capabilities.
@Composable
internal fun ConnectionFeatureRows(core: Core, onOpenPage: ((String) -> Unit)? = null) {
    val link = core.link
    val route = link.currentTrustedRoute()
    val connected = route != null && link.accepts(route)
    val mediaReady = connected && (!link.embedded || link.embeddedMediaReady(route!!))
    val adb = core.adb
    val bridgeCurrent = connected && link.accepts(adb.doctorBridgeRoute)
    val adbStatus = when {
        !connected -> tr("Not connected")
        bridgeCurrent && adb.bridge == "ready" -> if (adb.inputBlocked) tr("Limited") else tr("Ready")
        link.ble -> tr("Waiting for Wi-Fi")
        adb.off -> tr("Wireless debugging is off")
        bridgeCurrent && adb.bridgeMessage.isNotEmpty() -> adb.bridgeMessage
        else -> tr("Unknown")
    }
    SettingsRow(tr("Wireless debugging"), adbStatus) {
        if (connected && (!bridgeCurrent || adb.bridge != "ready")) DoctorOpen(tr("Open settings")) { adb.openSettings() }
    }
    val phoneScreen = when {
        !connected -> tr("Not connected")
        core.mirror.error.isNotEmpty() -> core.mirror.error
        core.mirror.on || (bridgeCurrent && adb.bridge == "ready") -> tr("Ready")
        link.ble -> tr("Waiting for Wi-Fi")
        !mediaReady -> tr("Waiting for TwinDesk Network media")
        else -> tr("Settings on the computer")
    }
    SettingsRow(tr("Phone screen"), phoneScreen)
    val screen = core.screen.state
    val computerScreen = when {
        !connected -> tr("Not connected")
        !core.moduleOn("screen") -> tr("Off")
        core.screen.videoPlaying -> tr("Ready")
        link.ble -> tr("Waiting for Wi-Fi")
        !mediaReady -> tr("Waiting for TwinDesk Network media")
        core.screen.videoUnavailable -> tr("Not supported")
        screen == null -> tr("Unknown")
        !screen.optBoolean("on") || screen.opt("remote") == false -> tr("Settings on the computer")
        else -> tr("Ready")
    }
    SettingsRow(tr("Screen"), computerScreen) {
        if (connected && core.moduleOn("screen") && onOpenPage != null) DoctorOpen(tr("Open")) { onOpenPage("screen") }
    }
    val files = when {
        !connected -> tr("Not connected")
        !core.moduleOn("files") -> tr("Off")
        link.ble -> tr("Waiting for Wi-Fi")
        else -> tr("Ready")
    }
    SettingsRow(tr("File Sharing"), files) {
        if (connected && core.moduleOn("files") && onOpenPage != null) DoctorOpen(tr("Open")) { onOpenPage("files") }
    }
    val messages = doctorFeaturePermission(connected, core.hub.messagesOn.takeIf { core.hub.peer }, core.hub.perm("messages"))
    val messageHint = when {
        !core.moduleOn("messages") -> tr("Off")
        messages == "Allow Messages access in Android settings" -> tr("Allow Messages access in Android settings")
        else -> tr(messages)
    }
    SettingsRow(tr("Messages"), messageHint) {
        if (connected && core.moduleOn("messages") && core.hub.messagesOn && core.hub.perm("messages") == "ask") DoctorOpen(tr("Open settings")) {
            core.ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${core.ctx.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } else if (connected && core.moduleOn("messages") && onOpenPage != null) DoctorOpen(tr("Open")) { onOpenPage("messages") }
    }
}

@Composable
private fun DoctorOpen(label: String, action: () -> Unit) {
    TextButton(onClick = action) { Text(label, color = pal.accent) }
}
