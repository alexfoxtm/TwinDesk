// TwinDesk — GPL-3.0, see LICENSE.
// About (#234) draws Material 3 list rows, not the Mac look-alikes, and General's section list
// does too. PageSemanticsTest composes the real shell, About included, so this only guards that
// the M3 pieces are what the page is built from.
package com.twindesk.android

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AboutSettingsTest {
    // About rows are the shared M3 settings helpers: ListItem groups, the M3 Switch on a
    // toggleable row, M3 buttons; the custom card, row and switch it replaced must not come back.
    @Test fun aboutUsesMaterial3Rows() {
        val src = File(appDir(), "src/main/java/com/twindesk/android/AboutPage.kt").readText()
        for (m3 in listOf("SettingsGroup(", "SettingsRow(", "SettingsSwitchRow(", "TextButton(", "Button(")) {
            assertTrue("About uses $m3", src.contains(m3))
        }
        for (old in listOf("MacCard(", "MacRow(", "MacSwitch(", "Primary(", "Secondary(")) {
            assertFalse("About no longer uses $old", src.contains(old))
        }
    }

    // General's section list is the M3 list pattern with monochrome leading icons, not the
    // gradient iOS-like tiles.
    @Test fun generalSettingsListUsesMaterial3ListItems() {
        val src = File(appDir(), "src/main/java/com/twindesk/android/MainActivity.kt").readText()
        val start = src.indexOf("private fun SettingsList(")
        val end = src.indexOf("private fun SectionHead(", start)
        assertTrue("SettingsList is in MainActivity", start >= 0 && end > start)
        val list = src.substring(start, end)
        assertTrue("the section list uses ListItem", list.contains("ListItem("))
        assertTrue("its rows sit on the M3 surface container", list.contains("MaterialTheme.colorScheme.surfaceContainer"))
        assertFalse("no gradient tile", list.contains("Tile("))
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
