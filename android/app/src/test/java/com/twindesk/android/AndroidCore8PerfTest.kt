// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class AndroidCore8PerfTest {
    @Test fun thumbnailBatchesKeepTheFirst300NonemptyIdsInOrder() {
        val mixed = JSONArray().put("").put(JSONObject.NULL).put(42).put("i7").put("i7")
            .put(" ").put("界📱").put("\ud800x\udc00").put("a".repeat(39) + "📱").put("界".repeat(8192))
        val large = JSONArray(List(4096) { if (it % 3 == 0) "" else "v$it" })
        for (ids in listOf(null, JSONArray(), JSONArray().put(""), mixed, large)) {
            val expected = (0 until (ids?.length() ?: 0)).map { ids!!.optString(it).take(40) }
                .filter { it.isNotEmpty() }.take(300)
            assertEquals(expected, Media.thumbnailIds(ids))
        }
    }

    @Test fun concurrentMotionAndAddressChecksMatchIndependentFormattersAndMatchers() {
        val samples = listOf(
            doubleArrayOf(0.0, -0.0, 0.0000005, -0.0000005, 1.2345675, -1.2345675),
            doubleArrayOf(Double.MIN_VALUE, Double.MAX_VALUE, Double.NaN, Double.NEGATIVE_INFINITY, Double.POSITIVE_INFINITY, 1.0),
            doubleArrayOf(0.015, -0.002, Math.PI, 0.3, -0.4, 0.8660254),
        )
        val addresses = listOf("", "100.63.0.0", "100.64.0.0", "100.127.255.255", "100.128.0.0",
            "100.064.1.1", "100.64.256.0", "100.64.0.256", "100.64.1", "100.64.1.2\n",
            "FD7A:115C:A1E0::1", "fd7a:115c:a1e1::1", "100.64.0.📱", "\ud800", "1".repeat(8192))
        val pool = Executors.newFixedThreadPool(4)
        try {
            val jobs = (0..3).map { worker ->
                pool.submit {
                    repeat(addresses.size) { i ->
                        val values = samples[(i + worker) % samples.size]
                        val expected = values.joinToString(",") { String.format(Locale.ROOT, "%.6f", it) }
                        assertEquals(expected, motionSample(values.copyOfRange(0, 3), values.copyOfRange(3, 6)))
                        val address = addresses[(i + worker) % addresses.size]
                        val match = Regex("^100\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$").find(address)
                        val accepted = if (match == null) address.lowercase().startsWith("fd7a:115c:a1e0:") else {
                            val (b, c, d) = match.destructured
                            b.toInt() in 64..127 && c.toInt() <= 255 && d.toInt() <= 255
                        }
                        assertEquals(accepted, Tailnet.isTailnet(address))
                    }
                }
            }
            jobs.forEach { it.get(10, TimeUnit.SECONDS) }
        } finally {
            pool.shutdownNow()
        }
    }
}
