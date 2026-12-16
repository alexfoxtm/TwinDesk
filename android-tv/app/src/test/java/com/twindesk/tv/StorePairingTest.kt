// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A welcome or a refused token belongs to one pairing, never to whatever the TV remembers under the
// same computer id now: a late welcome after Forget, or after a new pairing, writes nothing back, and
// a BAD_TOKEN drops only the credential it answered.
package com.twindesk.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class StorePairingTest {
    private fun store() = Store(RuntimeEnvironment.getApplication())
    private fun host(token: String, name: String = "Mac") = Host("pc-1", name, "mac", "10.0.0.2", 47800, "fp", token)

    @Test
    fun aLateWelcomeDoesNotRestoreAForgottenHost() {
        val s = store()
        s.putHost(host("old"))
        s.forgetHost("pc-1")
        assertFalse("a welcome from the forgotten pairing commits nothing", s.touchHost(host("old")))
        assertEquals(emptyList<Host>(), s.hosts())
    }

    @Test
    fun aLateWelcomeDoesNotReplaceANewPairing() {
        val s = store()
        s.putHost(host("old"))
        s.putHost(host("new"))
        assertFalse("the old pairing's welcome is refused", s.touchHost(host("old")))
        assertEquals("new", s.hosts().single().token)
    }

    @Test
    fun theSamePairingStillUpdatesItsRecord() {
        val s = store()
        s.putHost(host("tok", name = "Old name"))
        assertTrue(s.touchHost(host("tok", name = "New name")))
        assertEquals("New name", s.hosts().single().name)
        assertEquals("tok", s.hosts().single().token)
    }

    @Test
    fun aRefusedTokenDropsOnlyItsOwnCredential() {
        val s = store()
        s.putHost(host("new"))
        s.forgetHostIf(host("old"))
        assertEquals("a newer pairing under the same id stays", "new", s.hosts().single().token)
        s.forgetHostIf(host("new"))
        assertEquals(emptyList<Host>(), s.hosts())
    }
}
