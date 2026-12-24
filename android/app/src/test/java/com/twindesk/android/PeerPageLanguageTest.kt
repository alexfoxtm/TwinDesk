// TwinDesk — GPL-3.0, see LICENSE.
// The pages of a connected phone are found by their name in the code, never by its translation: in
// German, Messages and Photos are those pages and not "can't do this".
package com.twindesk.android

import android.app.Application
import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w800dp-h1000dp-mdpi", shadows = [ShadowEnvironmentManager::class])
class PeerPageLanguageTest {
    private val app get() = RuntimeEnvironment.getApplication()
    private val core = core()

    @Before fun german() {
        I18n.init(app, core.store)
        I18n.choose("de", core.store)
    }

    @After fun close() {
        I18n.choose("en", core.store)
        core.bg.shutdownNow()
        core.timers.shutdownNow()
    }

    private fun texts(tab: String): List<String> {
        val texts = mutableListOf<String>()
        withOwnRecomposer { frame ->
            Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
                val compose = ComposeView(controller.get()).apply { setContent { PeerPage(core, 0, tab) } }
                controller.get().setContentView(compose)
                compose.createComposition()
                frame(16)
                compose.measure(
                    View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
                )
                compose.layout(0, 0, 800, 1000)
                shadowOf(Looper.getMainLooper()).idle()
                fun collect(node: SemanticsNode) {
                    node.prop(SemanticsProperties.Text)?.let { texts += it.map { t -> t.text } }
                    node.children.forEach(::collect)
                }
                collect((compose.getChildAt(0) as ViewRootForTest).semanticsOwner.rootSemanticsNode)
            }
        }
        return texts
    }

    @Test
    fun messagesAndPhotosOpenInAnotherLanguage() {
        assertEquals("Nachrichten", tr("Messages")) // the words do differ, or this proves nothing
        assertEquals("Fotos", tr("Photos"))
        val cannot = tr("{name} can’t do this.", "name" to tr("Phone"))
        for ((tab, title) in listOf("Messages" to "Nachrichten", "Photos" to "Fotos")) {
            val texts = texts(tab)
            assertTrue("$tab: $texts", title in texts)
            assertTrue("$tab: $texts", cannot !in texts)
        }
        assertTrue("an unknown page says so", cannot in texts("Nowhere"))
    }
}
