// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the Mac shows about the phone (its sidebar tile and Phone page): model, Android version,
// battery, the screen, the wallpaper's colours and, when Android lets us read it, a small copy
// of the wallpaper itself. The phone's apps for the Mac's app windows (phone.apps), and the state
// of wireless debugging, which the Mac's screen, input and app windows go through (adb.state).
package com.twindesk.android

import android.Manifest
import android.app.KeyguardManager
import android.app.UiModeManager
import android.app.WallpaperManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.hardware.display.DisplayManager
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import androidx.core.content.ContextCompat
import com.twindesk.android.embedded.embeddedMediaKey
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean

// Whether a battery reading just crossed the saved charging limit: only upward, only while
// plugged in, and only with a limit set (0 is off). The first reading of a session has no
// previous level, so a phone already above the limit does not alert. A level at or above the
// limit is the crossing's end, so it does not repeat; dropping below arms it again.
// Plugged, not Android's charging status: a phone held at its limit may report NOT_CHARGING,
// and a level that rises must be charging anyway.
internal fun chargeLimitReached(previous: Int?, current: Int?, plugged: Boolean, limit: Int): Boolean =
    plugged && limit in 1..100 &&
        previous != null && previous in 0 until limit &&
        current != null && current in limit..100

class PhoneInfo(core: Core) : Feature(core) {
    private var battery: Int? = null
    private var charging = false
    private var plugged = false // on a charger, even while Android reports NOT_CHARGING (phone.info)
    private var lastChargeLevel: Int? = null // for the charging limit alert (chargeLimitReached)
    private var wallpaper: String? = null // data URL, made once per wallpaper change
    private var lastSent = ""

    init {
        core.ctx.registerReceiver(object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                val level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
                val scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
                val b = if (level >= 0 && scale > 0) level * 100 / scale else null
                val ch = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1).let { it == BatteryManager.BATTERY_STATUS_CHARGING || it == BatteryManager.BATTERY_STATUS_FULL }
                val onCharger = i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
                if (b != null && b in 0..100) {
                    val limit = core.store.chargeLimit
                    val reached = chargeLimitReached(lastChargeLevel, b, onCharger, limit)
                    lastChargeLevel = b
                    if (reached && !core.store.flag("exited", false)) Notify.chargeLimit(core.ctx, b)
                }
                if (b != battery || ch != charging || onCharger != plugged) {
                    battery = b
                    charging = ch
                    plugged = onCharger
                    sendInfo(false)
                }
            }
        }, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        @Suppress("DEPRECATION")
        core.ctx.registerReceiver(object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                wallpaper = null
                sendInfo(true)
            }
        }, IntentFilter(Intent.ACTION_WALLPAPER_CHANGED))
        core.ctx.getSystemService(DisplayManager::class.java).registerDisplayListener(object : DisplayManager.DisplayListener {
            override fun onDisplayAdded(id: Int) { sendInfo(false) }
            override fun onDisplayRemoved(id: Int) { sendInfo(false) }
            override fun onDisplayChanged(id: Int) { sendInfo(false) }
        }, Handler(Looper.getMainLooper()))
        // DeX on or off changes which display the pointer is on, without a display change of its own.
        val desks = IntentFilter().apply {
            addAction(UiModeManager.ACTION_ENTER_DESK_MODE)
            addAction(UiModeManager.ACTION_EXIT_DESK_MODE)
        }
        ContextCompat.registerReceiver(core.ctx, object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) { sendInfo(false) }
        }, desks, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    private var lastInfoSocket: Any? = null
    private var lastInfoTenure: Any? = null

    override fun onWelcome(host: Host) {
        lastSent = ""
        // The Mac takes a peer that never says otherwise for an older viewer of its screen (and
        // starts sharing): say at once that the phone isn't watching its screen (MacSound tells
        // whether it plays the Mac's sound).
        if (!core.screen.viewing) core.send(msg("screen.policy", "accept" to false))
        sendInfo(true)
    }

    // The display the pointer is drawn on: in DeX the external display, else the tablet's own
    // (PointerDisplay.kt). The Mac keeps the pointer inside these pixels, so it must be the same
    // display the arrow is placed on, or the pointer stops at the tablet's edge.
    fun display(): JSONObject? {
        val d = pointerDisplay(core.ctx) ?: return null
        return JSONObject().put("w", d.width).put("h", d.height).put("rot", d.rotation)
            .put("dpi", d.dpi).put("id", d.id)
    }

    private fun colors(): List<String> {
        val wc = runCatching { WallpaperManager.getInstance(core.ctx).getWallpaperColors(WallpaperManager.FLAG_SYSTEM) }.getOrNull() ?: return emptyList()
        return listOfNotNull(wc.primaryColor, wc.secondaryColor, wc.tertiaryColor).map { "#%06x".format(it.toArgb() and 0xffffff) }
    }

    // The wallpaper image needs storage access on most Android versions; without it the Mac uses the colours.
    private fun wallpaperImage(): String? {
        wallpaper?.let { return it }
        val allowed = Build.VERSION.SDK_INT >= 30 && android.os.Environment.isExternalStorageManager() ||
            core.ctx.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
        if (!allowed) return null
        return runCatching {
            @Suppress("MissingPermission")
            val dr: Drawable = WallpaperManager.getInstance(core.ctx).drawable ?: return null
            val src = (dr as? BitmapDrawable)?.bitmap ?: Bitmap.createBitmap(dr.intrinsicWidth.coerceAtLeast(1), dr.intrinsicHeight.coerceAtLeast(1), Bitmap.Config.ARGB_8888).also {
                val c = Canvas(it); dr.setBounds(0, 0, c.width, c.height); dr.draw(c)
            }
            val h = 360
            val w = (src.width * h / src.height.coerceAtLeast(1)).coerceIn(1, 1000)
            val small = Bitmap.createScaledBitmap(src, w, h, true)
            val out = ByteArrayOutputStream()
            small.compress(Bitmap.CompressFormat.JPEG, 72, out)
            "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        }.getOrNull()?.also { wallpaper = it }
    }

    fun sendInfo(withWallpaper: Boolean) {
        if (!core.link.connected) return
        core.bg.execute {
            val m = msg(
                Proto.T.PHONE_INFO, "model" to Build.MODEL, "maker" to Build.MANUFACTURER.replaceFirstChar { it.uppercase() },
                "release" to Build.VERSION.RELEASE, "sdk" to Build.VERSION.SDK_INT, "battery" to battery, "charging" to charging,
                // On a charger even while Android says NOT_CHARGING, so the computer's limit alert can
                // match this phone's own. An older computer ignores it.
                "plugged" to plugged,
                // The saved charging limit, so the computer can say when it is reached. 0 is off; an
                // older computer ignores it.
                "chargeLimit" to core.store.chargeLimit,
                "colors" to jsonArray(colors()), "display" to display(),
                // This app's version and what it can do that older ones can't (the computer picks by them).
                "app" to BuildConfig.VERSION_NAME,
            )
            val image = if (withWallpaper && !core.link.ble) wallpaperImage() else null // too big for Bluetooth
            synchronized(this) {
                val route = core.link.currentTrustedRoute()
                val profileRoute = profileCatalogAvailable() && route != null && core.link.host?.os == "mac"
                fun publish(revision: String?) {
                    val caps = if (revision != null) listOf("mirror.native", PROFILE_APPS_CAP) else listOf("mirror.native")
                    m.put("caps", jsonArray(caps))
                    if (revision != null) m.put("profileRevision", revision)
                    val key = m.toString()
                    // The tenure is part of the identity: the same socket after a promotion or
                    // fallback must announce again.
                    if (!withWallpaper && key == lastSent && route?.marker === lastInfoSocket &&
                        route?.revision === lastInfoTenure) return
                    if (image != null && !core.link.ble) m.put("wallpaper", image)
                    // Grants and withdrawals share the exact Apps socket and consent lock.
                    val sent = if (profileRoute) core.link.sendFor(route, m) else core.send(m)
                    if (sent) {
                        lastSent = key
                        lastInfoSocket = route?.marker
                        lastInfoTenure = route?.revision
                    }
                }
                if (profileRoute) core.store.withProfileConsent(core.link.host, ::publish) else publish(null)
            }
        }
    }
}


