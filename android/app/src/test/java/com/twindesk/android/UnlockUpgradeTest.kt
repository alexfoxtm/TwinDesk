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

    private fun use(block: (Core) -> Unit) {
        val core = core()
        try { block(core) } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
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

    @Test fun aDifferentPairingsProofIsNeverAdopted() = use { core ->
        seedHosts(host)
        seedUnlock("k-old", proof = "a-different-proof")

        assertEquals("", hi(core).optString("key"))

        assertNull("the pointer goes first", unlockPrefs().getString("host.${host.id}", null))
        assertNull(unlockPrefs().getString("hostProof.${host.id}", null))
    }

    @Test fun aMatchingProofStillSendsTheKey() = use { core ->
        seedHosts(host)
        seedUnlock("k-kept", proof = core.unlock.savedProof(host.id))

        assertEquals("k-kept", hi(core).optString("key"))
        assertFalse(unlockPrefs().all.isEmpty())
    }
}
