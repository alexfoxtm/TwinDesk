// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's screen and sound on the TV: the phone app's two pages (viewer.html, audio.html, copied in
// at build time) in the system WebView, which answers the computer's WebRTC offers. WebHost carries
// messages between the session and a page; Screen and Sound are the session's side of each.
package com.twindesk.tv

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.media.MediaCodecList
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import com.twindesk.android.msg
import org.json.JSONObject

class WebHost(ctx: Context, private val page: String, private val tv: Tv) {
    private val main = Handler(Looper.getMainLooper())
    private var ready = false
    // Set by destroy(). The page's callbacks run on the WebView's thread and may arrive afterwards:
    // a closed host must not touch its destroyed view or the session the page was showing.
    @Volatile var closed = false
        private set
    // The generation of the last offer delivered to the page (Screen puts viewerGeneration on
    // rtc.offer). Bridge captures it when a callback arrives, its own generation for mayServe:
    // TD.send/TD.move carry none. Set in deliver(), on the main thread.
    @Volatile private var offerGeneration = 0
    private val queue = mutableListOf<JSONObject>()
    private val decoders by lazy {
        runCatching { MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { !it.isEncoder } }.getOrDefault(emptyList())
    }

    @SuppressLint("SetJavaScriptEnabled")
    val view: WebView = WebView(ctx).apply {
        settings.javaScriptEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.allowFileAccess = true
        settings.domStorageEnabled = false
        setBackgroundColor(android.graphics.Color.BLACK)
        webChromeClient = object : WebChromeClient() {
            override fun getDefaultVideoPoster(): android.graphics.Bitmap =
                android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888).apply { eraseColor(android.graphics.Color.BLACK) }
            override fun onConsoleMessage(m: ConsoleMessage): Boolean { Log.i("TwinDeskTV", "web: ${m.message()}"); return true }
        }
        addJavascriptInterface(Bridge(), "TD")
        loadUrl("file:///android_asset/web/$page")
    }

    // What the pages call (viewer.js, audio.js). No TD.tr: the pages fall back to their English.
    private inner class Bridge {
        // The viewer's page acts on the session only while its host is attached (Screen); the audio
        // page has no viewer attachment and sends while its host is open.
        private fun serve(m: JSONObject, generation: Int) {
            if (page == "viewer.html") tv.screen.serve(this@WebHost, generation, m) else tv.send(m)
        }
        // On the main thread, where attach and detach run: the host is read and acted on together,
        // so a detach cannot slip between the check and the send. The generation is captured here,
        // when the page calls, not in the posted runnable: a re-attach and its new offer move the
        // session on in between, and a late runnable must not borrow the new offer's generation.
        @JavascriptInterface fun send(json: String) {
            val generation = offerGeneration
            main.post {
                if (closed) return@post
                runCatching { JSONObject(json) }.getOrNull()?.let { serve(it, generation) }
            }
        }
        // A mouse plugged into the TV over the picture: in.mm (kind 2); the others aren't used here.
        @JavascriptInterface fun move(kind: Int, a: Double, b: Double, smooth: Boolean) {
            if (kind != 2 || !a.isFinite() || !b.isFinite()) return
            val generation = offerGeneration
            main.post { if (!closed) tv.screen.serve(this@WebHost, generation, msg("in.mm", "x" to a, "y" to b)) }
        }
        @JavascriptInterface fun ready() = main.post { if (!closed) { ready = true; for (m in queue) deliver(m); queue.clear() } }.let { }
        @JavascriptInterface fun canDecodeVideo(codec: String, width: Int, height: Int, fps: Double): Boolean {
            if (closed) return false
            val mime = when (codec.lowercase()) {
                "video/h264" -> "video/avc"
                "video/h265", "video/hevc" -> "video/hevc"
                "video/vp8" -> "video/x-vnd.on2.vp8"
                "video/vp9" -> "video/x-vnd.on2.vp9"
                "video/av1" -> "video/av01"
                else -> return false
            }
            if (width !in 1..4096 || height !in 1..2160 || !fps.isFinite() || fps !in 1.0..120.0) return false
            return decoders.any { d -> runCatching { d.getCapabilitiesForType(mime).videoCapabilities?.areSizeAndRateSupported(width, height, fps) == true }.getOrDefault(false) }
        }
        // On the main thread, where attach and detach run: the host and generation are read and
        // acted on together, so a detach cannot slip between the check and the publication.
        @JavascriptInterface fun videoState(generation: Int, session: Int, playing: Boolean, w: Int, h: Int) {
            main.post { if (!closed) tv.screen.videoState(this@WebHost, generation, playing) }
        }
        @JavascriptInterface fun detail(generation: Int, session: Int, height: Int) {
            if (height !in 0..2160) return
            main.post { if (!closed) tv.screen.detail(this@WebHost, generation, msg("rtc.detail", "session" to session, "height" to height)) }
        }
        @JavascriptInterface fun videoMetrics(generation: Int, session: Int, w: Int, h: Int, fps: Int, kbps: Int, dropped: Long) {}
        @JavascriptInterface fun playing(w: Int, h: Int) {}
        @JavascriptInterface fun haptic() {}
    }

    fun post(m: JSONObject) = main.post {
        if (closed) return@post
        if (ready) deliver(m) else queue.add(m)
    }

    private fun deliver(m: JSONObject) {
        if (closed) return
        if (m.has("viewerGeneration")) offerGeneration = m.optInt("viewerGeneration")
        view.evaluateJavascript("window.tdRecv && window.tdRecv($m);", null)
    }

    // Idempotent: the host is closed at once (its callbacks and posts stop), and the view is torn
    // down on the main thread.
    fun destroy() {
        closed = true
        main.post {
            ready = false
            queue.clear()
            view.removeJavascriptInterface("TD")
            view.loadUrl("about:blank")
            view.destroy()
        }
    }
}