// Wireless debugging: the Mac pairs with it once (the code from Developer options), then grants
// this app WRITE_SECURE_SETTINGS over adb, so after that we can switch it on by ourselves when
// the Mac asks (adb.enable) — after a reboot or on a new network — without anyone opening Settings.
class Adb(core: Core) : Feature(core) {
    companion object { const val AUTO_OFF_MS = 2 * 60 * 1000L }
    private val cr get() = core.ctx.contentResolver
    private val main = Handler(Looper.getMainLooper())

    // Connected, and wireless debugging is off even after we tried to switch it on: the app asks
    // the person to turn it on (MIUI and HyperOS switch it off on every Wi-Fi change, screen lock or
    // reboot, and may refuse to let us switch it back).
    @Volatile var off = false; private set
    // The computer's side of wireless debugging (adb.bridge): needsPair, connecting, ready…
    @Volatile var bridge = ""; private set
    @Volatile var bridgeMessage = ""; private set
    @Volatile internal var doctorBridgeRoute: Link.TrustedRoute? = null; private set
    @Volatile var canPair = false; private set // the computer has been looking a while: its pairing may really be gone
    // Xiaomi: “USB debugging (Security settings)” is off, so the computer's touches and keys are refused.
    @Volatile var inputBlocked = false; private set
    @Volatile var viewed = false; private set // the computer shows this phone's screen or an app (scrcpy) now
    // This phone's camera running on the computer (the Camera page): which one, why it stopped, and
    // whether the computer's Virtual camera takes it (adb.bridge's camera).
    data class Camera(val on: Boolean = false, val facing: String? = null, val error: String = "", val virtual: Boolean = false)
    @Volatile var camera = Camera(); private set
    val paired get() = bridge == "ready"
    // The computer reached wireless debugging here before: its pairing stays (Settings lists it),
    // so while it reconnects (after MIUI switches wireless debugging off on a screen lock, at a new
    // port) there's nothing to set up. Its "needsPair" (adb refused its key), or not finding it for
    // a while (canPair), asks again.
    private fun knownKey() = core.host?.let { "adb.known.${it.id}" }
    val known get() = knownKey()?.let { core.store.flag(it, false) } ?: false
    // Whether the computer uses wireless debugging now (adb.bridge need): its screen, mouse, keyboard
    // and sound may all go through Native instead. A computer from before it never says: needed, as
    // it always was. Kept for each computer, so connecting switches it on only for one that uses it.
    @Volatile private var need: Boolean? = null
    private fun needKey(id: String) = "adb.need.$id"
    fun neededBy(h: Host) = core.store.flag(needKey(h.id), true)
    val needed get() = need ?: core.host?.let { neededBy(it) } ?: true
    val setupNeeded get() = (!paired && (!known || bridge == "needsPair" || canPair)) || inputBlocked
    @Volatile var pairing = false; private set // a code went to the computer, waiting for the answer
    private var nsd: NsdManager.DiscoveryListener? = null
    @Volatile private var pairPort = 0 // our own "Pair device with pairing code" port, from mDNS
    // Our own wireless debugging port (it changes every time it's switched on), from mDNS here: the
    // computer connects to it straight away instead of waiting for its own mDNS, which misses
    // phones often enough (MIUI, One UI) that it used to look like the pairing was gone.
    private val connectHandler = Handler(Looper.getMainLooper())
    private var connectWatch: ConnectWatch? = null
    private val retryConnectWatch = Runnable { sendState() }
    @Volatile private var embeddedGrant: EmbeddedAdbGrant? = null
    @Volatile private var cellularAdb: CellularAdb? = null
    private val retryCellularAdb = Runnable { sendState() }
    private val wifiWatchRegistered: Boolean
    private val cellularWatchRegistered: Boolean

