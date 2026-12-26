// TwinDesk — GPL-3.0, see LICENSE.
// File transfer actions on a Galaxy Z Fold cover (360 dp) with the largest font: every action of a
// transfer row must stay inside the screen and keep its whole label, in every language, instead of
// being squeezed or run off the right edge where it cannot be read or reached.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w360dp-h800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE) // real text widths, as on the device
class FileTransferActionsLayoutTest {
    // Reuse the window within one test, with a fresh composition for each measurement.
    private val controller by lazy { Robolectric.buildActivity(ComponentActivity::class.java).setup() }

    @After fun closeWindow() = controller.close()

    // The Files page: 16 dp each side (MainActivity Page), then MacRow's own 16 dp each side in a
    // card. The Fold cover is 360 dp wide and the largest font scale is 2.
    private val longName = "Vacation photos and videos from the whole trip, final final copy (1).zip"
    private val available = 360f - 16 * 2 - 16 * 2

    // English is the text in the code; Russian comes from assets/i18n/ru.json as on the phone and
    // is the case the review flagged: its Send and Cancel need more than the row's 296 dp.
    private val languages = listOf("en", "ru")

    @Test
    fun aTransferAskingForItsPinKeepsEveryActionWholeInEveryLanguage() {
        try {
            for (code in languages) {
                useLanguage(code)
                val send = tr("Send")
                val cancel = tr("Cancel")
                val naturalSend = naturalWidth(send)
                val naturalCancel = naturalWidth(cancel)
                val core = coreTransfer(askingPin = true)

                withNodes(content = { LocalSendCards(core, 0) }) { nodes, width ->
                    assertButtonsInside(nodes, width, send, cancel)
                    val found = buttons(nodes)
                    for ((label, needs) in listOf(send to naturalSend, cancel to naturalCancel)) {
                        val rect = found.single { it.first == label }.second
                        assertTrue(
                            "$code: $label is ${rect.width} dp wide; its label needs $needs dp, so it is clipped",
                            rect.width >= needs - 0.5f,
                        )
                    }
                    val sendRect = found.single { it.first == send }.second
                    val cancelRect = found.single { it.first == cancel }.second
                    if (naturalSend + 8 + naturalCancel <= available) {
                        assertTrue(
                            "$code: Send and Cancel fit one line, but Cancel is not beside Send: $sendRect, $cancelRect",
                            cancelRect.left >= sendRect.right - 0.5f,
                        )
                    } else {
                        assertTrue(
                            "$code: Send and Cancel need ${naturalSend + 8 + naturalCancel} dp of $available dp together, so they must stack: $sendRect, $cancelRect",
                            cancelRect.top >= sendRect.bottom - 0.5f,
                        )
                    }
                }
            }
        } finally {
            useLanguage("en")
        }
    }

    @Test
    fun aTransferWithoutItsPinKeepsItsOneWholeCancel() {
        try {
            useLanguage("ru")
            val cancel = tr("Cancel")
            val natural = naturalWidth(cancel)
            val core = coreTransfer(askingPin = false)
            withNodes(content = { LocalSendCards(core, 0) }) { nodes, width ->
                assertButtonsInside(nodes, width, cancel)
                val rect = buttons(nodes).single { it.first == cancel }.second
                assertTrue("$cancel is ${rect.width} dp wide; its label needs $natural dp", rect.width >= natural - 0.5f)
            }
        } finally {
            useLanguage("en")
        }
    }

    // The app's language, read from the same assets as on the phone (I18n keeps it in one place, so
    // each test puts English back).
    private fun useLanguage(code: String) {
        val app = RuntimeEnvironment.getApplication()
        val store = Store(app)
        store.setPrefsString("language", code)
        I18n.init(app, store)
        assertEquals(code, I18n.lang)
        // A missing asset would quietly leave English in place, and the Russian widths with it.
        if (code != "en") assertTrue("$code: Send was not translated", tr("Send") != "Send")
    }

    // One live outgoing transfer, with a 72-unit file name, asking for its PIN or not.
    private fun coreTransfer(askingPin: Boolean): Core {
        val core = core()
        @Suppress("UNCHECKED_CAST")
        val history = core.localSend.read("history") as MutableList<LsTransfer>
        history.add(
            LsTransfer(
                id = "t1", incoming = false, peer = "Pixel", ip = "192.168.1.20",
                names = listOf(longName), files = 1, total = 1234567, done = 123, state = "running",
            ),
        )
        if (askingPin) {
            @Suppress("UNCHECKED_CAST")
            val again = core.localSend.read("again") as MutableMap<String, Any?>
            again["t1"] = null // asksPin reads only its key
        }
        return core
    }

    // A button on its own, with room to spare, keeps its label's whole width.
    private fun naturalWidth(label: String): Float {
        var width = 0f
        withNodes(content = { Box(Modifier.width(available.dp)) { LocalSendButton(label) {} } }) { nodes, _ ->
            width = buttons(nodes).single { it.first == label }.second.width
        }
        return width
    }

    private fun buttons(nodes: List<SemanticsNode>): List<Pair<String, Rect>> {
        val buttons = nodes.filter { it.config.getOrNull(SemanticsProperties.Role) == Role.Button }
        assertTrue("no buttons were laid out", buttons.isNotEmpty())
        return buttons.mapNotNull { b ->
            val text = b.config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }
                ?: b.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString(" ")
            text?.let { it to b.boundsInRoot }
        }
    }

    private fun assertButtonsInside(nodes: List<SemanticsNode>, width: Int, vararg labels: String) {
        val found = buttons(nodes)
        for (label in labels) {
            val rect = found.firstOrNull { it.first == label }?.second
            assertTrue("no $label button in ${found.map { it.first }}", rect != null)
            assertTrue("$label starts left of the screen: $rect", rect!!.left >= -0.5f)
            assertTrue("$label runs off the right edge: $rect, screen width $width", rect.right <= width + 0.5f)
        }
    }

    private fun withNodes(
        width: Int = 360,
        height: Int = 1600,
        fontScale: Float = 2f,
        content: @Composable () -> Unit,
        check: (List<SemanticsNode>, Int) -> Unit,
    ) {
        val activity = controller.get()
        val compose = ComposeView(activity)
        try {
            compose.setContent {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) { content() }
                }
            }
            activity.setContentView(compose)
            shadowOf(Looper.getMainLooper()).idle()
            compose.measure(
                View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
            )
            compose.layout(0, 0, width, height)
            shadowOf(Looper.getMainLooper()).idle()

            val root = (compose.getChildAt(0) as ViewRootForTest).semanticsOwner.rootSemanticsNode
            val nodes = mutableListOf<SemanticsNode>()
            fun collect(node: SemanticsNode) {
                nodes += node
                node.children.forEach(::collect)
            }
            collect(root)
            check(nodes, width)
        } finally {
            compose.disposeComposition()
        }
    }
}
