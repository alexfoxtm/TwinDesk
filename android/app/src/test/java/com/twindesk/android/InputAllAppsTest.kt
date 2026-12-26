// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.accessibilityservice.AccessibilityService
import android.os.Build
import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowAccessibilityService

@RunWith(RobolectricTestRunner::class)
@LazyApplication(LazyApplication.LazyLoad.ON)
class InputAllAppsTest {
    @Test
    @Config(sdk = [Build.VERSION_CODES.S])
    fun launcherKeyOpensTheDrawerDirectly() {
        // PR #468 presses Home first on some phones. The fork keeps the current app in place.
        assertEquals(
            listOf(AccessibilityService.GLOBAL_ACTION_ACCESSIBILITY_ALL_APPS),
            launcherActions(),
        )
    }

    @Test
    @Config(sdk = [Build.VERSION_CODES.R])
    fun launcherKeyWithoutDrawerDoesNothing() {
        // PR #468 falls back to Home. On the fork, an unavailable drawer leaves the app alone.
        assertEquals(emptyList<Int>(), launcherActions())
    }

    private fun launcherActions(): List<Int> {
        // This global action only needs the service and its SDK-specific shadow.
        val service = InputService()
        val shadow = Shadow.extract<ShadowAccessibilityService>(service)
        service.key(true, KeyEvent.KEYCODE_ALL_APPS, 0)
        service.key(false, KeyEvent.KEYCODE_ALL_APPS, 0)
        return shadow.globalActionsPerformed
    }
}
