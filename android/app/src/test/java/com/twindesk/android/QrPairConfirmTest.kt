// TwinDesk — GPL-3.0, see LICENSE.
// A twindesk://pair link from outside the app (a browser, a chat, the camera) never pairs with a
// computer this phone doesn't know until the person says Pair in the dialog. Everything else pairs
// nothing: Cancel, Back, a tap outside, a rotation, a forged extra, somebody else's link arriving
// while an in-app scan is on its way. The in-app scan stays instant, and a paired computer connects.
package com.twindesk.android

import android.app.Application
import android.content.Context
import android.content.DialogInterface
import android.content.Intent
import android.net.Uri
import android.os.Looper
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import com.twindesk.android.embedded.EmbeddedNetwork
import com.twindesk.android.embedded.EmbeddedOffer
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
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
import org.robolectric.shadows.ShadowToast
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
    // Embedded offers use their own port and never need a listening socket.
    private val listener = lazy { ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")) }
    private val computer by listener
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
        if (listener.isInitialized()) computer.close()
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

    @Test
    fun theToastShowsThePlainShortNameToo() {
        open(external(link(name = "Studio\nMac \u202e<b>x</b>" + "y".repeat(80))))
        press(DialogInterface.BUTTON_POSITIVE)
        finishWork()
        assertEquals("Pairing with Studio Mac  <b>x</b>" + "y".repeat(20) + "…. Allow it there.", ShadowToast.getTextOfLatestToast())
    }

    @Test
    fun aNameWithNothingToShowIsYourComputerInTheToast() {
        open(external(link(name = "\u202e\n")))
        press(DialogInterface.BUTTON_POSITIVE)
        finishWork()
        assertEquals("Pairing with your computer. Allow it there.", ShadowToast.getTextOfLatestToast())
    }

    // The dialog described a computer this phone doesn't know. The answer names one it does: that
    // pairing is not replaced, and nothing else is saved either.
    @Test
    fun aLinkAnsweredWithAnotherComputersIdStoresNothing() {
        core.store.putHost(Host("known", "Home Mac", "mac", "192.0.2.9", 47800, "home-pin", "home-token", 5L))
        val before = saved()
        assertTrue(core.connectQr("unknown", listOf("127.0.0.1"), computer.localPort, "nonce", "Studio Mac", mayPair = true))

        val sent = answerPairing("known")

        assertEquals("failed", core.link.pair?.phase)
        assertEquals("The Mac didn’t match the pairing code.", core.link.pair?.error)
        assertEquals("the saved pairing changed", before, saved())
        assertNull(core.link.host)
        assertTrue("a session was asked for", sent.none { it.optString("t") == Proto.T.HELLO })
    }

    // An unknown id that isn't the link's either.
    @Test
    fun aLinkAnsweredWithAnUnknownOtherIdStoresNothing() {
        assertTrue(core.connectQr("unknown", listOf("127.0.0.1"), computer.localPort, "nonce", "Studio Mac", mayPair = true))
        answerPairing("stranger")
        assertEquals("failed", core.link.pair?.phase)
        assertTrue(core.hosts().isEmpty())
    }

    @Test
    fun aLinkAnsweredWithItsOwnIdPairs() {
        assertTrue(core.connectQr("unknown", listOf("127.0.0.1"), computer.localPort, "nonce", "Studio Mac", mayPair = true))
        val sent = answerPairing("unknown")
        assertPairedAs("unknown", sent)
    }

    // By address or a typed code there is no id to expect: whichever computer answers is the one
    // whose code the person compared. Also right after a link's pairing, whose id is not kept.
    @Test
    fun aPairingWithoutALinkTakesTheIdThatAnswers() {
        assertTrue(core.connectQr("unknown", listOf("127.0.0.1"), computer.localPort, "nonce", "Studio Mac", mayPair = true))
        core.link.startPairing("127.0.0.1", computer.localPort, "Studio Mac")
        val sent = answerPairing("typed")
        assertPairedAs("typed", sent)
    }

    private val newPin = "ef".repeat(32)
    private val embeddedPin = "b".repeat(64)
    private val embeddedNonce = "c".repeat(32)
    private fun saved() = app.getSharedPreferences("twindesk", Context.MODE_PRIVATE).getString("hosts", null)

    private fun embeddedLink(
        id: String = "unknown",
        name: String = "Studio Mac",
        node: String = "nABC",
        pin: String = embeddedPin,
        nonce: String = embeddedNonce,
    ): Uri = Uri.Builder().scheme("twindesk").authority("pair")
        .appendQueryParameter("ts", node)
        .appendQueryParameter("id", id)
        .appendQueryParameter("fp", pin)
        .appendQueryParameter("n", name)
        .appendQueryParameter("k", nonce)
        .appendQueryParameter("p", EmbeddedOffer.PORT.toString())
        .build()

    private fun setEmbeddedOnline(vararg nodes: String) {
        core.embeddedNetwork.write("desired", true)
        core.embeddedNetwork.write("status", EmbeddedNetwork.Status("running", nodes.toSet()))
    }

    private fun assertNotEmbeddedPaired(id: String = "unknown") {
        finishWork()
        assertNull(core.link.pair)
        assertNull(core.link.host)
        assertNull(core.read("embeddedTargetId"))
        assertTrue(core.hosts().none { it.id == id })
    }

    private fun assertEmbeddedPairing(id: String = "unknown") {
        finishWork()
        assertNotNull(core.link.pair)
        assertTrue(core.link.pair!!.qr)
        assertEquals(EmbeddedOffer.PORT, core.link.pair!!.port)
        assertNull(core.link.host)
        assertEquals(id, core.read("embeddedTargetId"))
    }

    @Test
    fun anEmbeddedLinkFromOutsideAsksAndPairsOnlyAfterPair() {
        setEmbeddedOnline("nABC")
        val activity = open(external(embeddedLink()))
        val text = asked()!!.findViewById<TextView>(android.R.id.message)!!.text.toString()
        assertEquals("Pair with Studio Mac at nABC?", text)
        lane.submit {}.get(5, TimeUnit.SECONDS)
        assertNull(core.link.pair)
        assertNull(core.read("embeddedTargetId"))
        assertFalse(activity.get().isFinishing)
        press(DialogInterface.BUTTON_POSITIVE)
        assertTrue(activity.get().isFinishing)
        assertEmbeddedPairing()
    }

    @Test
    fun anEmbeddedLinkCancelPairsNothing() {
        setEmbeddedOnline("nABC")
        val activity = open(external(embeddedLink()))
        press(DialogInterface.BUTTON_NEGATIVE)
        assertTrue(activity.get().isFinishing)
        assertNotEmbeddedPaired()
    }

    @Test
    fun anEmbeddedLinkBackOrTapOutsidePairsNothing() {
        setEmbeddedOnline("nABC")
        val activity = open(external(embeddedLink()))
        asked()!!.cancel()
        ui.idle()
        assertTrue(activity.get().isFinishing)
        assertNotEmbeddedPaired()
    }

    @Test
    fun anEmbeddedLinkRotationAsksAgainAndAcceptsNothing() {
        setEmbeddedOnline("nABC")
        val activity = open(external(embeddedLink()))
        val before = asked()!!
        activity.recreate()
        ui.idle()
        assertFalse("the old window's dialog is gone", before.isShowing)
        assertNotNull("and the question is still there", asked())
        lane.submit {}.get(5, TimeUnit.SECONDS)
        assertNull(core.link.pair)
        assertNull(core.read("embeddedTargetId"))
        press(DialogInterface.BUTTON_NEGATIVE)
        assertNotEmbeddedPaired()
    }

    @Test
    fun pairEmbeddedRejectsUnknownHostWithoutMayPair() {
        setEmbeddedOnline("nABC")
        val offer = EmbeddedOffer.parse(embeddedLink())!!
        assertFalse(core.pairEmbedded(offer))
        assertFalse(core.pairEmbedded(offer, mayPair = false))
        assertNotEmbeddedPaired()
    }

    @Test
    fun pairEmbeddedAcceptsUnknownHostWithMayPair() {
        setEmbeddedOnline("nABC")
        val offer = EmbeddedOffer.parse(embeddedLink())!!
        assertTrue(core.pairEmbedded(offer, mayPair = true))
        assertEmbeddedPairing()
    }

    @Test
    fun aSavedHostRejectedOverEmbeddedIsNotAutoApproved() {
        setEmbeddedOnline("nABC")
        val saved = Host("known", "Studio Mac", "mac", "192.0.2.5", 47800, embeddedPin, "token", 0L, embeddedNode = "nABC")
        core.store.putHost(saved, verifiedNode = "nABC")
        assertEquals("nABC", core.hosts().single().embeddedNode)
        core.link.write("rejectedEmbeddedPair", saved)
        val offer = EmbeddedOffer.parse(embeddedLink(id = "known"))!!
        open(external(embeddedLink(id = "known")))
        assertNotNull(asked())
        assertFalse(core.pairEmbedded(offer, mayPair = false))
        finishWork()
        assertNull(core.link.pair)
        assertNull(core.link.host)
        assertNull(core.read("embeddedTargetId"))
    }

    @Test
    fun anEmbeddedInAppScanIsInstantAndOnlyOnce() {
        setEmbeddedOnline("nABC")
        assertTrue(QrActivity.open(app, embeddedLink().toString()))
        val started = shadowOf(app).nextStartedActivity
        open(started)
        assertNull(asked())
        // Replaying the same intent is not that scan anymore and must ask.
        open(Intent(started))
        assertNotNull(asked())
        assertEmbeddedPairing()
    }

    @Test
    fun aPairedEmbeddedMacReconnectsWithoutAsking() {
        setEmbeddedOnline("nABC")
        core.store.putHost(Host("known", "Studio Mac", "mac", "192.0.2.5", 47800, embeddedPin, "token", 0L, embeddedNode = "nABC"), verifiedNode = "nABC")
        assertEquals("nABC", core.hosts().single().embeddedNode)
        open(external(embeddedLink(id = "known")))
        assertNull(asked())
        finishWork()
        assertNull(core.link.pair)
        assertEquals("known", core.link.host?.id)
    }

    @Test
    fun aPairedMacWithoutBoundNodeReconnectsWithoutAsking() {
        setEmbeddedOnline("nABC")
        core.store.putHost(Host("known", "Studio Mac", "mac", "192.0.2.5", 47800, embeddedPin, "token", 0L, embeddedNode = null))
        assertNull(core.hosts().single().embeddedNode)
        open(external(embeddedLink(id = "known")))
        assertNull(asked())
        finishWork()
        assertNull(core.link.pair)
        assertEquals("known", core.link.host?.id)
    }

    @Test
    fun aSavedHostWithDifferentPinIsNotAutoApprovedByAnEmbeddedLink() {
        setEmbeddedOnline("nABC")
        core.store.putHost(Host("known", "Studio Mac", "mac", "192.0.2.5", 47800, "a".repeat(64), "token", 0L, embeddedNode = "nABC"), verifiedNode = "nABC")
        assertEquals("nABC", core.hosts().single().embeddedNode)
        open(external(embeddedLink(id = "known")))
        assertNotNull(asked())
        assertFalse(core.pairEmbedded(EmbeddedOffer.parse(embeddedLink(id = "known"))!!, mayPair = false))
        finishWork()
        assertNull(core.link.pair)
        assertNull(core.link.host)
        assertNull(core.read("embeddedTargetId"))
    }

    @Test
    fun aSavedHostWithDifferentNodeIsNotAutoApprovedByAnEmbeddedLink() {
        setEmbeddedOnline("nABC")
        core.store.putHost(Host("known", "Studio Mac", "mac", "192.0.2.5", 47800, embeddedPin, "token", 0L, embeddedNode = "nOTHER"), verifiedNode = "nOTHER")
        assertEquals("nOTHER", core.hosts().single().embeddedNode)
        open(external(embeddedLink(id = "known")))
        assertNotNull(asked())
        assertFalse(core.pairEmbedded(EmbeddedOffer.parse(embeddedLink(id = "known"))!!, mayPair = false))
        finishWork()
        assertNull(core.link.pair)
        assertNull(core.link.host)
        assertNull(core.read("embeddedTargetId"))
    }

    @Test
    fun aSavedHostWithDifferentOsIsNotAutoApprovedByAnEmbeddedLink() {
        setEmbeddedOnline("nABC")
        core.store.putHost(Host("known", "Studio PC", "win", "192.0.2.5", 47800, embeddedPin, "token", 0L))
        open(external(embeddedLink(id = "known")))
        assertNotNull(asked())
        assertFalse(core.pairEmbedded(EmbeddedOffer.parse(embeddedLink(id = "known"))!!, mayPair = false))
        finishWork()
        assertNull(core.link.pair)
        assertNull(core.link.host)
        assertNull(core.read("embeddedTargetId"))
    }

    @Test
    fun anEmbeddedLinkQuestionShowsPlainShortName() {
        setEmbeddedOnline("nABC")
        open(external(embeddedLink(name = "Studio\nMac \u202e<b>x</b>" + "y".repeat(80), node = "nABC")))
        val text = asked()!!.findViewById<TextView>(android.R.id.message)!!.text.toString()
        assertTrue(text, text.startsWith("Pair with Studio Mac  <b>x</b>y"))
        assertTrue(text, text.endsWith("y… at nABC?"))
        assertTrue(text, text.length < 80)
        assertNotEmbeddedPaired()
    }

    @Test
    fun anInvalidEmbeddedLinkShowsToastAndDoesNotOpenTwinDesk() {
        val bad = Uri.parse("twindesk://pair?ts=nABC&id=bad")
        val activity = open(external(bad))
        assertNull(asked())
        assertTrue(activity.get().isFinishing)
        assertEquals("That isn’t a TwinDesk pairing code", ShadowToast.getTextOfLatestToast())
        assertNull(shadowOf(app).nextStartedActivity)
        assertNotEmbeddedPaired()
    }

    private fun assertPairedAs(id: String, sent: List<JSONObject>) {
        val h = core.hosts().single()
        assertEquals(listOf(id, "Answering Mac", "127.0.0.1", newPin, "new-token"), listOf(h.id, h.name, h.address, h.fp, h.token))
        assertNull(core.link.pair)
        assertTrue("no session followed", sent.any { it.optString("t") == Proto.T.HELLO })
    }

    // The computer's side of a pairing, from its nonce to pair.ok with this id. The dial itself waits
    // for TLS at the listening socket, so its answers come in on a socket put in its place.
    private fun answerPairing(id: String): List<JSONObject> {
        val link = core.link
        val socket = RecordingSocket()
        lane.submit {
            (link.read("ws") as WebSocket).also { link.write("ws", socket) }.cancel()
            link.write("nw", "ab".repeat(16))
            link.write("seenFp", newPin)
        }.get(5, TimeUnit.SECONDS)
        val listener = Class.forName(Link::class.java.name + "\$Listener").declaredConstructors
            .first { it.parameterCount == 2 }.apply { isAccessible = true }.newInstance(link, null) as WebSocketListener
        listener.onMessage(socket, msg(Proto.T.PAIR_NONCE, "nonce" to "cd".repeat(16)).toString())
        lane.submit {}.get(5, TimeUnit.SECONDS)
        if (link.pair?.phase == "code") link.confirmCode()
        lane.submit {}.get(5, TimeUnit.SECONDS)
        assertEquals("waiting", link.pair?.phase)
        listener.onMessage(socket, msg(Proto.T.PAIR_OK, "macId" to id, "macName" to "Answering Mac", "os" to "mac", "token" to "new-token").toString())
        lane.submit {}.get(5, TimeUnit.SECONDS)
        ui.idle()
        return socket.frames.map { JSONObject(it) }
    }
}
