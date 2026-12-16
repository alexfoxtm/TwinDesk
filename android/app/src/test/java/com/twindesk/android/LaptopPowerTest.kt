// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Low laptop battery: the strict wire rules and the per-pair latch, as plain JVM code.
package com.twindesk.android

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LaptopPowerTest {
    private fun ping(
        epoch: String = "epoch-1",
        seq: Any? = 1,
        atMs: Any? = 1_000L,
        level: Any? = 20,
        source: Any? = "battery",
        charging: Any? = false,
        discharging: Any? = true,
        v: Any? = 1,
    ) = JSONObject().put("t", "ping").put("ts", 42).put("laptopPowerV", 1).put(
        "laptopPower",
        JSONObject().apply {
            put("v", v)
            put("epoch", epoch)
            put("seq", seq)
            put("atMs", atMs)
            put("level", level)
            put("source", source)
            put("charging", charging)
            put("discharging", discharging)
        },
    )

    @Test
    fun aStrictBatterySampleParses() {
        val sample = LaptopPowerProtocol.parse(ping())!!
        assertEquals("epoch-1", sample.epoch)
        assertEquals(1L, sample.seq)
        assertEquals(20, sample.level)
        assertTrue(sample.discharging)
        assertFalse(sample.charging)
        assertTrue(LaptopPowerProtocol.advertises(ping()))
        assertTrue(LaptopPowerProtocol.parse(ping(source = "ac", charging = false, discharging = false)) != null)
        assertTrue(LaptopPowerProtocol.parse(ping(source = "ac", charging = true, discharging = false)) != null)
    }

    @Test
    fun malformedOrContradictorySamplesAreRefused() {
        // Coercion: a Double, a string, a Boolean, a fractional or overflowing number.
        for (bad in listOf(ping(level = 20.0), ping(level = "20"), ping(seq = 1.5), ping(seq = true),
            ping(seq = 9_007_199_254_740_992L), ping(atMs = 1.0), ping(v = 1.0), ping(v = true))) {
            assertNull(bad.toString(), LaptopPowerProtocol.parse(bad))
        }
        assertNull(LaptopPowerProtocol.parse(ping(seq = 0)))
        assertNull(LaptopPowerProtocol.parse(ping(atMs = 0)))
        assertNull(LaptopPowerProtocol.parse(ping(level = -1)))
        assertNull(LaptopPowerProtocol.parse(ping(level = 101)))
        assertNull(LaptopPowerProtocol.parse(ping(source = "ups")))
        assertNull("on battery while charging", LaptopPowerProtocol.parse(ping(charging = true)))
        assertNull("on battery but not discharging", LaptopPowerProtocol.parse(ping(discharging = false)))
        assertNull("on AC but discharging", LaptopPowerProtocol.parse(ping(source = "ac", charging = true, discharging = true)))
        assertNull(LaptopPowerProtocol.parse(ping(epoch = "")))
        assertNull(LaptopPowerProtocol.parse(JSONObject().put("t", "ping").put("ts", 42)))
        assertFalse("no advertisement without laptopPowerV", LaptopPowerProtocol.advertises(JSONObject().put("t", "ping")))
        assertFalse("a string advertisement is not one", LaptopPowerProtocol.advertises(JSONObject().put("laptopPowerV", "1")))
    }

    @Test
    fun onlyANonFutureSampleInsideTheBudgetIsFresh() {
        val sample = LaptopPowerProtocol.parse(ping(atMs = 1_000L))!!
        assertTrue(LaptopPowerProtocol.fresh(sample, 1_000L))
        assertTrue(LaptopPowerProtocol.fresh(sample, 1_000L + LaptopPowerProtocol.MAX_AGE_MS))
        assertFalse("one millisecond older is expired", LaptopPowerProtocol.fresh(sample, 1_001L + LaptopPowerProtocol.MAX_AGE_MS))
        assertFalse("a sample from the future is not evidence of now", LaptopPowerProtocol.fresh(sample, 999L))
    }

    @Test
    fun theContractJourneyAlertsExactlyTwice() {
        var fired = false
        val latch = LaptopPowerLatch { fired }
        val journey = listOf(
            21 to "battery", 20 to "battery", 19 to "battery", 18 to "battery",
            20 to "ac", 24 to "ac", 25 to "ac", 20 to "battery",
        )
        val alerts = journey.count { (level, source) ->
            when (latch.decide(level, source)) {
                // The caller commits the rearm or the fired bit at the effect boundary.
                LaptopPowerAction.ALERT -> { fired = true; true }
                LaptopPowerAction.REARM -> { fired = false; false }
                else -> false
            }
        }
        assertEquals(2, alerts)
        assertTrue("the last 20 is a new episode", fired)
    }

    @Test
    fun aFailedPostLeavesTheEpisodeOpen() {
        var fired = false
        val latch = LaptopPowerLatch { fired }
        assertEquals(LaptopPowerAction.ALERT, latch.decide(20, "battery"))
        // The post failed, so the caller did not set the bit: the next low sample is the same episode.
        assertEquals(LaptopPowerAction.ALERT, latch.decide(19, "battery"))
        assertFalse(fired)
    }

    @Test
    fun aPlugInAloneJitterOrAnUnknownLevelNeverRearms() {
        var fired = false
        val latch = LaptopPowerLatch { fired }
        assertEquals(LaptopPowerAction.ALERT, latch.decide(20, "battery"))
        fired = true
        assertEquals(LaptopPowerAction.CANCEL, latch.decide(20, "ac"))
        assertEquals("still latched after AC at 20", LaptopPowerAction.NONE, latch.decide(20, "battery"))
        assertEquals("jitter up does not rearm", LaptopPowerAction.NONE, latch.decide(24, "battery"))
        assertEquals("same low again is silent", LaptopPowerAction.NONE, latch.decide(19, "battery"))
        assertEquals("a fresh 25 asks for a committed rearm", LaptopPowerAction.REARM, latch.decide(25, "ac"))
        fired = false // the boundary committed it
        assertEquals(LaptopPowerAction.ALERT, latch.decide(20, "battery"))
    }

    @Test
    fun aRearmIsOnlyRequestedWhenTheBitIsSet() {
        var fired = false
        val latch = LaptopPowerLatch { fired }
        // 25 with nothing latched still cancels any card, but has no bit to clear.
        assertEquals(LaptopPowerAction.CANCEL, latch.decide(25, "battery"))
        fired = true
        assertEquals(LaptopPowerAction.REARM, latch.decide(25, "battery"))
        assertTrue("deciding alone does not write the bit", fired)
    }

    @Test
    fun oneSampleArrivalIsOneDecisionAndTheDuplicateIsSilent() {
        // The duplicate guard lives in LaptopPower.decide() by sequence; this pins the rule it relies on.
        val sample = LaptopPowerProtocol.parse(ping(seq = 7))!!
        assertNotNull(sample)
        var last = 0L
        fun take(s: LaptopPowerSample): Boolean {
            if (s.seq <= last) return false
            last = s.seq
            return true
        }
        assertTrue(take(sample))
        assertFalse(take(sample))
        assertTrue(take(sample.copy(seq = 8)))
        assertFalse("a late, older sequence is refused", take(sample.copy(seq = 6)))
    }

    @Test
    fun aRemovalClearsOnlyTheExactPairing() {
        val host = Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0)
        assertTrue(pairRemovedClears("mac", "fp", host))
        assertFalse("a replacement under the same id keeps its watch", pairRemovedClears("mac", "another-fp", host))
        assertFalse(pairRemovedClears("another-id", "fp", host))
        assertFalse(pairRemovedClears("", "", host))
    }
}
