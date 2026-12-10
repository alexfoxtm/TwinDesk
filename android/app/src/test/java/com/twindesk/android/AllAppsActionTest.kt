package com.twindesk.android

import android.accessibilityservice.AccessibilityService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// The computer's Launcher button (All apps): the app drawer where Android has it, nothing before.
class AllAppsActionTest {
    @Test fun beforeAndroidTwelveThereIsNoDrawerAction() {
        assertNull(GameKeys.allAppsAction(30))
    }

    @Test fun androidTwelveOpensTheAppDrawer() {
        assertEquals(AccessibilityService.GLOBAL_ACTION_ACCESSIBILITY_ALL_APPS, GameKeys.allAppsAction(31))
    }

    @Test fun newerAndroidKeepsTheAppDrawer() {
        assertEquals(AccessibilityService.GLOBAL_ACTION_ACCESSIBILITY_ALL_APPS, GameKeys.allAppsAction(36))
    }
}