// What screen.policy tells the computer: the open viewer and its size, or that no one is watching.
internal object ScreenPolicy {
    fun fields(viewing: Boolean, width: Int, height: Int): List<Pair<String, Any>> =
        if (viewing) listOf("accept" to true, "width" to width, "height" to height) else listOf("accept" to false)
}

// The computer's screen: what it shares (screen.state), the viewer while ViewerActivity is open
// (screen.policy: stream to us at the TV's size, the computer sizes Extend to it), and opening the viewer
// when the computer starts sharing to the TV by itself.
class Screen(private val tv: Tv) {
    @Volatile var state: JSONObject? = null; private set
    @Volatile var viewing = false; private set
    @Volatile var playing = false
        private set
    private var host: WebHost? = null
    private var lastInfo: JSONObject? = null
    private var startedByUs = false
    private var wantStart = false
    private var generation = 0
    private var width = 0 // the open viewer's size, told again on each session
    private var height = 0

    val sharing get() = state?.optBoolean("on") == true
    private val remote get() = state?.optBoolean("remote", true) != false

    private fun opts() = msg("opts", "sound" to true, "pacing" to tv.store.value("pace", "fast"), "inputOn" to false, "name" to (tv.link.host?.name ?: "the computer"),
        "touch" to "pad", "speed" to 1.0, "tap" to true, "pen" to false, "penFast" to false, "ink" to false)

    private fun tellPolicy() { tv.send(msg("screen.policy", *ScreenPolicy.fields(viewing, width, height).toTypedArray())) }

    // Said on each session, open or not: a computer that hears nothing takes us for an old viewer that
    // is watching, and streams to nobody.
    fun onWelcome() = tellPolicy()

    fun attach(h: WebHost, w: Int, hpx: Int) {
        host = h
        viewing = true
        h.post(opts())
        lastInfo?.let { h.post(it) }
        state?.let { h.post(it) }
        width = w
        height = hpx
        tellPolicy()
        if (state == null) wantStart = true else startIfNeeded()
        tv.changed()
    }

    fun detach(h: WebHost) {
        if (host !== h) return
        host = null
        viewing = false
        playing = false
        generation++ // the detached page's callbacks carry the old generation: they publish nothing
        wantStart = false
        if (tv.link.connected) {
            tellPolicy()
            if (startedByUs && sharing) tv.send(msg("screen.ctl", "share" to false))
        }
        startedByUs = false
        tv.changed()
    }

    // The page's input (viewer.js send, move), from the WebView's thread via the main one: only the
    // attached host, in the generation of the offer it delivered, may act on the session. After a
    // detach and re-attach of the same WebView the generation has moved on, so the old offer's
    // send/move are refused until the new offer arrives.
    fun serve(h: WebHost, generation: Int, m: JSONObject) {
        if (!ViewerAttach.mayServe(host === h, h.closed, generation, this.generation)) return
        tv.send(m)
    }

