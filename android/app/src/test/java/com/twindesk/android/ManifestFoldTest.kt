// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A fold must not recreate the activities that host the picture: the window's size and shape
// changes, and the manifest's configChanges is what keeps the activity alive through it. The
// orientation holds are applied at runtime (OrientationPolicy), never as a manifest lock.
package com.twindesk.android

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

class ManifestFoldTest {
    private val androidNs = "http://schemas.android.com/apk/res/android"

    @Test
    fun noActivityIsLockedAndTheFoldHostsSurviveAConfigurationChange() {
        val doc = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }
            .newDocumentBuilder().parse(File(appDir(), "src/main/AndroidManifest.xml"))
        val activities = doc.getElementsByTagName("activity")
        for (i in 0 until activities.length) {
            val activity = activities.item(i) as Element
            val name = activity.getAttributeNS(androidNs, "name")
            assertFalse("$name is locked in the manifest", activity.hasAttributeNS(androidNs, "screenOrientation"))
        }
        val hosts = listOf(
            ".MainActivity", ".ViewerActivity", ".RemoteActivity", ".DeckActivity", ".DeskDeckActivity", ".PeerViewActivity",
        )
        for (host in hosts) {
            val activity = checkNotNull((0 until activities.length).map { activities.item(it) as Element }
                .firstOrNull { it.getAttributeNS(androidNs, "name") == host }) { "$host is missing" }
            val changes = activity.getAttributeNS(androidNs, "configChanges").split("|").toSet()
            for (flag in listOf("orientation", "screenSize", "screenLayout", "smallestScreenSize")) {
                assertTrue("$host does not declare $flag", flag in changes)
            }
        }
        // MainActivity hosts the shell in Compose. The cover and inner displays can differ in
        // density, and a recreation there would reset text input and open sections (#273).
        // Compose updates LocalConfiguration on onConfigurationChanged, so the shell re-reads
        // its window size class without a recreation.
        val main = (0 until activities.length).map { activities.item(it) as Element }
            .first { it.getAttributeNS(androidNs, "name") == ".MainActivity" }
        assertTrue(
            "MainActivity does not declare density",
            "density" in main.getAttributeNS(androidNs, "configChanges").split("|"),
        )
    }

    // One writer: every orientation request goes through OrientationPolicy (hold or user), so a
    // lock cannot come back as a bare assignment in an activity.
    @Test
    fun onlyOrientationPolicyWritesTheRequestedOrientation() {
        val files = File(appDir(), "src/main/java").walkTopDown().filter { it.isFile && it.extension == "kt" }
        val pattern = Regex("requestedOrientation\\s*=(?!=)")
        val hits = files.flatMap { file ->
            file.readLines().withIndex().filter { pattern.containsMatchIn(it.value) }
                .map { "${file.name}:${it.index + 1}" }
        }.toList()
        assertTrue("unexpected writes: $hits", hits.all { it.startsWith("ViewerOrientation.kt:") })
        assertTrue("no write found at all", hits.isNotEmpty())
    }

    // The viewer page's own backdrop behind object-fit: contain, the same dark as the frame.
    @Test
    fun viewerPageHasNoBlackBackground() {
        val css = File(appDir(), "src/main/assets/web/viewer.css").readText()
        assertFalse("viewer.css still paints #000", Regex("background[^;{}]*#000\\b").containsMatchIn(css))
        assertTrue(css.contains("background: #0b0b0d"))
    }

    private fun appDir(): File {
        var dir: File? = File(System.getProperty("user.dir") ?: "")
        repeat(8) {
            val current = dir ?: return@repeat
            if (File(current, "src/main/AndroidManifest.xml").isFile) return current
            dir = current.parentFile
        }
        error("app module not found from ${System.getProperty("user.dir") ?: ""}")
    }
}