    // check() switched it on and waits 2 s to see if it stayed on. Android switches it straight back
    // off on a network it doesn't trust: starting over on that change would switch it on again at
    // once, on and off without end.
    private var trying = false

    // Auto-off (General › Allow › "Turn off wireless debugging when disconnected", off until switched
    // on): wireless debugging is the phone's widest door, so once the computer has been gone for
    // AUTO_OFF_MS (not a brief drop: a computer's restart reconnects within seconds) it's switched
    // off here, but only when TwinDesk switched it on (`ours`): switched on by the person (Settings,
    // the Quick Settings tile, the home screen shortcut) it stays on. Connecting switches it back on
    // (Core.connect, check()). Its own Handler: check() clears everything posted on `main`.
    private val autoOff = Handler(Looper.getMainLooper())
    val autoOffEnabled get() = core.store.flag("adb.autoOff", false)
    fun setAutoOff(on: Boolean) {
        core.store.setFlag("adb.autoOff", on)
        if (on) scheduleAutoOff() else autoOff.removeCallbacksAndMessages(null)
        core.changed()
    }
    private var ours: Boolean
        get() = core.store.flag("adb.ours", false)
        set(v) = core.store.setFlag("adb.ours", v)
    private var ourWriteAt = 0L // when enable() last wrote the setting: its own change, not the person's
    private var seenOn = false // wireless debugging as the observer last saw it
    private fun scheduleAutoOff() {
        autoOff.removeCallbacksAndMessages(null)
        if (core.cableOnly || !autoOffEnabled || !canEnable || !ours || core.link.connected) return
        autoOff.postDelayed({
            if (autoOffEnabled && ours && !core.link.connected && wifiDebugging && enable(false)) sendState()
        }, AUTO_OFF_MS)
    }

