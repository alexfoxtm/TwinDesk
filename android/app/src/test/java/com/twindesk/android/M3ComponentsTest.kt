// TwinDesk — GPL-3.0, see LICENSE.
// Issue #228: the Connection and About pages draw Material 3 components (a ListItem group, the M3
// Switch, M3 buttons and a status chip) and the TwinDesk Network overflow is a vertical more icon.
// The regression guarded here is the Mac look-alikes coming back onto those pages, a switch row
// that stops being one node for TalkBack, and the remaining hand-drawn segmented controls.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.state.ToggleableState
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
@LazyApplication(LazyApplication.LazyLoad.ON)
class M3ComponentsTest {
    @Test
    fun settingsSwitchRowIsOneNamedSwitchNodeThatToggles() {
        val on = mutableStateOf(false)
        var changed: Boolean? = null
        withNodes({
            SettingsSwitchRow("Bluetooth with computers", "Connects when it isn’t on this network", on.value) {
                changed = it
                on.value = it
            }
        }) { nodes ->
            val switches = nodes.filter { it.config.contains(SemanticsProperties.Role) && it.config[SemanticsProperties.Role] == Role.Switch }
            assertEquals("one switch node for the row", 1, switches.size)
            val node = switches.single()
            assertEquals(ToggleableState.Off, node.config[SemanticsProperties.ToggleableState])
            assertTrue("the row carries the toggle action", node.config.contains(SemanticsActions.OnClick))
            val texts = node.config[SemanticsProperties.Text].map { it.text }
            assertTrue("the label names the switch: $texts", texts.contains("Bluetooth with computers"))
            assertTrue("the hint is on the same node: $texts", texts.contains("Connects when it isn’t on this network"))
            node.config[SemanticsActions.OnClick].action?.invoke()
            assertEquals(true, changed)
        }
    }

    @Test
    fun settingsRowKeepsItsTrailingAction() {
        var opened = false
        withNodes({
            SettingsGroup {
                SettingsRow("Connection Doctor", "Transport, round-trip time and features", first = true) {
                    TextButton(onClick = { opened = true }) { Text("Show") }
                }
            }
        }) { nodes ->
            val allTexts = nodes.flatMap(::texts)
            assertTrue("the row label is drawn: $allTexts", allTexts.contains("Connection Doctor"))
            assertTrue("the hint is drawn: $allTexts", allTexts.contains("Transport, round-trip time and features"))
            val action = nodes.first { node -> texts(node).contains("Show") }
            action.config[SemanticsActions.OnClick].action?.invoke()
            assertTrue("the trailing button is the control that runs", opened)
        }
    }

    // The page could keep the Mac card and row look-alikes and still pass every other test.
    @Test
    fun connectionAndAboutUseTheMaterial3Components() {
        val main = File(appDir(), "src/main/java/com/twindesk/android/MainActivity.kt").readText()
        val about = File(appDir(), "src/main/java/com/twindesk/android/AboutPage.kt").readText()
        val peer = File(appDir(), "src/main/java/com/twindesk/android/PeerUi.kt").readText()
        val aboutUpdate = about.indexOf("internal fun ForkUpdateCard(")
        assertTrue("ForkUpdateCard is in AboutPage.kt", aboutUpdate >= 0)
        val sections = listOf(
            "Connection" to section(main, "private fun OverviewPage(", "\n@Composable\nprivate fun WorkspaceColumns"),
            "About" to section(about, "internal fun AboutPage(", "\n@Composable\ninternal fun ForkUpdateCard"),
            "About update" to about.substring(aboutUpdate),
            "Connection › Android" to section(peer, "fun AndroidSection(", "// ---- the pages while a phone holds the session"),
        )
        for ((name, body) in sections) {
            assertFalse(
                "$name still draws a Mac card, row or switch",
                Regex("\\b(MacCard|MacRow|MacSwitch|SwitchRow)\\(").containsMatchIn(body),
            )
        }
        for ((name, body) in sections) {
            assertTrue("$name has no Material 3 group", Regex("\\bSettingsGroup\\b").containsMatchIn(body))
        }
        assertTrue("the Connection page has no Material 3 row", Regex("\\bSettingsRow\\(").containsMatchIn(sections[0].second))
        assertTrue("the Connection page has no Material 3 switch row", Regex("\\bSettingsSwitchRow\\(").containsMatchIn(sections[0].second))
        assertTrue("AndroidSection has no Material 3 switch row", Regex("\\bSettingsSwitchRow\\(").containsMatchIn(sections[3].second))
    }

    // G11: the overflow was a horizontal ellipsis.
    @Test
    fun theNetworkOverflowIsAVerticalMoreWithAMenu() {
        val main = File(appDir(), "src/main/java/com/twindesk/android/MainActivity.kt").readText()
        val ui = File(appDir(), "src/main/java/com/twindesk/android/M3Ui.kt").readText()
        assertTrue("Network account opens a MoreMenu", main.contains("MoreMenu(tr(\"Network account\"))"))
        assertFalse("Network account still draws the horizontal dots", main.contains("Icon(Ico.more, contentDescription = tr(\"Network account\")"))
        assertTrue("MoreVert is a vertical icon", ui.contains("val MoreVert: ImageVector = lineIcon(\"moreVert\", \"M10 4.5h.1 M10 10h.1 M10 15.5h.1\")"))
    }

    // C5: the last two hand-drawn segmented controls (Media and the shortcut sizes).
    @Test
    fun theRemainingSegmentsUseTheMaterial3Control() {
        for (name in listOf("MediaPage.kt", "Tiles.kt")) {
            val src = File(appDir(), "src/main/java/com/twindesk/android/$name").readText()
            assertFalse("$name still defines its own Segments", src.contains("private fun Segments("))
            assertTrue("$name calls the shared Segments", Regex("\\bSegments\\(").containsMatchIn(src))
        }
        val ui = File(appDir(), "src/main/java/com/twindesk/android/M3Ui.kt").readText()
        assertTrue("the shared Segments is a Material 3 single-choice row", ui.contains("SingleChoiceSegmentedButtonRow(modifier)"))
        assertTrue("its options are Material 3 segmented buttons", ui.contains("SegmentedButton("))
    }

    // The text between one top-level declaration and the next, so a page's own body can be checked
    // without parsing Kotlin's braces (the strings in it contain braces).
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
