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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
}
