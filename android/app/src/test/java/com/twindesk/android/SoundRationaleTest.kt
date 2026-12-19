// TwinDesk — GPL-3.0, see LICENSE.
// The microphone request before Android's prompt (SoundActivity): nothing is requested until
// Allow, and Not now requests nothing and leaves the sound off.
package com.twindesk.android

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
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class SoundRationaleTest {
    private val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }

    @Test fun theMicrophoneIsExplainedBeforeAndroidAsks() = withCore { core ->
        core.sound.write("wanted", true)
        val activity = Robolectric.buildActivity(SoundActivity::class.java).setup().get()
        shadowOf(Looper.getMainLooper()).idle()
        assertNull("Android is not prompted before the explanation", shadowOf(activity).lastRequestedPermission)
        val all = semantics(activity).flatMap(::textsOf)
        assertTrue("the purpose is said: $all", all.contains(permissionPurpose("sound")))
        click(semantics(activity), "Allow")
        assertEquals("Allow is the path to Android's prompt", 1, shadowOf(activity).lastRequestedPermission?.requestCode)
    }

    @Test fun notNowRequestsNothingAndLeavesTheSoundOff() = withCore { core ->
        core.sound.write("wanted", true)
        val activity = Robolectric.buildActivity(SoundActivity::class.java).setup().get()
        click(semantics(activity), "Not now")
        assertNull("Not now never prompts", shadowOf(activity).lastRequestedPermission)
        assertTrue("the computer is told the sound stays off", core.sound.error.isNotEmpty())
        assertTrue("the activity closes", activity.isFinishing)
    }

    // Back is Not now: no request, the sound stays off, and the activity closes.
    @Test fun backLeavesTheSoundOff() = withCore { core ->
        core.sound.write("wanted", true)
        val activity = Robolectric.buildActivity(SoundActivity::class.java).setup().get()
        activity.onBackPressedDispatcher.onBackPressed()
        assertNull("Back never prompts", shadowOf(activity).lastRequestedPermission)
        assertTrue("the computer is told the sound stays off", core.sound.error.isNotEmpty())
        assertTrue("the activity closes", activity.isFinishing)
    }

    private fun withCore(block: (Core) -> Unit) {
        val core = core()
        instance.set(null, core)
        try {
            block(core)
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
