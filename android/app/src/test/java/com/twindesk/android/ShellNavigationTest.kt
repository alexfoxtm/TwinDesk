// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Material 3 shell: a compact window gets a bottom bar of at most five destinations (More is
// one), a medium or expanded one gets the navigation list beside the page, the page's heading is
// its only title, and Back returns to the start page before it leaves the app.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.platform.WindowRecomposerFactory
import androidx.compose.ui.platform.WindowRecomposerPolicy
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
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

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE, qualifiers = "w360dp-h800dp-mdpi", shadows = [ShadowEnvironmentManager::class])
class ShellNavigationTest {
    @Test
    fun theCompactBarShowsAtMostFiveDestinations() {
        withCore { core ->
            SetupCheck.skip(core.ctx, core)
            // The Arrange dialog's old maximum: five pages wanted in the bar.
            NavOrder.save(core.store, listOf("Connection", "Screen", "Files", "Clipboard", "Sound"), 5)
            withShell(core, windowClass(400, 800)) { shell ->
                val tabs = shell.nodes().count { it.config.getOrNull(SemanticsProperties.Role) == Role.Tab }
                assertTrue("the compact bar has $tabs destinations", tabs <= 5)
            }
        }
    }

    @Test
    fun mediumAndExpandedUseTheNavigationList() {
        withCore { core ->
            SetupCheck.skip(core.ctx, core)
            for (cls in listOf(windowClass(700, 900), windowClass(1000, 900))) {
                withShell(core, cls) { shell ->
                    assertTrue("$cls still shows the bottom bar", shell.nodes().none { it.config.getOrNull(SemanticsProperties.Role) == Role.Tab })
                    assertTrue("$cls has no navigation list", shell.texts().contains("Files"))
                }
            }
        }
    }

    @Test
    fun aPageHasOneTitle() {
        withCore { core ->
            SetupCheck.skip(core.ctx, core)
            withShell(core, windowClass(400, 800)) { shell ->
                shell.clickTab("Files")
                // The bar's own label is inside its tab; everything else is page content.
                assertEquals("titles for Files", 1, shell.textsOutsideTabs().count { it == "Files" })
                val top = shell.nodes().first { it.config.getOrNull(SemanticsProperties.TestTag) == "shell-top-bar" }
                assertFalse("the top bar repeats the page title", shell.textsIn(top).any { it == "Files" })
            }
        }
    }

    @Test
    fun settingsSectionBackIsAFullSizeButton() {
        withCore { core ->
            SetupCheck.skip(core.ctx, core)
            for (cls in listOf(windowClass(400, 800), windowClass(1000, 900))) {
                withShell(core, cls) { shell ->
                    MainActivity.openTab.value = Tab.General.name
                    shell.frame()
                    val appearance = shell.nodes().single { node ->
                        node.config.contains(SemanticsActions.OnClick) && tr("Appearance") in shell.textsIn(node)
                    }
                    assertTrue(appearance.config[SemanticsActions.OnClick].action?.invoke() == true)
                    shell.frame()
                    val back = shell.nodes().single { tr("Back") in it.prop(SemanticsProperties.ContentDescription).orEmpty() }
                    assertEquals(Role.Button, back.prop(SemanticsProperties.Role))
                    val bounds = back.touchBoundsInRoot
                    assertTrue("Back is ${bounds.width}x${bounds.height}dp", bounds.width >= 48f && bounds.height >= 48f)
                    assertTrue(back.config[SemanticsActions.OnClick].action?.invoke() == true)
                    shell.frame()
                    assertTrue("Back returns to the section list", tr("Connections") in shell.texts())
                }
            }
        }
    }

    @Test
    fun backGoesToTheStartPageThenLeavesTheApp() {
        withCore { core ->
            SetupCheck.skip(core.ctx, core)
            withShell(core, windowClass(400, 800)) { shell ->
                shell.clickTab("Files")
                shell.clickTab("Clipboard")
                shell.back()
                assertEquals("Connect", shell.selectedTab())
                shell.back()
                assertTrue("the app did not leave from the start page", shell.activity.isFinishing)
            }
        }
    }

    @Test
    fun theChosenPageSurvivesAFold() {
        withCore { core ->
            SetupCheck.skip(core.ctx, core)
            val cls = mutableStateOf(windowClass(400, 800))
            withShell(core, { cls.value }) { shell ->
                shell.clickTab("Files")
                cls.value = windowClass(1000, 900)
                shell.frame()
                assertTrue("Files was lost when the window widened", shell.texts().contains("Send, copy and drag files between your devices."))
            }
        }
    }

