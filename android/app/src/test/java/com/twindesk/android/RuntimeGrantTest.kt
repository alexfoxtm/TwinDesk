package com.twindesk.android

import android.Manifest
import android.app.Application
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Settings
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
class RuntimeGrantTest {
    private val mic = Manifest.permission.RECORD_AUDIO

    @Test fun firstRequestAndGrantFromSettingsReadTheCurrentPermission() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val app = RuntimeEnvironment.getApplication()
        val store = Store(activity)
        assertEquals(listOf(mic), RuntimeGrant.requestable(activity, store, listOf(mic)))

        RuntimeGrant.record(store, mic, false)
        shadowOf(app).grantPermissions(mic) // Settings changed the OS grant, independent of our stored denial.
        assertTrue(RuntimeGrant.granted(activity, mic))
        assertTrue(RuntimeGrant.requestable(activity, store, listOf(mic)).isEmpty())
    }

    @Test fun suppressedPromptOpensSettingsForThisApp() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val store = Store(activity)
        RuntimeGrant.record(store, mic, false)
        assertTrue(RuntimeGrant.requestable(activity, store, listOf(mic)).isEmpty())
        assertTrue(RuntimeGrant.requestable(deniedBefore = true, rationale = true))
        assertFalse(RuntimeGrant.granted(activity, mic))
        RuntimeGrant.openSettings(activity)
        val appDetails = shadowOf(activity).nextStartedActivity
        assertEquals(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, appDetails.action)
        assertEquals("package:${activity.packageName}", appDetails.dataString)

        RuntimeGrant.openSettings(activity, notifications = true)
        val notifications = shadowOf(activity).nextStartedActivity
        assertEquals(Settings.ACTION_APP_NOTIFICATION_SETTINGS, notifications.action)
        assertEquals(activity.packageName, notifications.getStringExtra(Settings.EXTRA_APP_PACKAGE))
    }

    @Test fun deniedPeerSoundStopsBeforeProjection() = withPeer { core, guest ->
        val app = RuntimeEnvironment.getApplication()
        for (suppressed in listOf(false, true)) {
            RuntimeGrant.record(core.store, mic, granted = !suppressed)
            val before = core.version.value
            val activity = openSound(app)
            if (!suppressed) {
                assertNull("Android is not prompted before the explanation", shadowOf(activity).lastRequestedPermission)
                click(semantics(activity), "Allow")
                assertEquals(2, nextForResult(activity)?.requestCode)
                activity.onRequestPermissionsResult(2, arrayOf(mic), intArrayOf(PackageManager.PERMISSION_DENIED))
            }
            assertNull("denied audio must not start the projection prompt", nextForResult(activity))
            assertFalse(PeerScreen.standaloneSoundActive)
            assertTrue(activity.isFinishing)
            assertTrue(core.version.value > before)
            assertTrue(PeerScreen.soundError.isNotEmpty())
        }

        // The same denial after the pairing was replaced: no prompt, no service, new request kept.
        RuntimeGrant.record(core.store, mic, granted = true)
        val activity = openSound(app)
        click(semantics(activity), "Allow")
        assertEquals(2, nextForResult(activity)?.requestCode)
        replaceGuest(core, guest, "a-newer-pairing")
        PeerScreen.asked(core.peer, 1600)
        drain(app)
        activity.onRequestPermissionsResult(2, arrayOf(mic), intArrayOf(PackageManager.PERMISSION_DENIED))
        assertNull("a replaced pairing gets no projection prompt", nextForResult(activity))
        assertNull("a replaced pairing starts no service", shadowOf(activity).nextStartedService)
    }

    @Test fun screenRequestedDuringMicPromptSurvivesDenial() = withPeer { core, guest ->
        val app = RuntimeEnvironment.getApplication()
        val result = PeerGrantActivity::class.java.getDeclaredMethod(
            "onActivityResult", Int::class.javaPrimitiveType, Int::class.javaPrimitiveType, Intent::class.java,
        ).apply { isAccessible = true }
        for (videoContinues in listOf(true, false)) {
            PeerScreen.screenActive = false
            PeerScreen.remoteWantsAudio = false
            RuntimeGrant.record(core.store, mic, granted = true)
            val activity = openSound(app)
            click(semantics(activity), "Allow")
            assertEquals(2, nextForResult(activity)?.requestCode)
            PeerScreen.asked(core.peer, 1600)
            drain(app)
            PeerScreen.screenActive = true
            PeerScreen.remoteWantsAudio = true
            activity.onRequestPermissionsResult(2, arrayOf(mic), intArrayOf(PackageManager.PERMISSION_DENIED))
            assertEquals("video still needs its own projection consent", 1, nextForResult(activity)?.requestCode)
            assertTrue(PeerScreen.screenActive)
            assertFalse(PeerScreen.standaloneSoundActive)
            assertTrue(core.store.flag("permission.denied.$mic", false))

            // If video was cancelled meanwhile, the OS result cannot start a service.
            PeerScreen.screenActive = videoContinues
            result.invoke(activity, 1, Activity.RESULT_OK, Intent())
            val service = shadowOf(activity).nextStartedService
            if (videoContinues) assertEquals(PeerCaptureService::class.java.name, service?.component?.className)
            else assertNull("a late projection result must not start a service", service)
        }

        // A projection answer for a pairing replaced meanwhile: no service, new request kept.
        PeerScreen.screenActive = false
        RuntimeGrant.record(core.store, mic, granted = true)
        val activity = openSound(app)
        click(semantics(activity), "Allow")
        assertEquals(2, nextForResult(activity)?.requestCode)
        replaceGuest(core, guest, "a-newer-pairing")
        PeerScreen.asked(core.peer, 1600)
        drain(app)
        activity.onRequestPermissionsResult(2, arrayOf(mic), intArrayOf(PackageManager.PERMISSION_DENIED))
        assertNull("a replaced pairing gets no projection prompt", nextForResult(activity))
        result.invoke(activity, 1, Activity.RESULT_OK, Intent())
        assertNull("a replaced pairing starts no service", shadowOf(activity).nextStartedService)
        assertTrue("the new pairing's request stays", PeerScreen.screenActive)
    }

    // The explanation comes before Android's microphone prompt: no request until Allow, then one.
    @Test fun peerSoundIsExplainedBeforeAndroidAsks() = withPeer { _, _ ->
        val activity = openSound(RuntimeEnvironment.getApplication())
        assertNull("Android is not prompted before the explanation", shadowOf(activity).lastRequestedPermission)
        val all = semantics(activity).flatMap(::textsOf)
        assertTrue("the purpose is said: $all", all.contains(permissionPurpose("peerSound")))
        click(semantics(activity), "Allow")
        assertEquals("Allow is the path to Android's prompt", 2, shadowOf(activity).lastRequestedPermission?.requestCode)
    }

    // Not now requests nothing, and the sound stays off.
    @Test fun peerSoundNotNowRequestsNothing() = withPeer { _, _ ->
        val activity = openSound(RuntimeEnvironment.getApplication())
        click(semantics(activity), "Not now")
        assertNull("Not now never prompts", shadowOf(activity).lastRequestedPermission)
        assertTrue("nothing is captured", !PeerScreen.standaloneSoundActive)
        assertTrue("the activity closes", activity.isFinishing)
    }

    // Back is Not now: no request, and the sound request is cleared rather than left active.
    @Test fun peerSoundBackClearsTheRequest() = withPeer { _, _ ->
        val activity = openSound(RuntimeEnvironment.getApplication())
        activity.onBackPressedDispatcher.onBackPressed()
        assertNull("Back never prompts", shadowOf(activity).lastRequestedPermission)
        assertFalse("Back clears the sound request like Not now", PeerScreen.standaloneSoundActive)
        assertTrue("the activity closes", activity.isFinishing)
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

    // The consent-launch Intent can sit in the activity's own queue; skip only that entry.
    private fun nextForResult(activity: Activity): org.robolectric.shadows.ShadowActivity.IntentForResult? {
        val shadow = shadowOf(activity)
        while (true) {
            val next = shadow.peekNextStartedActivityForResult() ?: return null
            if (next.requestCode == -1 && next.intent.component?.className == PeerGrantActivity::class.java.name) {
                shadow.nextStartedActivityForResult
                continue
            }
            return shadow.nextStartedActivityForResult
        }
    }

    // A recreated prompt keeps the request it opened for, even when the Intent delivered now names
    // a newer pairing. A reconnect of the same pairing still matches by proof.
    @Test fun aRecreatedPromptDoesNotAdoptANewerPairing() = withPeer { core, guest ->
        val app = RuntimeEnvironment.getApplication()
        RuntimeGrant.record(core.store, mic, granted = false)
        val controller = openSoundController(app)
        val state = android.os.Bundle()
        controller.saveInstanceState(state)
        replaceGuest(core, guest, "a-newer-pairing")
        PeerScreen.asked(core.peer, 1600)
        val newIntent = shadowOf(app).nextStartedActivity

        val recreated = Robolectric.buildActivity(PeerGrantActivity::class.java, newIntent).create(state).get()

        assertTrue("a recreated prompt adopted the newer pairing", recreated.isFinishing)
        assertNull("a recreated prompt asked for the newer pairing", nextForResult(recreated))
    }

    // STOP is a second Intent on a running service: it must not overwrite the grant the service was
    // started for, or its destruction skips the cleanup it owns and sound stays marked active.
    @Test fun aStopIntentKeepsTheServicesOwnGrant() = withPeer { core, guest ->
        val service = Robolectric.buildService(PeerCaptureService::class.java).create().get()
        service.write("peer", core.peer)
        service.write("startedFor", CaptureGrant(guest.id, core.peer.pairingProof()))
        PeerScreen.standaloneSoundActive = true

        service.onStartCommand(Intent(core.ctx, PeerCaptureService::class.java).setAction(PeerCaptureService.STOP), 0, 0)
        service.onDestroy()

        assertFalse("the STOP intent erased the service's grant and left sound active", PeerScreen.standaloneSoundActive)
    }

    // The production start: startStandaloneSound binds the request, then Android delivers the
    // consent Intent it started.
    private fun openSound(app: Application): PeerGrantActivity = openSoundController(app).get()

    private fun openSoundController(app: Application): org.robolectric.android.controller.ActivityController<PeerGrantActivity> {
        PeerScreen.startStandaloneSound(Core.get(app).peer, app)
        val intent = shadowOf(app).nextStartedActivity
        return Robolectric.buildActivity(PeerGrantActivity::class.java, intent).setup()
    }

    private fun drain(app: Application) { shadowOf(app).nextStartedActivity }

    private fun replaceGuest(core: Core, guest: Host, tokenHash: String) {
        core.store.setPrefsString(
            "peerGuests",
            JSONObject().put(guest.id, JSONObject().put("name", "Phone").put("tokenHash", tokenHash).put("at", 0)).toString(),
        )
    }

    private fun withPeer(test: (Core, Host) -> Unit) {
        val context = RuntimeEnvironment.getApplication()
        val core = core(context)
        val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }
        val previous = instance.get(null)
        instance.set(null, core)
        // A connected host with a real saved guest, no socket or network listeners.
        val guest = Host("phone", "Phone", "android", "192.0.2.1", PeerServer.PEER_PORT, "fp", "token", 0)
        core.store.putHost(guest, Peer.HOSTS)
        core.store.setPrefsString(
            "peerGuests",
            JSONObject().put(guest.id, JSONObject().put("name", "Phone")
                .put("tokenHash", Proto.sha256("guest-token".toByteArray()).hex()).put("at", 0)).toString(),
        )
        Peer::class.java.getDeclaredField("role").apply { isAccessible = true }.set(core.peer, "host")
        Peer::class.java.getDeclaredField("peerId").apply { isAccessible = true }.set(core.peer, guest.id)
        Peer::class.java.getDeclaredField("peerName").apply { isAccessible = true }.set(core.peer, "Phone")
        try {
            test(core, guest)
        } finally {
            PeerScreen.stopAll(core.peer)
            shadowOf(Looper.getMainLooper()).idle()
            PeerScreen.standaloneSoundActive = false
            PeerScreen.screenActive = false
            PeerScreen.remoteWantsAudio = false
            PeerScreen.soundError = ""
            instance.set(null, previous)
            core.timers.shutdownNow()
            core.bg.shutdownNow()
        }
    }
}
