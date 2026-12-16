// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What TalkBack hears on the TV's plain Views: a chosen tab or option is both blue and selected, a
// heading is a heading, a result is announced and the ping line is not, the pairing code is grouped
// and announced, and the viewer bar says which mode is on and which is not offered.
package com.twindesk.tv

import android.view.View
import android.widget.Button
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class A11yTest {
    private val ctx get() = RuntimeEnvironment.getApplication()

    @Test
    fun aChosenOptionIsBlueAndSelected() {
        val b = Button(ctx)
        A11y.chosen(b, true)
        assertTrue(b.isActivated)
        assertTrue(b.isSelected)
        A11y.chosen(b, false)
        assertFalse(b.isActivated)
        assertFalse(b.isSelected)
    }

    @Test
    fun aHeadingIsAHeading() {
        val t = TextView(ctx)
        A11y.heading(t)
        assertTrue(t.isAccessibilityHeading)
    }

    @Test
    fun aResultIsAnnouncedAndThePingLineIsNot() {
        val result = TextView(ctx)
        val ping = TextView(ctx)
        A11y.announce(result, true)
        A11y.announce(ping, false)
        assertEquals(View.ACCESSIBILITY_LIVE_REGION_POLITE, result.accessibilityLiveRegion)
        assertEquals(View.ACCESSIBILITY_LIVE_REGION_NONE, ping.accessibilityLiveRegion)
    }

    @Test
    fun thePairingCodeIsGroupedAndAnnounced() {
        val code = codeView(ctx, "123456")
        assertEquals("123 456", code.text.toString())
        assertEquals(View.ACCESSIBILITY_LIVE_REGION_POLITE, code.accessibilityLiveRegion)
    }

    @Test
    fun theViewerBarSaysWhichModeIsOn() {
        val mirror = Button(ctx)
        val extend = Button(ctx)
        A11y.viewerMode("extend", listOf("mirror", "extend"), mirror, extend)
        assertFalse(mirror.isSelected)
        assertTrue(extend.isSelected)
        assertEquals("Off", mirror.stateDescription)
        assertEquals("On", extend.stateDescription)
        A11y.viewerMode("mirror", listOf("mirror", "extend"), mirror, extend)
        assertTrue(mirror.isSelected)
        assertFalse(extend.isSelected)
    }

    @Test
    fun aModeTheComputerDoesNotOfferIsDisabled() {
        val mirror = Button(ctx)
        val extend = Button(ctx)
        A11y.viewerMode("mirror", listOf("mirror"), mirror, extend)
        assertTrue(mirror.isEnabled)
        assertFalse(extend.isEnabled)
        assertFalse(extend.isSelected)
        assertEquals("Not offered", extend.stateDescription)
    }
}
