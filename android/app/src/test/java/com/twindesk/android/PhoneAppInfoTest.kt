// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.Intent
import android.provider.Settings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@LazyApplication(LazyApplication.LazyLoad.ON)
class PhoneAppInfoTest {
    @Test fun requestBuildsOnlyTheAppDetailsIntent() {
        val intent = requireNotNull(phoneAppInfoIntent("com.example.Notes_2"))
        assertEquals(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, intent.action)
        assertEquals("package:com.example.Notes_2", intent.dataString)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, intent.flags)
    }

    @Test fun malformedPackagesHaveNoSettingsIntent() {
        for (pkg in listOf(null, 12, "", "com.example/.Main", "com..example", "com.9app", "com.app\n",
            "com.app com.other", "com." + "a".repeat(197))) {
            assertNull(phoneAppInfoIntent(pkg))
        }
    }
}
