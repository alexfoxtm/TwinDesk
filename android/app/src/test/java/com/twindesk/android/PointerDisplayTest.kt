package com.twindesk.android

import android.app.UiModeManager
import android.content.Context
import android.content.res.Configuration
import android.hardware.display.DisplayManager
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.WindowManager
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowDisplayManager
import org.robolectric.shadows.ShadowSettings
import org.robolectric.shadows.ShadowWindowManagerImpl

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE, qualifiers = "w400dp-h800dp-mdpi")
class PointerDisplayTest {
    private val context get() = RuntimeEnvironment.getApplication()

    private fun dex(on: Boolean) {
        val ui = context.getSystemService(Context.UI_MODE_SERVICE) as UiModeManager
        shadowOf(ui).setCurrentModeType(if (on) Configuration.UI_MODE_TYPE_DESK else Configuration.UI_MODE_TYPE_NORMAL)
    }

    // A real DeX monitor reports FLAG_PRESENTATION. ShadowDisplayManager.addDisplay leaves the
    // flags empty, so set it here or the stand-in is just another non-presentation display.
    private fun addPresentationDisplay(qualifiers: String): Int {
        val id = ShadowDisplayManager.addDisplay(qualifiers)
        val display = context.getSystemService(DisplayManager::class.java).getDisplay(id)
        shadowOf(display).setFlags(Display.FLAG_PRESENTATION)
        return id
    }

    @Test fun inDeXThePointerFollowsTheExternalDisplay() {
        val dexDisplay = addPresentationDisplay("w1920dp-h1080dp-mdpi")
        val appWindow = ShadowDisplayManager.addDisplay("w800dp-h600dp-mdpi")
        try {
            dex(true)
            val d = core().info.display()
            assertNotNull(d)
            assertEquals(1920, d!!.getInt("w"))
            assertEquals(1080, d.getInt("h"))
            assertEquals(dexDisplay, d.getInt("id"))
        } finally {
            dex(false)
            ShadowDisplayManager.removeDisplay(appWindow)
            ShadowDisplayManager.removeDisplay(dexDisplay)
        }
    }

    @Test fun withoutDeXThePointerStaysOnTheTablet() {
        val dexDisplay = ShadowDisplayManager.addDisplay("w1920dp-h1080dp-mdpi")
        try {
            dex(false)
            val d = core().info.display()!!
            assertEquals(400, d.getInt("w"))
            assertEquals(800, d.getInt("h"))
            assertEquals(0, d.getInt("id"))
        } finally {
            dex(false)
            ShadowDisplayManager.removeDisplay(dexDisplay)
        }
    }

    @Test fun theArrowIsAddedToTheDeXDisplaysWindowManager() {
        val dexDisplay = addPresentationDisplay("w1920dp-h1080dp-mdpi")
        dex(true)
        val pointer = core().pointer
        try {
            // The overlay work on the main looper, as PointerTest does.
            Pointer::class.java.getDeclaredField("worker").apply { isAccessible = true }
                .set(pointer, Handler.createAsync(Looper.getMainLooper()))
            ShadowSettings.setCanDrawOverlays(true)
            pointer.onPointer(JSONObject().put("on", true).put("x", 10).put("y", 20), 0L)
            shadowOf(Looper.getMainLooper()).idle()
            val display = context.getSystemService(DisplayManager::class.java).getDisplay(dexDisplay)
            val wm = context.createDisplayContext(display).getSystemService(Context.WINDOW_SERVICE)
            val shadow: ShadowWindowManagerImpl = Shadow.extract(wm)
            assertEquals(1, shadow.views.size)
        } finally {
            pointer.hide()
            shadowOf(Looper.getMainLooper()).idle()
            ShadowSettings.setCanDrawOverlays(false)
            dex(false)
            ShadowDisplayManager.removeDisplay(dexDisplay)
        }
    }

    @Test fun theDeXMonitorWinsOverAnAppWindowDisplay() {
        val tablet = PointerScreen(0, 400, 800, 0, 160, isDefault = true, presentation = false, appWindow = false)
        // A Mac app window is scrcpy's virtual display, created with these virtual-display flags:
        // PUBLIC | PRESENTATION | OWN_CONTENT_ONLY | SUPPORTS_TOUCH | ROTATES_WITH_CONTENT |
        // DESTROY_CONTENT_ON_REMOVAL = 0x1CB. So it is public and a presentation display too, and
        // Android numbers it before a monitor started later.
        val appWindowFlags = 0x1CB
        val app = PointerScreen(
            1, 800, 600, 0, 160, isDefault = false,
            presentation = appWindowFlags and DisplayManager.VIRTUAL_DISPLAY_FLAG_PRESENTATION != 0,
            appWindow = true,
        )
        val dex = PointerScreen(2, 1920, 1080, 0, 320, isDefault = false, presentation = true, appWindow = false)
        assertEquals(dex, pointerDisplay(listOf(tablet, app, dex), deskMode = true))
        // DeX on the tablet's own screen, no monitor: the app window does not take the pointer.
        assertEquals(tablet, pointerDisplay(listOf(tablet, app), deskMode = true))
        // Without DeX, nothing moves.
        assertEquals(tablet, pointerDisplay(listOf(tablet, app, dex), deskMode = false))
        assertNull(pointerDisplay(emptyList(), deskMode = true))
    }

