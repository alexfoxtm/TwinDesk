// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pairing rate limits, same-socket restart guard, finishPair single-token commit,
// peer.forget identity capture, and hello vs forget synchronization in Phones.kt.
package com.twindesk.tv

import android.app.Application
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.Message
import com.twindesk.android.PeerServer
import com.twindesk.android.Proto
import com.twindesk.android.hex
import com.twindesk.android.msg
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PhonesPairingTest {
    private fun withPhones(block: (Application, Tv, Phones) -> Unit) {
        val app = RuntimeEnvironment.getApplication()
        app.getSharedPreferences("phones", 0).edit().clear().commit()
        val tv = Tv::class.java.getDeclaredConstructor(Context::class.java)
            .apply { isAccessible = true }.newInstance(app)
        try {
            block(app, tv, tv.phones)
        } finally {
            tv.phones.server.stop()
            (tv.link.get("exec") as ExecutorService).shutdownNow()
        }
    }

    private fun peerSocket(address: String = "192.0.2.7") = PeerServer.Ws(
        object : Socket() {
            override fun getInetAddress(): InetAddress = InetAddress.getByName(address)
        },
        ByteArrayOutputStream(),
    )

    private fun PeerServer.Ws.sentMessages(): List<JSONObject> =
        (get("q") as Iterable<*>)
            .map { it as ByteArray }
            .filter { it.size > 1 && (it[0].toInt() and 0x0f) == 1 }
            .map { f ->
                val head = when (f[1].toInt() and 0x7f) {
                    126 -> 4
                    127 -> 10
                    else -> 2
                }
                JSONObject(String(f, head, f.size - head))
            }

    private fun guestsJson(ctx: Context): JSONObject =
        JSONObject(ctx.getSharedPreferences("phones", 0).getString("guests", "{}") ?: "{}")

    private fun seedGuests(ctx: Context, vararg entries: Pair<String, Pair<String, String>>) {
        val g = JSONObject()
        for ((id, info) in entries) {
            val (name, token) = info
            g.put(
                id,
                JSONObject()
                    .put("name", name)
                    .put("tokenHash", Proto.sha256(token.toByteArray()).hex())
                    .put("at", 1L),
            )
        }
        ctx.getSharedPreferences("phones", 0).edit().putString("guests", g.toString()).commit()
    }

    private fun pairStartMsg(id: String, nonce: String, name: String = "Phone"): String =
        msg(
            Proto.T.PAIR_START,
            "v" to Proto.VERSION,
            "id" to id,
            "name" to name,
            "commit" to Proto.commitOf(nonce),
        ).toString()

    private fun pairRevealMsg(nonce: String): String =
        msg(Proto.T.PAIR_REVEAL, "nonce" to nonce).toString()

    private fun pairConfirmMsg(): String =
        msg(Proto.T.PAIR_CONFIRM).toString()

    private fun helloMsg(id: String, token: String, name: String = "Phone"): String =
        msg(
            Proto.T.HELLO,
            "v" to Proto.VERSION,
            "id" to id,
            "token" to token,
            "name" to name,
        ).toString()

    @Test fun idleHostingAndActiveTicks() = withPhones { app, _, phones ->
        val looper = shadowOf(Looper.getMainLooper())
        val tick = phones.get("tick") as Runnable
        var ticks = 0
        val handler = object : Handler(Looper.getMainLooper()) {
            override fun dispatchMessage(msg: Message) {
                if (msg.callback === tick) ticks++
                super.dispatchMessage(msg)
            }
        }
        phones.put("main", handler)
        phones.start()
        // Stand in for a listening server when Android Keystore is unavailable.
        if (!phones.server.running) phones.server.put("server", ServerSocket())
        looper.idleFor(60, TimeUnit.SECONDS)
        println("idle TV ticks in 60 s=$ticks")
        assertEquals(0, ticks)
        val pending = peerSocket()
        phones.onText(pending, pairStartMsg("new", "a".repeat(32)))
        assertTrue(handler.hasCallbacks(tick))
        looper.idleFor(1, TimeUnit.SECONDS)
        assertEquals(1, ticks)
        assertTrue(handler.hasCallbacks(tick))
        phones.onText(pending, msg(Proto.T.PAIR_CANCEL).toString())
        assertFalse(handler.hasCallbacks(tick))

        val active = peerSocket()
        seedGuests(app, "phone" to ("Phone" to "token"))
        phones.onText(active, helloMsg("phone", "token"))
        assertTrue(handler.hasCallbacks(tick))
        looper.idleFor(2, TimeUnit.SECONDS)
        assertEquals(2, active.sentMessages().count { it.optString("t") == Proto.T.PING })
        phones.onClose(active)
        assertFalse(handler.hasCallbacks(tick))
    }

    @Test
    fun secondPairStartOnSameSocketIsRejectedAndFiveFailuresTriggerLockout() = withPhones { app, _, phones ->
        val attackerIp = "192.0.2.50"

        // Failure 1: second PAIR_START on the same WebSocket must be rejected with bad_message.
        val ws1 = peerSocket(attackerIp)
        val nonce1 = "0123456789abcdef0123456789abcdef"
        phones.onText(ws1, pairStartMsg("phone-1", nonce1))
        assertNotNull("first pair.start accepted", phones.pairing)
        assertEquals(Proto.T.PAIR_NONCE, ws1.sentMessages().last().optString("t"))

        phones.onText(ws1, pairStartMsg("phone-1", "fedcba9876543210fedcba9876543210"))
        val secondReply = ws1.sentMessages().last()
        assertEquals(Proto.T.ERROR, secondReply.optString("t"))
        assertEquals("bad_message", secondReply.optString("code"))
        assertFalse("socket closed after duplicate pair.start", ws1.open)
        assertNull("pairing cleared after duplicate pair.start", phones.pairing)

        // Failures 2..5 from the same IP (mix of duplicate pair.start, bad reveal, cancel, bad start).
        val ws2 = peerSocket(attackerIp)
        phones.onText(ws2, pairStartMsg("phone-2", nonce1))
        phones.onText(ws2, pairStartMsg("phone-2", nonce1))
        assertEquals("bad_message", ws2.sentMessages().last().optString("code"))

        val ws3 = peerSocket(attackerIp)
        phones.onText(ws3, pairStartMsg("phone-3", nonce1))
        phones.onText(ws3, pairRevealMsg("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"))
        assertEquals(Proto.E.PAIR_REFUSED, ws3.sentMessages().last().optString("code"))

        val ws4 = peerSocket(attackerIp)
        phones.onText(ws4, pairStartMsg("phone-4", nonce1))
        phones.onText(ws4, msg(Proto.T.PAIR_CANCEL).toString())

        val ws5 = peerSocket(attackerIp)
        phones.onText(ws5, msg(Proto.T.PAIR_START, "v" to Proto.VERSION, "id" to "phone-5", "commit" to "short").toString())
        assertEquals("bad_message", ws5.sentMessages().last().optString("code"))

        shadowOf(Looper.getMainLooper()).idle()
        while (shadowOf(app).nextStartedActivity != null) Unit

        // Attempt 6 from the same IP is rate-limited before pairing starts or tv.bringUp() can fire.
        val ws6 = peerSocket(attackerIp)
        phones.onText(ws6, pairStartMsg("phone-6", nonce1))
        val lockedReply = ws6.sentMessages().last()
        assertEquals(Proto.T.ERROR, lockedReply.optString("t"))
        assertEquals(Proto.E.PAIR_REFUSED, lockedReply.optString("code"))
        assertFalse("rate-limited socket is closed", ws6.open)
        assertNull("no pairing created when locked out", phones.pairing)

        phones.onText(ws6, pairRevealMsg(nonce1))
        shadowOf(Looper.getMainLooper()).idle()
        assertNull("tv.bringUp() must not fire for rate-limited address", shadowOf(app).nextStartedActivity)

        // A different LAN address is not locked out.
        val otherWs = peerSocket("192.0.2.51")
        phones.onText(otherWs, pairStartMsg("phone-other", nonce1))
        assertEquals(Proto.T.PAIR_NONCE, otherWs.sentMessages().last().optString("t"))
        assertNotNull(phones.pairing)
    }

    @Test
    fun concurrentPairConfirmAndRespondPairProduceSinglePairOkMatchingPersistedHash() = withPhones { app, _, phones ->
        repeat(25) { round ->
            val ws = peerSocket("192.0.2.${10 + (round % 20)}")
            val nonce = "%032x".format(round + 1)
            val phoneId = "phone-race-$round"
            phones.onText(ws, pairStartMsg(phoneId, nonce, "Phone $round"))
            phones.onText(ws, pairRevealMsg(nonce))
            assertTrue("SAS code computed before confirm", phones.pairing?.code?.length == 6)

            val barrier = CyclicBarrier(2)
            val failure = AtomicReference<Throwable?>(null)
            val t1 = Thread {
                try {
                    barrier.await()
                    phones.onText(ws, pairConfirmMsg())
                } catch (t: Throwable) {
                    failure.compareAndSet(null, t)
                }
            }
            val t2 = Thread {
                try {
                    barrier.await()
                    phones.respondPair(true)
                } catch (t: Throwable) {
                    failure.compareAndSet(null, t)
                }
            }
            t1.start()
            t2.start()
            t1.join(5_000)
            t2.join(5_000)
            assertNull("unexpected thread error", failure.get())

            val okFrames = ws.sentMessages().filter { it.optString("t") == Proto.T.PAIR_OK }
            assertEquals("round $round must emit exactly one PAIR_OK", 1, okFrames.size)
            val token = okFrames.single().optString("token")
            assertEquals("32-byte hex token", 64, token.length)

            val saved = guestsJson(app).optJSONObject(phoneId)
            assertNotNull("round $round guest persisted", saved)
            assertEquals(
                "persisted tokenHash must match sent PAIR_OK token",
                Proto.sha256(token.toByteArray()).hex(),
                saved!!.optString("tokenHash"),
            )
            assertNull("pairing cleared after commit", phones.pairing)
        }
    }

    @Test
    fun queuedPeerForgetFromPhoneADoesNotRemoveOrDisconnectPhoneB() = withPhones { app, _, phones ->
        val tokenA = "a".repeat(64)
        val tokenB = "b".repeat(64)
        seedGuests(app, "phone-a" to ("Phone A" to tokenA), "phone-b" to ("Phone B" to tokenB))

        // Connect Phone A, then have Phone A send peer.forget, and Phone B connect before main drains.
        val wsA = peerSocket("192.0.2.21")
        phones.onText(wsA, helloMsg("phone-a", tokenA, "Phone A"))
        assertTrue(phones.connected)
        assertEquals("phone-a", phones.id)

        phones.onText(wsA, msg("peer.forget").toString())

        val wsB = peerSocket("192.0.2.22")
        phones.onText(wsB, helloMsg("phone-b", tokenB, "Phone B"))
        shadowOf(Looper.getMainLooper()).idle()

        assertNull("phone-a removed from guests", guestsJson(app).optJSONObject("phone-a"))
        val savedB = guestsJson(app).optJSONObject("phone-b")
        assertNotNull("phone-b kept in guests", savedB)
        assertEquals(Proto.sha256(tokenB.toByteArray()).hex(), savedB!!.optString("tokenHash"))
        assertTrue("phone-b stays connected", phones.connected)
        assertEquals("phone-b", phones.id)
        assertTrue("phone-b socket stays open", wsB.open)
        assertTrue("phone-b received no BYE", wsB.sentMessages().none { it.optString("t") == Proto.T.BYE })
        assertFalse("phone-a socket closed", wsA.open)

        // Direct interleaving: phone A's captured (wsA2, "phone-a") executes after phone B already took over this.ws.
        seedGuests(app, "phone-a" to ("Phone A" to tokenA), "phone-b" to ("Phone B" to tokenB))
        val wsA2 = peerSocket("192.0.2.23")
        val wsB2 = peerSocket("192.0.2.24")
        phones.onText(wsA2, helloMsg("phone-a", tokenA, "Phone A"))
        phones.onText(wsB2, helloMsg("phone-b", tokenB, "Phone B"))
        phones.peerForget(wsA2, "phone-a")
        shadowOf(Looper.getMainLooper()).idle()

        assertNull("late peer.forget still removes phone-a", guestsJson(app).optJSONObject("phone-a"))
        assertNotNull("late peer.forget leaves phone-b in guests", guestsJson(app).optJSONObject("phone-b"))
        assertTrue("phone-b remains connected", phones.connected)
        assertEquals("phone-b", phones.id)
        assertTrue("phone-b socket remains open", wsB2.open)
        assertTrue("phone-b received no BYE", wsB2.sentMessages().none { it.optString("t") == Proto.T.BYE })
    }

    @Test
    fun helloRacingWithForgetCannotResurrectForgottenGuest() = withPhones { app, _, phones ->
        val tokenA = "c".repeat(64)
        val tokenB = "d".repeat(64)

        repeat(50) { round ->
            seedGuests(app, "phone-a" to ("Phone A" to tokenA), "phone-b" to ("Phone B" to tokenB))
            val ws = peerSocket("192.0.2.30")
            val barrier = CyclicBarrier(2)
            val failure = AtomicReference<Throwable?>(null)

            val tHello = Thread {
                try {
                    barrier.await()
                    phones.onText(ws, helloMsg("phone-a", tokenA, "Phone A #$round"))
                } catch (t: Throwable) {
                    failure.compareAndSet(null, t)
                }
            }
            val tForget = Thread {
                try {
                    barrier.await()
                    phones.forget("phone-a")
                } catch (t: Throwable) {
                    failure.compareAndSet(null, t)
                }
            }
            tHello.start()
            tForget.start()
            tHello.join(5_000)
            tForget.join(5_000)
            shadowOf(Looper.getMainLooper()).idle()

            assertNull("unexpected thread error", failure.get())
            assertNull(
                "round $round: forgotten guest tokenHash must never be resurrected",
                guestsJson(app).optJSONObject("phone-a"),
            )
            assertNotNull(
                "round $round: unrelated guest must remain persisted",
                guestsJson(app).optJSONObject("phone-b"),
            )
            assertFalse("round $round: forgotten phone must not remain connected", phones.connected)
            assertFalse("round $round: forgotten phone socket must be closed", ws.open)
        }
    }
}
