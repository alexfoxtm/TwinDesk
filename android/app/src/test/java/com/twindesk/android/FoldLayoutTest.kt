// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Looper
import android.view.Gravity
import android.view.InputDevice
import android.view.MotionEvent
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.EditText
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.layout.positionOnScreen
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.WindowRecomposerFactory
import androidx.compose.ui.platform.WindowRecomposerPolicy
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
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
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
class FoldLayoutTest {
    @Test
    fun viewerAndEditorStayMountedAndHomeNavigationMovesAcrossPanes() {
        checkPaneLayout(home = false)
        checkPaneLayout(home = true)
        checkPaneLayout(remote = true)
    }

    @Test
    fun peerPictureMeasuresTheSurfaceToTheFrameItIsGiven() {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val frame = PeerPictureFrame(controller.get())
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

    private fun checkPaneLayout(home: Boolean = false, remote: Boolean = false) {
        val hinge = mutableStateOf<WindowHinge?>(null)
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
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
    fun halfFoldKeepsThePageAboveTheCreaseAndTheControlsBelowIt() {
        // Galaxy Z Fold 8: cover 1248×1972 at 428 ppi, inner 1848×2448 at 404 ppi.
        val cover = foldChrome(467, 737, null)
        assertTrue(cover.compact && cover.tabBar && !cover.sidebar && !cover.searchDock)
        val coverLand = foldChrome(737, 467, null)
        assertTrue(coverLand.compact && coverLand.tabBar && !coverLand.sidebar && !coverLand.searchDock)
        val flatCrease = WindowHinge(IntRect(358, 0, 374, 970), false, false, false, false)
        assertNull(flatCrease.panes(IntOffset.Zero, 732, 970))
        val inner = foldChrome(732, 970, flatCrease)
        assertTrue(inner.sidebar && inner.searchDock && !inner.compact && !inner.tabBar)
        assertTrue(foldChrome(970, 732, flatCrease).sidebar)

        val tabletop = WindowHinge(IntRect(0, 481, 800, 496), false, true, true, true)
        val panes = checkNotNull(tabletop.panes(IntOffset.Zero, 800, 1000))
        assertEquals(IntRect(0, 0, 800, 481), panes.content)
        assertEquals(IntRect(0, 496, 800, 1000), panes.controls)
        assertTrue(panes.content.bottom <= tabletop.bounds.top)
        assertTrue(panes.controls.top >= tabletop.bounds.bottom)
        assertTrue(panes.content.intersect(tabletop.bounds).isEmpty)
        assertTrue(panes.controls.intersect(tabletop.bounds).isEmpty)
        val chrome = foldChrome(732, 970, tabletop)
        assertTrue(chrome.tabBar && !chrome.sidebar && chrome.searchDock && !chrome.compact)
        val book = foldChrome(732, 970, flatCrease.copy(halfOpen = true, vertical = true, separating = true, occluding = true))
        assertTrue(book.sidebar && !book.tabBar && !book.compact)

        val straddling = IntRect(0, 450, 800, 540)
        val moved = checkNotNull(clearOfCrease(straddling, tabletop.bounds, minTouchPx = 48))
        assertTrue(moved.intersect(tabletop.bounds).isEmpty)
        assertEquals(straddling.width, moved.width)
        assertEquals(straddling.height, moved.height)
        assertTrue(moved.height >= 48 && moved.width >= 48)
        assertTrue(moved.top >= tabletop.bounds.bottom)

        val bar = IntRect(0, 900, 732, 970)
        val clear = checkNotNull(clearOfCrease(bar, flatCrease.bounds, minTouchPx = 48))
        assertTrue(clear.intersect(flatCrease.bounds).isEmpty)
        assertTrue(clear.width >= 48 && clear.height >= 48)
        assertEquals(bar.height, clear.height)
        val missed = IntRect(0, 900, 300, 970)
        assertEquals(missed, clearOfCrease(missed, flatCrease.bounds, minTouchPx = 48))

        assertEquals(48.dp, foldTouchTarget(40.dp))
        assertEquals(48.dp, foldTouchTarget(48.dp))
        assertEquals(52.dp, foldTouchTarget(52.dp))
    }

    @Test
    fun creaseSafeMovesAFullWidthControlOffTheFlatInnerCrease() {
        val hinge = mutableStateOf<WindowHinge?>(null)
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            var control: IntRect? = null
            val compose = ComposeView(activity).apply {
                setContent {
                    CompositionLocalProvider(LocalWindowHinge provides hinge) {
                        // The parent is loose, so height(48.dp) is a real bar and not the window.
                        Box(Modifier.fillMaxSize()) {
                            CreaseSafe(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(48.dp)) {
                                Box(Modifier.fillMaxSize().onGloballyPositioned {
                                    val p = it.positionInWindow()
                                    val x = p.x.roundToInt()
                                    val y = p.y.roundToInt()
                                    control = IntRect(x, y, x + it.size.width, y + it.size.height)
                                })
                            }
                        }
                    }
                }
            }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            val decor = activity.window.decorView
            val main = shadowOf(Looper.getMainLooper())
            fun pump() {
                main.idleFor(Duration.ofMillis(40))
                compose.getChildAt(0).forceLayout()
                compose.forceLayout()
                decor.measure(View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY))
                decor.layout(0, 0, 800, 1000)
                compose.measure(View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY))
                compose.layout(compose.left, compose.top, compose.left + 800, compose.top + 1000)
            }
            repeat(3) { pump() }
            val placed = checkNotNull(control)
            assertEquals(48, placed.height)
            val mid = placed.left + placed.width / 2
            hinge.value = WindowHinge(IntRect(mid - 8, 0, mid + 8, 4000), true, false, false, false)
            Snapshot.sendApplyNotifications()
            repeat(3) { pump() }
            val clear = checkNotNull(control)
            val crease = checkNotNull(hinge.value).bounds
            assertTrue("control $clear still meets the crease $crease", clear.intersect(crease).isEmpty)
            assertTrue(clear.width >= 48 && clear.height >= 48)
            compose.disposeComposition()
        }
    }

    @Test
    fun ignoresFeatureOutsideTheViewOrWithoutSeparation() {
        val band = WindowHinge(IntRect(0, 500, 800, 500), false, true, true, false)
        assertNull(band.panes(IntOffset(0, 501), 800, 500))
        assertNull(band.copy(separating = false).panes(IntOffset.Zero, 800, 1000))
    }

    @Test
    fun zeroWidthFoldLineMovesTheSearchDockOffTheCrease() {
        // A flat vertical line is not a split. It is still a crease the search dock must miss.
        val line = IntRect(366, 0, 366, 970)
        val hinge = WindowHinge(line, true, false, false, false)
        assertNull(hinge.panes(IntOffset.Zero, 732, 970))
        assertEquals(line, checkNotNull(hinge.bandLocal(IntOffset.Zero, 732, 970)))
        val dock = IntRect(0, 900, 732, 970)
        val moved = checkNotNull(clearOfCrease(dock, line, minTouchPx = 48))
        assertTrue("search dock $moved still crosses x=366", moved.right <= 366 || moved.left >= 366)
        assertTrue(moved.width >= 48 && moved.height >= 48)
        assertEquals(dock.height, moved.height)
        val beside = IntRect(0, 900, 300, 970)
        assertEquals(beside, clearOfCrease(beside, line, minTouchPx = 48))
        assertNull(WindowHinge(IntRect(800, 0, 800, 970), true, false, false, false).bandLocal(IntOffset.Zero, 732, 970))
        val horizontal = checkNotNull(WindowHinge(IntRect(0, 485, 732, 485), false, false, false, false).bandLocal(IntOffset.Zero, 732, 970))
        val lifted = checkNotNull(clearOfCrease(IntRect(0, 450, 732, 540), horizontal, minTouchPx = 48))
        assertTrue("control $lifted still crosses y=485", lifted.bottom <= 485 || lifted.top >= 485)
        assertTrue(lifted.width >= 48 && lifted.height >= 48)

        var control: IntRect? = null
        useInnerScreen({ state ->
            CompositionLocalProvider(LocalWindowHinge provides state) {
                Box(Modifier.fillMaxSize()) {
                    CreaseSafe(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(48.dp)) {
                        Box(Modifier.fillMaxSize().onGloballyPositioned {
                            val p = it.positionInWindow()
                            val x = p.x.roundToInt()
                            val y = p.y.roundToInt()
                            control = IntRect(x, y, x + it.size.width, y + it.size.height)
                        })
                    }
                }
            }
        }) { screen ->
            val before = checkNotNull(control)
            assertEquals(732, before.width)
            val lineX = before.left + 366
            screen.hinge.value = WindowHinge(IntRect(lineX, 0, lineX, 8000), true, false, false, false)
            Snapshot.sendApplyNotifications()
            screen.pump()
            val clear = checkNotNull(control)
            assertTrue("search dock $clear still crosses x=$lineX", clear.right <= lineX || clear.left >= lineX)
            assertTrue(clear.width >= 48 && clear.height >= 48)
        }
    }

    @Test
    fun viewerHandleMissesCenteredCrease() {
        val core = connectedMac()
        var host: WebHost? = null
        var rail: MirrorRail? = null
        val bar = mutableStateOf(true)
        val dock = mutableStateOf(DockModel.Visibility())
        try {
            useInnerScreen(
                setup = { activity ->
                    host = WebHost(activity, "viewer.html", core)
                    rail = MirrorRail(activity).headless()
                },
                content = { state ->
                    CompositionLocalProvider(LocalWindowHinge provides state) {
                        Box(Modifier.fillMaxSize()) {
                            ViewerChrome(
                                core, checkNotNull(host), checkNotNull(rail), true, bar, false, dock,
                                {}, {}, {}, { emptyList() }, emptyList(),
                            )
                        }
                    }
                },
            ) { screen ->
                assertProductionHandle(screen) { describedGrip(it, tr("Hide viewer controls")) }
            }
        } finally {
            host?.destroy()
            shadowOf(Looper.getMainLooper()).idle()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test
    fun loginHandleMissesCenteredCrease() {
        val core = connectedMac()
        var host: WebHost? = null
        var rail: MirrorRail? = null
        var page: LockPage? = null
        try {
            useInnerScreen(
                setup = { activity ->
                    host = WebHost(activity, "viewer.html", core)
                    rail = MirrorRail(activity).headless()
                    page = LockPage(activity, core) {}
                },
                content = { state ->
                    CompositionLocalProvider(LocalWindowHinge provides state) {
                        ViewerWithLogin(
                            core, checkNotNull(host), checkNotNull(rail), true, checkNotNull(page), true, {}, {}, {},
                        )
                    }
                },
            ) { screen ->
                assertProductionHandle(screen, ::topGrip)
            }
        } finally {
            host?.destroy()
            page?.destroy()
            shadowOf(Looper.getMainLooper()).idle()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test
    fun dockHandleMissesCenteredCrease() {
        val visibility = mutableStateOf(DockModel.Visibility())
        val items = listOf(DockModel.Item.Desktop("display", "space", 1, true, true))
        useInnerScreen({ state ->
            CompositionLocalProvider(LocalWindowHinge provides state) {
                Box(Modifier.fillMaxSize()) {
                    MacDock(visibility, items, "", true, {}, { _, _ -> })
                }
            }
        }) { screen ->
            assertProductionHandle(screen) { describedGrip(it, tr("Show Dock")) }
        }
    }

    @Test
    fun loginHandleTapHidesTheToolbar() {
        // Toolbar visible, keyboard hidden. A finger at the grip's horizontal center, 12 dp above
        // its bottom, has to reach the grip and hide the toolbar. That point is y=40 dp. A
        // test-only layer that takes the pointer in front of the grip has to leave the toolbar
        // shown, which proves the tap goes through the hit test and not the semantics tree.
        val core = connectedHost("mac")
        var host: WebHost? = null
        var rail: MirrorRail? = null
        var page: LockPage? = null
        val shield = mutableStateOf(true)
        val frames = BroadcastFrameClock()
        try {
            useInnerScreen(
                frames = frames,
                setup = { activity ->
                    reduceMotion(activity, true)
                    host = WebHost(activity, "viewer.html", core)
                    rail = MirrorRail(activity).headless()
                    page = LockPage(activity, core) {}
                },
                content = { state ->
                    CompositionLocalProvider(LocalWindowHinge provides state) {
                        Box(Modifier.fillMaxSize()) {
                            ViewerWithLogin(
                                core, checkNotNull(host), checkNotNull(rail), true, checkNotNull(page), true, {}, {}, {},
                            )
                            if (shield.value) Box(Modifier.fillMaxSize().pointerInput(Unit) {
                                awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } }
                            })
                        }
                    }
                },
            ) { screen ->
                val frame = frameDriver(frames)
                val (x, y) = gripTapPoint(screen, frame)
                pointerTap(screen.decor, x, y)
                frame()
                assertTrue("the layer in front let the tap through to the grip", toolbarShown(screen.decor))
                shield.value = false
                frame()
                assertTrue(semanticsDump(screen.decor), toolbarShown(screen.decor))
                assertGripToggles(screen, frame, x, y)
            }
        } finally {
            reduceMotion(RuntimeEnvironment.getApplication(), false)
            host?.destroy()
            page?.destroy()
            shadowOf(Looper.getMainLooper()).idle()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test
    fun viewerHandleTapHidesTheToolbarOnAWindowsHost() {
        checkViewerHandleTap("windows")
        checkViewerHandleTap("linux")
    }

    // The same finger as the login test, on the Windows and Linux viewer. Their toolbar shows for
    // 4 s after each change, so only frames run between a tap and its assertion; the looper clock
    // moves by the initial pump and the hinge pump, 320 ms in all.
    private fun checkViewerHandleTap(os: String) {
        val core = connectedHost(os)
        var host: WebHost? = null
        var rail: MirrorRail? = null
        val bar = mutableStateOf(true)
        val dock = mutableStateOf(DockModel.Visibility())
        val frames = BroadcastFrameClock()
        try {
            useInnerScreen(
                frames = frames,
                setup = { activity ->
                    reduceMotion(activity, true)
                    host = WebHost(activity, "viewer.html", core)
                    rail = MirrorRail(activity).headless()
                },
                content = { state ->
                    CompositionLocalProvider(LocalWindowHinge provides state) {
                        Box(Modifier.fillMaxSize()) {
                            ViewerChrome(
                                core, checkNotNull(host), checkNotNull(rail), true, bar, false, dock,
                                {}, {}, {}, { emptyList() }, viewerRowEntries(false, {}, {}),
                            )
                        }
                    }
                },
            ) { screen ->
                val frame = frameDriver(frames)
                val (x, y) = gripTapPoint(screen, frame)
                assertGripToggles(screen, frame, x, y) { shown -> assertEquals("$os bar state", shown, bar.value) }
            }
        } finally {
            reduceMotion(RuntimeEnvironment.getApplication(), false)
            host?.destroy()
            shadowOf(Looper.getMainLooper()).idle()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // CreaseSafe remeasures on the hinge state, so layout alone moves the grip. Hiding the
    // toolbar is a recomposition, and the shared choreographer stops delivering those frames
    // after the earlier tests. This clock runs only this composition and leaves the looper clock.
    private fun frameDriver(frames: BroadcastFrameClock): () -> Unit {
        var frameTime = 0L
        return {
            repeat(4) {
                frameTime += 32_000_000L
                Snapshot.sendApplyNotifications()
                frames.sendFrame(frameTime)
                shadowOf(Looper.getMainLooper()).idle()
            }
        }
    }

    private fun reduceMotion(context: android.content.Context, on: Boolean) {
        android.provider.Settings.Global.putFloat(
            context.contentResolver,
            android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
            if (on) 0f else 1f,
        )
    }

    // Toolbar shown; a 16 px band centred on the grip moves it to one side. Returns the grip's
    // horizontal centre at 12 dp above its bottom, which is y=40 dp.
    private fun gripTapPoint(screen: InnerScreen, frame: () -> Unit): Pair<Float, Float> {
        frame()
        assertTrue(semanticsDump(screen.decor), toolbarShown(screen.decor))
        val opened = topGrip(screen.decor).boundsInWindow
        val mid = ((opened.left + opened.right) / 2f).roundToInt()
        screen.hinge.value = WindowHinge(IntRect(mid - 8, 0, mid + 8, 8000), true, false, false, false)
        frame()
        screen.pump()
        frame()
        assertTrue(semanticsDump(screen.decor), toolbarShown(screen.decor))
        val grip = topGrip(screen.decor).boundsInWindow
        val density = screen.decor.resources.displayMetrics.density
        val y = grip.bottom - 12f * density
        assertEquals(40f * density, y, 1f)
        return (grip.left + grip.right) / 2f to y
    }

    // One tap hides the toolbar and a second at the same point brings it back. Only the grip
    // toggles, so a toolbar button under the finger cannot pass this.
    private fun assertGripToggles(
        screen: InnerScreen,
        frame: () -> Unit,
        x: Float,
        y: Float,
        state: (Boolean) -> Unit = {},
    ) {
        pointerTap(screen.decor, x, y)
        frame()
        assertFalse("toolbar still has the tap at the handle ($x, $y): ${semanticsDump(screen.decor)}", toolbarShown(screen.decor))
        state(false)
        pointerTap(screen.decor, x, y)
        frame()
        assertTrue("a second tap at ($x, $y) did not bring the toolbar back: ${semanticsDump(screen.decor)}", toolbarShown(screen.decor))
        state(true)
    }

    @Test
    fun openDockDesktopStaysOffTheFlatInnerCrease() {
        val display = DesktopSelect.Display(
            id = "1",
            name = "Main",
            primary = true,
            currentIndex = -1,
            count = 3,
            truncated = false,
            desktops = (0 until 3).map { index ->
                DesktopSelect.Desk("${index + 1}", index, current = false, selectable = true)
            },
        )
        val items = DockModel.items(
            DesktopSelect.Catalog(1, "1", 1, 1, listOf(display)),
            pendingDisplayId = "",
            desktopControl = true,
            canSelectDisplay = { true },
        )
        assertEquals(3, items.count { it is DockModel.Item.Desktop && it.enabled })
        val visibility = mutableStateOf(DockModel.Visibility(shown = true, lastTouch = Long.MAX_VALUE / 4))
        useInnerScreen({ state ->
            CompositionLocalProvider(LocalWindowHinge provides state) {
                Box(Modifier.fillMaxSize()) {
                    MacDock(visibility, items, "", true, {}, { _, _ -> })
                }
            }
        }) { screen ->
            val centered = desktopTile(screen.decor, 2).boundsInWindow
            assertTrue(
                "desktop 2 started off the crease, so this does not see a straddle: $centered",
                centered.left < 366f && centered.right > 374f,
            )
            screen.hinge.value = WindowHinge(IntRect(366, 0, 366, 8000), true, false, false, false)
            Snapshot.sendApplyNotifications()
            screen.pump()
            assertBesideCrease(desktopTile(screen.decor, 2).boundsInWindow, 366f, 366f, "line")
            screen.hinge.value = WindowHinge(IntRect(358, 0, 374, 8000), true, false, false, false)
            Snapshot.sendApplyNotifications()
            screen.pump()
            assertBesideCrease(desktopTile(screen.decor, 2).boundsInWindow, 358f, 374f, "band")
        }
    }

    private fun connectedMac(): Core = connectedHost("mac")

    private fun connectedHost(os: String): Core {
        val core = core()
        core.link.write("state", "connected")
        val name = if (os == "mac") "Fixture Mac" else "Fixture PC"
        core.link.write("host", Host("fixture-$os", name, os, "192.0.2.1", 47800, "pin", "token", 0))
        return core
    }

    private class InnerScreen(
        val decor: View,
        val compose: ComposeView,
        val hinge: MutableState<WindowHinge?>,
    ) {
        fun pump() {
            val main = shadowOf(Looper.getMainLooper())
            repeat(4) {
                Snapshot.sendApplyNotifications()
                main.idleFor(Duration.ofMillis(40))
                compose.getChildAt(0).forceLayout()
                compose.forceLayout()
                decor.measure(View.MeasureSpec.makeMeasureSpec(732, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(970, View.MeasureSpec.EXACTLY))
                decor.layout(0, 0, 732, 970)
                compose.measure(View.MeasureSpec.makeMeasureSpec(732, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(970, View.MeasureSpec.EXACTLY))
                compose.layout(compose.left, compose.top, compose.left + 732, compose.top + 970)
            }
        }
    }

    @OptIn(InternalComposeUiApi::class)
    private fun useInnerScreen(
        content: @Composable (MutableState<WindowHinge?>) -> Unit,
        setup: (ComponentActivity) -> Unit = {},
        frames: BroadcastFrameClock? = null,
        check: (InnerScreen) -> Unit,
    ) {
        val hinge = mutableStateOf<WindowHinge?>(null)
        val run = {
            Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
                val activity = controller.get()
                setup(activity)
                val compose = ComposeView(activity).apply { setContent { content(hinge) } }
                activity.setContentView(compose)
                controller.visible()
                compose.createComposition()
                val screen = InnerScreen(activity.window.decorView, compose, hinge)
                screen.pump()
                check(screen)
                compose.disposeComposition()
            }
        }
        if (frames == null) run()
        else {
            val factory = WindowRecomposerFactory { view ->
                view.createLifecycleAwareWindowRecomposer(Dispatchers.Main.immediate + frames)
            }
            WindowRecomposerPolicy.withFactory(factory, run)
        }
    }

    // A finger down and up through the decor view. The View hierarchy and Compose's own hit test
    // both run, so a layer that takes the pointer in front of the grip fails the test.
    private fun pointerTap(root: View, windowX: Float, windowY: Float) {
        val start = android.os.SystemClock.uptimeMillis()
        fun event(action: Int, at: Long): MotionEvent {
            val finger = arrayOf(MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_FINGER })
            val point = arrayOf(MotionEvent.PointerCoords().apply { x = windowX; y = windowY; pressure = 1f; size = 1f })
            return MotionEvent.obtain(start, at, action, 1, finger, point, 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0)
        }
        val down = event(MotionEvent.ACTION_DOWN, start)
        val up = event(MotionEvent.ACTION_UP, start + 50)
        try {
            assertTrue("nothing took the pointer at $windowX,$windowY\n${semanticsDump(root)}", root.dispatchTouchEvent(down))
            root.dispatchTouchEvent(up)
        } finally {
            down.recycle()
            up.recycle()
        }
    }

    private fun assertBesideCrease(bounds: Rect, left: Float, right: Float, label: String) {
        assertTrue(
            "desktop 2 $bounds still meets the $label crease $left..$right",
            bounds.right <= left || bounds.left >= right,
        )
    }

    private fun assertProductionHandle(screen: InnerScreen, select: (View) -> SemanticsNode) {
        val before = select(screen.decor)
        val mid = ((before.boundsInWindow.left + before.boundsInWindow.right) / 2f).roundToInt()
        assertTrue(
            "handle started clear of a centred band, so this does not see a straddle: ${before.boundsInWindow}",
            before.boundsInWindow.left < mid - 8 && before.boundsInWindow.right > mid + 8,
        )
        screen.hinge.value = WindowHinge(IntRect(mid - 8, 0, mid + 8, 8000), true, false, false, false)
        Snapshot.sendApplyNotifications()
        screen.pump()
        val after = select(screen.decor)
        val crease = checkNotNull(screen.hinge.value).bounds
        val placed = after.boundsInWindow
        assertTrue("grip is below 48dp: $placed", placed.width >= 48f && placed.height >= 48f)
        assertTrue("grip was stretched across the pane: $placed", placed.width <= 80f)
        assertTrue(
            "handle $placed still meets the crease $crease",
            placed.right <= crease.left || placed.left >= crease.right,
        )
    }

    @OptIn(InternalComposeUiApi::class)
    private fun describedGrip(root: View, label: String): SemanticsNode {
        val found = semanticsNodes(root).filter { node ->
            val bounds = node.boundsInWindow
            label in node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() &&
                node.config.getOrNull(SemanticsActions.OnClick) != null &&
                bounds.width in 48f..80f && bounds.height >= 48f
        }
        assertEquals(semanticsDump(root), 1, found.size)
        return found.single()
    }

    @OptIn(InternalComposeUiApi::class)
    private fun desktopTile(root: View, number: Int): SemanticsNode {
        val label = tr("Desktop {n}", "n" to number)
        val found = semanticsNodes(root).filter { node ->
            node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().any { it == label } &&
                node.config.getOrNull(SemanticsActions.OnClick) != null
        }
        assertEquals(semanticsDump(root), 1, found.size)
        return found.single()
    }

    @OptIn(InternalComposeUiApi::class)
    private fun toolbarShown(root: View): Boolean {
        val labels = setOf(tr("Stop"), tr("Back"), tr("Keyboard"), tr("Close"))
        return semanticsNodes(root).any { node ->
            node.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text in labels }
        }
    }

    @OptIn(InternalComposeUiApi::class)
    private fun topGrip(root: View): SemanticsNode {
        val found = semanticsNodes(root).filter { node ->
            val bounds = node.boundsInWindow
            node.config.getOrNull(SemanticsActions.OnClick) != null &&
                node.config.getOrNull(SemanticsProperties.Text).isNullOrEmpty() &&
                node.config.getOrNull(SemanticsProperties.ContentDescription).isNullOrEmpty() &&
                bounds.width in 68f..76f && bounds.height in 44f..64f
        }
        assertEquals(semanticsDump(root), 1, found.size)
        return found.single()
    }

    @OptIn(InternalComposeUiApi::class)
    private fun semanticsNodes(root: View): List<SemanticsNode> {
        fun walk(view: View): Sequence<ViewRootForTest> = sequence {
            if (view is ViewRootForTest) yield(view)
            if (view is ViewGroup) for (index in 0 until view.childCount) yieldAll(walk(view.getChildAt(index)))
        }
        fun tree(node: SemanticsNode): Sequence<SemanticsNode> =
            sequenceOf(node) + node.children.asSequence().flatMap(::tree)
        return walk(root).flatMap { tree(it.semanticsOwner.rootSemanticsNode) }.toList()
    }

    @OptIn(InternalComposeUiApi::class)
    private fun semanticsDump(root: View): String = semanticsNodes(root).joinToString("\n") { node ->
        val bounds = node.boundsInWindow
        val text = node.config.getOrNull(SemanticsProperties.Text)?.joinToString { it.text }.orEmpty()
        val described = node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()
        "$text $described ${bounds.left},${bounds.top} ${bounds.width}x${bounds.height}"
    }
}
