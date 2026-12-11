// TwinDesk — GPL-3.0, see LICENSE.
// A SwitchRow with rowToggle is one TalkBack node: the row carries the label, the hint, the checked
// state, the switch role and the toggle action, and the drawn Switch contributes none of its own.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.state.ToggleableState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
class SwitchRowSemanticsTest {
    @Test
    fun rowToggleIsOneNamedSwitchNodeThatToggles() {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val on = mutableStateOf(false)
            var changed: Boolean? = null
            val compose = ComposeView(activity).apply {
                setContent {
                    SwitchRow(
                        "Fill, Fit and Actual size",
                        "One tap away when the bar has room.",
                        on = on.value,
                        rowToggle = true,
                    ) {
                        changed = it
                        on.value = it
                    }
                }
            }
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

            val switches = nodes.filter { node ->
                node.config.contains(SemanticsProperties.Role) && node.config[SemanticsProperties.Role] == Role.Switch
            }
            assertEquals("one switch node for the row", 1, switches.size)
            val node = switches.single()
            assertEquals(ToggleableState.Off, node.config[SemanticsProperties.ToggleableState])
            assertTrue("the row carries the toggle action", node.config.contains(SemanticsActions.OnClick))
            assertTrue("the switch node carries the row's text: ${node.config}", node.config.contains(SemanticsProperties.Text))
            val texts = node.config[SemanticsProperties.Text].map { it.text }
            assertTrue("the label names the switch: $texts", texts.contains("Fill, Fit and Actual size"))
            assertTrue("the hint is on the same node: $texts", texts.contains("One tap away when the bar has room."))

            node.config[SemanticsActions.OnClick].action?.invoke()
            assertEquals(true, changed)
        }
    }
}