    init {
        // Off (after a reboot, by the person, MIUI on a lock): not ours any more. Switched on by
        // someone else than enable(): the person's, it stays on.
        seenOn = wifiDebugging
        if (!seenOn) ours = false
        val obs = object : ContentObserver(main) {
            override fun onChange(selfChange: Boolean) {
                val on = wifiDebugging
                if (!on) ours = false
                else if (!seenOn && SystemClock.elapsedRealtime() - ourWriteAt > 3000) ours = false
                seenOn = on
                if (connectWatch?.owner != null) stopConnectWatch()
                sendState()
                if (!trying || wifiDebugging) check()
            }
        }
        cr.registerContentObserver(Settings.Global.getUriFor("adb_wifi_enabled"), false, obs)
        cr.registerContentObserver(Settings.Global.getUriFor(Settings.Global.DEVELOPMENT_SETTINGS_ENABLED), false, obs)
        cr.registerContentObserver(Settings.Global.getUriFor(Settings.Global.ADB_ENABLED), false, obs)
        // MIUI and HyperOS switch it off on a screen lock and switch it straight back off if we
        // turn it on while locked: turn it on again once the phone is unlocked.
        core.ctx.registerReceiver(object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) = check()
        }, IntentFilter().apply { addAction(Intent.ACTION_USER_PRESENT); addAction(Intent.ACTION_SCREEN_ON) })
        val request = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build()
        wifiWatchRegistered = runCatching {
            val cm = connectivity ?: return@runCatching false
            cm.registerNetworkCallback(request, object : ConnectivityManager.NetworkCallback() {
                override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) {
                    if (!core.link.embedded) return
                    val wifi = connectWatch?.wifi
                    if (wifi?.network == network && wifi.addresses != wifiAddresses(properties)) stopConnectWatch()
                    sendState()
                }

                override fun onLost(network: Network) {
                    if (!core.link.embedded) return
                    if (connectWatch?.wifi?.network == network) stopConnectWatch()
                    sendState()
                }

                override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                    if (!core.link.embedded) return
                    if (connectWatch?.wifi?.network == network && !physicalWifi(caps)) stopConnectWatch()
                    sendState()
                }
            }, connectHandler)
            true
        }.getOrDefault(false)
        cellularWatchRegistered = runCatching {
            val cm = connectivity ?: return@runCatching false
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                    if (core.link.embedded && cellularAdb?.network != embeddedCellularNetwork()) sendState()
                }

                override fun onLost(network: Network) {
                    if (core.link.embedded && cellularAdb?.network == network) {
                        cellularAdb = null
                        sendState(startWatch = false)
                    }
                }
            }, connectHandler)
            true
        }.getOrDefault(false)
    }

    private val unlocked get() = core.ctx.getSystemService(PowerManager::class.java)?.isInteractive != false &&
        core.ctx.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked != true

    val devOptions get() = Settings.Global.getInt(cr, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1
    // Wireless debugging only runs while USB debugging is on, and MIUI switches that off too.
    private val usbReach get() = core.link.wired && Settings.Global.getInt(cr, Settings.Global.ADB_ENABLED, 0) == 1
    private val wirelessDebugging get() = Settings.Global.getInt(cr, "adb_wifi_enabled", 0) == 1
    val wifiDebugging get() = Settings.Global.getInt(cr, Settings.Global.ADB_ENABLED, 0) == 1 && wirelessDebugging
    val canEnable get() = core.ctx.checkSelfPermission("android.permission.WRITE_SECURE_SETTINGS") == PackageManager.PERMISSION_GRANTED
    val isHotspotActive get(): Boolean = runCatching {
        val ifaces = NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }
        ifaces.any { it.name.startsWith("ap") || it.name.startsWith("swlan") || it.name.startsWith("rndis") || it.name.startsWith("tether") }
    }.getOrDefault(false)

    // On a Wi-Fi network: Android keeps wireless debugging off without one, and switches it straight
    // back off if we switch it on. A Wi-Fi Direct group or a hotspot isn't one (not a network here).
    val onWifiNetwork get() = runCatching {
        val cm = core.ctx.getSystemService(ConnectivityManager::class.java)
        @Suppress("DEPRECATION")
        cm.allNetworks.any { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true }
    }.getOrDefault(true)

    private val connectivity get() = core.ctx.getSystemService(ConnectivityManager::class.java)
    private data class Wifi(val network: Network, val addresses: Set<Inet4Address>)
    private class CellularAdb(val owner: Link.TrustedRoute, val network: Network) {
        @Volatile var ready = false
        val checking = AtomicBoolean()
        var retryAfter = 0L
    }

    private fun embeddedCellularNetwork(): Network? = runCatching {
        if (!cellularWatchRegistered || !devOptions || Settings.Global.getInt(cr, Settings.Global.ADB_ENABLED, 0) != 1) {
            return null
        }
        val cm = connectivity ?: return null
        val network = cm.activeNetwork ?: return null
        val caps = cm.getNetworkCapabilities(network) ?: return null
        network.takeIf {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) &&
                !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
        }
    }.getOrNull()

    private fun cellularAdbCurrent(candidate: CellularAdb): Boolean =
        cellularAdb === candidate && core.link.embeddedMediaReady(candidate.owner)

    private fun updateCellularAdb(route: Link.TrustedRoute?, startWatch: Boolean): CellularAdb? {
        val network = route?.let { embeddedCellularNetwork() }
        if (route == null || network == null || !core.link.embeddedMediaReady(route)) {
            cellularAdb = null
            connectHandler.removeCallbacks(retryCellularAdb)
            return null
        }
        val candidate = cellularAdb?.takeIf {
            it.owner.matches(route.marker, route.id, route.fp) && it.network == network
        } ?: CellularAdb(route, network).also { cellularAdb = it }
        if (startWatch && !candidate.ready && SystemClock.elapsedRealtime() >= candidate.retryAfter &&
            candidate.checking.compareAndSet(false, true)) {
            core.bg.execute {
                val ready = cellularAdbCurrent(candidate) && embeddedCellularNetwork() == candidate.network &&
                    offersCellularAdb()
                connectHandler.post {
                    candidate.checking.set(false)
                    if (!cellularAdbCurrent(candidate)) return@post
                    candidate.ready = ready && embeddedCellularNetwork() == candidate.network
                    candidate.retryAfter = SystemClock.elapsedRealtime() + 10000L
                    sendState(startWatch = false)
                    connectHandler.removeCallbacks(retryCellularAdb)
                    if (!candidate.ready && cellularAdbCurrent(candidate)) {
                        connectHandler.postDelayed(retryCellularAdb, 10000L)
                    }
                }
            }
        }
        return candidate.takeIf { it.ready }
    }

    private fun physicalWifi(caps: NetworkCapabilities): Boolean =
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)

    @Suppress("DEPRECATION")
    private fun embeddedWifi(): Wifi? = runCatching {
        if (!wifiWatchRegistered) return null
        val cm = connectivity ?: return null
        val active = cm.activeNetwork
        val networks = cm.allNetworks.mapNotNull { network ->
            val caps = cm.getNetworkCapabilities(network) ?: return@mapNotNull null
            if (!physicalWifi(caps)) return@mapNotNull null
            val addresses = wifiAddresses(cm.getLinkProperties(network))
            Wifi(network, addresses).takeIf { addresses.isNotEmpty() }
        }
        networks.firstOrNull { it.network == active } ?: networks.singleOrNull()
    }.getOrNull()

    private fun wifiAddresses(properties: LinkProperties?): Set<Inet4Address> =
        properties?.linkAddresses.orEmpty().map { it.address }.filterIsInstance<Inet4Address>()
            .filter { !it.isAnyLocalAddress && !it.isLoopbackAddress && !it.isLinkLocalAddress && !it.isMulticastAddress }
            .toSet()

    // Where the computer reaches this phone for wireless debugging: its Wi-Fi address, or on its own
    // hotspot (no Wi-Fi network here) the hotspot's, which a computer joined to it reaches.
    fun address(): String = runCatching {
        val ifaces = NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }
        val hotspot = listOf("ap", "swlan", "rndis", "tether")
        val preferredPrefixes = if (onWifiNetwork) listOf("wlan", "eth") + hotspot else hotspot + listOf("wlan", "eth")
        for (prefix in preferredPrefixes) {
            val addr = ifaces.filter { it.name.startsWith(prefix) }
                .flatMap { it.inetAddresses.toList() }
                .firstOrNull { it is Inet4Address && !it.isLoopbackAddress && !it.isLinkLocalAddress }?.hostAddress
            if (!addr.isNullOrEmpty()) return addr
        }
        ifaces.flatMap { it.inetAddresses.toList() }
            .firstOrNull { it is Inet4Address && !it.isLoopbackAddress && !it.isLinkLocalAddress }?.hostAddress
    }.getOrNull() ?: ""

    fun sendState() = sendState(startWatch = true)

    private fun sendState(startWatch: Boolean) {
        if (Looper.myLooper() != connectHandler.looper) {
            connectHandler.post { sendState(startWatch) }
            return
        }
        val embedded = core.link.embedded
        val cable = core.cableOnly
        val on = !cable && (if (embedded) wirelessDebugging else wifiDebugging)
        val dev = devOptions
        val route = core.link.currentTrustedRoute()?.takeIf(core.link::isEmbeddedRoute)
        val wifi = if (on && dev && route != null && core.link.embeddedMediaReady(route)) embeddedWifi() else null
        val address = if (cable) "" else address()
        val marker = route?.marker ?: core.link.sessionMarker()
        val watch = connectWatch
        if (watch != null && (watch.marker !== marker || watch.wifi != wifi ||
                (watch.owner == null) != (route == null) ||
                (route != null && watch.owner?.matches(route.marker, route.id, route.fp) != true))) stopConnectWatch()
        if (on && core.link.connected && (!embedded || wifi != null)) {
            if (startWatch && connectWatch == null && marker != null) watchConnectPort(marker, route, wifi, address)
        } else stopConnectWatch()

        val state = msg(Proto.T.ADB_STATE, "devOptions" to dev, "wifi" to on, "canEnable" to (!cable && canEnable),
            "address" to address, "full" to BuildConfig.NOTIF_LISTENER, "port" to (connectWatch?.port ?: 0),
            "net" to (!cable && onWifiNetwork), "hotspot" to (!cable && isHotspotActive),
            "keepWirelessTls" to (core.link.host?.embeddedNode != null && core.embeddedNetwork.enabled))
        if (route != null) {
            val cell = updateCellularAdb(route.takeIf { wifi == null }, startWatch)
            val grant = embeddedGrant?.takeIf { core.link.embeddedMediaReady(it.owner) }
            if (cell != null) {
                state.put("embeddedAdbMode", "cellular").put("embeddedPort", CELLULAR_ADB_PORT)
            } else state.put("embeddedPort", grant?.endpoint?.port ?: 0)
            core.link.sendFor(route, state)
        } else {
            updateCellularAdb(null, startWatch = false)
            if (!embedded) core.send(state)
        }
        core.changed()
    }

    // Settings › Developer options with Wireless debugging highlighted (when we may not switch it ourselves).
    fun openSettings() {
        val i = android.content.Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
            .putExtra(":settings:fragment_args_key", "toggle_adb_wireless")
            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { core.ctx.startActivity(i) }
    }

    // One tap: switch it on here if allowed, else open the setting.
    fun turnOn() {
        if (core.cableOnly) return
        if (!enable(true)) openSettings()
        sendState()
    }

    // byPerson: the Quick Settings tile and the home screen shortcut, the person's own switch (auto-off
    // leaves it on); TwinDesk's own (connecting, the computer asking, Turn on in this app) is `ours`.
    fun enable(on: Boolean, byPerson: Boolean = false): Boolean {
        if ((!byPerson && core.cableOnly) || !canEnable || on && !onWifiNetwork) return false
        val was = wifiDebugging
        ourWriteAt = SystemClock.elapsedRealtime()
        val ok = runCatching {
            if (on) Settings.Global.putInt(cr, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 1)
            // Android forgets a computer's pairing after 7 days without a connection (the default
            // "adb authorization timeout"); 0 keeps it.
            if (on) runCatching { Settings.Global.putLong(cr, "adb_allowed_connection_time", 0L) }
            // Its pairings stay while it's off: switching it back on is all a reconnect needs.
            if (on) Settings.Global.putInt(cr, Settings.Global.ADB_ENABLED, 1)
            Settings.Global.putInt(cr, "adb_wifi_enabled", if (on) 1 else 0)
        }.isSuccess
        if (ok) {
            if (!on || byPerson) ours = false
            else if (!was) { ours = true; scheduleAutoOff() } // a connect that doesn't happen: off again too
        }
        return ok
    }

    // Is wireless debugging on while we're connected? If not: switch it on if we may (a few times:
    // MIUI may switch it off again just after an unlock), and if it is still off, ask (the app's
    // dialog and a notification, both open the setting). Locked: wait for the unlock. Without a
    // Wi-Fi network nobody can switch it on: nothing to ask (the computer says so).
    fun check(tries: Int = 3) {
        main.removeCallbacksAndMessages(null)
        trying = false
        // Not asked either while the computer reaches adb anyway (#239: a Pixel on the USB cable, its
        // wireless debugging off, was asked again and again): paired is its adb answering now, and
        // on the cable with USB debugging on, that's the way it goes.
        if (core.cableOnly || !core.link.connected || core.link.embedded || wifiDebugging || !onWifiNetwork || !needed || paired || usbReach) return settle(false) // not used there: nothing to ask
        if (!unlocked) return
        trying = enable(true)
        main.postDelayed({
            trying = false
            if (!core.link.connected || wifiDebugging) settle(false)
            else if (canEnable && tries > 1) check(tries - 1)
            else settle(true)
        }, 2000)
    }

    private fun settle(isOff: Boolean) {
        if (isOff == off) return
        off = isOff
        if (isOff) Notify.adbOff(core.ctx, core.host?.name ?: tr("your computer")) else Notify.cancelAdbOff(core.ctx)
        core.changed()
    }

    override fun onWelcome(host: Host) {
        doctorBridgeRoute = null
        need = null
        autoOff.removeCallbacksAndMessages(null)
        // Wireless debugging only works on Wi-Fi; switch it on for the Mac if we may, else ask.
        sendState()
        main.post { check() }
    }

    override fun onClosed() {
        doctorBridgeRoute = null
        viewed = false
        camera = Camera()
        if (!core.link.connected || connectWatch?.marker !== core.link.sessionMarker()) stopConnectWatch()
        if (!core.link.connected || cellularAdb?.owner?.marker !== core.link.sessionMarker()) {
            cellularAdb = null
            connectHandler.removeCallbacks(retryCellularAdb)
        }
        main.post { check() }
        scheduleAutoOff()
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            Proto.T.ADB_ENABLE -> if (!core.link.embedded && !core.cableOnly) { enable(m.optBoolean("on", true)); sendState() }
                else if (!core.link.embedded) sendState()
            Proto.T.ADB_BRIDGE -> {
                val was = bridge
                bridge = m.optString("state")
                bridgeMessage = m.optString("message")
                canPair = m.optBoolean("canPair", false)
                inputBlocked = m.optBoolean("inputBlocked", false)
                viewed = m.optBoolean("viewed", false)
                camera = m.optJSONObject("camera")?.let { c ->
                    Camera(c.optBoolean("on"), c.optString("facing").takeIf { it == "back" || it == "front" }, c.optString("error"), c.optBoolean("virtual"))
                } ?: Camera()
                if (pairing && bridge != "connecting") {
                    pairing = false
                    if (bridge == "ready") Notify.pairResult(core.ctx, tr("Paired with {name}", "name" to (core.host?.name ?: tr("your computer"))), tr("Its screen, mouse, keyboard and sound work with this {device} now.", "device" to "phone"), false)
                    else if (bridge == "needsPair") Notify.pairResult(core.ctx, tr("Pairing didn’t work"), bridgeMessage.ifEmpty { tr("Try a new code.") }, true)
                }
                if (bridge == "ready" && was != "ready") stopPortSearch()
                if (m.has("need")) {
                    val n = m.optBoolean("need", true)
                    val before = needed
                    need = n
                    core.host?.let { core.store.setFlag(needKey(it.id), n) }
                    if (n && !before) main.post { check() } // wanted now (an ADB pick, Set Up): switch it on
                    else if (!n && off) settle(false)
                }
                knownKey()?.let { k -> if (bridge == "ready") core.store.setFlag(k, true) else if (bridge == "needsPair") core.store.setFlag(k, false) }
                core.changed()
            }
            else -> return false
        }
        return true
    }

    internal fun onMessage(t: String, m: JSONObject, route: Link.TrustedRoute?, fromEmbedded: Boolean): Boolean {
        if (t == Proto.T.ADB_BRIDGE) {
            if (route == null || !core.link.accepts(route)) return true
            doctorBridgeRoute = route
        }
        if (fromEmbedded && t == Proto.T.ADB_ENABLE) return true
        if (t != "embedded.adb.open") return onMessage(t, m)
        if (m.opt("mode") == "cellular") {
            val cell = cellularAdb ?: return true
            val key = embeddedAdbKey(m, CELLULAR_ADB_PORT, cell.owner, route, fromEmbedded, cellular = true)
                ?: return true
            val serving = { cell.ready && cellularAdbCurrent(cell) }
            if (serving() && embeddedCellularNetwork() == cell.network) {
                core.link.openEmbeddedAdb(cell.owner, key, cellularAdbEndpoint, cellular = true, serving = serving)
            }
            return true
        }
        val grant = embeddedGrant ?: return true
        val key = embeddedAdbKey(m, grant.endpoint.port, grant.owner, route, fromEmbedded) ?: return true
        fun serving() = embeddedGrant === grant && core.link.embeddedMediaReady(grant.owner)
        if (serving() && grant.verifying.compareAndSet(false, true)) core.bg.execute {
            try {
                if (!serving() || !wirelessDebugging || !devOptions || embeddedWifi() != grant.wifi) return@execute
                if (!offersAdbTls(grant.endpoint)) {
                    connectHandler.post {
                        if (embeddedGrant === grant) {
                            stopConnectWatch()
                            sendState()
                        }
                    }
                    return@execute
                }
                if (serving() && wirelessDebugging && devOptions && embeddedWifi() == grant.wifi) {
                    core.link.openEmbeddedAdb(grant.owner, key, grant.endpoint, serving = ::serving)
                }
            } finally {
                grant.verifying.set(false)
            }
        }
        return true
    }

    // ---- pairing from the phone: the code typed in TwinDesk's notification goes to the computer ----

    // "Pair device with pairing code" is open (or about to be): ask for the code in a notification
    // (typing it there keeps Settings' dialog open), and look for our own pairing port meanwhile.
    fun askForCode() {
        if (core.cableOnly) return
        findPairPort()
        Notify.pairCode(core.ctx, core.host?.name ?: tr("your computer"))
    }

    // The Screen page's Show and Close: this phone's screen in a window on the computer (it opens
    // it over wireless debugging, moving to Wi-Fi first when on Bluetooth), or its windows there closed.
    fun showOnComputer(open: Boolean) {
        core.send(msg(Proto.T.PHONE_MIRROR, "open" to open))
    }

    // The Camera page: this phone's camera running on the computer (back or front; another facing
    // while it runs switches it there), or stopped. Over wireless debugging, like the screen.
    fun cameraOnComputer(open: Boolean, facing: String = "back") {
        core.send(msg(Proto.T.PHONE_CAMERA, "open" to open, "facing" to facing))
    }

    fun sendPairCode(code: String) {
        val digits = code.filter { it.isDigit() }
        if (digits.length != 6) return Notify.pairResult(core.ctx, tr("The pairing code has six digits"), tr("Type the code Settings shows."), true)
        if (!core.link.connected) return Notify.pairResult(core.ctx, tr("Not connected"), tr("Connect to your computer in TwinDesk first."), true)
        pairing = true
        core.send(msg(Proto.T.ADB_PAIR, "code" to digits, "port" to pairPort))
        Notify.pairResult(core.ctx, tr("Pairing…"), tr("Sent to {name}", "name" to (core.host?.name ?: tr("your computer"))), false, progress = true)
        core.changed()
    }

    private fun findPairPort() {
        if (nsd != null) return
        nsd = watchOwn("_adb-tls-pairing._tcp", { nsd = null }) { pairPort = it }
    }

    private fun watchConnectPort(marker: Any, owner: Link.TrustedRoute?, wifi: Wifi?, ownAddress: String) {
        val mgr = core.ctx.getSystemService(NsdManager::class.java) ?: return
        val watch = ConnectWatch(mgr, marker, owner, wifi, ownAddress)
        connectWatch = watch
        if (!watch.start()) {
            connectWatch = null
            if (owner != null) retryDiscovery()
        }
    }

    private fun stopConnectWatch() {
        embeddedGrant = null
        connectHandler.removeCallbacks(retryConnectWatch)
        val watch = connectWatch ?: return
        connectWatch = null
        watch.stop()
    }

    private class EmbeddedAdbGrant(
        val owner: Link.TrustedRoute,
        val wifi: Wifi,
        val endpoint: InetSocketAddress,
    ) {
        val verifying = AtomicBoolean()
    }

    private fun retryDiscovery() {
        connectHandler.removeCallbacks(retryConnectWatch)
        connectHandler.postDelayed(retryConnectWatch, 2000)
    }

    // Re-resolve the currently selected instance as well as listening for loss. Android's
    // discovery listener may keep the same instance name when only its SRV port changes.
    private inner class ConnectWatch(
        private val mgr: NsdManager,
        val marker: Any,
        val owner: Link.TrustedRoute?,
        val wifi: Wifi?,
        private val ownAddress: String,
    ) : NsdManager.DiscoveryListener {
        private val pending = linkedMapOf<String, NsdServiceInfo>()
        private var resolving = false
        private var selected: NsdServiceInfo? = null
        private var candidate: InetSocketAddress? = null
        var port = 0
            private set
        private val refresh = Runnable { selected?.let(::resolve) }

        fun start() = runCatching {
            val type = "_adb-tls-connect._tcp"
            if (wifi != null && Build.VERSION.SDK_INT >= 33) {
                mgr.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, wifi.network, { connectHandler.post(it) }, this)
            } else mgr.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, this)
        }.isSuccess

        fun stop() {
            connectHandler.removeCallbacks(refresh)
            runCatching { mgr.stopServiceDiscovery(this) }
        }

        override fun onDiscoveryStarted(serviceType: String) {}
        override fun onDiscoveryStopped(serviceType: String) = failed()
        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) = failed()
        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = failed()

        private fun failed() {
            connectHandler.post {
                if (connectWatch !== this) return@post
                stopConnectWatch()
                if (owner != null && core.link.isEmbeddedRoute(owner)) {
                    sendState(startWatch = false)
                    retryDiscovery()
                }
            }
        }

        override fun onServiceFound(info: NsdServiceInfo) {
            connectHandler.post { if (connectWatch === this) resolve(info) }
        }

        override fun onServiceLost(info: NsdServiceInfo) {
            connectHandler.post {
                if (connectWatch !== this) return@post
                pending.remove(info.serviceName)
                if (selected?.serviceName == info.serviceName) {
                    stopConnectWatch()
                    sendState()
                }
            }
        }

        private fun resolve(info: NsdServiceInfo) {
            pending.putIfAbsent(info.serviceName, info)
            resolveNext()
        }

        private fun resolveNext() {
            if (resolving || connectWatch !== this) return
            val info = pending.values.firstOrNull() ?: return
            val name = info.serviceName
            resolving = true
            resolveService(mgr, info) { result ->
                connectHandler.post {
                    if (connectWatch !== this) return@post
                    if (pending[name] === info) {
                        pending.remove(name)
                        resolved(info, result)
                    }
                    resolving = false
                    resolveNext()
                }
            }
        }

        private fun resolved(info: NsdServiceInfo, result: NsdServiceInfo?) {
            val addresses = result?.let(::resolvedAddresses).orEmpty()
            if (owner == null || wifi == null) {
                if (result != null && (ownAddress.isEmpty() || addresses.any { it.hostAddress == ownAddress })) {
                    selected = info
                    if (port != result.port) {
                        port = result.port
                        sendState()
                    }
                }
                return
            }
            val sameService = selected?.serviceName == info.serviceName
            val endpoint = result?.let {
                val networkMatches = Build.VERSION.SDK_INT < 33 || it.network == null || it.network == wifi.network
                embeddedAdbEndpoint(wifi.addresses, addresses, it.port, networkMatches)
            }
            if (endpoint == null) {
                if (sameService) {
                    stopConnectWatch()
                    sendState()
                }
                return
            }
            if (sameService && candidate == endpoint) {
                refresh()
                return
            }
            if (!sameService && candidate != null) return
            selected = info
            candidate = endpoint
            embeddedGrant = null
            sendState()
            core.bg.execute {
                val live = core.link.embeddedMediaReady(owner) && wirelessDebugging && devOptions &&
                    embeddedWifi() == wifi && offersAdbTls(endpoint)
                connectHandler.post {
                    if (connectWatch !== this || candidate !== endpoint || !core.link.isEmbeddedRoute(owner)) return@post
                    if (!live) {
                        candidate = null
                    } else if (wirelessDebugging && devOptions && embeddedWifi() == wifi) {
                        embeddedGrant = EmbeddedAdbGrant(owner, wifi, endpoint)
                    }
                    refresh()
                    sendState()
                }
            }
        }

        private fun refresh() {
            connectHandler.removeCallbacks(refresh)
            connectHandler.postDelayed(refresh, 5000)
        }
    }

    @Suppress("DEPRECATION")
    private fun resolvedAddresses(info: NsdServiceInfo): List<InetAddress> =
        if (Build.VERSION.SDK_INT >= 34) info.hostAddresses else listOfNotNull(info.host)

    @Suppress("DEPRECATION")
    private fun resolveService(mgr: NsdManager, info: NsdServiceInfo, resolved: (NsdServiceInfo?) -> Unit) {
        runCatching {
            mgr.resolveService(info, object : NsdManager.ResolveListener {
                override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) = resolved(null)
                override fun onServiceResolved(info: NsdServiceInfo) = resolved(info)
            })
        }.onFailure { resolved(null) }
    }

    // Look for one of our own wireless debugging services over mDNS (this device's address).
    private fun watchOwn(type: String, failed: () -> Unit, found: (Int) -> Unit): NsdManager.DiscoveryListener? {
        val mgr = core.ctx.getSystemService(NsdManager::class.java) ?: return null
        val me = address()
        val l = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) { failed() }
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onServiceLost(info: NsdServiceInfo) {}
            override fun onServiceFound(info: NsdServiceInfo) {
                resolveService(mgr, info) { service ->
                    if (service != null && (me.isEmpty() || resolvedAddresses(service).any { it.hostAddress == me })) found(service.port)
                }
            }
        }
        return runCatching { mgr.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, l); l }.getOrElse { null }
    }

    private fun stopPortSearch() {
        val l = nsd ?: return
        nsd = null
        runCatching { core.ctx.getSystemService(NsdManager::class.java).stopServiceDiscovery(l) }
    }
}

