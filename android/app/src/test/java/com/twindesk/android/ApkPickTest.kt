package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// Updates.pickApk picks the phone APK for this flavor from a GitHub release, by the names
// .github/workflows/build-android.yml publishes. The TV APK and any other .apk are never picked.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class ApkPickTest {
    private val tv = "TwinDesk-TV-3.3.4.apk"
    private val full = "TwinDesk-3.3.4-full.apk"
    private val standard = "TwinDesk-3.3.4.apk"
    private val notes = "notes.apk"

    private fun assets(vararg names: String) = JSONArray().apply {
        for (n in names) put(JSONObject().put("name", n)
            .put("browser_download_url", "https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4/$n"))
    }

    private fun pick(full: Boolean, vararg names: String) = Updates.pickApk(assets(*names), full)?.name

    @Test fun eachFlavorTakesItsOwnPhoneApkWhenTvIsListedFirst() {
        assertEquals(standard, pick(false, tv, full, standard, notes))
        assertEquals(full, pick(true, tv, full, standard, notes))
    }

    @Test fun tvAndUnrelatedApksAreNeverPicked() {
        assertNull(pick(false, tv, notes))
        assertNull(pick(true, tv, notes))
    }

    @Test fun theOtherFlavorsApkIsNotASubstitute() {
        assertNull(pick(false, full))
        assertNull(pick(true, standard))
    }

    @Test fun noAssetsPicksNothing() {
        assertNull(Updates.pickApk(null, false))
        assertNull(Updates.pickApk(null, true))
        assertNull(Updates.pickApk(JSONArray(), false))
        assertNull(Updates.pickApk(JSONArray(), true))
    }

    @Test fun aNameThatOnlyContainsFullIsNeitherBuild() {
        assertNull(pick(true, "TwinDesk-3.3.4-fullest.apk"))
        assertNull(pick(false, "TwinDesk-3.3.4-fullest.apk"))
    }
}
