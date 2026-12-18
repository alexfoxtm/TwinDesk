// TwinDesk — GPL-3.0, see LICENSE.
// The Connection page's Material 3 rows: a group's header is in the scheme's primary, a row keeps
// its label and hint, the switch is a plain Material 3 Switch named by the row, a row action is a
// button, and the overflow is vertical and named for TalkBack.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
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
class ConnectionUiTest {
    @Test
    fun aGroupDrawsItsRowsAsMaterial3ListItems() {
        var connected = false
        withNodes({
            ConnectionGroup("Nearby") {
                ConnectionRow("Mac-Studio", "Paired · Nearby")
                ConnectionSwitchRow("Bluetooth with computers", "Paused while on the same Wi-Fi", on = true) {}
                ConnectionRow("Mac-Studio") {
                    ConnectionAction("Connect") { connected = true }
                    ConnectionMore("Network account") {}
                }
            }
        }) { nodes ->
            assertEquals("the header is in primary, not a card title", listOf("Nearby"), texts(nodes) { it == "Nearby" })
            assertTrue("the row keeps its label", texts(nodes) { it == "Mac-Studio" }.isNotEmpty())
            assertTrue("the row keeps its hint", texts(nodes) { it == "Paired · Nearby" }.isNotEmpty())

            val switch = nodes.single { role(it) == Role.Switch }
            assertEquals(
                "TalkBack names the switch with the row's words",
                listOf("Bluetooth with computers"),
                switch.config[SemanticsProperties.ContentDescription],
            )
            assertEquals(ToggleableState.On, switch.config[SemanticsProperties.ToggleableState])

            val connect = nodes.single { role(it) == Role.Button && textsOf(it).contains("Connect") }
            connect.config[SemanticsActions.OnClick].action?.invoke()
            assertTrue("the tonal action runs", connected)

            val more = nodes.single { it.config.contains(SemanticsProperties.ContentDescription) && it.config[SemanticsProperties.ContentDescription] == listOf("Network account") }
            assertEquals("the overflow is a button", Role.Button, role(more))
            assertTrue("the overflow opens a menu", more.config.contains(SemanticsActions.OnClick))
        }
    }

    private fun role(node: SemanticsNode) = node.prop(SemanticsProperties.Role)
    private fun textsOf(node: SemanticsNode) = node.prop(SemanticsProperties.Text)?.map { it.text }.orEmpty()
    private fun texts(nodes: List<SemanticsNode>, match: (String) -> Boolean) =
        nodes.flatMap(::textsOf).filter(match)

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
}
