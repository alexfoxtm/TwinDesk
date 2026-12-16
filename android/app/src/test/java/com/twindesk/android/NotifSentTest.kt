// TwinDesk — GPL-3.0, see LICENSE.
// NotifSent: the computers each notification id went to, bounded, taken once, cleared with the
// session. A removal reaches a computer only while its saved pairing is still the one recorded.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotifSentTest {
    @Test fun oneIdTakesAllItsComputersOnce() {
        val r = NotifSent()
        r.note("key", "mac-a", "fp-a")
        r.note("key", "mac-b", "fp-b")
        assertEquals(listOf(NotifSent.To("mac-a", "fp-a"), NotifSent.To("mac-b", "fp-b")), r.take("key"))
        assertTrue("a removal is reported once", r.take("key").isEmpty())
    }

    @Test fun oneComputerIsOneRecipientAndIdsAreSeparate() {
        val r = NotifSent()
        r.note("a", "mac", "fp")
        r.note("a", "mac", "fp")
        r.note("b", "mac", "fp")
        assertEquals(listOf(NotifSent.To("mac", "fp")), r.take("a"))
        assertEquals(listOf(NotifSent.To("mac", "fp")), r.take("b"))
    }

    @Test fun aRepairIsAnotherRecipient() {
        val r = NotifSent()
        r.note("key", "mac", "old-fp")
        val got = r.take("key")
        assertTrue(got.any { it.id == "mac" && it.fp == "old-fp" })
        assertFalse("a new pairing under the same id does not match", got.any { it.id == "mac" && it.fp == "new-fp" })
    }

    @Test fun bounded() {
        val r = NotifSent(maxIds = 2, maxPerId = 2)
        r.note("a", "1", "f")
        r.note("b", "1", "f")
        r.note("b", "2", "f")
        r.note("b", "3", "f")
        r.note("c", "1", "f")
        assertEquals("the oldest id goes", 2, r.size())
        assertTrue(r.take("a").isEmpty())
        assertEquals("the oldest computer of one id goes", listOf(NotifSent.To("2", "f"), NotifSent.To("3", "f")), r.take("b"))
        r.note("c", "1", "f")
        r.note("d", "1", "f")
        r.note("e", "1", "f")
        assertEquals(2, r.size())
        assertTrue(r.take("c").isEmpty())
    }

    @Test fun blankFieldsAreIgnoredAndClearDropsEverything() {
        val r = NotifSent()
        r.note("", "mac", "fp")
        r.note("key", "", "fp")
        r.note("key", "mac", "")
        assertEquals(0, r.size())
        r.note("key", "mac", "fp")
        r.clear()
        assertEquals(0, r.size())
        assertTrue(r.take("key").isEmpty())
    }
}
