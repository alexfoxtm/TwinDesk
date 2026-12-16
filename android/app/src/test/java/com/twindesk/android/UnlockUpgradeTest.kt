// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Preferences exactly as release v3.3.4-168 wrote them: an unlock key by computer id and no proof.
// The new Store and Unlock must adopt it once for the pairing saved now, never adopt a different
// pairing's key, and decide nothing from an unreadable store.
package com.twindesk.android

import android.content.Context
import java.util.concurrent.ExecutorService
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class UnlockUpgradeTest {
    private val host = Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0)

    private fun seedHosts(host: Host, raw: String? = null) {
        RuntimeEnvironment.getApplication().getSharedPreferences("twindesk", Context.MODE_PRIVATE)
            .edit().putString("hosts", raw ?: JSONArray().put(host.json()).toString()).commit()
    }

    private fun seedUnlock(key: String, proof: String? = null) {
        RuntimeEnvironment.getApplication().getSharedPreferences("unlock", Context.MODE_PRIVATE)
            .edit().putString("host.${host.id}", key)
            .apply { if (proof != null) putString("hostProof.${host.id}", proof) }.commit()
    }

    private fun unlockPrefs() = RuntimeEnvironment.getApplication().getSharedPreferences("unlock", Context.MODE_PRIVATE)

    private fun hi(core: Core): JSONObject {
        val socket = RecordingSocket()
        core.link.write("host", host)
        core.link.write("ws", socket)
        core.link.write("state", "connected")
        core.store.setFlag("unlock", true)
        core.unlock.onWelcome(host)
        return socket.frames.map { JSONObject(it) }.first { it.optString("t") == Unlock.HI }
    }

    private fun stop(core: Core) {
        (core.link.read("exec") as ExecutorService).shutdownNow()
        core.bg.shutdownNow()
        core.timers.shutdownNow()
    }

    private fun use(block: (Core) -> Unit) {
        val core = core()
        try { block(core) } finally { stop(core) }
    }

    @Test fun aReleasedKeyIsAdoptedOnceForTheSavedPairing() = use { core ->
        seedHosts(host)
        seedUnlock("k-legacy")

        assertEquals("k-legacy", hi(core).optString("key"))
        val adopted = unlockPrefs().getString("hostProof.${host.id}", null)
        assertTrue(adopted != null && adopted.isNotEmpty())
        val before = unlockPrefs().all
        assertEquals("k-legacy", hi(core).optString("key"))
        assertEquals("a second run changed the saved state", before, unlockPrefs().all)
    }

    @Test fun anUnreadableStoreDecidesNothing() = use { core ->
        seedHosts(host, raw = "not json")
        seedUnlock("k-legacy")

        assertEquals("", hi(core).optString("key"))

        assertEquals("k-legacy", unlockPrefs().getString("host.${host.id}", null))
        assertNull(unlockPrefs().getString("hostProof.${host.id}", null))
    }

    @Test fun aProofForAnotherPairingOfTheSameKeyIsNeverAdopted() = use { core ->
        seedHosts(host)
        seedUnlock("k-old", proof = "k-old|a-different-proof")

        assertEquals("", hi(core).optString("key"))

        assertNull("the pointer goes first", unlockPrefs().getString("host.${host.id}", null))
        assertNull(unlockPrefs().getString("hostProof.${host.id}", null))
    }

    // The key id is saved beside the proof. A downgraded install that pairs again and enrols a
    // new key leaves the old proof behind; the next upgrade must adopt the new key, not delete it.
    @Test fun aDowngradedNewKeyIsAdoptedNotDeleted() {
        seedHosts(host)
        seedUnlock("k-old")
        val first = core()
        try { assertEquals("k-old", hi(first).optString("key")) } finally { stop(first) }
        assertTrue(unlockPrefs().getString("hostProof.${host.id}", "")!!.startsWith("k-old|"))

        val again = host.copy(token = "token-two")
        seedHosts(again)
        unlockPrefs().edit().putString("host.${host.id}", "k-new").commit()

        val second = core()
        try {
            assertEquals("the good new key was deleted", "k-new", hi(second).optString("key"))
        } finally { stop(second) }
        assertTrue(unlockPrefs().getString("hostProof.${host.id}", "")!!.startsWith("k-new|"))
    }

    // The older version's Forget left the key behind: it goes at the first start, before a new
    // pairing of the same computer could adopt it.
    @Test fun aKeyWithNoSavedComputerGoesAtStart() {
        RuntimeEnvironment.getApplication().getSharedPreferences("twindesk", Context.MODE_PRIVATE)
            .edit().putString("hosts", "[]").commit()
        seedUnlock("k-left")
        val core = core()
        try {
            assertNull(unlockPrefs().getString("host.${host.id}", null))
            seedHosts(host)
            assertEquals("", hi(core).optString("key"))
        } finally { stop(core) }
    }

    @Test fun aKeyStaysAtStartWhenTheStoreCannotBeRead() {
        seedHosts(host, raw = "not json")
        seedUnlock("k-kept")
        val core = core()
        try { assertEquals("k-kept", unlockPrefs().getString("host.${host.id}", null)) } finally { stop(core) }
    }

    // Over Tailscale a refusal keeps the saved pairing, so its key stays; on the LAN both go.
    @Test fun aRefusalOverTailscaleKeepsTheKeyOfThePairingThatStays() {
        seedHosts(host)
        seedUnlock("k-kept")
        val core = core()
        try {
            assertEquals("k-kept", hi(core).optString("key"))
            core.onEmbeddedClosed(host, Proto.E.BAD_TOKEN)
            assertEquals("k-kept", unlockPrefs().getString("host.${host.id}", null))
            core.onClosed(host, Proto.E.BAD_TOKEN)
            assertNull(unlockPrefs().getString("host.${host.id}", null))
        } finally { stop(core) }
    }

    @Test fun aMatchingProofStillSendsTheKey() = use { core ->
        seedHosts(host)
        seedUnlock("k-kept", proof = core.unlock.savedProof(host.id))

        assertEquals("k-kept", hi(core).optString("key"))
        assertFalse(unlockPrefs().all.isEmpty())
    }

    // An older key is bound to the pairing saved when the app starts. One made later (a new QR code
    // after a refusal over Tailscale) never takes it.
    @Test fun anOlderKeyBelongsToThePairingSavedAtStart() {
        seedHosts(host)
        seedUnlock("k-legacy")
        val core = core()
        try {
            assertTrue(unlockPrefs().getString("hostProof.${host.id}", "")!!.startsWith("k-legacy|"))
            seedHosts(host.copy(token = "token-new", pairLifetime = "another-pairing"))
            assertEquals("", hi(core).optString("key"))
        } finally { stop(core) }
    }

    // The same refusal keeps the clipboard queue of a pairing that stays.
    @Test fun aRefusalOverTailscaleKeepsTheClipboardQueue() = use { core ->
        seedHosts(host)
        val away = core.clip.read("away") as ClipAway
        away.bind(host.id, host.fp, host.fp)
        assertTrue(away.add("text", 1L, true, true, 50, 1000, 1000) { _, _ -> true })
        core.onEmbeddedClosed(host, Proto.E.BAD_TOKEN)
        shadowOf(android.os.Looper.getMainLooper()).idle()
        assertEquals(1, away.size)
        core.onClosed(host, Proto.E.BAD_TOKEN)
        shadowOf(android.os.Looper.getMainLooper()).idle()
        assertEquals(0, away.size)
    }
}
