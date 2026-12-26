// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import java.lang.management.ManagementFactory
import org.junit.Assert.assertEquals
import org.junit.Test

class NotifBleInputPerfTest {
    private val component = "com.twindesk.android/com.twindesk.android.NotifListener"

    // "overlay" stands for a non-application window. A missing app root is ambiguous.
    private fun oldMulti(windows: List<String?>, pkg: String): Boolean {
        val apps = windows.filter { it != "overlay" }.map { it?.toString() }
        return apps.isEmpty() || apps.any { it.isNullOrEmpty() } || apps.toSet().size != 1 || apps.first() != pkg
    }

    private fun multi(windows: List<String?>, pkg: String) =
        multipleApplications(windows, pkg, { it != "overlay" }) { it }

    @Test fun ambiguousWindowsListenerBoundariesAndUtf8LimitsMatchOriginalDecisions() {
        val owners = listOf(null, "", "overlay", "app", "other")
        for (pkg in listOf("", "app")) {
            assertEquals(true, multi(emptyList(), pkg))
            for (a in owners) for (b in owners) {
                val windows = listOf(a, b)
                assertEquals(oldMulti(windows, pkg), multi(windows, pkg))
            }
        }
        for (flat in listOf("", "::", component, ":$component:", "x::$component", "$component:y",
            "x${component}:y", "${component}Extra", component.lowercase(), "x:$component:$component")) {
            assertEquals(flat.split(':').any { it == component }, listenerEnabled(flat, component))
        }
        val cap = Proto.CLIP_MAX_BYTES
        for (unit in listOf("a", "é", "漢", "📱", "\uD800", "\uDC00")) {
            val near = unit.repeat(cap / unit.toByteArray().size)
            for (text in listOf(near.dropLast(1), near, near + "a", near + unit)) {
                assertEquals(text.toByteArray().size <= cap, peerClipFits(text))
            }
        }
        val few = linkedMapOf("self" to 90_000L, "short" to 60_000L, "b" to 60_001L, "a" to 60_001L)
        assertEquals(listOf("b", "a"), topApps(few, "self") { true })
        assertEquals(emptyList<String>(), topApps(few, "self") { false })
    }

    @Test fun pairedAllocationAndLaunchQueryCounts() {
        val windows = listOf(listOf("overlay", "app"), listOf("app", "app"), listOf("other", "app"), listOf(null, "app"))
        val listeners = listOf("a/A:b/B:$component:c/C", "a/A:b/B:c/C", "$component:a/A", "a/A:${component}2")
        val clips = listOf("x".repeat(4096), "漢".repeat(1024), "📱".repeat(512), "small")
        allocations("windows", { oldMulti(windows[it], "app") }, { multi(windows[it], "app") })
        allocations("listeners", { listeners[it].split(':').any { entry -> entry == component } },
            { listenerEnabled(listeners[it], component) })
        allocations("clips", { clips[it].toByteArray().size <= Proto.CLIP_MAX_BYTES }, { peerClipFits(clips[it]) })

        val totals = (0 until 80).associate { "app$it" to 100_000L + it / 2 }
        val hidden = setOf("app79", "app74")
        repeat(7) {
            var before = 0
            var after = 0
            val old = totals.filter { (p, t) -> t > 60_000 && p != "self" && run { before++; p !in hidden } }
                .entries.sortedByDescending { it.value }.take(8).map { it.key }
            val next = topApps(totals, "self") { after++; it !in hidden }
            assertEquals(old, next)
            assertEquals(10, after)
            println("launch queries before=$before after=$after")
        }
    }

    // Alternate order after warmup. Compare every result, without timing gates on shared hosts.
    private fun allocations(name: String, old: (Int) -> Boolean, next: (Int) -> Boolean) {
        val bean = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        val expected = BooleanArray(4) { old(it) }
        fun sample(checkCase: (Int) -> Boolean): Long {
            val start = bean.currentThreadAllocatedBytes
            repeat(2000) { check(checkCase(it % 4) == expected[it % 4]) }
            return bean.currentThreadAllocatedBytes - start
        }
        repeat(3) { sample(old); sample(next) }
        repeat(7) {
            val first = it % 2 == 0
            val a = sample(if (first) old else next)
            val b = sample(if (first) next else old)
            println("$name bytes/2000 before=${if (first) a else b} after=${if (first) b else a}")
        }
    }
}
