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
    private fun host(token: String, name: String = "Mac", id: String = "pc-1") = Host(id, name, "mac", "10.0.0.2", 47800, "fp", token)

    private fun Store.chooseEverything() {
        setValue("res", "1440")
        setValue("pace", "smooth")
        sound = false
        mode = "extend"
        volume = 40
    }

    private fun Store.assertDefaults() {
        assertEquals("1080", value("res", "1080"))
        assertEquals("fast", value("pace", "fast"))
        assertTrue(sound)
        assertEquals("mirror", mode)
        assertEquals(100, volume)
    }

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
    fun aReconnectOrARenewedRecordKeepsItsSettings() {
        val s = store()
        s.putHost(host("tok"))
        s.chooseEverything()
        s.putHost(host("tok")) // a reconnect
        s.putHost(host("tok", name = "Renamed")) // the same pairing, a new name
        assertEquals("1440", s.value("res", "1080"))
        assertEquals("smooth", s.value("pace", "fast"))
        assertFalse(s.sound)
        assertEquals("extend", s.mode)
        assertEquals(40, s.volume)
    }

    @Test
    fun aManualPairingInheritsNothing() {
        val s = store()
        s.putHost(host("old"))
        s.chooseEverything()
        s.beginPairing()
        s.putHost(host("new"))
        s.assertDefaults()
    }

    @Test
    fun forgetGoesWithItsSettings() {
        val s = store()
        s.putHost(host("tok"))
        s.chooseEverything()
        s.forgetHost("pc-1")
        s.assertDefaults()
        s.putHost(host("tok"))
        s.assertDefaults()
    }

    @Test
    fun eachComputerKeepsItsOwn() {
        val s = store()
        s.putHost(host("tok-a"))
        s.chooseEverything()
        s.putHost(host("tok-b", id = "pc-2"))
        s.assertDefaults()
        s.putHost(host("tok-a"))
        assertEquals("1440", s.value("res", "1080"))
        assertFalse(s.sound)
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
