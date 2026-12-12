// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConnectionDoctorTest {
    @Test
    fun reconnectKeepsTheSamePairsBoundedObservation() {
        val observations = ConnectionObservations()
        observations.closed("mac", "certificate", "replaced", false, 1234)
        observations.select("mac", "certificate")
        val event = observations.forPair("mac", "certificate")
        assertEquals(ConnectionCloseReason.REPLACED, event?.reason)
        assertEquals(1234L, event?.at)
        assertEquals(ConnectionCloseReason.INTERRUPTED, ConnectionCloseReason.from("private error text", false))
        assertEquals(ConnectionCloseReason.IDENTITY, ConnectionCloseReason.from(null, true))
        assertEquals("Ready", doctorFeaturePermission(true, true, "ok"))
        assertEquals("Limited", doctorFeaturePermission(true, true, "partial"))
        assertEquals("Settings on the computer", doctorFeaturePermission(true, false, "ok"))
        assertEquals("Allow Messages access in Android settings", doctorFeaturePermission(true, true, "ask"))
    }

    @Test
    fun anotherPairOrCertificateCannotInheritTheEvent() {
        val observations = ConnectionObservations()
        observations.closed("mac", "certificate", "local", false, 1234)
        assertNull(observations.forPair("other", "certificate"))
        assertEquals("Not connected", doctorFeaturePermission(false, true, "ok"))
        assertEquals("Unknown", doctorFeaturePermission(true, null, "ok"))
        assertEquals("Not supported", doctorFeaturePermission(true, true, "none"))
        assertNull(observations.forPair("mac", "replacement"))
        observations.select("other", "certificate")
        assertNull(observations.forPair("mac", "certificate"))
        observations.closed("other", "certificate", null, false, 1235)
        observations.select("other", "replacement")
        assertNull(observations.forPair("other", "certificate"))
    }

    @Test
    fun aFreshCheckMeasuresOnlyItsOwnReply() {
        val check = RoundTripCheck()
        val socket = Any()
        assertTrue(check.start(socket, "probe-a", 1_000))
        assertFalse("one Check at a time", check.start(socket, "probe-b", 1_010))
        assertFalse("a heartbeat's numeric ts is not a Check", check.pong(1_010L, socket, 1_020))
        assertFalse("another socket's echo is not this Check", check.pong("probe-a", Any(), 1_030))
        assertFalse("another token is not this Check", check.pong("probe-b", socket, 1_040))
        assertEquals(RoundTripCheck.Phase.WAITING, check.phase)
        assertTrue(check.pong("probe-a", socket, 1_120))
        assertEquals(RoundTripCheck.Phase.MEASURED, check.phase)
        assertEquals(120L, check.ms)
        assertFalse("a repeated echo changes nothing", check.pong("probe-a", socket, 1_200))
        assertEquals(120L, check.ms)
        // The passive sample stays the heartbeat's alone.
        assertEquals(10L, passiveRtt(1_010, 1_000))
        assertNull(passiveRtt(1_010, "probe-a"))
        assertNull(passiveRtt(1_010, null))
        assertEquals(0L, passiveRtt(1_000, 1_010))
    }

    @Test
    fun aReplyAtExactlyTheDeadlineIsLate() {
        val check = RoundTripCheck()
        val socket = Any()
        assertTrue(check.start(socket, "probe", 1_000))
        // The computers time out at ms >= limit (shared/connection-doctor-session.js): the same
        // boundary here, whichever of the reply and the deadline runs first.
        assertTrue(check.pong("probe", socket, 1_000 + ROUND_TRIP_CHECK_MS))
        assertEquals(RoundTripCheck.Phase.FAILED, check.phase)
        assertNull(check.ms)
    }

    @Test
    fun staleCancelledAndTimedOutChecksNeverBecomeSamples() {
        val socket = Any()
        val check = RoundTripCheck()
        // No answer by the deadline: failed, and a late echo cannot turn it into a sample.
        assertTrue(check.start(socket, "probe-1", 2_000))
        assertTrue(check.expire(socket, "probe-1"))
        assertEquals(RoundTripCheck.Phase.FAILED, check.phase)
        assertNull(check.ms)
        assertFalse("the deadline owns a late echo", check.pong("probe-1", socket, 2_100))
        assertEquals(RoundTripCheck.Phase.FAILED, check.phase)
        // A stale echo for an older Check after a new one started.
        assertTrue(check.start(socket, "probe-2", 3_000))
        assertFalse(check.pong("probe-1", socket, 3_050))
        assertEquals(RoundTripCheck.Phase.WAITING, check.phase)
        // Leaving the Doctor: the waiting Check is dropped, and its timer no longer owns it.
        assertTrue(check.cancel())
        assertEquals(RoundTripCheck.Phase.IDLE, check.phase)
        assertFalse(check.pong("probe-2", socket, 3_100))
        assertEquals(RoundTripCheck.Phase.IDLE, check.phase)
        assertFalse(check.expire(socket, "probe-2"))
        // An echo past the deadline is the bounded failure, not a measurement.
        assertTrue(check.start(socket, "probe-3", 4_000))
        assertTrue(check.pong("probe-3", socket, 4_000 + ROUND_TRIP_CHECK_MS + 1))
        assertEquals(RoundTripCheck.Phase.FAILED, check.phase)
        assertNull(check.ms)
        // A route change clears the shown result.
        check.clear()
        assertEquals(RoundTripCheck.Phase.IDLE, check.phase)
        assertNull(check.ms)
    }
}
