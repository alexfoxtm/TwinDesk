// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Release APK names from .github/workflows/build-android.yml. The standard selector must not take
// the TV asset, and the full selector must stay on the full asset, each from this tag's release.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class UpdatesApkTest {
    private val tag = "v3.3.4-173"

    @Test fun standardAcceptsThePhoneApkAndRejectsTheTvApk() {
        // TV is first: the old selector returned the first non-full APK.
        val assets = assets(
            "TwinDesk-TV-3.3.4.apk",
            "TwinDesk-3.3.4-full.apk",
            "TwinDesk-3.3.4.apk",
        )
        val standard = Updates.pickApk(assets, full = false, tag = tag)
        assertEquals("TwinDesk-3.3.4.apk", standard?.name)
        assertEquals("${Updates.RELEASES}/download/$tag/TwinDesk-3.3.4.apk", standard?.url)
        assertEquals(1234L, standard?.size)
        assertEquals("sha256:abc", standard?.digest)

        val onlyTv = assets("TwinDesk-TV-3.3.4.apk")
        assertNull(Updates.pickApk(onlyTv, full = false, tag = tag))
    }

    @Test fun fullSelectorStaysOnTheFullAsset() {
        val assets = assets(
            "TwinDesk-TV-3.3.4.apk",
            "TwinDesk-3.3.4.apk",
            "TwinDesk-3.3.4-full.apk",
        )
        val full = Updates.pickApk(assets, full = true, tag = tag)
        assertEquals("TwinDesk-3.3.4-full.apk", full?.name)
        assertEquals("${Updates.RELEASES}/download/$tag/TwinDesk-3.3.4-full.apk", full?.url)
        assertEquals(1234L, full?.size)
        assertEquals("sha256:abc", full?.digest)
        assertNull(Updates.pickApk(assets("TwinDesk-TV-3.3.4.apk"), full = true, tag = tag))
    }

    @Test fun anAssetFromAnotherTagIsNotThisRelease() {
        val foreign = assets("TwinDesk-3.3.4.apk", at = "v3.3.4-171")
        assertNull(Updates.pickApk(foreign, full = false, tag = tag))
    }

    // The release check gives up after 20 seconds. The same limit on the APK's body cut a download
    // that was still moving; only one that stops arriving is given up.
    @Test fun aDownloadHasNoWholeCallLimitButStillNoticesSilence() {
        assertEquals(20_000, Updates.http.callTimeoutMillis)
        assertEquals("the download is cut while it is still moving", 0, Updates.downloads.callTimeoutMillis)
        assertEquals(30_000, Updates.downloads.readTimeoutMillis)
    }

    private fun assets(vararg names: String, at: String = tag): JSONArray {
        val assets = JSONArray()
        for (name in names) {
            assets.put(JSONObject()
                .put("name", name)
                .put("browser_download_url", "${Updates.RELEASES}/download/$at/$name")
                .put("size", 1234)
                .put("digest", "sha256:abc"))
        }
        return assets
    }
}
