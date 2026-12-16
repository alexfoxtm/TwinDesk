// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The biometric-unlock key pointer is kept by computer id, which a new pairing reuses. Forget
// drops it on every route (the paired list and a refused token), while the same pairing
// reconnecting keeps it; a key reply that began under the old pairing is not written into the new.
package com.twindesk.android

import android.content.SharedPreferences
import java.util.concurrent.ExecutorService
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class UnlockForgetTest {
    private fun prefs(core: Core) = core.unlock.read("prefs") as SharedPreferences

    private fun paired(core: Core, id: String = "mac", token: String = "token"): Host =
        Host(id, "Mac", "mac", "192.0.2.1", 47800, "fp", token, 0).also { core.store.putHost(it) }

    private fun use(block: (Core) -> Unit) {
        val core = core()
        try { block(core) } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun forgetFromThePairedListDropsTheSavedKey() = use { core ->
        val h = paired(core)
        core.unlock.onWelcome(h)
        prefs(core).edit().putString("host.${h.id}", "k-old").commit()

        core.forget(h.id)

        assertFalse(prefs(core).contains("host.${h.id}"))
    }

    @Test fun aRefusedTokenDropsTheSavedKeyToo() = use { core ->
        val h = paired(core)
        core.unlock.onWelcome(h)
        prefs(core).edit().putString("host.${h.id}", "k-old").commit()

        core.onClosed(h, Proto.E.BAD_TOKEN)

        assertFalse(prefs(core).contains("host.${h.id}"))
    }

    @Test fun aRefusedTokenKeepsANewerPairingsKey() = use { core ->
        val h = paired(core)
        val prefs = prefs(core)
        prefs.edit().putString("host.${h.id}", "k-new").putString("hostProof.${h.id}", "a-newer-pairing").commit()

        core.onClosed(h, Proto.E.BAD_TOKEN)

        assertTrue("a refused token dropped a newer pairing's key", prefs.contains("host.${h.id}"))
    }

    @Test fun forgetClearsAPendingPrompt() = use { core ->
        val h = paired(core)
        core.unlock.onWelcome(h)
        core.unlock.write("pending", Unlock.Pending(h.id, "rid", false, "", "nonce", "", "", ""))

        core.unlock.forget(h.id)

        assertNull("a prompt for the forgotten pairing stayed", core.unlock.pending)
    }

    @Test fun theSamePairingReconnectingKeepsItsKey() = use { core ->
        val h = paired(core)
        core.unlock.onWelcome(h)
        prefs(core).edit().putString("host.${h.id}", "k-old").commit()

        core.unlock.onWelcome(h)

        assertTrue(prefs(core).contains("host.${h.id}"))
    }

    @Test fun aNewPairingUnderTheSameIdInheritsNoKey() = use { core ->
        val h = paired(core)
        core.unlock.onWelcome(h)
        prefs(core).edit().putString("host.${h.id}", "k-old").commit()

        core.forget(h.id)
        val again = paired(core, id = h.id, token = "token-two")
        core.unlock.onWelcome(again)

        assertFalse(prefs(core).contains("host.${h.id}"))
    }

    @Test fun aKeyReplyFromTheOldPairingIsNotWrittenIntoTheNewOne() = use { core ->
        val h = paired(core)
        core.unlock.onWelcome(h)
        (core.unlock.read("staged") as StagedKey).stage(h.id, "k-stage", "the-old-pair")
        val again = paired(core, id = h.id, token = "token-two")
        core.unlock.onWelcome(again) // a new pairing lifetime

        core.unlock.onMessage("unlock.saved", JSONObject().put("key", "k-stage").put("ok", true))

        assertFalse(prefs(core).contains("host.${h.id}"))
    }

    @Test fun aKeyReplyAfterAReconnectOfTheSamePairIsKept() = use { core ->
        val h = paired(core)
        core.unlock.onWelcome(h)
        (core.unlock.read("staged") as StagedKey).stage(h.id, "k-stage", core.unlock.savedProof(h.id))
        core.unlock.onWelcome(h) // the same saved pair reconnects

        core.unlock.onMessage("unlock.saved", JSONObject().put("key", "k-stage").put("ok", true))

        assertTrue(prefs(core).getString("host.${h.id}", "") == "k-stage")
    }

    @Test fun aPromptAnswerFromTheOldPairingNeitherSignsNorSends() = use { core ->
        val h = paired(core)
        core.unlock.onWelcome(h)
        core.store.setFlag("unlock", true)
        val waiting = Unlock.Pending(h.id, "rid", false, "", "nonce", "", "", "")
        val signature = RecordingSignature()
        val finish = Unlock::class.java.getDeclaredMethod(
            "finish", Unlock.Pending::class.java, String::class.java, String::class.java,
            java.security.Signature::class.java, Int::class.javaPrimitiveType,
        ).apply { isAccessible = true }
        core.unlock.onWelcome(h) // the pairing moved while the prompt was up

        signature.initSign(object : java.security.PrivateKey {
            override fun getAlgorithm() = "EC"
            override fun getFormat() = "PKCS#8"
            override fun getEncoded() = ByteArray(0)
        })
        finish.invoke(core.unlock, waiting, "k", "", signature, 0)

        assertEquals("an answer from the old pairing signed nothing", 0, signature.signed)
        finish.invoke(core.unlock, waiting, "k", "", signature, (core.unlock.read("run") as PairRun).generation)
        assertEquals("the current pairing still commits", 1, signature.signed)
    }

    @Test fun aReplacedTokenDoesNotSendTheOldKey() = use { core ->
        val h = paired(core, token = "old-token")
        core.store.setFlag("unlock", true)
        core.unlock.onWelcome(h)
        val proof = core.unlock.savedProof(h.id)
        prefs(core).edit().putString("host.${h.id}", "k-old").putString("hostProof.${h.id}", "k-old|$proof").commit()
        val again = paired(core, id = h.id, token = "new-token")
        val socket = RecordingSocket()
        core.link.write("host", again)
        core.link.write("ws", socket)
        core.link.write("state", "connected")

        core.unlock.onWelcome(again)

        val hi = socket.frames.map { JSONObject(it) }.first { it.optString("t") == Unlock.HI }
        assertEquals("a token replaced without Forget sent the old key", "", hi.optString("key"))
    }

    @Test fun theSamePairingStillSendsItsKey() = use { core ->
        val h = paired(core, token = "token")
        core.store.setFlag("unlock", true)
        core.unlock.onWelcome(h)
        val proof = core.unlock.savedProof(h.id)
        prefs(core).edit().putString("host.${h.id}", "k-kept").putString("hostProof.${h.id}", "k-kept|$proof").commit()
        val socket = RecordingSocket()
        core.link.write("host", h)
        core.link.write("ws", socket)
        core.link.write("state", "connected")

        core.unlock.onWelcome(h)

        val hi = socket.frames.map { JSONObject(it) }.first { it.optString("t") == Unlock.HI }
        assertEquals("k-kept", hi.optString("key"))
    }

    @Test fun switchingUnlockOffWhileThePromptIsOpenSignsNothing() = use { core ->
        val h = paired(core)
        core.unlock.onWelcome(h)
        val waiting = Unlock.Pending(h.id, "rid", false, "", "nonce", "", "", "")
        val signature = RecordingSignature()
        signature.initSign(object : java.security.PrivateKey {
            override fun getAlgorithm() = "EC"
            override fun getFormat() = "PKCS#8"
            override fun getEncoded() = ByteArray(0)
        })
        val finish = Unlock::class.java.getDeclaredMethod(
            "finish", Unlock.Pending::class.java, String::class.java, String::class.java,
            java.security.Signature::class.java, Int::class.javaPrimitiveType,
        ).apply { isAccessible = true }
        core.store.setFlag("unlock", false)

        finish.invoke(core.unlock, waiting, "k", "", signature, (core.unlock.read("run") as PairRun).generation)

        assertEquals("a prompt answered after Unlock was turned off signed nothing", 0, signature.signed)
    }

    private class RecordingSignature : java.security.Signature("SHA256withECDSA") {
        var signed = 0
        override fun engineInitSign(privateKey: java.security.PrivateKey?) {}
        override fun engineInitVerify(publicKey: java.security.PublicKey?) {}
        override fun engineUpdate(b: Byte) {}
        override fun engineUpdate(b: ByteArray, off: Int, len: Int) {}
        override fun engineSign(): ByteArray { signed++; return byteArrayOf(1, 2) }
        override fun engineVerify(sig: ByteArray?) = true
        override fun engineSetParameter(param: String?, value: Any?) {}
        override fun engineGetParameter(param: String?): Any? = null
    }
}
