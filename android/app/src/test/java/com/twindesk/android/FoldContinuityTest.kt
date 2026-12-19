// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Issue #273: a fold (the cover/inner switch) can recreate the activity, and typed text must be
// right where the person left it. This renders the real Drop page and Search screen, types into
// both fields, saves and restores the activity's state, and finds the text still there.
package com.twindesk.android

import android.os.Bundle
import android.os.Looper
import android.os.SystemClock
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.platform.WindowRecomposerFactory
import androidx.compose.ui.platform.WindowRecomposerPolicy
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1600dp-mdpi", shadows = [ShadowEnvironmentManager::class])
class FoldContinuityTest {
    // Drop's message field and Search's query field, in one window.
    private fun content(core: Core): @Composable () -> Unit = {
        Theme {
            Column(Modifier.fillMaxSize()) {
                Box(Modifier.weight(1f)) { Column { DropPage(core, 0) } }
                Box(Modifier.weight(1f)) { SearchScreen(emptyList(), false) {} }
            }
        }
    }

    @OptIn(androidx.compose.ui.InternalComposeUiApi::class)
    @Test
    fun aHalfTypedDropMessageAndSearchQuerySurviveRecreation() {
        val core = core()
        try {
            core.drop.setOn(true)
            val page = content(core)
            // A test-owned frame clock keeps recomposition independent of other Compose fixtures.
            val frames = BroadcastFrameClock()
            val factory = WindowRecomposerFactory { view ->
                view.createLifecycleAwareWindowRecomposer(Dispatchers.Main.immediate + frames)
            }
            WindowRecomposerPolicy.withFactory(factory) {
                val first = host(page, frames)
                first.type(search = false, "half a drop message")
                first.type(search = true, "fold continuity")
                assertEquals(first.describe(), "half a drop message", first.editable(search = false))
                assertEquals(first.describe(), "fold continuity", first.editable(search = true))

                // A fold: the activity saves its state and is built again from it.
                val state = Bundle()
                first.controller.saveInstanceState(state)
                first.controller.pause().stop().destroy()

                val second = host(page, frames, state)
                assertEquals("the Drop message was lost: ${second.describe()}", "half a drop message", second.editable(search = false))
                assertEquals("the search query was lost: ${second.describe()}", "fold continuity", second.editable(search = true))
                second.controller.pause().stop().destroy()
            }
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.link.read("exec") as java.util.concurrent.ExecutorService).shutdownNow()
        }
    }

    // The editable field asked for: Search's names itself, so the other one is Drop's message.
    private fun SemanticsNode.isSearch() = config.getOrNull(SemanticsProperties.ContentDescription)
        ?.any { it.contains("Search settings and features") } == true

    private fun Host.type(search: Boolean, text: String) {
        val field = nodes().firstOrNull { it.config.contains(SemanticsActions.SetText) && it.isSearch() == search }
            ?: error("no field search=$search: ${describe()}")
        val set = field.config[SemanticsActions.SetText].action
        assertTrue("the field has no SetText action", set != null)
        set?.invoke(AnnotatedString(text))
        frame()
    }

    private fun Host.editable(search: Boolean): String =
        nodes().firstOrNull { it.config.contains(SemanticsActions.SetText) && it.isSearch() == search }
            ?.config?.getOrNull(SemanticsProperties.EditableText)?.text
            ?: error("no field search=$search: ${describe()}")

    private fun Host.describe(): String = nodes()
        .filter { it.config.contains(SemanticsProperties.EditableText) || it.config.contains(SemanticsActions.SetText) }
        .joinToString("; ") { n ->
            "search=${n.isSearch()} setText=${n.config.contains(SemanticsActions.SetText)} " +
                "text=${n.config.getOrNull(SemanticsProperties.EditableText)?.text} " +
                "desc=${n.config.getOrNull(SemanticsProperties.ContentDescription)} " +
                "disabled=${n.config.contains(SemanticsProperties.Disabled)}"
        }

    private class Host(
        val controller: ActivityController<ComponentActivity>,
        private val frames: BroadcastFrameClock,
        private val compose: ComposeView,
        private val root: ViewRootForTest,
    ) {
        fun frame() {
            val main = shadowOf(Looper.getMainLooper())
            androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
            main.idleFor(java.time.Duration.ofMillis(16))
            frames.sendFrame(SystemClock.uptimeMillis() * 1_000_000L)
            main.idle()
            compose.measure(
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1600, View.MeasureSpec.EXACTLY),
            )
            compose.layout(0, 0, 800, 1600)
            root.measureAndLayoutForTest()
            main.idle()
        }

        fun nodes(): List<SemanticsNode> {
            val all = mutableListOf<SemanticsNode>()
            fun collect(node: SemanticsNode) {
                all += node
                node.children.forEach(::collect)
            }
            collect(root.semanticsOwner.rootSemanticsNode)
            return all
        }
    }

    private fun host(content: @Composable () -> Unit, frames: BroadcastFrameClock, state: Bundle? = null): Host {
        val builder = Robolectric.buildActivity(ComponentActivity::class.java)
        val controller = if (state == null) builder.setup() else builder.create(state).start().resume().visible()
        val activity = controller.get()
        val compose = ComposeView(activity).apply { setContent { content() } }
        activity.setContentView(compose)
        controller.visible()
        compose.createComposition()
        shadowOf(Looper.getMainLooper()).idle()
        val root = compose.getChildAt(0) as ViewRootForTest
        return Host(controller, frames, compose, root).also { it.frame() }
    }
}
