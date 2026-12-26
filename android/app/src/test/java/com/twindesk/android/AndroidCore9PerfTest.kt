// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class AndroidCore9PerfTest {
    @Test fun lanChecksKeepTheOldAddressAndPrefixRules() {
        assertTrue(Lan.isPrivate("10.0.0.1"))
        assertTrue(Lan.isPrivate("10.999.1.1"))
        assertTrue(Lan.isPrivate("010.1.1.1"))
        assertTrue(Lan.isPrivate("172.16.0.1"))
        assertTrue(Lan.isPrivate("172.31.255.255"))
        assertTrue(Lan.isPrivate("192.168.999.1"))
        assertFalse(Lan.isPrivate("172.15.0.1"))
        assertFalse(Lan.isPrivate("172.32.0.1"))
        assertFalse(Lan.isPrivate("192.169.0.1"))
        assertFalse(Lan.isPrivate("11.0.0.1"))
        assertFalse(Lan.isPrivate("256.1.1.1"))
        assertFalse(Lan.isPrivate("10.1.1"))
        assertFalse(Lan.isPrivate("10.1.1.1.1"))
        assertFalse(Lan.isPrivate("10.1..1"))
        assertFalse(Lan.isPrivate(" 10.1.1.1"))
        assertFalse(Lan.isPrivate("+10.1.1.1"))
        assertFalse(Lan.isPrivate("１０.１.１.１"))
        assertFalse(Lan.isPrivate(""))
        for (end in listOf("\n", "\r", "\r\n", "\u0085", "\u2028", "\u2029")) {
            assertTrue(end, Lan.isPrivate("10.1.1.1$end"))
            assertTrue(end, Lan.isLinkLocal("169.254.1.1$end"))
        }
        for (end in listOf("\n\n", "\n ", " \n", "\n\r", "\r\r", "\n\r\n")) {
            assertFalse(end, Lan.isPrivate("10.1.1.1$end"))
        }
        assertTrue(Lan.isLinkLocal("169.254.1.0"))
        assertTrue(Lan.isLinkLocal("169.254.254.255"))
        assertTrue(Lan.isLinkLocal("169.254.01.00"))
        assertFalse(Lan.isLinkLocal("169.254.1.256"))
        assertFalse(Lan.isLinkLocal("169.254.0.1"))
        assertFalse(Lan.isLinkLocal("169.254.255.1"))
        assertFalse(Lan.isLinkLocal("169.254.1.1\n\n"))

        val many = listOf("10.0.0.1", "10.0.0.1", "192.168.0.1", "172.16.0.1", "8.8.8.8", "169.254.1.1")
        assertEquals(listOf("10.0.0.1", "192.168.0.1", "172.16.0.1"), Lan.clean(many))
        assertEquals(listOf("192.168.1.4"), Lan.clean(JSONArray().put("192.168.1.4").put("8.8.8.8").put(JSONObject.NULL)))

        val lan = listOf("10.1.9.9", "192.168.1.20", "192.168.2.20", "8.8.8.8", "10.2.2.2", "10.1.9.9")
        val mine = listOf("192.168.1.10", "10.1.2.3")
        assertEquals(listOf("192.168.1.20", "10.1.9.9", "192.168.2.20", "10.1.9.9"), Lan.reachable(lan, mine))
        assertEquals(emptyList<String>(), Lan.reachable(lan, emptyList()))
        assertEquals(emptyList<String>(), Lan.reachable(listOf("a.b.c"), listOf("a.")))
        assertEquals(listOf("a..x"), Lan.reachable(listOf("a..x", "a.b.c"), listOf("a.")))
        assertEquals(listOf("10.1.1.1"), Lan.reachable(listOf("10.1.1.1", "11.0.0.1"), listOf("10")))
        assertEquals(listOf(".hidden"), Lan.reachable(listOf(".hidden", "plain"), listOf("")))
        assertEquals(listOf("169.254.9.9"), Lan.reachable(listOf("169.254.9.9", "10.0.0.5"), listOf("169.254.3.3")))
        assertEquals(emptyList<String>(), Lan.reachable(listOf("169.254.9.9"), listOf("192.168.1.2")))
    }

    @Test fun translationFillsKeepPlaceholdersAndTheFirstValue() {
        val plain = "androidcore9 plain"
        assertSame(plain, tr(plain))
        assertSame(plain, tr(plain, "file" to "Z"))
        val open = "androidcore9 {file} {name}"
        assertEquals("androidcore9 Z Y", tr(open, "file" to "Z", "name" to "Y"))
        val missing = "androidcore9 {missing}"
        assertSame(missing, tr(missing, "file" to "Z"))
        val absent = "androidcore9 {file}"
        assertSame(absent, tr(absent, "file" to null))
        assertEquals("androidcore9 \$1", tr("androidcore9 {file}", "file" to "\$1"))
        assertEquals("{aZ}", tr("{a{file}}", "file" to "Z"))
        val word = "{café}"
        assertSame(word, tr(word, "café" to "Z", "caf" to "Z"))
        assertEquals("A", tr("{file}", "file" to "A", "file" to "B"))
        assertEquals("{file}", tr("{file}", "file" to null, "file" to "B"))
        assertEquals("3", tr("{count}", "count" to 3))
        assertEquals("", tr("{file}", "file" to ""))
        assertEquals("1 androidcore9lane", trCount(1, "androidcore9lane"))
        assertEquals("3 androidcore9lanes", trCount(3, "androidcore9lane"))
        val pipe = "androidcore9|shown {file}"
        assertEquals("shown Z", tr(pipe, "file" to "Z"))
    }

    @Test fun fileNamesMatchUtf8CutsAndPeerReplacements() {
        val samples = listOf(
            "a", "é", "界", "📱", "İ", "\u00a0", "\ud800", "\udc00", "\ud800\udc00", "a\ud800b",
            "a".repeat(200), "界".repeat(66),
        )
        for (s in samples) assertEquals(s, s.toByteArray(Charsets.UTF_8).size, utf8Bytes(s))
        assertEquals(1, utf8Bytes("\ud800"))
        assertEquals(4, utf8Bytes("\ud800\udc00"))
        assertEquals(3, utf8Bytes("a\ud800b"))
        assertEquals("\ud800", utf8Prefix("\ud800b", 1))
        assertEquals("a\ud800", utf8Prefix("a\ud800b", 2))
        assertEquals("", utf8Prefix("界", 2))

        val short = "notes.txt"
        assertSame(short, cutName(short))
        assertSame(short, peerFileName(short))
        assertEquals("a".repeat(200), cutName("a".repeat(201)))
        assertEquals("界".repeat(66), cutName("界".repeat(100)))
        val kept = "a".repeat(250) + ".pdf"
        val keptCut = cutName(kept)
        assertEquals("a".repeat(196) + ".pdf", keptCut)
        assertTrue(keptCut.toByteArray().size <= 200)
        val exactExt = "a".repeat(250) + "." + "b".repeat(15)
        assertTrue(cutName(exactExt).endsWith("." + "b".repeat(15)))
        val longExt = "a".repeat(250) + "." + "b".repeat(16)
        assertEquals("a".repeat(200), cutName(longExt))
        assertEquals("file", cutName(" ".repeat(201)))
        assertEquals("file", cutName("." + " ".repeat(200)))
        assertEquals("file", cutName(".." + " ".repeat(199)))
        assertEquals(" ".repeat(199) + ".", cutName(" ".repeat(200) + "."))
        assertEquals("...", cutName("..."))

        val stem = "i".repeat(192)
        val emoji = stem + "📱".repeat(24) + ".jpg"
        assertEquals(stem + "📱.jpg", Ls.cleanSegment(emoji))
        assertEquals(stem + "📱.jpg", cutName(emoji))
        val dropped = "i".repeat(193) + "📱".repeat(24) + ".jpg"
        assertEquals("i".repeat(193) + ".jpg", Ls.cleanSegment(dropped))
        assertEquals("i".repeat(193) + ".jpg", cutName(dropped))
        assertEquals("_con.txt", Ls.cleanSegment("con.txt"))
        assertEquals("_CON.txt", Ls.cleanSegment("CON.txt"))

        assertEquals("a_b_c_d_", peerFileName("a/b:c\\d\u0000"))
        assertEquals("file", peerFileName(" .. "))
        assertEquals("file", peerFileName(".."))
        assertEquals("file", peerFileName("."))
        assertEquals("file", peerFileName("\ud800"))
        assertEquals("\ud800\udc00", peerFileName("\ud800\udc00"))
        assertEquals(".._etc_passwd", peerFileName("../etc/passwd"))
        assertEquals("a_b", peerFileName("a:b"))
        assertEquals("a.txt", peerFileName("  a.txt  "))
        assertEquals("a", peerFileName("\u00a0a\u00a0"))
        assertEquals("a\u007fb", peerFileName("a\u007fb"))
        assertEquals("_", peerFileName("\u001f"))
    }

    @Test fun turkishLocaleAndConcurrentCallsKeepTheSameResults() {
        val saved = Locale.getDefault()
        val pool = Executors.newFixedThreadPool(4)
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"))
            val lan = listOf("10.1.9.9", "192.168.1.20", "192.168.2.20", "8.8.8.8")
            val mine = listOf("192.168.1.10", "10.1.2.3")
            val expectedReach = listOf("192.168.1.20", "10.1.9.9", "192.168.2.20")
            val phrase = "androidcore9 {file}"
            val name = "i".repeat(192) + "📱".repeat(24) + ".jpg"
            val expectedName = "i".repeat(192) + "📱.jpg"
            assertEquals(expectedReach, Lan.reachable(lan, mine))
            assertTrue(Lan.isPrivate("10.1.1.1\n"))
            assertEquals("androidcore9 Z", tr(phrase, "file" to "Z"))
            assertEquals(expectedName, cutName(name))
            assertEquals("a_b", peerFileName("a:b"))
            assertEquals("_con.txt", Ls.cleanSegment("con.txt"))
            val jobs = (0..3).map {
                pool.submit {
                    assertEquals(expectedReach, Lan.reachable(lan, mine))
                    assertTrue(Lan.isPrivate("010.1.1.1"))
                    assertTrue(Lan.isLinkLocal("169.254.01.00"))
                    assertFalse(Lan.isPrivate("10.1.1.1\n\n"))
                    assertEquals("androidcore9 Z", tr(phrase, "file" to "Z", "file" to "Y"))
                    assertSame(phrase, tr(phrase, "missing" to "Z"))
                    assertEquals(3, utf8Bytes("a\ud800b"))
                    assertEquals(expectedName, cutName(name))
                    assertEquals("a_b_c_d_", peerFileName("a/b:c\\d\u0000"))
                    assertEquals("file", peerFileName("\ud800"))
                    assertEquals("_con.txt", Ls.cleanSegment("con.txt"))
                }
            }
            jobs.forEach { it.get(10, TimeUnit.SECONDS) }
        } finally {
            pool.shutdownNow()
            Locale.setDefault(saved)
        }
    }
}
