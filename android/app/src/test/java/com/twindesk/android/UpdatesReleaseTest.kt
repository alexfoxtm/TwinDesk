// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The GitHub branch of Updates.kt, answered with fake release JSON: a fork tag's numeric suffix
// is the build number, compared with the installed build, and each flavor takes only its own APK.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdatesReleaseTest {
    private val current172 = Updates.installedVersion("3.3.4", 172)

    private fun release(tag: String, vararg assets: String) = JSONObject()
        .put("tag_name", tag)
        .put("assets", JSONArray().apply {
            for (name in assets) put(JSONObject()
                .put("name", name)
                .put("browser_download_url", "https://github.com/alexfoxtm/TwinDesk/releases/download/$tag/$name")
                .put("size", 1234)
                .put("digest", "sha256:abc"))
        })

    @Test fun theInstalledVersionCarriesTheForkBuild() {
        assertEquals("3.3.4-172", current172)
        // Without the installed build, 171 would look newer than 3.3.4 and be offered.
        assertTrue(Updates.compare("3.3.4-171", "3.3.4") > 0)
        assertEquals("3.3.4", Updates.installedVersion("3.3.4", 0))
        assertEquals("3.3.4-9", Updates.installedVersion("3.3.4-9", 172))
        assertEquals("3.3.4-beta.1", Updates.installedVersion("3.3.4-beta.1", 172))
    }

    @Test fun onBuild172Only173IsOffered() {
        for ((tag, offered) in listOf(
            "v3.3.4-171" to false,
            "v3.3.4-172" to false,
            "v3.3.4-173" to true,
            "v3.3.4" to false,
            "v3.3.5-1" to true,
            "v3.3.3-200" to false,
        )) {
            val r = requireNotNull(Updates.release(release(tag, "TwinDesk-3.3.4.apk"), current172, full = false)) { tag }
            assertEquals(tag, offered, r.available)
            assertEquals(tag, tag.removePrefix("v"), r.latest)
        }
    }

    @Test fun standardAndFullKeepTheirOwnApkAndNeverTheTvApp() {
        val all = release("v3.3.4-173", "TwinDesk-TV-3.3.4.apk", "TwinDesk-3.3.4-full.apk", "TwinDesk-3.3.4.apk")
        assertEquals("TwinDesk-3.3.4.apk", Updates.release(all, current172, full = false)?.download?.name)
        assertEquals("TwinDesk-3.3.4-full.apk", Updates.release(all, current172, full = true)?.download?.name)
        val tvOnly = release("v3.3.4-173", "TwinDesk-TV-3.3.4.apk")
        assertNull(Updates.release(tvOnly, current172, full = false)?.download)
        assertNull(Updates.release(tvOnly, current172, full = true)?.download)
    }

    @Test fun aTagWithoutAVersionIsNotARelease() {
        assertNull(Updates.release(release("nightly"), current172, full = false))
        assertNull(Updates.release(JSONObject(), current172, full = false))
    }
}
