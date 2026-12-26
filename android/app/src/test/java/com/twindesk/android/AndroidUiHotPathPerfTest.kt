// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import java.lang.management.ManagementFactory
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class AndroidUiHotPathPerfTest {
    private fun oldName(name: String) =
        name.replace(Regex("[\\u0000-\\u001f\\u007f\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]"), " ")
            .replace(Regex("\\s+"), " ").trim().take(60)

    private fun oldFiles(items: JSONArray) = (0 until items.length()).mapNotNull { items.optJSONObject(it) }
        .sortedWith(compareByDescending<JSONObject> { it.optBoolean("dir") }.thenBy { it.optString("name").lowercase() })

    private fun oldOrder(raw: String): NavOrder.Saved? = runCatching {
        val o = JSONObject(raw)
        val a = o.getJSONArray("order")
        NavOrder.Saved((0 until a.length()).map { a.getString(it) }.distinct(), o.optInt("bar", 4).coerceIn(2, 4))
    }.getOrNull()?.takeIf { it.order.isNotEmpty() }

    @Test fun labelsFileOrderAndSavedNavigationMatchOriginalHelpers() {
        val names = listOf("Built-in Retina Display", "Studio Display", "Monitor 2", "Alex’s Mac 🖥️",
            "  LCD\u0000\t \u202ePanel  ", "外接\u200b显示器", "a\u00a0\u00a0b", "x".repeat(59) + "😀")
        for (name in names) assertEquals(oldName(name), DesktopSelect.cleanName(name))
        val items = JSONArray()
        for (i in (0 until 512).shuffled(kotlin.random.Random(7))) {
            items.put(JSONObject().put("dir", i % 7 == 0).put("name", "Photo_$i.JPG"))
        }
        for (s in listOf("foo", "FOO", "İ", "i\u0307", "ß", "😀", "𐐀", "𐐨")) items.put(JSONObject().put("name", s))
        assertEquals(oldFiles(items), sortedPeerFiles(items))

        val raw = JSONObject().put("order", JSONArray(List(32) { "page$it" } + "page0")).put("bar", 5).toString()
        val saved = NavOrder.decode(raw)
        assertEquals(oldOrder(raw), saved)
        assertSame(saved, NavOrder.decode(String(raw.toCharArray())))
        benchmark("desktop-name", 10000, { oldName(names[it % names.size]) }, { DesktopSelect.cleanName(names[it % names.size]) })
        benchmark("peer-files", 30, { oldFiles(items) }, { sortedPeerFiles(items) })
        // Include preference changes (one cache miss every 20 reads).
        val changed = raw.replace("page0", "files")
        fun orderAt(i: Int) = if (i / 20 % 2 == 0) changed else raw
        benchmark("nav-order", 1000, { oldOrder(orderAt(it)) }, { NavOrder.decode(orderAt(it)) })
    }

    @Test fun missingOrChangedDataNeverReusesPriorRowsOrOrder() {
        val raw = """{"order":["files","screen","files"],"bar":1}"""
        for (value in listOf(raw, "", raw, "{", """{"order":[]}""", """{"order":["screen"]}""", raw)) {
            val decoded = NavOrder.decode(value)
            assertEquals(oldOrder(value), decoded)
            assertSame(decoded, NavOrder.decode(value))
        }
        assertNull(NavOrder.decode(""))
        assertEquals(emptyList<JSONObject>(), sortedPeerFiles(null))
        val mixed = JSONArray().put(3).put(JSONObject()).put(JSONObject.NULL).put(JSONObject().put("dir", true))
        assertEquals(oldFiles(mixed), sortedPeerFiles(mixed))
        for (name in listOf("", "\u0001\u007f\ufeff", "\ud800 \u2069\udc00", "a\u2028\u2029b")) {
            assertEquals(oldName(name), DesktopSelect.cleanName(name))
        }
    }

    // Opt in locally. Alternate execution order and keep timings out of CI assertions.
    @Volatile private var sink: Any? = null

    private fun benchmark(label: String, count: Int, old: (Int) -> Any?, current: (Int) -> Any?) {
        if (System.getenv("TWINDESK_UI_BENCH") != "1") return
        val bean = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        fun measure(block: (Int) -> Any?): String {
            val bytes = bean.currentThreadAllocatedBytes
            val start = bean.currentThreadCpuTime
            repeat(count) { sink = block(it) }
            val ns = bean.currentThreadCpuTime - start
            val allocated = bean.currentThreadAllocatedBytes - bytes
            return "ns=$ns bytes=$allocated"
        }
        repeat(9) { run ->
            val first = measure(if (run % 2 == 0) old else current)
            val second = measure(if (run % 2 == 0) current else old)
            if (run >= 2) {
                val before = if (run % 2 == 0) first else second
                val after = if (run % 2 == 0) second else first
                println("$label count=$count run=$run before $before after $after")
            }
        }
    }
}
