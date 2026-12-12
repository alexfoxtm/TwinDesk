// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Low laptop battery through the production Link, handler, store and LaptopPower, with a fake
// notification sink and clock: a stale row action, a failed post, a revoked channel, a superseded
// sample, a closed socket, an invalid envelope and a future timestamp.
package com.twindesk.android

import android.os.Looper
import android.os.SystemClock
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.ExecutorService

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class LaptopPowerGalaxyTest {
    private val context get() = RuntimeEnvironment.getApplication()

    private class FakeSink : LaptopPowerSink {
        var fail = false
        var duringPreparation: (() -> Unit)? = null
        var afterSubmission: (() -> Unit)? = null
        val posts = mutableListOf<Pair<String, Int>>()
        var cancels = 0
        override fun prepare(name: String, percent: Int): () -> Boolean {
            duringPreparation?.invoke()
            return submit@{
                if (fail) return@submit false
                posts += name to percent
                afterSubmission?.invoke()
                true
            }
        }
        override fun cancel() { cancels++ }
    }

    private lateinit var c: Core
    private lateinit var sink: FakeSink
    private lateinit var laptop: LaptopPower
    private lateinit var socket: RecordingSocket
    private var clockSkew = 0L

    private val hostA = Host("mac-a", "Studio", "mac", "127.0.0.1", 5000, "fp-a", "token-a", 0)
    private val hostB = Host("mac-b", "Library", "mac", "127.0.0.1", 5000, "fp-b", "token-b", 0)

    private val onText = Link::class.java.getDeclaredMethod(
        "onText", String::class.java, WebSocket::class.java, Long::class.javaPrimitiveType,
        Long::class.javaPrimitiveType, Any::class.java,
    ).apply { isAccessible = true }

    @Before
    fun setUp() {
        shadowOf(context as android.app.Application).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        Notify.channels(context)
        c = core(context)
        sink = FakeSink()
        clockSkew = 0L
        laptop = LaptopPower(c, sink) { System.currentTimeMillis() + clockSkew }
        c.link.laptopPower = laptop
        socket = RecordingSocket()
    }

    @After
    fun tearDown() {
        c.bg.shutdownNow()
        c.timers.shutdownNow()
        (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(c.link) as ExecutorService).shutdownNow()
    }

    private fun connect(host: Host): Link.TrustedRoute {
        c.store.putHost(host)
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(c.link, host)
        socket = RecordingSocket()
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java)
            .apply { isAccessible = true }.invoke(c.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(c.link, "connected")
        return requireNotNull(c.link.currentTrustedRoute())
    }

    private fun deliver(
        text: String,
        receivedWall: Long = System.currentTimeMillis(),
        revision: Any = c.link.widgetRouteRevision,
    ) = onText.invoke(c.link, text, socket, SystemClock.elapsedRealtime(), receivedWall, revision)

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun ping(
        epoch: String? = null,
        seq: Long = 1,
        atMs: Long = System.currentTimeMillis(),
        level: Int = 20,
        source: String = "battery",
        charging: Boolean = false,
        discharging: Boolean = true,
        ts: Any = 42,
        advertise: Boolean = true,
        v: Int = 1,
    ): String {
        val m = JSONObject().put("t", Proto.T.PING).put("ts", ts)
        if (advertise) m.put("laptopPowerV", 1)
        if (epoch != null) m.put("laptopPower", JSONObject()
            .put("v", v).put("epoch", epoch).put("seq", seq).put("atMs", atMs)
            .put("level", level).put("source", source).put("charging", charging)
            .put("discharging", discharging))
        return m.toString()
    }

    private fun epoch(): String? = laptop.read("epoch") as String?

    private fun advertiseAndEnable(host: Host, route: Link.TrustedRoute) {
        deliver(ping()) // advertises, no epoch yet
        idle()
        assertTrue("support is learned from the advertised tenure", laptop.supported)
        assertTrue(laptop.setEnabled(route, host, true))
        idle()
        assertNotNull(epoch())
    }

    private fun fired(id: String) = c.store.flag("laptopPower.fired.$id", false)

    @Test
    fun aTapFromTheDisplayedRowCannotGrantAnotherMac() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        assertEquals("fp-a", c.store.prefsString("laptopPower.mac-a", ""))

        connect(hostB)
        // The row that was tapped showed A; B is current now. The stale on must do nothing.
        assertFalse(laptop.setEnabled(a, hostA, true))
        assertEquals("", c.store.prefsString("laptopPower.mac-b", ""))

        val b = requireNotNull(c.link.currentTrustedRoute())
        deliver(ping())
        idle()
        assertTrue(laptop.setEnabled(b, hostB, true))

        // A stale off must not remove B's replacement grant either.
        assertFalse(laptop.setEnabled(a, hostA, false))
        assertEquals("fp-b", c.store.prefsString("laptopPower.mac-b", ""))
        assertEquals("fp-a", c.store.prefsString("laptopPower.mac-a", ""))
    }

    @Test
    fun aStaleActionAcrossReturnToTheSameMacIsRefused() {
        val a1 = connect(hostA)
        advertiseAndEnable(hostA, a1)
        connect(hostB)
        val a2 = connect(hostA)
        assertNotEquals(a1.marker, a2.marker)
        assertFalse("A to B to A: the old tenure is stale", laptop.setEnabled(a1, hostA, false))
        assertEquals("fp-a", c.store.prefsString("laptopPower.mac-a", ""))
    }

    @Test
    fun aSavedGrantCanBeRevokedWhileDisconnected() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(c.link, "idle")
        assertNull(c.host)
        assertTrue(laptop.setEnabled(a, hostA, false))
        assertEquals("", c.store.prefsString("laptopPower.mac-a", ""))
    }

    @Test
    fun aRePairWithTheSameFingerprintClearsTheSavedGrant() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        assertEquals("fp-a", c.store.prefsString("laptopPower.mac-a", ""))
        c.store.putHost(hostA.copy(token = "token-a2"))
        assertEquals("", c.store.prefsString("laptopPower.mac-a", ""))
        assertFalse(laptop.enabled)
        // A tap from before the re-pair must not restore what Store just removed.
        assertFalse(laptop.setEnabled(a, hostA, true))
        assertEquals("", c.store.prefsString("laptopPower.mac-a", ""))
    }

    @Test
    fun aFailedPostDoesNotConsumeTheEpisode() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        val e = requireNotNull(epoch())

        sink.fail = true
        deliver(ping(epoch = e, seq = 1, level = 20))
        idle()
        assertEquals(0, sink.posts.size)
        assertFalse("the latch waits for an accepted post", fired("mac-a"))

        sink.fail = false
        deliver(ping(epoch = e, seq = 2, level = 19))
        idle()
        assertEquals(1, sink.posts.size)
        assertTrue(fired("mac-a"))
    }

    @Test
    fun aRevokedChannelRetiresTheWatchAndRestoresWithAFreshEpoch() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        val old = requireNotNull(epoch())

        val nm = Notify.nm(context)
        nm.deleteNotificationChannel(Notify.CH_LAPTOP_POWER)
        deliver(ping(epoch = old, seq = 1, level = 20))
        idle()
        assertEquals(0, sink.posts.size)
        assertNull("the watch is retired when posting is impossible", epoch())
        assertTrue("the saved switch is still shown and can be turned off", laptop.enabled)

        Notify.channels(context)
        laptop.linkChanged()
        idle()
        val fresh = requireNotNull(epoch())
        assertNotEquals(old, fresh)
        deliver(ping(epoch = fresh, seq = 1, level = 20))
        idle()
        assertEquals(1, sink.posts.size)
    }

    @Test
    fun anObsoleteLowIsDroppedWhenANewerRecoveryIsQueued() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        val e = requireNotNull(epoch())

        deliver(ping(epoch = e, seq = 1, level = 19))
        deliver(ping(epoch = e, seq = 2, level = 25, source = "ac", charging = true, discharging = false))
        idle()
        assertEquals("the queued low is superseded before it sounds", 0, sink.posts.size)
        assertFalse(fired("mac-a"))
    }

    @Test
    fun aQueuedSampleCannotPostAfterTheTerminalCallback() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        val e = requireNotNull(epoch())

        deliver(ping(epoch = e, seq = 1, level = 20))
        Link::class.java.getDeclaredMethod("terminalPrimary", WebSocket::class.java)
            .apply { isAccessible = true }.invoke(c.link, socket)
        idle()
        assertEquals(0, sink.posts.size)
        assertFalse(fired("mac-a"))
    }

    @Test
    fun anInvalidEnvelopeCannotRearmOrAlert() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        val e = requireNotNull(epoch())

        deliver(ping(epoch = e, seq = 1, level = 20))
        idle()
        assertTrue(fired("mac-a"))

        // A Doctor token is not a heartbeat, even with a nested AC 25.
        deliver(ping(epoch = e, seq = 2, level = 25, source = "ac", charging = true, discharging = false, ts = "doctor"))
        // No laptopPowerV: the envelope is not advertised.
        deliver(ping(epoch = e, seq = 3, level = 25, source = "ac", charging = true, discharging = false, advertise = false))
        // A wrong nested version.
        deliver(ping(epoch = e, seq = 4, level = 25, source = "ac", charging = true, discharging = false, v = 2))
        idle()
        assertTrue("none of these may rearm", fired("mac-a"))
        assertEquals(1, sink.posts.size)
    }

    @Test
    fun aSampleFromTheFutureIsRefusedAtReceipt() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        val e = requireNotNull(epoch())
        val receipt = System.currentTimeMillis()

        deliver(ping(epoch = e, seq = 1, atMs = receipt + 100), receivedWall = receipt)
        idle()
        assertEquals(0, sink.posts.size)
        assertFalse(fired("mac-a"))
    }

    @Test
    fun anOwnerChangeCancelsTheOldCard() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        deliver(ping(epoch = requireNotNull(epoch()), seq = 1, level = 20))
        idle()
        assertEquals(1, sink.posts.size)
        val before = sink.cancels

        val b = connect(hostB)
        deliver(ping())
        idle()
        assertTrue(laptop.setEnabled(b, hostB, true))
        idle()
        assertTrue("the previous pair's card is withdrawn", sink.cancels > before)
    }

    @Test
    fun usbOnlyRetiresTheWirelessWatchBeforeAnyQueuedFrame() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        val e = requireNotNull(epoch())

        // The policy is committed, then its own turn retires the watch. A ping already in flight
        // must neither renew the watch nor reach the alert decision.
        c.store.setFlag(Core.CABLE_ONLY, true)
        laptop.transportChanged()
        assertNull("authority is cleared synchronously", epoch())
        socket.frames.clear()
        deliver(ping(epoch = e, seq = 1, level = 20))
        idle()
        assertTrue("no watch rides the pong", socket.frames.none { it.contains("laptopWatch") })
        assertEquals(0, sink.posts.size)
        assertFalse(fired("mac-a"))
        // And the saved grant may still be revoked, while no new one is admitted.
        assertFalse(laptop.setEnabled(a, hostA, true))
        assertTrue(laptop.setEnabled(a, hostA, false))
    }

    @Test
    fun anExpiredSampleCannotPostWhenTheBoundaryArrivesLate() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        val e = requireNotNull(epoch())
        val at = System.currentTimeMillis()

        deliver(ping(epoch = e, seq = 1, level = 20, atMs = at))
        // The reading was fresh at receipt; the effect boundary is reached past the budget.
        clockSkew = LaptopPowerProtocol.MAX_AGE_MS + 1
        idle()
        assertEquals(0, sink.posts.size)
        assertFalse(fired("mac-a"))
    }

    @Test
    fun aLowMustStillBeEligibleAfterNotificationPreparation() {
        fun refused(reason: String, invalidate: (String) -> Unit) {
            val a = connect(hostA)
            advertiseAndEnable(hostA, a)
            val e = requireNotNull(epoch())
            var prepared = false
            sink.duringPreparation = {
                prepared = true
                invalidate(e)
            }
            deliver(ping(epoch = e))
            idle()
            assertTrue("$reason reached preparation", prepared)
            assertEquals("$reason must prevent submission", 0, sink.posts.size)
            assertFalse("$reason cannot consume the episode", fired(hostA.id))
        }

        refused("terminal callback") {
            Link::class.java.getDeclaredMethod("terminalPrimary", WebSocket::class.java)
                .apply { isAccessible = true }.invoke(c.link, socket)
        }
        refused("Forget") { c.store.forgetHost(hostA.id) }
        refused("replacement") { c.store.putHost(hostA.copy(token = "token-a2")) }
        refused("newer sample") { deliver(ping(epoch = it, seq = 2, level = 23)) }
        refused("expiry") { clockSkew = LaptopPowerProtocol.MAX_AGE_MS + 1 }
        clockSkew = 0
        refused("revoked consent") { assertTrue(laptop.setEnabled(c.link.currentTrustedRoute(), hostA, false)) }
        refused("USB only") { c.store.setFlag(Core.CABLE_ONLY, true) }
    }

    @Test
    fun aCompletedDisconnectAfterSubmissionWithdrawsTheCardButKeepsTheLatch() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        val e = requireNotNull(epoch())
        val before = sink.cancels
        sink.afterSubmission = {
            c.link.write("state", "idle")
            assertNull(c.host)
            laptop.linkChanged()
        }

        deliver(ping(epoch = e, seq = 1, level = 20))
        idle()
        assertEquals("the OS did take the post", 1, sink.posts.size)
        assertTrue("a valid post keeps the latch through a normal disconnect", fired("mac-a"))
        assertTrue("but its card is withdrawn with the tenure", sink.cancels > before)
    }

    @Test
    fun aPairRemovalDuringThePostCannotRecreateTheLatch() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        val e = requireNotNull(epoch())
        sink.afterSubmission = { c.store.forgetHost("mac-a") }

        deliver(ping(epoch = e, seq = 1, level = 20))
        idle()
        assertEquals(1, sink.posts.size)
        assertFalse("the removed pair's latch is not written back", fired("mac-a"))
    }

    @Test
    fun aSamePairReconnectCancelsTheOldTenuresCard() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        deliver(ping(epoch = requireNotNull(epoch()), seq = 1, level = 20))
        idle()
        assertEquals(1, sink.posts.size)
        val before = sink.cancels

        connect(hostA) // same saved pair, new socket tenure
        laptop.linkChanged()
        idle()
        assertTrue("the old tenure's card is withdrawn even for the same Mac", sink.cancels > before)
        assertTrue("the fired bit survives the reconnect", fired("mac-a"))
    }

    @Test
    fun aModuleOffClearsTheWatchSynchronously() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        requireNotNull(epoch())

        Modules.set(c.store, "notifications", false)
        laptop.modulesChanged()
        assertNull("cleared before the main queue drains", epoch())
        socket.frames.clear()
        deliver(ping())
        assertTrue(socket.frames.none { it.contains("laptopWatch") })
        idle()
    }

    @Test
    fun aKnownChannelDenialRetiresEvenWithoutASample() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        requireNotNull(epoch())

        Notify.nm(context).deleteNotificationChannel(Notify.CH_LAPTOP_POWER)
        deliver(ping()) // advertised, no sample: the eligibility refresh must still run
        idle()
        assertNull("a known denial retires the watch", epoch())
    }

    @Test
    fun aBadTokenRemovalStopsRenewalBeforeTeardown() {
        val a = connect(hostA)
        advertiseAndEnable(hostA, a)
        requireNotNull(epoch())

        val onError = Link::class.java.getDeclaredMethod("onError", JSONObject::class.java)
            .apply { isAccessible = true }
        onError.invoke(c.link, JSONObject().put("t", Proto.T.ERROR).put("code", Proto.E.BAD_TOKEN))
        assertNull("authority is cleared with the saved pair", epoch())
        assertEquals("", c.store.prefsString("laptopPower.mac-a", ""))
    }
}
