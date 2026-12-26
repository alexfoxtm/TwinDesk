// TwinDesk — GPL-3.0, see LICENSE.
// Every switch in the settings screens names its setting for TalkBack. A SwitchRow names its
// switch from the row's label, and a MacSwitch drawn beside its own text passes that text too.
// A MacSwitch with no onChange is the drawn twin of a toggleable row, which already carries the
// name, so it is the one form allowed no label of its own.
package com.twindesk.android

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class SwitchLabelTest {
    @Test
    fun everySwitchRowNamesItsSwitch() {
        val rows = calls("SwitchRow")
        assertTrue("found only ${rows.size} SwitchRow calls", rows.size >= 70)
        for (args in rows) {
            val label = topLevel(args).firstOrNull().orEmpty()
            assertTrue("SwitchRow without a label: SwitchRow($args)", label.isNotEmpty() && label != "\"\"")
        }
    }

    @Test
    fun everyStandaloneSwitchNamesItself() {
        val drawn = calls("MacSwitch")
        assertTrue("found only ${drawn.size} MacSwitch calls", drawn.size >= 5)
        for (args in drawn) {
            val parts = topLevel(args)
            if (parts.getOrNull(1) == "null") continue // under a toggleable row that carries the name
            val label = parts.firstOrNull { it.startsWith("label = ") }?.removePrefix("label = ")?.trim()
            assertTrue("MacSwitch without a label: MacSwitch($args)", !label.isNullOrEmpty() && label != "\"\"")
        }
    }

    // The argument text of every `name(...)` call in the main sources, definitions excluded,
    // balanced over parentheses, braces, brackets and string literals.
    private fun calls(name: String): List<String> = callsByName.getValue(name)

    private fun topLevel(args: String): List<String> {
        val out = mutableListOf<String>()
        var depth = 0
        var quoted = false
        var start = 0
        var i = 0
        while (i < args.length) {
            val c = args[i]
            when {
                quoted -> {
                    if (c == '\\') i++
                    else if (c == '"') quoted = false
                }
                c == '"' -> quoted = true
                c == '(' || c == '{' || c == '[' -> depth++
                c == ')' || c == '}' || c == ']' -> depth--
                c == ',' && depth == 0 -> {
                    out += args.substring(start, i)
                    start = i + 1
                }
            }
            i++
        }
        out += args.substring(start)
        return out.map { it.trim() }.filter { it.isNotEmpty() }
    }

    private companion object {
        val callsByName by lazy {
            val calls = mapOf("SwitchRow" to mutableListOf<String>(), "MacSwitch" to mutableListOf<String>())
            for (file in File(appDir(), "src/main/java/com/twindesk/android").listFiles().orEmpty()) {
                if (file.extension != "kt") continue
                val source = file.readText()
                for ((name, args) in calls) args += callArgs(source, name)
            }
            calls
        }

        private fun callArgs(src: String, name: String): List<String> {
            val out = mutableListOf<String>()
            var from = 0
            while (true) {
                val at = src.indexOf("$name(", from)
                if (at < 0) return out
                from = at + name.length
                if (src.startsWith("fun ", at - 4)) continue
                var depth = 0
                var end = at + name.length
                while (end < src.length) {
                    when (src[end]) {
                        '(' -> depth++
                        ')' -> {
                            depth--
                            if (depth == 0) break
                        }
                    }
                    end++
                }
                out += src.substring(at + name.length + 1, end)
            }
        }

        private fun appDir(): File {
            var dir: File? = File(System.getProperty("user.dir") ?: "")
            repeat(8) {
                val current = dir ?: return@repeat
                if (File(current, "proguard-rules.pro").isFile && File(current, "build.gradle.kts").isFile) return current
                dir = current.parentFile
            }
            error("app module not found from ${System.getProperty("user.dir") ?: ""}")
        }
    }
}
