// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The GitHub branch of Updates.kt, answered with fake release JSON: a fork tag's numeric suffix
// is the global build number, decided before the marketing version, only a strict
// v<major>.<minor>.<patch>-<build> tag names a build, and each flavor takes only its own APK from
// that exact release. No network.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdatesReleaseTest {
    private val current172 = Updates.installedVersion("3.3.4", 172)
    private val download = "${Updates.RELEASES}/download"

    private fun asset(tag: String, name: String, url: String = "$download/$tag/$name", size: Any? = 1234) = JSONObject()
        .put("name", name)
        .put("browser_download_url", url)
        .put("digest", "sha256:abc")
        .apply { if (size != null) put("size", size) }

    private fun release(tag: String, vararg assets: JSONObject) = JSONObject()
        .put("tag_name", tag)
        .put("assets", JSONArray().apply { for (a in assets) put(a) })

    // The phone APK build-android.yml publishes for a tag: TwinDesk-<versionName>[-full].apk.
    private fun phone(tag: String, full: Boolean = false): JSONObject {
        val version = tag.removePrefix("v").substringBefore('-')
        return asset(tag, if (full) "TwinDesk-$version-full.apk" else "TwinDesk-$version.apk")
    }

    // GitHub's Latest is one release and skips prereleases, and every fork build is a prerelease.
    // The check must read the recent releases list and offer the newest build above this one,
    // whatever position it has in the list.
    @Test fun aNewerPrereleaseIsOfferedOverOlderLatest() {
        assertTrue(Updates.API, Updates.API.endsWith("/releases?per_page=30"))
        assertFalse(Updates.API, Updates.API.contains("releases/latest"))
        val releases = JSONArray()
            .put(release("v3.3.4-172", phone("v3.3.4-172"))) // GitHub's Latest
            .put(release("v3.3.4-173", phone("v3.3.4-173")).put("prerelease", true))
        val r = requireNotNull(Updates.newest(releases, current172, full = false))
        assertEquals("3.3.4-173", r.latest)
        assertTrue(r.available)
        assertEquals("TwinDesk-3.3.4.apk", r.download?.name)
    }

    @Test fun theReleaseListNeverOffersAnUpstreamDraftOrOlderRelease() {
        // An upstream release has no fork build, even with a higher marketing version.
        val upstream = JSONArray()
            .put(release("v3.4.0", phone("v3.4.0")))
            .put(release("v3.3.4-beta.1", phone("v3.3.4-beta.1")))
            .put(release("v3.3.4-0173", phone("v3.3.4-0173")))
            .put(release("3.3.4-173", phone("3.3.4-173")))
        assertNull(Updates.newest(upstream, current172, full = false))
        // Only older or equal builds: nothing to offer.
        assertNull(Updates.newest(JSONArray().put(release("v3.3.4-172", phone("v3.3.4-172"))), current172, full = false))
        // A draft with the highest build is skipped; the published prerelease is still offered.
        val withDraft = JSONArray()
            .put(release("v3.3.4-9999", phone("v3.3.4-9999")).put("draft", true))
            .put(release("v3.3.4-173", phone("v3.3.4-173")).put("prerelease", true))
        assertEquals("3.3.4-173", Updates.newest(withDraft, current172, full = false)?.latest)
    }

    @Test fun theInstalledVersionCarriesTheForkBuild() {
        assertEquals("3.3.4-172", current172)
        // Without the installed build, 171 would look newer than 3.3.4 and be offered.
        assertTrue(Updates.compare("3.3.4-171", "3.3.4") > 0)
        assertEquals("3.3.4", Updates.installedVersion("3.3.4", 0))
        assertEquals("3.3.4-9", Updates.installedVersion("3.3.4-9", 172))
        assertEquals("3.3.4-beta.1", Updates.installedVersion("3.3.4-beta.1", 172))
    }

    @Test fun onBuild172TheGlobalBuildDecidesFirst() {
        for ((tag, offered) in listOf(
            "v3.3.4-171" to false,
            "v3.3.4-172" to false,
            "v3.3.5-172" to false, // equal build: the higher marketing version is not an update
            "v3.3.4-173" to true, // a valid forward
            "v3.3.5-1" to false, // 1 <= 172: the newer marketing version does not make it an update
            "v3.3.3-200" to true, // the build is global: 200 > 172, whatever the marketing version
        )) {
            val r = requireNotNull(Updates.release(release(tag, phone(tag)), current172, full = false)) { tag }
            assertEquals(tag, offered, r.available)
            assertEquals(tag, tag.removePrefix("v"), r.latest)
            if (!offered) assertNull(tag, r.download) // no APK is picked when it is not an update
        }
    }

    @Test fun anEqualBuildIsNotAnUpdateWhateverTheMarketingVersion() {
        for (tag in listOf("v3.3.5-172", "v3.3.4-172", "v3.3.3-172", "v3.3.4-171")) {
            val r = requireNotNull(Updates.release(release(tag, phone(tag)), current172, full = false)) { tag }
            assertFalse(tag, r.available)
            assertNull(tag, r.download)
        }
    }

    @Test fun aTagWithoutAValidForkBuildNamesNoRelease() {
        for (tag in listOf(
            "v3.3.5",                // no build
            "v3.3.4-0",              // below the 1-9999 range
            "v3.3.4-10000",          // above the range
            "v3.3.4-999999999999",   // the build overflows an Int
            "v3.3.4-0173",           // a leading zero is not the canonical number
            "v999999999999.3.4-173", // a marketing part overflows an Int
            "v3.3.x-173",            // not numeric
            "3.3.4.5-173",           // four parts and no leading v
        )) assertNull(tag, Updates.release(release(tag, phone(tag)), current172, full = false))
    }

    @Test fun theValidForwardIsOfferedWithItsApk() {
        val r = requireNotNull(Updates.release(release("v3.3.4-173", phone("v3.3.4-173")), current172, full = false))
        assertTrue(r.available)
        assertEquals("3.3.4-173", r.latest)
        assertEquals("TwinDesk-3.3.4.apk", r.download?.name)
    }

    @Test fun onlyAStrictForkTagNamesABuild() {
        for (tag in listOf(
            "v3.3.4-173x", // trailing text after the build
            "v3.3.4-173.1", // a dotted suffix is not a build
            "3.3.4-173", // no leading v
            "v3.3.4-173 extra", // spaces after the build
            "v3.3.4-173 ", // trailing space
            "V3.3.4-173", // uppercase V
            "v3.3.4.1-173", // not major.minor.patch
            "v3.3.4-173-full",
            "v3.3.x-173", // not numeric
        )) {
            assertNull(tag, Updates.release(release(tag, phone("v3.3.4-173")), current172, full = false))
        }
        // A marketing-only tag and a named pre-release are not fork builds either.
        assertNull(Updates.release(release("v3.3.4-beta.1", phone("v3.3.4-beta.1")), current172, full = false))
        assertNull(Updates.release(release("v3.3.5", phone("v3.3.5")), current172, full = false))
    }

    @Test fun theApkMustBelongToTheChosenTagAndVariant() {
        val tag = "v3.3.4-173"
        // Another release's download path, even with this release's file name.
        assertNull(Updates.release(release(tag,
            asset(tag, "TwinDesk-3.3.4.apk", "$download/v3.3.4-171/TwinDesk-3.3.4.apk")), current172, full = false)?.download)
        // Another repository or host.
        assertNull(Updates.release(release(tag,
            asset(tag, "TwinDesk-3.3.4.apk", "https://github.com/InukaAsith/TwinDesk/releases/download/$tag/TwinDesk-3.3.4.apk")),
            current172, full = false)?.download)
        assertNull(Updates.release(release(tag,
            asset(tag, "TwinDesk-3.3.4.apk", "https://example.test/$tag/TwinDesk-3.3.4.apk")), current172, full = false)?.download)
        // Another marketing version's name, the TV app, or the other variant.
        for (name in listOf("TwinDesk-3.3.5.apk", "TwinDesk-TV-3.3.4.apk", "TwinDesk-3.3.4-full.apk", "TwinDesk-3.3.4-fullest.apk")) {
            assertNull(name, Updates.release(release(tag, asset(tag, name)), current172, full = false)?.download)
        }
        assertNull(Updates.release(release(tag, asset(tag, "TwinDesk-3.3.4.apk")), current172, full = true)?.download)
        // A size that is given must be a positive whole number.
        for (size in listOf(0, -1, 2.5, "1234")) {
            assertNull("$size", Updates.release(release(tag, phone(tag).put("size", size)), current172, full = false)?.download)
        }
        // The exact phone APK of each variant, with or without a size.
        for (full in listOf(false, true)) {
            val apk = Updates.release(release(tag, phone(tag, full)), current172, full)?.download
            assertEquals(if (full) "TwinDesk-3.3.4-full.apk" else "TwinDesk-3.3.4.apk", apk?.name)
            assertEquals(1234L, apk?.size)
            val noSize = Updates.release(release(tag, phone(tag, full).removeSize()), current172, full)?.download
            assertEquals(0L, noSize?.size)
        }
    }

    @Test fun aReleaseWithoutItsApkIsSkipped() {
        // The newest fork build has no APK: the next one that has it is offered instead (#220).
        val releases = JSONArray()
            .put(release("v3.3.4-175"))
            .put(release("v3.3.4-174", phone("v3.3.4-174")))
        val r = requireNotNull(Updates.newest(releases, current172, full = false))
        assertEquals("3.3.4-174", r.latest)
        assertEquals("TwinDesk-3.3.4.apk", r.download?.name)
        // Nothing with an APK: no offer at all, never one whose download is missing.
        assertNull(Updates.newest(JSONArray().put(release("v3.3.4-175")), current172, full = false))
    }

    @Test fun aTagWithoutAVersionIsNotARelease() {
        assertNull(Updates.release(release("nightly"), current172, full = false))
        assertNull(Updates.release(JSONObject(), current172, full = false))
    }

    private fun JSONObject.removeSize() = apply { remove("size") }
}
