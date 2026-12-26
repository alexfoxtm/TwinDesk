// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Test

class AndroidCore6PerfTest {
    @Test fun concurrentQueriesKeepTheOriginalRankingAndTies() {
        fun item(en: String, title: String, keywords: String, dir: String, where: String) =
            Search.Item(en, title, keywords, "page", dir, where, false)
        val items = listOf(
            item("Send photos", "Envoyer des photos", "transfer pc audio phone", "c2p", "Café"),
            item("Phone audio", "Phone audio", "audio pc phone", "p2c", "Sound"),
            item("Phone audio", "Phone audio", "audio pc phone", "p2c", "Sound"),
            item("Photos", "📸 Photos", "images", "", "Albums"),
            item("Keyboard", "Клавиатура", "输入", "", "Devices"),
            item("Camera", "Camera", "camera", "", "📷"),
        )
        // Ordered item identities from the uncached matcher, including two tied entries.
        val cases = listOf(
            "phone audio on pc" to listOf(1, 2, 0), "pc audio to phone" to listOf(0, 1, 2),
            "gallery" to listOf(3, 0), "photo photo" to listOf(3, 0), "📸 pho" to listOf(1, 2, 3, 0),
            "cafe\u0301" to listOf(0), "КЛАВ" to listOf(4), "输入" to listOf(4), "cam" to listOf(5),
            "imAG" to listOf(3), "\uD800photos\uDC00" to listOf(3, 0),
            "" to emptyList(), "x".repeat(4096) to emptyList(),
        )
        val pool = Executors.newFixedThreadPool(4)
        val start = CyclicBarrier(4)
        try {
            val readers = List(4) { offset ->
                pool.submit {
                    start.await(5, TimeUnit.SECONDS)
                    for (i in cases.indices) {
                        val (q, expected) = cases[(i + offset) % cases.size]
                        assertEquals(expected.map(items::get), Search.match(q, items))
                    }
                }
            }
            readers.forEach { it.get(10, TimeUnit.SECONDS) }
        } finally {
            pool.shutdownNow()
        }
    }

    @Test fun ignoredEntriesAndDropNamesMatchTheOriginalRules() {
        val rules = listOf(
            Regex("^\\.twindesk$"), Regex("^\\.DS_Store$"), Regex("^\\._"), Regex("^Thumbs\\.db$", RegexOption.IGNORE_CASE),
            Regex("^desktop\\.ini$", RegexOption.IGNORE_CASE), Regex("^Icon\\r$"), Regex("^~\\$"),
            Regex("^\\.~lock\\..*#$"), Regex("\\.(crdownload|part|partial|download)$", RegexOption.IGNORE_CASE),
            Regex("^\\.Trash"), Regex("^\\\$RECYCLE\\.BIN$", RegexOption.IGNORE_CASE), Regex("^System Volume Information$", RegexOption.IGNORE_CASE),
            Regex("^\\.fseventsd$"), Regex("^\\.Spotlight-V100$"),
        )
        fun originalName(n: String) = wholeChars(n)
            .replace(Regex("[\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069\\ufeff\\u061c]"), "")
            .replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f\\u007f-\\u009f]"), "_")
            .trim().replace(Regex("^\\.+"), "_").ifEmpty { "file" }.let(::cutName)

        val names = listOf("", ".", "..", ".twindesk", ".DS_Store", "._meta", "Thumbs.DB", "Desktop.ini", "Icon\r",
            "~\$temp", ".~lock.a#", "a.crdownload", "b.PART", "x.partial", ".download", ".Trash-1000",
            "\$Recycle.Bin", "system volume information", ".fseventsd", ".Spotlight-V100", ".trash", ".DS_STORE",
            "  .\u202e.\u200b/\\:*?\"<>|\u0000\u007f\u009f ", "\ud800..\udc00", "📷.jpg",
            "a".repeat(200), "文".repeat(85), "🙂".repeat(4096) + ".jpeg")
        for (s in names) for (n in listOf(s, "x$s", "${s}x", "$s\n", "$s\u2028")) {
            assertEquals(rules.any { it.containsMatchIn(n) }, FolderSync.ignored(n))
            assertEquals(originalName(n), Drop.safeName(n))
        }
    }
}
