package com.twindesk.android

import android.content.Intent
import android.net.ConnectivityManager
import android.net.IpPrefix
import android.net.LinkAddress
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.RouteInfo
import android.os.Build
import okhttp3.Request
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowNetwork
import org.robolectric.shadows.ShadowNetworkCapabilities
import org.robolectric.annotation.Config
import java.lang.reflect.Proxy
import java.net.InetAddress
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class DiagnosticFilesTest {
    @get:Rule val folder = TemporaryFolder()

    @Test @Config(sdk = [29, 34])
    fun rotatesFixedEventsAndServesBoundedRanges() {
        val files = DiagnosticFiles(folder.newFolder())
        repeat(8_000) { files.append(it.toLong(), DebugLog.Event.COMPUTER_CONNECTED) }

        val listed = files.list()
        assertEquals(listOf("TwinDesk.log", "TwinDesk.log.1", "TwinDesk.log.2"), listed.map { it.first })
        val (name, expectedSize) = listed.first()
        val expected = "7999 COMPUTER_CONNECTED\n"
        val (size, tail) = files.read(name, expectedSize.toInt() - expected.length, DiagnosticFiles.MAX_BYTES)
        assertEquals(expectedSize, size)
        assertEquals(expected, tail.toString(Charsets.UTF_8))
        assertThrows(IllegalArgumentException::class.java) { files.read("../TwinDesk.log", 0, 1) }
        assertThrows(IllegalArgumentException::class.java) { files.read("TwinDesk.log", 0, DiagnosticFiles.MAX_BYTES + 1) }
        assertThrows(IllegalArgumentException::class.java) { files.read("TwinDesk.log", -1, 1) }

        val ctx = RuntimeEnvironment.getApplication()
        val core = core(ctx)
        val link = core.link
        fun field(name: String) = Link::class.java.getDeclaredField(name).apply { isAccessible = true }
        val messages = LinkedBlockingQueue<JSONObject>()
        fun socket(ip: String) = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { self, method, args ->
            when (method.name) {
                "hashCode" -> System.identityHashCode(self)
                "equals" -> self === args[0]
                "request" -> Request.Builder().url("wss://$ip:47800").build()
                "send" -> {
                    val message = JSONObject(args[0] as String)
                    if (message.optString("t") in setOf(Proto.T.PHONE_DBG_RES, Proto.T.PHONE_DBG_GRANT)) messages.add(message)
                    true
                }
                else -> error(method.name)
            }
        } as WebSocket
        val host = Host("fixture-computer", "Fixture", "mac", "192.168.49.2", 47800, "fixture-pin", "fixture-token", 0,
            diagnosticOs = "mac")
        val lanSocket = socket(host.address)
        val usbSocket = socket("127.0.0.1")
        fun activate(w: WebSocket, usb: Boolean, paired: Host = host) {
            field("host").set(link, paired)
            field("state").set(link, "connected")
            field("wired").set(link, usb)
            Link::class.java.declaredMethods.single { it.name == "setWs" }.apply { isAccessible = true }.invoke(link, w)
        }
        fun incoming(w: WebSocket, m: JSONObject) = core.onMessage(m, link.currentTrustedRoute(), w)
        // onRequest queues its answer on bg. Rendezvous all workers so a slow reply
        // cannot slip past a negative assertion, or leave the next request seeing busy.
        fun drainRequests() {
            val workers = (core.bg as ScheduledThreadPoolExecutor).corePoolSize
            val barrier = CyclicBarrier(workers)
            List(workers) { core.bg.submit { barrier.await(5, TimeUnit.SECONDS) } }
                .forEach { it.get(10, TimeUnit.SECONDS) }
        }
        fun assertNoMessage() {
            drainRequests()
            assertNull(messages.poll())
        }
        fun take(type: String): JSONObject {
            val m = checkNotNull(messages.poll(5, TimeUnit.SECONDS))
            if (type == Proto.T.PHONE_DBG_RES) drainRequests()
            assertEquals(type, m.getString("t"))
            return m
        }
        fun read(w: WebSocket, grant: String) =
            incoming(w, msg(Proto.T.PHONE_DBG, "req" to "fixture-list", "grant" to grant, "op" to "files"))

        val usbState = "android.hardware.usb.action.USB_STATE"
        try {
            core.store.putHost(host)
            activate(lanSocket, false)
            assertTrue(core.debugLog.enabled)
            assertFalse(link.acceptsDiagnostic(link.currentTrustedRoute()))
            field("diagnosticPair").set(link, host)
            val network = ShadowNetwork.newInstance(33)
            val manager = shadowOf(ctx.getSystemService(ConnectivityManager::class.java))
            val caps = ShadowNetworkCapabilities.newInstance()
            shadowOf(caps).addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            shadowOf(caps).addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            manager.setNetworkCapabilities(network, caps)
            // Robolectric supplies these constructors on both SDKs. Production only reads the addresses.
            val assigned = LinkAddress::class.java.getConstructor(InetAddress::class.java, Int::class.javaPrimitiveType)
                .newInstance(InetAddress.getByName("192.168.49.10"), 25)
            val properties = LinkProperties().apply {
                interfaceName = "wlan-fixture"
                setLinkAddresses(listOf(assigned))
            }
            val prefix = IpPrefix::class.java.getConstructor(InetAddress::class.java, Int::class.javaPrimitiveType)
                .newInstance(InetAddress.getByName("192.168.49.0"), 24)
            val route = RouteInfo::class.java.getConstructor(IpPrefix::class.java, InetAddress::class.java, String::class.java)
                .newInstance(prefix, InetAddress.getByName("0.0.0.0"), properties.interfaceName)
            properties.addRoute(route)
            manager.setLinkProperties(network, properties)
            @Suppress("UNCHECKED_CAST")
            val networks = field("dialNetwork").get(link) as MutableMap<WebSocket, Network>
            networks[lanSocket] = network
            if (Build.VERSION.SDK_INT < 33) {
                // This host matches the route, but is outside the assigned IPv4 subnet.
                val offSubnet = socket("192.168.49.130")
                networks[offSubnet] = network
                activate(offSubnet, false)
                assertFalse(link.acceptsDiagnostic(link.currentTrustedRoute()))
                activate(lanSocket, false)
            }
            core.debugLog.routeChanged()
            val lanGrant = take(Proto.T.PHONE_DBG_GRANT).getString("grant")
            read(lanSocket, lanGrant)
            assertFalse(take(Proto.T.PHONE_DBG_RES).has("error"))

            DiagnosticFiles(java.io.File(ctx.noBackupFilesDir, "diagnostics")).append(1, DebugLog.Event.APP_STARTED)
            incoming(lanSocket, msg(Proto.T.PHONE_DBG, "req" to "fixture-read", "grant" to lanGrant,
                "op" to "read", "name" to name, "from" to 0, "len" to 1))
            val response = take(Proto.T.PHONE_DBG_RES)
            assertEquals(name, response.getString("name"))
            assertEquals(0, response.getInt("from"))
            assertEquals(1, response.getInt("len"))

            core.debugLog.setEnabled(false)
            assertTrue(take(Proto.T.PHONE_DBG_GRANT).isNull("grant"))
            assertFalse(core.store.flag("diagnosticLog", true))
            core.debugLog.setEnabled(true)
            val renewed = take(Proto.T.PHONE_DBG_GRANT).getString("grant")
            assertNotEquals(lanGrant, renewed)
            read(lanSocket, lanGrant)
            assertNoMessage()
            read(lanSocket, renewed)
            assertEquals(renewed, take(Proto.T.PHONE_DBG_RES).getString("grant"))

            for (role in listOf("linux", "win")) {
                val unsupported = host.copy(os = role, diagnosticOs = role)
                core.store.putHost(unsupported)
                field("host").set(link, unsupported)
                field("diagnosticPair").set(link, unsupported)
                assertTrue(link.accepts(link.currentTrustedRoute()))
                assertFalse(link.acceptsDiagnostic(link.currentTrustedRoute()))
                // Even with the earlier grant and the same socket tenure, the read is refused.
                read(lanSocket, renewed)
                assertNoMessage()
                core.debugLog.routeChanged()
                assertTrue(take(Proto.T.PHONE_DBG_GRANT).isNull("grant"))

                val unsupportedSocket = socket(host.address)
                networks[unsupportedSocket] = network
                activate(unsupportedSocket, false, unsupported)
                core.debugLog.routeChanged()
                assertNoMessage()

                core.store.putHost(host)
                activate(lanSocket, false)
                field("diagnosticPair").set(link, host)
                core.debugLog.routeChanged()
                assertEquals(renewed, take(Proto.T.PHONE_DBG_GRANT).getString("grant"))
            }

            activate(usbSocket, true)
            val usb = Intent(usbState).putExtra("connected", true).putExtra("configured", true).putExtra("adb", true)
            @Suppress("DEPRECATION")
            ctx.sendStickyBroadcast(usb)
            core.debugLog.routeChanged()
            assertTrue(link.connected && link.wired)
            assertFalse(link.acceptsDiagnostic(link.currentTrustedRoute()))
            read(usbSocket, renewed)
            assertNoMessage()
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun welcomeKeepsRetiredPairsOutAndRequiresAnExplicitRoleForLogs() {
        val ctx = RuntimeEnvironment.getApplication()
        val store = Store(ctx)
        val link = Link(store, object : Link.Events {
            override fun onChange() {}
            override fun onWelcome(host: Host) {}
            override fun onMessage(m: JSONObject, route: Link.TrustedRoute?, source: WebSocket) {}
            override fun onClosed(host: Host, code: String?) {}
        })
        fun field(name: String) = Link::class.java.getDeclaredField(name).apply { isAccessible = true }
        val welcome = Link::class.java.getDeclaredMethod("onWelcome", JSONObject::class.java).apply { isAccessible = true }
        var cancelled = false
        val socket = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { _, method, _ ->
            when (method.name) {
                "hashCode" -> 1
                "cancel" -> { cancelled = true; null }
                else -> error(method.name)
            }
        } as WebSocket
        val legacy = Host("fixture-computer", "Fixture", "mac", "192.168.49.2", 47800, "fixture-pin", "fixture-token", 0)
        val host = legacy.copy(diagnosticOs = "mac")
        fun start(h: Host, m: JSONObject) {
            cancelled = false
            field("state").set(link, "connecting")
            field("mode").set(link, "session")
            field("helloSent").set(link, true)
            field("host").set(link, h)
            field("ws").set(link, socket)
            welcome.invoke(link, m)
        }
        fun packet(id: String = host.id, role: String = "mac") = msg(Proto.T.WELCOME, "macId" to id, "os" to role)
        try {
            store.putHost(legacy)
            start(legacy, packet())
            assertTrue(link.connected)
            assertNull(field("diagnosticPair").get(link))
            store.putHost(host)
            start(host, packet(role = "win"))
            assertTrue(link.connected)
            assertNull(field("diagnosticPair").get(link))
            start(host, packet(id = "another-computer"))
            assertTrue(cancelled)
            assertFalse(link.connected)
            start(host, packet())
            assertTrue(link.connected)
            assertEquals(host, field("diagnosticPair").get(link))

            val replacement = host.copy(token = "replacement-token")
            store.putHost(replacement)
            start(host, packet())
            assertTrue(cancelled)
            assertEquals(replacement.token, store.hosts().single().token)
            store.forgetHost(host.id)
            start(host, packet())
            assertTrue(cancelled)
            assertTrue(store.hosts().isEmpty())
        } finally {
            (field("exec").get(link) as java.util.concurrent.ExecutorService).shutdownNow()
        }
    }

    @Test fun failedPreferenceCommitKeepsSharingRevokedAndAllowsRetry() {
        lateinit var gate: DiagnosticConsent
        var canSave = false
        var persisted = true
        val advertised = mutableListOf<String?>()
        gate = DiagnosticConsent(true) { wanted ->
            assertNull(gate.grant)
            assertNull(advertised.last())
            if (canSave) persisted = wanted
            canSave
        }
        gate.set(false) { advertised.add(gate.grant) }
        assertEquals(false, gate.failedSetting)
        assertTrue(persisted)
        canSave = true
        gate.set(false) { advertised.add(gate.grant) }
        assertFalse(persisted)
        assertNull(gate.failedSetting)
        assertNull(gate.grant)
    }
}