    // The page's detail tier (viewer.js detail): as serve, and only in the generation of the offer
    // it is playing.
    fun detail(h: WebHost, generation: Int, m: JSONObject) {
        if (!ViewerAttach.mayPublish(host === h, h.closed, generation, this.generation)) return
        tv.send(m)
    }

    // The page's picture state (viewer.js videoState), from the WebView's thread via the main one.
    // Only the attached host, in the generation of the offer it is playing, may publish it.
    fun videoState(h: WebHost, generation: Int, playing: Boolean) {
        if (!ViewerAttach.mayPublish(host === h, h.closed, generation, this.generation)) return
        this.playing = playing
    }

    // Mirror to start with (the computer's screen as it is).
    private fun startIfNeeded() {
        wantStart = false
        if (!viewing || sharing || !remote) return
        startedByUs = true
        val want = tv.store.mode
        tv.send(msg("screen.ctl", "share" to true, "mode" to if (want in modes) want else if ("mirror" in modes) "mirror" else modes.firstOrNull() ?: "mirror"))
    }

    // The modes the computer offers (screen.state modes), both when it doesn't say.
    val modes: List<String> get() = state?.optJSONArray("modes")?.let { a -> (0 until a.length()).map { a.optString(it) }.filter { it == "mirror" || it == "extend" } }?.ifEmpty { null } ?: listOf("mirror", "extend")
    val mode: String get() = if (sharing) state?.optString("mode").orEmpty().ifEmpty { tv.store.mode } else tv.store.mode

    // Mirror or Extend (the Screen tab, the viewer's bar): kept for next time, and switched now while sharing.
    fun pick(mode: String) {
        tv.store.mode = mode
        if (tv.link.connected && sharing) tv.send(msg("screen.ctl", "share" to true, "mode" to mode))
        tv.changed()
    }

    // Back in the viewer: the computer stops sharing too (close: even when it doesn't let us start it).
    fun end() { if (tv.link.connected && sharing) tv.send(msg("screen.ctl", "share" to false, "close" to true)) }

    fun onClosed() {
        state = null
        lastInfo = null
        startedByUs = false
        host?.post(msg("stream.stop"))
    }

    fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            "screen.state" -> {
                val was = state
                state = m
                host?.post(m)
                if (was != null && !was.optBoolean("on") && m.optBoolean("on") && !viewing && !startedByUs) open()
                if (wantStart) startIfNeeded()
                tv.changed()
            }
            // Link parses a fresh object per message. This branch alone consumes the offer.
            "rtc.offer" -> host?.post(m.put("viewerGeneration", ++generation))
            "stream.info" -> { lastInfo = m; host?.post(m) }
            "stream.stop" -> { playing = false; host?.post(m); tv.changed() }
            "rtc.ice", "stream.input" -> host?.post(m)
            else -> return false
        }
        return true
    }

    // The computer started sharing by itself (its Share screen, this TV picked): the viewer opens.
    // Android lets an app start an activity from the background only with Display over other apps;
    // without it the picture waits for the TV app to be opened (its Show screen button).
    private fun open() {
        if (!tv.webViewOk || !tv.store.autoShow) return
        val ctx = tv.ctx
        runCatching { ctx.startActivity(Intent(ctx, ViewerActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}

// The computer's sound here (audio m2w): audio.html in a WebView with no window answers its offers.
class Sound(private val tv: Tv) {
    private var host: WebHost? = null
    @Volatile var playing = false; private set

    fun sendPolicy() {
        val on = tv.store.sound && tv.webViewOk
        tv.send(msg("audio.policy", "accept" to on))
        if (!on) stop()
    }

    fun volume() { host?.post(msg("volume", "v" to tv.store.volume / 100.0)) }

    fun stop() {
        host?.destroy()
        host = null
        if (playing) { playing = false; tv.changed() }
    }

    fun onMessage(t: String, m: JSONObject): Boolean {
        if (!t.startsWith("audio.") || m.optString("dir") != "m2w") return false
        when (t) {
            "audio.offer" -> {
                if (!tv.store.sound || !tv.webViewOk) return true
                val h = host ?: WebHost(tv.ctx, "audio.html", tv).also { host = it; it.post(msg("volume", "v" to tv.store.volume / 100.0)) }
                h.post(m)
                playing = true
                tv.changed()
            }
            "audio.stop" -> stop()
            else -> host?.post(m)
        }
        return true
    }
}
