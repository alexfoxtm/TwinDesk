// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Release APK names from .github/workflows/build-android.yml. The standard selector must not take
// the TV asset, and the full selector must stay on the full asset.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class UpdatesApkTest {
    @Test fun standardAcceptsThePhoneApkAndRejectsTheTvApk() {
        // TV is first: the old selector returned the first non-full APK.
        val assets = assets(
            "TwinDesk-TV-3.3.2.apk",
            "TwinDesk-3.3.2-full.apk",
            "TwinDesk-3.3.2.apk",
        )
        val standard = Updates.pickApk(assets, full = false)
        assertEquals("TwinDesk-3.3.2.apk", standard?.name)
        assertEquals("https://example.test/TwinDesk-3.3.2.apk", standard?.url)
        assertEquals(1234L, standard?.size)
        assertEquals("sha256:abc", standard?.digest)

        val onlyTv = assets("TwinDesk-TV-3.3.2.apk")
        assertNull(Updates.pickApk(onlyTv, full = false))
    }

    @Test fun fullSelectorStaysOnTheFullAsset() {
        val assets = assets(
            "TwinDesk-TV-3.3.2.apk",
            "TwinDesk-3.3.2.apk",
            "TwinDesk-3.3.2-full.apk",
        )
        val full = Updates.pickApk(assets, full = true)
        assertEquals("TwinDesk-3.3.2-full.apk", full?.name)
        assertEquals("https://example.test/TwinDesk-3.3.2-full.apk", full?.url)
        assertEquals(1234L, full?.size)
        assertEquals("sha256:abc", full?.digest)
        assertNull(Updates.pickApk(assets("TwinDesk-TV-3.3.2.apk"), full = true))
    }

    private fun assets(vararg names: String): JSONArray {
        val assets = JSONArray()
        for (name in names) {
            assets.put(JSONObject()
                .put("name", name)
                .put("browser_download_url", "https://example.test/$name")
                .put("size", 1234)
                .put("digest", "sha256:abc"))
        }
        return assets
    }
}
