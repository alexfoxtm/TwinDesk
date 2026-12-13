// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.platform.WindowRecomposerFactory
import androidx.compose.ui.platform.WindowRecomposerPolicy
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import java.time.Duration
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w360dp-h800dp-mdpi")
class DockShieldTest {
    @OptIn(InternalComposeUiApi::class)
    @Test fun backDuringEntranceKeepsBothGuardsUntilTheTilesLeave() {
        val frames = BroadcastFrameClock()
        val main = shadowOf(Looper.getMainLooper())
        val factory = WindowRecomposerFactory { it.createLifecycleAwareWindowRecomposer(Dispatchers.Main.immediate + frames) }
        WindowRecomposerPolicy.withFactory(factory) {
            Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
                val activity = controller.get()
                val info = ReflectionHelpers.getField<Any>(activity.window.decorView, "mAttachInfo")
                ReflectionHelpers.setField(info, "mWindowVisibility", View.VISIBLE)
                val dock = mutableStateOf(DockModel.Visibility())
                val shield = DockShield()
                val items = listOf(DockModel.Item.Desktop("a", "s1", 1, true, false))
                val view = ComposeView(activity)
                var presses = 0
                view.setContent {
                    Box(Modifier.fillMaxSize()) {
                        Box(Modifier.fillMaxSize().clickable { presses++ })
                        MacDock(dock, items, shield, note = "", reduceMotion = false, onDisplay = {}, onDesktop = { _, _ -> })
                    }
                }
                activity.setContentView(view)
                controller.visible()
                controller.windowFocusChanged(true)
                val root = view.getChildAt(0) as ViewRootForTest
                fun frame() {
                    Snapshot.sendApplyNotifications()
                    main.idleFor(Duration.ofMillis(16))
                    frames.sendFrame(SystemClock.uptimeMillis() * 1_000_000L)
                    main.idle()
                    view.measure(View.MeasureSpec.makeMeasureSpec(360, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY))
                    view.layout(0, 0, 360, 800)
                    root.measureAndLayoutForTest()
                }
                fun tiles(node: SemanticsNode): Boolean =
                    node.config.contains(SemanticsProperties.Selected) || node.children.any(::tiles)
                fun pressPicture() {
                    val now = SystemClock.uptimeMillis()
                    for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                        val event = MotionEvent.obtain(now, now, action, 90f, 165f, 0)
                        view.dispatchTouchEvent(event)
                        event.recycle()
                    }
                    main.idle()
                }
                repeat(6) { frame() }
                dock.value = dock.value.open(SystemClock.uptimeMillis())
                repeat(5) { frame() }
                assertTrue(tiles(root.semanticsOwner.rootSemanticsNode) && shield.active)
                activity.onBackPressedDispatcher.onBackPressed()
                assertFalse(dock.value.shown)
                var exiting = false
                for (step in 1..40) {
                    frame()
                    if (!tiles(root.semanticsOwner.rootSemanticsNode)) break
                    exiting = true
                    assertTrue("split picture exposed during reversal", shield.active)
                    pressPicture()
                    assertEquals("local picture exposed during reversal", 0, presses)
                }
                assertTrue("interrupted animation must retain tiles during exit", exiting)
                assertFalse(tiles(root.semanticsOwner.rootSemanticsNode) || shield.active)
                pressPicture()
                assertEquals("first press after removal", 1, presses)
            }
        }
    }
}
