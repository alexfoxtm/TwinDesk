// TwinDesk — GPL-3.0, see LICENSE.
// A twindesk://pair link from outside the app (a browser, a chat, the camera) never pairs with a
// computer this phone doesn't know until the person says Pair in the dialog. Everything else pairs
// nothing: Cancel, Back, a tap outside, a rotation, a forged extra, somebody else's link arriving
// while an in-app scan is on its way. The in-app scan stays instant, and a paired computer connects.
package com.twindesk.android

import android.app.Application
import android.content.DialogInterface
import android.content.Intent
import android.net.Uri
import android.os.Looper
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class QrPairConfirmTest {
    private val app get() = RuntimeEnvironment.getApplication()
    private val core = core()
    private val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }
    private val lane = core.link.read("exec") as ExecutorService
    // A computer that answers: without one connectQr stops before pairing and the deny cases prove nothing.
    private val computer = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val ui = shadowOf(Looper.getMainLooper())

    @Before fun install() {
        core.write("started", true)
        core.store.setFlag("ble", false)
        core.store.setFlag("tailscale", false)
        instance.set(null, core)
    }

    @After fun close() {
        ShadowDialog.getLatestDialog()?.dismiss()
        instance.set(null, null)
        core.link.disconnect()
        lane.shutdownNow()
        core.bg.shutdownNow()
        core.timers.shutdownNow()
        computer.close()
    }

    private fun link(id: String = "unknown", name: String = "Studio Mac", addrs: String = "127.0.0.1"): Uri =
        Uri.Builder().scheme("twindesk").authority("pair").appendQueryParameter("id", id).appendQueryParameter("n", name)
            .appendQueryParameter("a", addrs).appendQueryParameter("p", computer.localPort.toString()).appendQueryParameter("k", "nonce").build()

    private fun open(intent: Intent): ActivityController<QrActivity> = Robolectric.buildActivity(QrActivity::class.java, intent).setup().also { ui.idle() }
    private fun external(u: Uri = link()) = Intent(Intent.ACTION_VIEW, u).setClass(app, QrActivity::class.java)

    // The dialog on screen, if any.
    private fun asked(): AlertDialog? = (ShadowDialog.getLatestDialog() as? AlertDialog)?.takeIf { it.isShowing }
    private fun press(which: Int) { asked()!!.getButton(which).performClick(); ui.idle() }

    // Everything the activity could have started has run: only then is "it did not pair" a fact.
    private fun finishWork() {
        core.bg.shutdown()
        assertTrue(core.bg.awaitTermination(15, TimeUnit.SECONDS))
        lane.submit {}.get(5, TimeUnit.SECONDS)
        ui.idle()
    }

    private fun assertNotPaired() {
        finishWork()
        assertNull(core.link.pair)
        assertNull(core.link.host)
        assertTrue(core.hosts().none { it.id == "unknown" })
    }

    private fun assertPairing() {
        finishWork()
        assertNotNull(core.link.pair)
        assertEquals("127.0.0.1", core.link.pair!!.address)
    }

    @Test
    fun aLinkFromOutsideAsksAndPairsOnlyAfterPair() {
        val activity = open(external())
        val text = asked()!!.findViewById<TextView>(android.R.id.message)!!.text.toString()
        assertEquals("Pair with Studio Mac at 127.0.0.1?", text)
        lane.submit {}.get(5, TimeUnit.SECONDS)
        assertNull(core.link.pair)
        assertFalse(activity.get().isFinishing)
        press(DialogInterface.BUTTON_POSITIVE)
        assertPairing()
    }

    @Test
    fun cancelPairsNothing() {
        val activity = open(external())
        press(DialogInterface.BUTTON_NEGATIVE)
        assertTrue(activity.get().isFinishing)
        assertNotPaired()
    }

    @Test
    fun backOrATapOutsidePairsNothing() {
        val activity = open(external())
        asked()!!.cancel()
        ui.idle()
        assertTrue(activity.get().isFinishing)
        assertNotPaired()
    }

    @Test
    fun rotationAsksAgainAndAcceptsNothing() {
        val activity = open(external())
        val before = asked()!!
        activity.recreate()
        ui.idle()
        assertFalse("the old window's dialog is gone", before.isShowing)
        assertNotNull("and the question is still there", asked())
        lane.submit {}.get(5, TimeUnit.SECONDS)
        assertNull(core.link.pair)
        press(DialogInterface.BUTTON_NEGATIVE)
        assertNotPaired()
    }

    @Test
    fun rotationAfterPairDoesNotAskAgain() {
        val activity = open(external())
        press(DialogInterface.BUTTON_POSITIVE)
        activity.recreate()
        ui.idle()
        assertNull(asked())
        assertPairing()
    }

    @Test
    fun aForgedExtraDoesNotSkipTheQuestion() {
        val forged = external()
        for (k in listOf("inApp", "scanned", "scan", "token", "approved", "confirmed", "trusted", "paired")) forged.putExtra(k, true)
        forged.putExtra("link", link().toString())
        open(forged)
        assertNotNull(asked())
        assertNotPaired()
    }

    @Test
    fun theInAppScanIsInstantAndOnlyOnce() {
        assertTrue(QrActivity.open(app, link().toString()))
        val started = shadowOf(app).nextStartedActivity
        open(started)
        assertNull(asked())
        // The very same intent again (another app replaying it) is not that scan any more.
        open(Intent(started))
        assertNotNull(asked())
        assertPairing()
    }

    @Test
    fun anotherLinkCannotTakeTheScansPlace() {
        assertTrue(QrActivity.open(app, link().toString()))
        open(external(link(id = "stranger")))
        assertNotNull(asked())
        asked()!!.cancel()
        ui.idle()
        // It spent the pass, so the scan itself asks too: the safe side.
        open(external())
        assertNotNull(asked())
        assertNotPaired()
    }

    @Test
    fun aPairedComputerConnectsWithoutAskingOrPairing() {
        core.store.putHost(Host("known", "Studio Mac", "win", "127.0.0.1", computer.localPort, "pin", "token", 0L))
        open(external(link(id = "known")))
        assertNull(asked())
        finishWork()
        assertNull(core.link.pair)
        assertEquals("known", core.link.host?.id)
    }

    // Forgotten between the check and the connection: the answer given for a paired computer is not
    // a yes to pairing with it again.
    @Test
    fun aComputerForgottenMeanwhileIsNotPairedAgain() {
        assertFalse(core.connectQr("known", listOf("127.0.0.1"), computer.localPort, "nonce", "Studio Mac", mayPair = false))
        assertNotPaired()
    }

    @Test
    fun theQuestionShowsEveryAddressAndAPlainShortName() {
        open(external(link(name = "Studio\nMac \u202e<b>x</b>" + "y".repeat(80), addrs = "192.0.2.1,2001:db8::7")))
        val text = asked()!!.findViewById<TextView>(android.R.id.message)!!.text.toString()
        assertTrue(text, text.startsWith("Pair with Studio Mac  <b>x</b>y"))
        assertTrue(text, text.endsWith("y… at 192.0.2.1, 2001:db8::7?"))
        assertTrue(text, text.length < 100)
        assertNotPaired()
    }
}
