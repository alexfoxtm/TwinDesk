// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Forget ends what belongs to that device: a resumable session and a hello that has not committed
// yet. Another device's pending handshake stays open.
package com.twindesk.android

import java.io.ByteArrayOutputStream
import java.net.Socket
import java.util.concurrent.ExecutorService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PeerForgetTest {
    @Test fun forgetEndsAResumableSessionAndThatDevicesPendingHelloOnly() {
        val core = core()
        try {
            val peer = core.peer
            peer.write("peerId", "phone-a")
            peer.write("resumeUntil", System.currentTimeMillis() + 60_000)
            val pending = PeerServer.Ws(Socket(), ByteArrayOutputStream())
            val other = PeerServer.Ws(Socket(), ByteArrayOutputStream())
            val hellos = peer.read("hellos") as PendingHellos
            hellos.add(pending, "phone-a")
            hellos.add(other, "phone-b")

            peer.forget("phone-a")

            assertEquals("a session that could be resumed is let go", 0L, peer.read("resumeUntil"))
            assertFalse("the forgotten device's pending hello is closed", pending.open)
            assertTrue("another device's handshake is untouched", other.open)
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun forgettingAnUnrelatedComputerKeepsAnotherPhonesResume() {
        val core = core()
        try {
            val peer = core.peer
            val until = System.currentTimeMillis() + 60_000
            peer.write("peerId", "phone-a")
            peer.write("resumeUntil", until)
            peer.write("waitingFor", "phone-a")

            peer.forget("computer-x")

            assertEquals("another phone's resume window was cleared", until, peer.read("resumeUntil"))
            assertEquals("another phone's pending connection was cleared", "phone-a", peer.read("waitingFor"))
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // Forget removes both records in one store-locked step. Here a guest welcome runs while Forget
    // is held inside its reverse-record write: it must wait for the lock and then find the forward
    // record gone, instead of writing the reverse token back.
    @Test fun aGuestWelcomeCannotWriteBackAfterForgetRemovesBoth() {
        val core = core()
        val peer = core.peer
        val delegate = Peer::class.java.declaredFields.first { it.name.startsWith("guestAdmission") }
            .apply { isAccessible = true }
        val original = delegate.get(peer)
        try {
            val id = "phone-a"
            val host = Host(id, "Phone", "android", "192.0.2.1", PeerServer.PEER_PORT, "fp", "token", 0)
            core.store.putHost(host, Peer.HOSTS)
            core.store.setPrefsString("peerGuests",
                JSONObject().put(id, JSONObject().put("tokenHash", "h").put("name", "Phone").put("at", 0)).toString())
            val gate = Any()
            val entered = java.util.concurrent.CountDownLatch(1)
            val release = java.util.concurrent.CountDownLatch(1)
            val first = java.util.concurrent.atomic.AtomicBoolean(true)
            val custom = GuestAdmission(gate, { JSONObject(core.store.prefsString("peerGuests", "{}")) }, { entries ->
                core.store.setPrefsString("peerGuests", entries.toString())
                if (first.compareAndSet(true, false)) { entered.countDown(); release.await() }
            })
            setFinal(peer, delegate, object : Lazy<GuestAdmission> {
                override val value = custom
                override fun isInitialized() = true
            })

            val forget = Thread { peer.forget(id) }
            forget.start()
            assertTrue("Forget did not reach the reverse record", entered.await(5, java.util.concurrent.TimeUnit.SECONDS))
            val welcome = Thread { peer.onWelcome(host) }
            welcome.start()
            // In the broken code the welcome runs while Forget is held; fixed, it waits for the lock.
            val deadline = System.currentTimeMillis() + 2_000
            while (welcome.isAlive && welcome.state !in setOf(Thread.State.BLOCKED, Thread.State.WAITING) &&
                System.currentTimeMillis() < deadline) Thread.sleep(10)
            release.countDown()
            forget.join(5_000)
            welcome.join(5_000)

            assertNull("the reverse token was written back after Forget",
                JSONObject(core.store.prefsString("peerGuests", "{}")).optJSONObject(id))
        } finally {
            setFinal(peer, delegate, original)
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun turningPhonesOffEndsAPendingResume() {
        val core = core()
        try {
            core.peer.write("resumeUntil", System.currentTimeMillis() + 60_000)

            core.peer.setOn(false)

            assertEquals("the delayed dial still had a window", 0L, core.peer.read("resumeUntil"))
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun aReverseTokenAfterForgetIsNotSavedAgain() {
        val core = core()
        try {
            val peer = core.peer
            val ws = PeerServer.Ws(Socket(), ByteArrayOutputStream())
            peer.write("hostWs", ws)
            peer.write("role", "host")
            peer.write("peerId", "phone-a")

            peer.onText(ws, reverseToken())

            assertTrue("a peer.rev after Forget saved the phone again", core.store.hosts(Peer.HOSTS).isEmpty())
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun aReverseTokenForALiveGuestIsSaved() {
        val core = core()
        try {
            val peer = core.peer
            val ws = PeerServer.Ws(Socket(), ByteArrayOutputStream())
            peer.write("hostWs", ws)
            peer.write("role", "host")
            peer.write("peerId", "phone-a")
            core.store.setPrefsString("peerGuests", JSONObject().put("phone-a",
                JSONObject().put("name", "Phone").put("tokenHash", "h").put("at", 0)).toString())

            peer.onText(ws, reverseToken())

            assertEquals(1, core.store.hosts(Peer.HOSTS).size)
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    private fun reverseToken() = JSONObject().put("t", "peer.rev")
        .put("token", "a".repeat(64)).put("fp", "b".repeat(64)).put("port", PeerServer.PEER_PORT).toString()

    private fun setFinal(target: Any, field: java.lang.reflect.Field, value: Any?) {
        field.isAccessible = true
        try {
            field.set(target, value)
        } catch (_: IllegalAccessException) {
            val unsafeClass = Class.forName("sun.misc.Unsafe")
            val unsafe = unsafeClass.getDeclaredField("theUnsafe").apply { isAccessible = true }.get(null)
            val offset = unsafeClass.getMethod("objectFieldOffset", java.lang.reflect.Field::class.java).invoke(unsafe, field) as Long
            unsafeClass.getMethod("putObject", Any::class.java, java.lang.Long.TYPE, Any::class.java)
                .invoke(unsafe, target, offset, value)
        }
    }
}