    @Test
    fun theSearchBarDoesNotCoverThePage() {
        withCore { core ->
            SetupCheck.skip(core.ctx, core)
            withShell(core, windowClass(1000, 900)) { shell ->
                val nodes = shell.nodes()
                val search = nodes.first { n ->
                    n.config.contains(SemanticsActions.OnClick) &&
                        n.config.getOrNull(SemanticsProperties.Text)?.any { it.text == "Search settings and features" } == true
                }
                // The page's scrollport (the sidebar scrolls too; the page is the wide one).
                val page = nodes.filter { it.config.contains(SemanticsActions.ScrollBy) }
                    .maxBy { it.boundsInRoot.width }
                assertTrue("the page ends at ${page.boundsInRoot.bottom}, under the search bar at ${search.boundsInRoot.top}",
                    page.boundsInRoot.bottom <= search.boundsInRoot.top)
            }
        }
    }

    // The real App shell, measured, with the window class the test supplies.
    private class Shell(
        val activity: ComponentActivity,
        private val frameNow: () -> Unit,
        private val allNodes: () -> List<SemanticsNode>,
    ) {
        fun frame() = frameNow()
        fun nodes() = allNodes()

        // nodes() already includes every descendant. Read each label once.
        fun texts(): List<String> = nodes().flatMap { node ->
            node.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }
        }

        fun textsIn(node: SemanticsNode): List<String> {
            val out = mutableListOf<String>()
            fun walk(n: SemanticsNode) {
                n.config.getOrNull(SemanticsProperties.Text)?.forEach { out += it.text }
                n.children.forEach(::walk)
            }
            walk(node)
            return out
        }

        // Every text outside the bottom bar's tabs.
        fun textsOutsideTabs(): List<String> {
            val out = mutableListOf<String>()
            fun walk(n: SemanticsNode, inTab: Boolean) {
                val tab = inTab || n.config.getOrNull(SemanticsProperties.Role) == Role.Tab
                if (!tab) n.config.getOrNull(SemanticsProperties.Text)?.forEach { out += it.text }
                n.children.forEach { walk(it, tab) }
            }
            walk(nodes().first(), false)
            return out
        }

        fun clickTab(label: String) {
            val node = nodes().first { n ->
                n.config.getOrNull(SemanticsProperties.Role) == Role.Tab &&
                    n.config.getOrNull(SemanticsProperties.Text)?.any { it.text == label } == true
            }
            node.config.get(SemanticsActions.OnClick).action?.invoke()
            frame()
        }

        fun selectedTab(): String? = nodes().firstOrNull {
            it.config.getOrNull(SemanticsProperties.Role) == Role.Tab && it.config.getOrNull(SemanticsProperties.Selected) == true
        }?.config?.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }

        fun back() {
            activity.onBackPressedDispatcher.onBackPressed()
            frame()
        }
    }

    private fun withShell(core: Core, cls: WindowClass, block: (Shell) -> Unit) =
        withShell(core, { cls }, block)

    @OptIn(androidx.compose.ui.InternalComposeUiApi::class)
    private fun withShell(core: Core, cls: () -> WindowClass, block: (Shell) -> Unit) {
        MainActivity.openTab.value = null
        Search.open.value = false
        NavOrder.open.value = false
        Guide.open.value = false
        History.view.value = null
        val frames = BroadcastFrameClock()
        val main = shadowOf(Looper.getMainLooper())
        val factory = WindowRecomposerFactory {
            it.createLifecycleAwareWindowRecomposer(Dispatchers.Main.immediate + frames)
        }
        WindowRecomposerPolicy.withFactory(factory) {
            Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
                val activity = controller.get()
                val compose = ComposeView(activity).apply {
                    setContent {
                        CompositionLocalProvider(LocalWindowClass provides cls()) {
                            Theme { App(core, 0, mutableStateOf(0)) }
                        }
                    }
                }
                activity.setContentView(compose)
                controller.visible()
                compose.createComposition()
                val root = compose.getChildAt(0) as ViewRootForTest
                fun frame() {
                    androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
                    main.idleFor(java.time.Duration.ofMillis(16))
                    frames.sendFrame(android.os.SystemClock.uptimeMillis() * 1_000_000L)
                    main.idle()
                    compose.measure(
                        View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(6000, View.MeasureSpec.EXACTLY),
                    )
                    compose.layout(0, 0, 1000, 6000)
                    root.measureAndLayoutForTest()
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
                frame()
                block(Shell(activity, ::frame, ::nodes))
            }
        }
    }

    private fun withCore(block: (Core) -> Unit) {
        val core = core()
        val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }
        instance.set(null, core)
        try {
            block(core)
        } finally {
            instance.set(null, null)
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.link.read("exec") as java.util.concurrent.ExecutorService).shutdownNow()
        }
    }
}
