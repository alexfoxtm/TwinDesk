// TwinDesk — GPL-3.0, see LICENSE.
// The explanation before Android's permission prompt: it names the feature, says what it is for,
// says who asked, and its two answers run their callbacks. Nothing here can request a permission.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w400dp-h800dp-mdpi")
class PermissionRationaleTest {
    @Test
    fun theComputerAsksAndThePhoneSaysWhatForBeforeAndroid() {
        var allowed = false
        var notNow = false
        withNodes({
            PermissionRationale("calls", "Mac-Studio", onAllow = { allowed = true }, onNotNow = { notNow = true })
        }) { nodes, _ ->
            val all = nodes.flatMap(::textsOf)
            assertTrue("the feature is named: $all", all.contains("Allow Calls?"))
            assertTrue("the purpose is said: $all", all.contains(permissionPurpose("calls")))
            assertTrue("the asking device is named: $all", all.contains("Mac-Studio asked for this."))

            nodes.single { textsOf(it).contains("Allow") }.config[SemanticsActions.OnClick].action?.invoke()
            assertTrue("Allow runs its callback", allowed)
            nodes.single { textsOf(it).contains("Not now") }.config[SemanticsActions.OnClick].action?.invoke()
            assertTrue("Not now runs its callback", notNow)
        }
    }

    // Back is the same answer as Not now, so an activity's Not now cleanup runs for Back too.
    @Test
    fun backAnswersNotNow() {
        var allowed = false
        var notNow = false
        withNodes({
            PermissionRationale("voice", "", onAllow = { allowed = true }, onNotNow = { notNow = true })
        }) { _, activity ->
            activity.onBackPressedDispatcher.onBackPressed()
            assertTrue("Back runs Not now's callback", notNow)
            assertFalse("Back never allows", allowed)
        }
    }

    @Test
    fun aLocalAskSaysThePersonTurnedItOn() {
        assertEquals("You turned this on in TwinDesk.", permissionWho(""))
        assertEquals("Mac-Studio asked for this.", permissionWho("Mac-Studio"))
    }

    @Test
    fun everyFeatureThatCanBeAskedForHasAPurpose() {
        for (what in listOf("calls", "messages", "media", "bt")) {
            assertNotEquals("$what has no explanation", "", permissionPurpose(what))
        }
        assertEquals("an unknown ask explains nothing rather than guessing", "", permissionPurpose("unknown"))
    }

    private fun textsOf(node: SemanticsNode) = node.prop(SemanticsProperties.Text)?.map { it.text }.orEmpty()

    private fun withNodes(content: @Composable () -> Unit, check: (List<SemanticsNode>, ComponentActivity) -> Unit) {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val compose = ComposeView(activity).apply { setContent { content() } }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            shadowOf(Looper.getMainLooper()).idle()
            compose.measure(
                View.MeasureSpec.makeMeasureSpec(400, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
            )
            compose.layout(0, 0, 400, 800)
            shadowOf(Looper.getMainLooper()).idle()

            val root = (compose.getChildAt(0) as ViewRootForTest).semanticsOwner.rootSemanticsNode
            val nodes = mutableListOf<SemanticsNode>()
            fun collect(node: SemanticsNode) {
                nodes += node
                node.children.forEach(::collect)
            }
            collect(root)
            check(nodes, activity)
        }
    }
}
