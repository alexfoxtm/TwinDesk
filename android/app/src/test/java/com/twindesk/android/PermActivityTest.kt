// TwinDesk — GPL-3.0, see LICENSE.
// PermActivity explains a permission before Android prompts for it: no request until Allow,
// Not now requests nothing, and the computer that asked is named.
package com.twindesk.android

import android.content.Intent
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PermActivityTest {
    private val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }

    @Test
    fun theComputerAsksAndNothingIsRequestedBeforeAllow() {
        withLaunched("calls", "Mac-Studio") { activity ->
            assertNull("Android is not prompted before the explanation", shadowOf(activity).lastRequestedPermission)
            val nodes = semantics(activity)
            val all = nodes.flatMap(::textsOf)
            assertTrue("the asking computer is named: $all", all.contains("Mac-Studio asked for this."))
            assertTrue("the purpose is said: $all", all.contains(permissionPurpose("calls")))

            click(nodes, "Allow")
            assertEquals("Allow is the path to Android's prompt", 1, shadowOf(activity).lastRequestedPermission?.requestCode)
        }
    }

    @Test
    fun notNowRequestsNothingAndCloses() {
        withLaunched("calls", "Mac-Studio") { activity ->
            click(semantics(activity), "Not now")
            assertNull("Not now never prompts", shadowOf(activity).lastRequestedPermission)
            assertTrue("the screen closes", activity.isFinishing)
        }
    }

    private fun withLaunched(what: String, asker: String, check: (PermActivity) -> Unit) {
        val app = RuntimeEnvironment.getApplication()
        val core = core(app)
        instance.set(null, core)
        try {
            val intent = Intent(app, PermActivity::class.java).putExtra("what", what).putExtra("asker", asker)
            val controller = Robolectric.buildActivity(PermActivity::class.java, intent).setup()
            shadowOf(Looper.getMainLooper()).idle()
            check(controller.get())
            controller.pause().stop().destroy()
        } finally {
            instance.set(null, null)
            core.timers.shutdownNow()
            core.bg.shutdownNow()
        }
    }

    private fun textsOf(node: SemanticsNode) = node.prop(SemanticsProperties.Text)?.map { it.text }.orEmpty()

    private fun click(nodes: List<SemanticsNode>, label: String) {
        nodes.single { textsOf(it).contains(label) }.config[SemanticsActions.OnClick].action?.invoke()
    }

    private fun semantics(activity: ComponentActivity): List<SemanticsNode> {
        shadowOf(Looper.getMainLooper()).idle()
        val compose = find(activity.findViewById<ViewGroup>(android.R.id.content)) ?: error("no ComposeView")
        val root = (compose.getChildAt(0) as ViewRootForTest).semanticsOwner.rootSemanticsNode
        val nodes = mutableListOf<SemanticsNode>()
        fun collect(node: SemanticsNode) {
            nodes += node
            node.children.forEach(::collect)
        }
        collect(root)
        return nodes
    }

    private fun find(view: View): ComposeView? {
        if (view is ComposeView) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) find(view.getChildAt(i))?.let { return it }
        return null
    }
}