    @Test fun theDeXTabletKeepsThePointerFromAPrivateMirrorDisplay() {
        val tablet = PointerScreen(0, 400, 800, 0, 160, isDefault = true, presentation = false, appWindow = false)
        // The screen-share mirrors are the app's own private virtual displays: "TwinDesk" in
        // Mirror.kt and "TwinDesk peer" in PeerScreen.kt, both made with AUTO_MIRROR alone, so
        // neither public nor presentation. With DeX on the tablet's own screen and no monitor
        // they must not take the pointer, or the Mac is told the mirror's scaled size instead of
        // the panel's.
        val mirror = PointerScreen(1, 800, 600, 0, 160, isDefault = false, presentation = false, appWindow = false)
        val peer = PointerScreen(2, 640, 480, 0, 160, isDefault = false, presentation = false, appWindow = false)
        assertEquals(tablet, pointerDisplay(listOf(tablet, mirror), deskMode = true))
        assertEquals(tablet, pointerDisplay(listOf(tablet, peer), deskMode = true))
        assertEquals(tablet, pointerDisplay(listOf(tablet, mirror, peer), deskMode = true))
        // A real DeX monitor still wins over them.
        val dex = PointerScreen(3, 1920, 1080, 0, 320, isDefault = false, presentation = true, appWindow = false)
        assertEquals(dex, pointerDisplay(listOf(tablet, mirror, peer, dex), deskMode = true))
    }

    @Test fun thePanelInUseIsTheOneAndroidReportsOnAndTheDefaultIsTheFallback() {
        // Folded: the cover display (id 1 on Samsung) is on, the inner panel off.
        assertEquals(1, activeDisplayId(listOf(ScreenState(0, on = false), ScreenState(1, on = true))))
        // Unfolded: the inner panel is on, and it stays the one used while it is.
        assertEquals(0, activeDisplayId(listOf(ScreenState(0, on = true), ScreenState(1, on = true))))
        // Nothing says which is in use: the default display.
        assertEquals(0, activeDisplayId(listOf(ScreenState(0, on = false), ScreenState(1, on = false))))
        assertEquals(0, activeDisplayId(emptyList()))
        // A display the app made itself (the mirror) is on whenever it runs, and never counts.
        assertEquals(
            2,
            activeDisplayId(listOf(ScreenState(0, on = false), ScreenState(1, on = true, virtual = true), ScreenState(2, on = true))),
        )
    }

    @Test fun aFoldFollowsTheCoverMetadataButNotTheGrantsMirrorOrItsDisplay() {
        // The share has virtual display 7, and the projection was granted while the inner panel
        // (the default, id 0) was in use. Folded: the cover (id 1) is on, the inner panel off.
        val open = ShareDisplay(virtualId = 7, mirrorId = 0, followId = 0)
        val folded = open.following(listOf(ScreenState(0, on = false), ScreenState(1, on = true)))
        // The picture's size, density and stream metadata follow the panel in use...
        assertEquals(1, folded.followId)
        // ...while the pixels stay the grant's display, carried by the same virtual display:
        // MediaProjection fixes the mirrored display at grant time, so re-creating the display
        // would mirror the same panel again (and Android 14+ refuses a second recording on one
        // grant).
        assertEquals(0, folded.mirrorId)
        assertEquals(7, folded.virtualId)
    }

    @Test fun aDisplayChangeMattersForTheActiveAndTheDefaultDisplay() {
        // Folded, the cover is active: its change and the inner panel's both re-encode.
        assertTrue(displayChangeMatters(1, activeId = 1))
        assertTrue(displayChangeMatters(0, activeId = 1))
        assertFalse(displayChangeMatters(2, activeId = 1))
        // Open, the inner panel is active: the cover turning off changes nothing.
        assertTrue(displayChangeMatters(0, activeId = 0))
        assertFalse(displayChangeMatters(1, activeId = 0))
    }

    @Test fun thePointerFollowsTheCoverDisplayWhenTheInnerPanelIsOff() {
        val inner = PointerScreen(0, 400, 800, 0, 160, isDefault = true, presentation = false, appWindow = false, on = false)
        val cover = PointerScreen(1, 360, 780, 0, 160, isDefault = false, presentation = false, appWindow = false, on = true)
        assertEquals(cover, pointerDisplay(listOf(inner, cover), deskMode = false))
        // Both off: nothing says which is in use, so the default keeps the pointer.
        assertEquals(inner, pointerDisplay(listOf(inner, cover.copy(on = false)), deskMode = false))
        // The inner panel on again wins back.
        assertEquals(inner.copy(on = true), pointerDisplay(listOf(inner.copy(on = true), cover), deskMode = false))
    }

