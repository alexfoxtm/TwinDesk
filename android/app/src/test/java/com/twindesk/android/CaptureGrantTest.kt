// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Android's screen or sound consent can be answered long after it was asked. The answer starts
// capture only for the peer and the pairing that asked: a re-pair under the same id, another
// phone, or a forgotten pairing gets nothing, while the same pairing reconnecting still does.
package com.twindesk.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CaptureGrantTest {
    private val asked = CaptureGrant("phone-a", "proof-one")

    @Test fun theSamePairingKeepsItsGrantAcrossAReconnect() {
        assertTrue(captureGrantCurrent(asked, connected = true, peer = "phone-a", proof = "proof-one"))
    }

    @Test fun aForgottenPairingGetsNothing() {
        assertFalse(captureGrantCurrent(asked, connected = false, peer = "phone-a", proof = "proof-one"))
        assertFalse("no proof once it is forgotten",
            captureGrantCurrent(asked, connected = true, peer = "phone-a", proof = ""))
    }

    @Test fun aNewPairingUnderTheSameIdGetsNothing() {
        assertFalse("the token changed under the same id",
            captureGrantCurrent(asked, connected = true, peer = "phone-a", proof = "proof-two"))
    }

    @Test fun anotherPhoneGetsNothing() {
        assertFalse(captureGrantCurrent(asked, connected = true, peer = "phone-b", proof = "proof-one"))
    }

    @Test fun noAskNoGrant() {
        assertFalse(captureGrantCurrent(null, connected = true, peer = "phone-a", proof = "proof-one"))
    }

    // The fault in e23ae99a: after the new pairing's grant replaced the old one, the old capture
    // passed the check and was driven by the new pairing. Both the screen and the sound decide
    // reuse before replacing the grant.
    @Test fun anOldCaptureIsNotReusedForANewPairingUnderTheSameId() {
        assertFalse("screen", captureReusable(asked, connected = true, peer = "phone-a", proof = "proof-two"))
        assertFalse("sound", captureReusable(asked, connected = true, peer = "phone-a", proof = "proof-two"))
        assertTrue("the same pairing reconnecting keeps it",
            captureReusable(asked, connected = true, peer = "phone-a", proof = "proof-one"))
        assertFalse("nothing running", captureReusable(null, connected = true, peer = "phone-a", proof = "proof-one"))
    }

    @Test fun anOldCaptureServiceCannotPassWithANewGrant() {
        val newer = CaptureGrant("phone-a", "proof-two")
        assertFalse("the old service borrowed the new grant",
            captureOwnedBy(asked, newer, connected = true, peer = "phone-a", proof = "proof-two"))
        assertTrue(captureOwnedBy(asked, asked, connected = true, peer = "phone-a", proof = "proof-one"))
        assertFalse(captureOwnedBy(asked, newer, connected = false, peer = "phone-a", proof = "proof-two"))
        assertFalse(captureOwnedBy(null, newer, connected = true, peer = "phone-a", proof = "proof-two"))
    }
}
