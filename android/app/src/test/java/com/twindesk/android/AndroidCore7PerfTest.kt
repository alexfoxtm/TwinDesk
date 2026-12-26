// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Test

class AndroidCore7PerfTest {
    @Test fun carrierMatchesRequireOneRowAndOneCandidateInRowOrder() {
        // Independent exhaustive lookup, including collisions between SMS and MMS.
        val random = Random(701)
        fun match() = "m" + random.nextInt(6)
        for (size in listOf(0, 1, 8, 40, 120)) repeat(12) {
            val candidates = List(size) {
                MessageChat.Candidate("id$it", 10000L + random.nextInt(30) * 200, match())
            }
            val rows = candidates.shuffled(random).map { c ->
                val alias = listOf(null, c.match, match()).random(random)
                MessageChat.Row(c.at, if (random.nextBoolean()) c.match else "missing", random.nextBoolean(), alias)
            }
            val edges = rows.map { row ->
                candidates.filter { c ->
                    (if (row.mms) row.at / 1000 == c.at / 1000 else row.at == c.at) &&
                        (c.match == row.match || c.match == row.normalizedMatch)
                }
            }
            val expected = edges.mapNotNull { it.singleOrNull() }
                .filter { c -> edges.count { c in it } == 1 }.map { it.id }
            assertEquals(expected, MessageChat.matches(candidates, rows))
        }
    }

    @Test fun concurrentReadsPreserveAddressAndCameraNameRules() {
        val phone = Regex("""\+?[0-9() .-]+""")
        fun destination(value: String): String? {
            val address = value.trim()
            if (!phone.matches(address)) return null
            val digits = address.filter { it in '0'..'9' }
            return if (digits.length in 1..15) (if (address.startsWith("+")) "+" else "") + digits else null
        }
        val unsafe = Regex("[\\u0000-\\u001f<>:\"|?*]")
        fun safeName(name: String): String {
            val s = name.replace('\\', '/').substringAfterLast('/').replace(unsafe, "").trim().trimStart('.')
            if (s.length <= 120) return s
            val ext = if ('.' in s) s.substring(s.lastIndexOf('.')).take(12) else ""
            return s.take(120 - ext.length) + ext
        }
        val cases = listOf("", " ", ".", "..", "+", "++1", "+0", " +1 (202) 555-0100 ", "1+2", "1\t2",
            "１２３", "١٢", "123456789012345", "+123456789012345", "1234567890123456", "+1234567890123456",
            "1".repeat(8192), "旅行/..\\..\u0000.\u001f<>:\"|?*📷.jpg ", "dir\\a/b", "dir/\\", "\ud8001\udc00",
            "a".repeat(120), "b".repeat(121), "c".repeat(115) + "🙂.jpg", "文".repeat(4096) + ".abcdefghijklmnop")
        assertEquals(null, MessageChat.destination(null))
        val pool = Executors.newFixedThreadPool(4)
        val start = CyclicBarrier(4)
        try {
            val readers = List(4) { offset ->
                pool.submit {
                    start.await(5, TimeUnit.SECONDS)
                    for (i in cases.indices) {
                        val value = cases[(i + offset) % cases.size]
                        assertEquals(destination(value), MessageChat.destination(value))
                        assertEquals(safeName(value), PhotoBackup.safeName(value))
                        val candidate = MessageChat.Candidate(value, i.toLong(), value)
                        val row = MessageChat.Row(candidate.at, value, false, value)
                        assertEquals(listOf(value), MessageChat.matches(listOf(candidate), listOf(row)))
                    }
                }
            }
            readers.forEach { it.get(10, TimeUnit.SECONDS) }
        } finally {
            pool.shutdownNow()
        }
    }
}
