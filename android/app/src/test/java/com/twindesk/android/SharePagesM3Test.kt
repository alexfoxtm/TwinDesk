// TwinDesk — GPL-3.0, see LICENSE.
// Issue #233: the share pages (Clipboard, Notifications, Files, ReZume, Drop and Activity) draw the
// Material 3 rows from the shared component layer (#228), not the Mac look-alikes. The regression
// guarded here is MacCard/MacRow/SwitchRow coming back onto one of those pages, a hand-drawn
// segmented control on Activity, and Drop's custom recipient picker or message field.
package com.twindesk.android

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SharePagesM3Test {
    // Every page in #233's area, and the shared card only those pages show (HistoryCard).
    private fun pages(): List<Pair<String, String>> {
        val main = File(appDir(), "src/main/java/com/twindesk/android/MainActivity.kt").readText()
        return listOf(
            "ReZume" to section(main, "private fun RezumePage(", "\n@Composable\nprivate fun RemotePage"),
            "Clipboard" to section(main, "private fun ClipboardPage(", "\n@Composable\nprivate fun NotificationsPage"),
            "Notifications" to section(main, "private fun NotificationsPage(", "\n// Silence together"),
            "Silence together" to section(main, "private fun SilenceCard(", "\n// ---- Files ----"),
            "Files" to section(main, "private fun FilesPage(", "\n// Files waiting to go"),
            "Waiting to send" to section(main, "private fun WaitingToSend(", "\n// ---- Sound ----"),
            "Drop" to File(appDir(), "src/main/java/com/twindesk/android/DropPage.kt").readText(),
            "Activity" to File(appDir(), "src/main/java/com/twindesk/android/ActivityPage.kt").readText(),
            "History card" to section(File(appDir(), "src/main/java/com/twindesk/android/HistoryView.kt").readText(), "fun HistoryCard(", null),
        )
    }

    @Test
    fun sharePagesUseTheMaterial3Rows() {
        for ((name, body) in pages()) {
            assertFalse(
                "$name still draws a Mac card, row or switch",
                Regex("\\b(MacCard|MacRow|SwitchRow)\\(").containsMatchIn(body),
            )
        }
        for ((name, body) in pages()) {
            assertTrue(
                "$name has no Material 3 group or row",
                Regex("\\b(SettingsGroup|SettingsRow|SettingsSwitchRow)\\(").containsMatchIn(body),
            )
        }
    }

    // C5: Activity's filter was a second hand-written segmented row with its own 12 sp text.
    @Test
    fun theActivityFilterUsesTheSharedSegments() {
        val activity = File(appDir(), "src/main/java/com/twindesk/android/ActivityPage.kt").readText()
        assertFalse("Activity still builds its own segmented row", activity.contains("SingleChoiceSegmentedButtonRow"))
        assertFalse("Activity still draws plain SegmentedButtons", activity.contains("SegmentedButton("))
        assertTrue("Activity calls the shared Segments", Regex("\\bSegments\\(").containsMatchIn(activity))
    }

    // Drop's "To" picker and its message field were custom boxes (the spec's Drop findings). The
    // picker keeps the outlined field but its menu must be the fold-aware one, in the content pane.
    @Test
    fun dropUsesMaterial3ForItsPickerAndMessage() {
        val drop = File(appDir(), "src/main/java/com/twindesk/android/DropPage.kt").readText()
        assertTrue("the recipient picker has no outlined field", drop.contains("OutlinedTextField("))
        assertTrue("the picker does not open the fold-aware menu", Regex("\\bFoldDropdownMenu\\(").containsMatchIn(drop))
        assertTrue(
            "the picker's menu is not kept in the content pane on a fold",
            Regex("FoldDropdownMenu\\([^)]*inContentPane = true").containsMatchIn(drop),
        )
        assertFalse(
            "the picker opens a menu that ignores the fold",
            Regex("(?<!Fold)DropdownMenu\\(").containsMatchIn(drop),
        )
        assertFalse("the picker is an exposed dropdown again", drop.contains("ExposedDropdownMenuBox("))
        assertTrue("the message field is a Material 3 text field", drop.contains("OutlinedTextField("))
        assertFalse("the message field is still a hand-drawn text field", drop.contains("BasicTextField("))
    }

    // The text between one top-level declaration and the next, so a page's own body can be checked
    // without parsing Kotlin's braces (the strings in it contain braces). A null end reads to the end.
    private fun section(src: String, start: String, end: String?): String {
        val from = src.indexOf(start)
        assertTrue("$start is missing", from >= 0)
        val to = if (end == null) src.length else src.indexOf(end, from)
        assertTrue("$end is missing after $start", end == null || to > from)
        return src.substring(from, to)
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
