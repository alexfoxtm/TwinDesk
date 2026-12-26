// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The guest record is checked and written as one step under the lock Forget takes. A Forget or a
// new pairing under the same id between the token check and the write is refused, not overwritten
// by the older snapshot; another device's record and handshake are untouched.
package com.twindesk.android

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@LazyApplication(LazyApplication.LazyLoad.ON)
class GuestAdmissionTest {
    private fun entry(hash: String, name: String = "Phone") =
        JSONObject().put("tokenHash", hash).put("name", name)

    @Test fun theSameSavedRecordCommits() {
        var saved = JSONObject().put("a", entry("h1"))
        var committed = false
        val admission = GuestAdmission(Any(), { saved }, { saved = it })

        assertTrue(admission.admit("a", "h1", change = { it.put("name", "New") }, commit = { committed = true }))
        assertTrue(committed)
        assertEquals("New", saved.getJSONObject("a").optString("name"))
        assertEquals("h1", saved.getJSONObject("a").optString("tokenHash"))
    }

    @Test fun aForgottenRecordIsNotWrittenBack() {
        var saved = JSONObject().put("a", entry("h1"))
        var committed = false
        val admission = GuestAdmission(Any(), { saved }, { saved = it })

        val ok = admission.admit("a", "h1",
            change = {
                // Forget lands while this hello is between its check and its write.
                admission.forget("a")
                it.put("name", "Late")
            },
            commit = { committed = true })

        assertFalse(ok)
        assertFalse(committed)
        assertNull(saved.optJSONObject("a"))
    }

    @Test fun aNewPairingUnderTheSameIdIsNotOverwrittenByTheOldToken() {
        var saved = JSONObject().put("a", entry("h1"))
        val admission = GuestAdmission(Any(), { saved }, { saved = it })

        val ok = admission.admit("a", "h1",
            change = {
                // A re-pair wrote a new token for the same id during the wait.
                saved.put("a", entry("h2"))
                it.put("name", "Late")
            },
            commit = {})

        assertFalse(ok)
        assertEquals("h2", saved.getJSONObject("a").optString("tokenHash"))
        assertEquals("Phone", saved.getJSONObject("a").optString("name"))
    }

    @Test fun aWrongTokenIsRefused() {
        var saved = JSONObject().put("a", entry("h1"))
        val admission = GuestAdmission(Any(), { saved }, { saved = it })
        assertFalse(admission.admit("a", "other", change = {}, commit = {}))
    }

    @Test fun forgetLeavesAnotherDeviceAlone() {
        var saved = JSONObject().put("a", entry("h1")).put("b", entry("h2"))
        val admission = GuestAdmission(Any(), { saved }, { saved = it })

        assertTrue(admission.forget("a"))
        assertNull(saved.optJSONObject("a"))
        assertEquals("h2", saved.getJSONObject("b").optString("tokenHash"))
    }

    @Test fun aPendingHandshakeIsClosedOnlyForItsOwnDevice() {
        val pending = PendingHellos()
        val a1 = Any(); val a2 = Any(); val b1 = Any()
        pending.add(a1, "a"); pending.add(a2, "a"); pending.add(b1, "b")

        assertEquals(listOf(a1, a2), pending.closeFor("a"))
        assertEquals(listOf(b1), pending.closeFor("b"))
        assertEquals(emptyList<Any>(), pending.closeFor("a"))
    }
}