internal fun embeddedAdbEndpoint(
    self: Set<Inet4Address>, resolved: List<InetAddress>, port: Int, networkMatches: Boolean,
): InetSocketAddress? {
    if (!networkMatches || port !in 1..65535 || port == 5555) return null
    val address = resolved.filterIsInstance<Inet4Address>().firstOrNull { it in self } ?: return null
    return InetSocketAddress(address, port)
}

internal fun embeddedAdbKey(
    m: JSONObject, port: Int, owner: Link.TrustedRoute, route: Link.TrustedRoute?, fromEmbedded: Boolean,
    cellular: Boolean = false,
): String? {
    if (!fromEmbedded || route == null || !owner.matches(route.marker, route.id, route.fp)) return null
    if (cellular != (m.opt("mode") == "cellular") || (!cellular && m.has("mode"))) return null
    if ((m.opt("port") as? Int) != port) return null
    return (m.opt("key") as? String)?.takeIf(embeddedMediaKey::matches)
}

internal const val CELLULAR_ADB_PORT = 5555
internal val cellularAdbEndpoint = InetSocketAddress(InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)), CELLULAR_ADB_PORT)

// Stop after the first ADB header. The probe does not supply a signature or a new key.
private fun adbResponseHeader(endpoint: InetSocketAddress): ByteBuffer? = runCatching {
    Socket().use { socket ->
        val version = 0x01000000
        val connect = 0x4e584e43 // CNXN
        val banner = "host::\u0000".encodeToByteArray()
        val hello = ByteBuffer.allocate(24 + banner.size).order(ByteOrder.LITTLE_ENDIAN)
            .putInt(connect).putInt(version).putInt(4096).putInt(banner.size)
            .putInt(banner.sumOf { it.toInt() }).putInt(connect.inv()).put(banner)
        socket.bind(InetSocketAddress(endpoint.address, 0))
        socket.connect(endpoint, 700)
        socket.soTimeout = 700
        socket.getOutputStream().write(hello.array())
        val response = ByteArray(24)
        DataInputStream(socket.getInputStream()).readFully(response)
        ByteBuffer.wrap(response).order(ByteOrder.LITTLE_ENDIAN).takeIf { it.getInt(20) == it.getInt(0).inv() }
    }
}.getOrNull()

internal fun offersAdbTls(endpoint: InetSocketAddress): Boolean {
    val header = adbResponseHeader(endpoint) ?: return false
    return header.getInt(0) == 0x534c5453 && header.getInt(4) == 0x01000000 && header.getInt(8) == 0 &&
        header.getInt(12) == 0 && header.getInt(16) == 0
}

internal fun offersCellularAdb(endpoint: InetSocketAddress = cellularAdbEndpoint): Boolean {
    val header = adbResponseHeader(endpoint) ?: return false
    // ADB AUTH TOKEN carries the device's 20-byte challenge.
    return header.getInt(0) == 0x48545541 && header.getInt(4) == 1 && header.getInt(8) == 0 && header.getInt(12) == 20
}
