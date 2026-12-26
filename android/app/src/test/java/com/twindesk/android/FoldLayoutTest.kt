// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Looper
import android.view.Gravity
import android.view.SurfaceView
import android.view.View
import android.webkit.WebView
import android.widget.EditText
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.positionOnScreen
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.time.Duration
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
class FoldLayoutTest {
    @Test
    fun viewerAndEditorStayMountedAndHomeNavigationMovesAcrossPanes() {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            checkPaneLayout(controller, home = false)
            checkPaneLayout(controller, home = true)
            checkPaneLayout(controller, remote = true)
        }
    }

    @Test
    fun peerPictureMeasuresTheSurfaceToTheFrameItIsGiven() {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val frame = PeerPictureFrame(controller.get())
            // The bands around the picture are the app's backdrop, not pure black.
            assertEquals(ViewerBackdrop.toArgb(), (frame.background as android.graphics.drawable.ColorDrawable).color)
            val surface = SurfaceView(controller.get())
            frame.addView(surface, FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER))
            frame.videoWidth = 1080
            frame.videoHeight = 1920
            fun check(width: Int, height: Int) {
                val fitted = checkNotNull(fittedPlayerSize(width, height, 1080, 1920))
                frame.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
                frame.layout(0, 0, width, height)
                assertEquals(fitted.first, surface.width)
                assertEquals(fitted.second, surface.height)
            }
            check(800, 1000)
            val tall = surface.height
            check(800, 481)
            assertTrue(surface.height < tall)
        }
    }

    // Each side pads on its own (a left navigation bar in landscape, a top cutout), and the hinge
    // maths still holds after the padding: neither pane crosses the band.
    @Test
    fun perSideInsetsPadAndKeepBothPanesOffTheBand() {
        val hinge = mutableStateOf<WindowHinge?>(null)
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val web = WebView(activity)
            val toolbar = View(activity)
            var picture: IntRect? = null
            var controls: IntRect? = null
            fun bounds(coordinates: LayoutCoordinates): IntRect {
                val position = coordinates.positionInRoot()
                val x = position.x.roundToInt()
                val y = position.y.roundToInt()
                return IntRect(x, y, x + coordinates.size.width, y + coordinates.size.height)
            }
            val compose = ComposeView(activity).apply {
                setContent {
                    CompositionLocalProvider(LocalWindowHinge provides hinge) {
                        FoldLayout(
                            modifier = Modifier.windowInsetsPadding(FullScreenInsets),
                            useControlsPane = true,
                            content = {
                                AndroidView({ web }, Modifier.fillMaxSize().onGloballyPositioned { picture = bounds(it) })
                            },
                            controls = {
                                AndroidView({ toolbar }, Modifier.fillMaxSize().onGloballyPositioned { controls = bounds(it) })
                            },
                        )
                    }
                }
            }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            val decor = activity.window.decorView
            shadowOf(Looper.getMainLooper()).idle()
            val bars = WindowInsetsCompat.Type.systemBars()
            val cutout = WindowInsetsCompat.Type.displayCutout()
            ViewCompat.dispatchApplyWindowInsets(compose.getChildAt(0), WindowInsetsCompat.Builder()
                .setInsets(bars, Insets.of(48, 0, 0, 0)).setVisible(bars, true)
                .setInsets(cutout, Insets.of(0, 24, 0, 0)).setVisible(cutout, true)
                .build())
            fun layout(value: WindowHinge?, width: Int, height: Int) {
                hinge.value = value
                Snapshot.sendApplyNotifications()
                repeat(3) {
                    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(40))
                    compose.getChildAt(0).forceLayout()
                    compose.forceLayout()
                    decor.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
                    decor.layout(0, 0, width, height)
                    compose.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
                    compose.layout(compose.left, compose.top, compose.left + width, compose.top + height)
                }
            }
            layout(null, 800, 1000)
            assertTrue("picture starts at ${picture!!.left}", picture!!.left >= 48)
            assertTrue("picture starts at ${picture!!.top}", picture!!.top >= 24)
            assertTrue("controls start at ${controls!!.left}", controls!!.left >= 48)
            assertTrue("controls start at ${controls!!.top}", controls!!.top >= 24)
            layout(WindowHinge(IntRect(390, 0, 410, 1000), true, true, true, true), 800, 1000)
            for (pane in listOf(picture!!, controls!!)) {
                assertTrue("$pane crosses the band", pane.right <= 390 || pane.left >= 410)
            }
            compose.disposeComposition()
        }
    }

    private fun checkPaneLayout(controller: ActivityController<ComponentActivity>, home: Boolean = false, remote: Boolean = false) {
        val hinge = mutableStateOf<WindowHinge?>(null)
        // Only the window is shared. Each pane gets its own views, state and composition.
        controller.get().let { activity ->
            val web = WebView(activity)
            val toolbar = View(activity)
            val editor = EditText(activity).apply { setText("fixture-account"); isSingleLine = true }
            var editorParent: android.view.ViewParent? = null
            var mounts = 0
            var pictureBounds: IntRect? = null
            var toolbarBounds: IntRect? = null
            fun bounds(coordinates: LayoutCoordinates): IntRect {
                val position = coordinates.positionInRoot()
                val x = position.x.roundToInt()
                val y = position.y.roundToInt()
                return IntRect(x, y, x + coordinates.size.width, y + coordinates.size.height)
            }
            val controlsContent: (@Composable BoxScope.() -> Unit)? = if (remote) null else {
                {
                    val size = if (home) Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(72.dp) else Modifier.fillMaxSize()
                    AndroidView({ toolbar }, size.onGloballyPositioned { toolbarBounds = bounds(it) })
                    if (!home) ViewerLoginEditor(editor, bar = false, keyboard = false)
                }
            }
            val compose = ComposeView(activity).apply {
                setContent {
                    CompositionLocalProvider(LocalWindowHinge provides hinge) {
                        FoldLayout(
                            flatControls = if (home) FlatControls.Bottom else null,
                            useControlsPane = remote,
                            controlsPaneMin = if (remote) RemotePadPaneMin else Dp.Unspecified,
                            content = {
                                AndroidView({ mounts++; web }, Modifier.fillMaxSize().onGloballyPositioned { pictureBounds = bounds(it) })
                            },
                            controls = controlsContent,
                        )
                    }
                }
            }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            val decor = activity.window.decorView
            shadowOf(Looper.getMainLooper()).idle()
            val origin = IntArray(2)
            fun checkFold(value: WindowHinge?, width: Int, height: Int, picture: IntRect, controls: IntRect) {
                hinge.value = value
                Snapshot.sendApplyNotifications()
                repeat(3) {
                    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(40))
                    compose.getChildAt(0).forceLayout()
                    compose.forceLayout()
                    decor.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
                    decor.layout(0, 0, width, height)
                    compose.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
                    compose.layout(compose.left, compose.top, compose.left + width, compose.top + height)
                }
                assertEquals("number of WebView mounts", 1, mounts)
                assertEquals(picture, pictureBounds)
                if (!remote) assertEquals(controls, toolbarBounds)
                if (!home && !remote) {
                    val actual = IntArray(2).also(editor::getLocationInWindow)
                    val editorWidth = minOf(480, controls.width)
                    assertEquals(origin[0] + controls.left + (controls.width - editorWidth) / 2, actual[0])
                    assertEquals(origin[1] + controls.top + 8, actual[1])
                    assertEquals(controls.height - 8, editor.height)
                    if (editorParent == null) {
                        editorParent = editor.parent
                        assertTrue(editor.requestFocus())
                    }
                    assertSame(editorParent, editor.parent)
                    assertTrue(editor.hasFocus())
                    assertEquals("fixture-account", editor.text.toString())
                }
            }
            compose.getLocationInWindow(origin)
            fun local(rect: IntRect) = rect.translate(IntOffset(origin[0], origin[1]))
            val whole = IntRect(0, 0, 800, 1000)
            val horizontal = WindowHinge(local(IntRect(0, 481, 800, 496)), false, true, true, true)
            val vertical = WindowHinge(local(IntRect(390, 0, 390, 1000)), true, true, true, false)
            if (remote) {
                checkFold(null, 800, 1000, whole, whole)
                checkFold(horizontal, 800, 1000, IntRect(0, 496, 800, 1000), whole)
                fun setIme(bottom: Int) {
                    val ime = WindowInsetsCompat.Type.ime()
                    val insets = WindowInsetsCompat.Builder()
                        .setInsets(ime, Insets.of(0, 0, 0, bottom))
                        .setVisible(ime, bottom > 0)
                        .build()
                    ViewCompat.dispatchApplyWindowInsets(compose.getChildAt(0), insets)
                }
                setIme(240)
                checkFold(horizontal, 800, 1000, IntRect(0, 0, 800, 481), whole)
                setIme(0)
                // 200px under the hinge is more than the 72dp bar and less than the touchpad stack.
                checkFold(horizontal, 800, 696, IntRect(0, 0, 800, 481), whole)
                val smallerUpper = WindowHinge(local(IntRect(0, 250, 800, 265)), false, true, true, true)
                checkFold(smallerUpper, 800, 563, IntRect(0, 265, 800, 563), whole)
            } else if (home) {
                checkFold(null, 800, 1000, IntRect(0, 0, 800, 928), IntRect(0, 928, 800, 1000))
                checkFold(horizontal, 800, 1000, IntRect(0, 0, 800, 481), IntRect(0, 928, 800, 1000))
                checkFold(horizontal, 800, 520, IntRect(0, 0, 800, 409), IntRect(0, 409, 800, 481))
                checkFold(vertical, 800, 1000, IntRect(390, 0, 800, 1000), IntRect(0, 928, 390, 1000))
            } else {
                checkFold(horizontal.copy(halfOpen = false), 800, 1000, whole, whole)
                checkFold(horizontal, 800, 1000, IntRect(0, 0, 800, 481), IntRect(0, 496, 800, 1000))
                checkFold(vertical, 800, 1000, IntRect(390, 0, 800, 1000), IntRect(0, 0, 390, 1000))
                val cover = IntRect(0, 0, 360, 780)
                checkFold(null, 360, 780, cover, cover)
            }
            compose.disposeComposition()
        }
    }

    @Test
    fun clippedBandLeavesOnlyClearSpaceForPresentedControls() {
        val tabletop = WindowHinge(IntRect(0, 481, 800, 496), false, true, true, true)
        val below = IntRect(0, 8, 800, 508)
        assertEquals(FoldPanes(below, below), tabletop.panes(IntOffset(0, 488), 800, 508))
        val book = WindowHinge(IntRect(390, 0, 410, 1000), true, true, true, true)
        val left = IntRect(0, 0, 390, 1000)
        assertEquals(FoldPanes(left, left), book.panes(IntOffset.Zero, 400, 1000))

        val controls = IntRect(0, 496, 800, 1000)
        val anchor = IntRect(744, 514, 792, 562)
        val popup = IntSize(290, controls.height)
        assertEquals(IntOffset(510, 496), foldedMenuPosition(controls, anchor, popup, rtl = false))
        assertEquals(204, paneImeOverlap(920, 424, 1000, 284))
        assertEquals(0, paneImeOverlap(480, 420, 1000, 480))

        val hinge = mutableStateOf<WindowHinge?>(tabletop)
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            var titleTop = 0
            var actionBottom = 0
            val compose = ComposeView(activity).apply {
                setContent {
                    CompositionLocalProvider(LocalWindowHinge provides hinge) {
                        FoldAlertDialog(onDismissRequest = {}, containerColor = Color.White,
                            title = { Text("Pair", Modifier.onGloballyPositioned { titleTop = it.positionOnScreen().y.roundToInt() }) },
                            text = { Spacer(Modifier.height(1500.dp)) },
                            confirmButton = { Text("Confirm", Modifier.onGloballyPositioned {
                                actionBottom = it.positionOnScreen().y.roundToInt() + it.size.height
                            }) })
                    }
                }
            }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            val main = shadowOf(Looper.getMainLooper())
            main.idle()
            val dialog = ShadowDialog.getLatestDialog()
            val dialogDecor = checkNotNull(dialog.window).decorView
            repeat(3) {
                main.idleFor(Duration.ofMillis(40))
                dialogDecor.forceLayout()
                dialogDecor.measure(View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY))
                dialogDecor.layout(0, 0, 800, 1000)
            }
            val screen = IntArray(2).also(activity.window.decorView::getLocationOnScreen)
            val window = IntArray(2).also(activity.window.decorView::getLocationInWindow)
            val hingeBottomOnScreen = tabletop.bounds.bottom + screen[1] - window[1]
            assertTrue("dialog title was at $titleTop above the safe pane ($hingeBottomOnScreen)", titleTop >= hingeBottomOnScreen)
            assertTrue("dialog confirm was at $actionBottom outside the safe pane", actionBottom in (titleTop + 1)..1000)
            compose.disposeComposition()
        }
    }

    @Test
    fun ignoresFeatureOutsideTheViewOrWithoutSeparation() {
        val band = WindowHinge(IntRect(0, 500, 800, 500), false, true, true, false)
        assertNull(band.panes(IntOffset(0, 501), 800, 500))
        assertNull(band.copy(separating = false).panes(IntOffset.Zero, 800, 1000))
    }
}