    @Test fun theCaptureSourceFollowsTheActiveDisplay() {
        // Folded: the cover (id 1) is on, the inner panel off. The shared picture is sized and
        // its stream metadata set from the cover, not the dark inner panel.
        assertEquals(1, captureDisplayId(listOf(ScreenState(0, on = false), ScreenState(1, on = true))))
        // Unfolded: the inner panel wins while it is on.
        assertEquals(0, captureDisplayId(listOf(ScreenState(0, on = true), ScreenState(1, on = true))))
        // Nothing says which is in use: the default.
        assertEquals(0, captureDisplayId(listOf(ScreenState(0, on = false), ScreenState(1, on = false))))
        assertEquals(0, captureDisplayId(emptyList()))
        // A screen-share mirror is on while it runs and never becomes the capture source, even
        // when the list puts it first.
        assertEquals(
            1,
            captureDisplayId(listOf(ScreenState(2, on = true, virtual = true), ScreenState(0, on = false), ScreenState(1, on = true))),
        )
        assertEquals(
            0,
            captureDisplayId(listOf(ScreenState(2, on = true, virtual = true), ScreenState(0, on = false))),
        )
    }

    @Test fun aVirtualDisplayIsNeverThePointerTargetEvenWhenOn() {
        val inner = PointerScreen(0, 400, 800, 0, 160, isDefault = true, presentation = false, appWindow = false, on = false)
        val cover = PointerScreen(1, 360, 780, 0, 160, isDefault = false, presentation = false, appWindow = false, on = true)
        // The screen-share mirror keeps running with the inner panel off, and Android reports it
        // STATE_ON: it is the app's own display, not the panel in use.
        val mirror = PointerScreen(2, 640, 480, 0, 160, isDefault = false, presentation = false, appWindow = false, on = true, virtual = true)
        assertEquals(cover, pointerDisplay(listOf(inner, cover, mirror), deskMode = false))
        // Only the mirror says it is on, and it is first in the list: the default keeps the
        // pointer, never the mirror.
        assertEquals(inner, pointerDisplay(listOf(mirror, inner), deskMode = false))
        // scrcpy's app window is public (no private flag), but it is still a virtual display.
        val app = mirror.copy(id = 3, appWindow = true, presentation = true)
        assertEquals(inner, pointerDisplay(listOf(app, inner), deskMode = false))
        // In DeX with no monitor, a private presentation display is not the pointer target either.
        val privateDesk = mirror.copy(id = 4, presentation = true)
        assertEquals(inner, pointerDisplay(listOf(privateDesk, inner), deskMode = true))
    }

    @Test fun theCoverDisplayIsUsedFromTheRealDisplayList() {
        val manager = context.getSystemService(DisplayManager::class.java)
        val inner = shadowOf(manager.getDisplay(Display.DEFAULT_DISPLAY))
        val coverId = ShadowDisplayManager.addDisplay("w360dp-h780dp-mdpi")
        val cover = shadowOf(manager.getDisplay(coverId))
        try {
            inner.setState(Display.STATE_OFF)
            cover.setState(Display.STATE_ON)
            assertEquals(coverId, activeDisplay(manager)?.displayId)
            assertEquals(coverId, pointerDisplay(context)?.id)
            // No state says which is in use: the default display.
            cover.setState(Display.STATE_OFF)
            assertEquals(Display.DEFAULT_DISPLAY, activeDisplay(manager)?.displayId)
            assertEquals(Display.DEFAULT_DISPLAY, pointerDisplay(context)?.id)
        } finally {
            cover.setState(Display.STATE_OFF)
            inner.setState(Display.STATE_ON)
            ShadowDisplayManager.removeDisplay(coverId)
        }
    }

    @Test fun aPrivateMirrorDisplayIsNotTheCaptureSourceOrThePointer() {
        val manager = context.getSystemService(DisplayManager::class.java)
        val inner = shadowOf(manager.getDisplay(Display.DEFAULT_DISPLAY))
        val mirrorId = ShadowDisplayManager.addDisplay("w640dp-h480dp-mdpi")
        val mirror = shadowOf(manager.getDisplay(mirrorId))
        try {
            inner.setState(Display.STATE_OFF)
            // A screen-share mirror is a private virtual display, and Android reports it on
            // while it runs.
            mirror.setFlags(Display.FLAG_PRIVATE)
            mirror.setState(Display.STATE_ON)
            assertEquals(Display.DEFAULT_DISPLAY, captureDisplay(manager)?.displayId)
            assertEquals(Display.DEFAULT_DISPLAY, pointerDisplay(context)?.id)
            // A real panel that is on is the panel in use.
            mirror.setFlags(0)
            assertEquals(mirrorId, captureDisplay(manager)?.displayId)
            assertEquals(mirrorId, pointerDisplay(context)?.id)
        } finally {
            mirror.setFlags(0)
            mirror.setState(Display.STATE_OFF)
            inner.setState(Display.STATE_ON)
            ShadowDisplayManager.removeDisplay(mirrorId)
        }
    }
}
