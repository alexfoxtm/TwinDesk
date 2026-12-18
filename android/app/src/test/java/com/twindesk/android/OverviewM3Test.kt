// TwinDesk — GPL-3.0, see LICENSE.
// Issue #230: the Overview's volume is the Material 3 slider with a 48 dp target, the computer's
// actions are Material 3 buttons, and the connection status is written once, not three times.
// The regressions guarded here are the custom slider and chips coming back, a control under the
// 48 dp Android asks for, and the top bar's status being repeated by the sidebar and the hero.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
class OverviewM3Test {
    // The handle used to be a thin bar on a custom slider: the Material slider's whole target,
    // handle included, is what must stay at least 48 dp.
    @Test
    fun theVolumeSliderIsMaterialWithAFortyEightDpTarget() {
        withNodes({ Theme { VolumeControl(0.25f) {} } }) { nodes ->
            val slider = nodes.firstOrNull { it.config.contains(SemanticsActions.SetProgress) }
            assertNotNull("no slider is drawn", slider)
            slider!!
            val target = slider.touchBoundsInRoot
            assertTrue("the slider's target is ${target.width}x${target.height}dp", target.width >= 48f && target.height >= 48f)
            val range = slider.config[SemanticsProperties.ProgressBarRangeInfo]
            assertEquals(0.25f, range.current, 0.001f)
            assertEquals(0f, range.range.start, 0.001f)
            assertEquals(1f, range.range.endInclusive, 0.001f)
            assertTrue("the value is beside it: ${nodes.flatMap(::texts)}", nodes.flatMap(::texts).contains("25%"))
        }
    }

    @Test
    fun theComputerActionsAreMaterialButtonsWithFortyEightDpTargets() {
        withNodes({
            Theme {
                ComputerActions(ring = true, lock = true, sleep = true, ringing = false, onRing = {}, onLock = {}, onSleep = {})
            }
        }) { nodes ->
            val buttons = nodes.filter {
                it.config.contains(SemanticsProperties.Role) && it.config[SemanticsProperties.Role] == Role.Button &&
                    it.config.contains(SemanticsActions.OnClick)
            }
            assertEquals(listOf("Ring", "Lock", "Sleep"), buttons.map { texts(it).single() })
            for (button in buttons) {
                val target = button.touchBoundsInRoot
                assertTrue("${texts(button)} is ${target.width}x${target.height}dp", target.width >= 48f && target.height >= 48f)
            }
        }
    }

    // The sidebar's card for the connected computer is the way to it, not a second status: its
    // dot is the state, and the top bar writes the status.
    @Test
    fun theSidebarDeviceCardLeavesTheStatusToTheTopBar() {
        val device = ShellDevice(
            "mac-a", "Mac-Studio", phone = false, connected = true, waiting = false,
            sub = DeviceSub.ConnectedVia, via = "Wi-Fi", rttMs = 9, act = DeviceAct.Overview,
        )
        withNodes({ Theme { AuroraDeviceCard(device) {} } }) { nodes ->
            assertEquals(listOf("Mac-Studio"), nodes.flatMap(::texts))
        }
    }

    // The same connection was written three times: the top bar's chip, the sidebar's device card
    // and the Overview hero. The top bar is the one place.
    @Test
    fun theConnectionStatusIsWrittenOnce() {
        val core = core()
        try {
            core.link.write("host", Host("mac-a", "Mac-Studio", "mac", "192.0.2.1", 47800, "pin", "token", 0))
            core.link.write("state", "connected")
            core.link.write("rttMs", 9L)
            withNodes({
                Theme {
                    Column {
                        AuroraTopBar(title = "Overview", peer = linkStatus(core), live = true, waiting = false)
                        AuroraDeviceColumn(core, 0) {}
                        SessionSummary(core, 0, showScreen = true)
                    }
                }
            }) { nodes ->
                val statuses = nodes.flatMap(::texts).filter { it.contains("Wi-Fi") }
                assertEquals("status lines: $statuses", 1, statuses.size)
            }
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.link.read("exec") as java.util.concurrent.ExecutorService).shutdownNow()
        }
    }

    // The card could keep the custom slider and chips and still pass the tests above if its
    // wiring slipped, so the page's source is checked for what it calls.
    @Test
    fun theOverviewUsesTheMaterial3Parts() {
        val main = File(appDir(), "src/main/java/com/twindesk/android/MainActivity.kt").readText()
        val card = section(main, "internal fun ComputerCard(", "\n@Composable\ninternal fun ComputerActions(")
        assertTrue("ComputerCard has no VolumeControl", card.contains("VolumeControl("))
        assertTrue("ComputerCard has no ComputerActions", card.contains("ComputerActions("))
        assertFalse("the custom slider is back", card.contains("MacSlider("))
        assertFalse("the custom chips are back", card.contains("ChipButton("))
        val tiles = File(appDir(), "src/main/java/com/twindesk/android/Tiles.kt").readText()
        assertTrue("the shortcut icons are not on Material 3 containers", tiles.contains("scheme.secondaryContainer"))
        assertFalse("the iOS gradient is back", tiles.contains("Brush.verticalGradient"))
    }

    private fun texts(node: SemanticsNode): List<String> =
        if (node.config.contains(SemanticsProperties.Text)) node.config[SemanticsProperties.Text].map { it.text } else emptyList()

    private fun section(src: String, start: String, end: String): String {
        val from = src.indexOf(start)
        assertTrue("$start is missing", from >= 0)
        val to = src.indexOf(end, from)
        assertTrue("$end is missing after $start", to > from)
        return src.substring(from, to)
    }

    private fun withNodes(content: @Composable () -> Unit, check: (List<SemanticsNode>) -> Unit) {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val compose = ComposeView(activity).apply { setContent { content() } }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            shadowOf(Looper.getMainLooper()).idle()
            compose.measure(
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
            )
            compose.layout(0, 0, 800, 1000)
            shadowOf(Looper.getMainLooper()).idle()

            val root = (compose.getChildAt(0) as ViewRootForTest).semanticsOwner.rootSemanticsNode
            val nodes = mutableListOf<SemanticsNode>()
            fun collect(node: SemanticsNode) {
                nodes += node
                node.children.forEach(::collect)
            }
            collect(root)
            check(nodes)
        }
    }

    private fun appDir(): File {
        var dir: File? = File(System.getProperty("user.dir") ?: "")
        repeat(8) {
            val current = dir ?: return@repeat
            if (File(current, "proguard-rules.pro").isFile && File(current, "build.gradle.kts").isFile) return current
            dir = current.parentFile
        }
        error("app module not found from ${System.getProperty("user.dir") ?: ""}")
    }
}
