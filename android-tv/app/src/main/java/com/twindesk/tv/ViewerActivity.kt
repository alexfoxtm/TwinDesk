// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's screen on the TV, full screen: viewer.html in the WebView (Screen in Web.kt streams to it at
// the TV's size). OK on the remote shows a small bar (Mirror, Extend, Stop sharing); Back hides it, or
// closes the picture (sharing stops if this TV started it).
package com.twindesk.tv

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout

class ViewerActivity : Activity() {
    private lateinit var tv: Tv
    private var host: WebHost? = null
    private var attached = false
    // The attach posted from onStart carries this generation: onStop and onDestroy move it on, so a
    // post that runs after the viewer stopped (or its WebView closed) does not touch the session.
    private var generation = 0
    private var started = false
    private lateinit var bar: LinearLayout
    private lateinit var mirror: Button
    private lateinit var extend: Button
    private lateinit var stop: Button
    // The remote's keys: the bar owns them while it is open, the picture otherwise.
    private val input = ViewerInput(
        setOf(KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_DPAD_UP),
        KeyEvent.KEYCODE_BACK,
    )

    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_FULLSCREEN)
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        tv = Tv.get(this)
        val h = WebHost(this, "viewer.html", tv)
        host = h
        h.view.isFocusable = false // the remote's keys are this activity's (the bar), not the page's
        val d = resources.displayMetrics.density
        bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setBackgroundColor(0xCC111114.toInt())
            setPadding((16 * d).toInt(), (10 * d).toInt(), (16 * d).toInt(), (10 * d).toInt())
            visibility = View.GONE
        }
        fun btn(label: String, click: () -> Unit) = Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 18f
            setTextColor(resources.getColorStateList(R.color.button_text, theme))
            setBackgroundResource(R.drawable.button)
            setPadding((20 * d).toInt(), (8 * d).toInt(), (20 * d).toInt(), (8 * d).toInt())
            setOnClickListener { click(); input.barAction(); bar.visibility = View.GONE }
        }.also { bar.addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins((6 * d).toInt(), 0, (6 * d).toInt(), 0) }) }
        mirror = btn("Mirror") { tv.screen.pick("mirror") }
        extend = btn("Extend") { tv.screen.pick("extend") }
        stop = btn("Stop sharing") { tv.screen.end(); finish() }
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        root.addView(h.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(bar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply { bottomMargin = (24 * d).toInt() })
        setContentView(root)
    }

    override fun onStart() {
        super.onStart()
        started = true
        tv.shown(true)
        val h = host ?: return
        val asked = ++generation
        h.view.post {
            if (!ViewerAttach.mayAttach(started, h.closed, asked, generation)) return@post
            if (attached || h.view.width <= 0) return@post
            attached = true
            // Landscape, as the computers' virtual monitors expect.
            tv.screen.attach(h, maxOf(h.view.width, h.view.height), minOf(h.view.width, h.view.height))
        }
    }

    override fun onStop() {
        started = false
        generation++ // a posted attach from onStart must not run after this
        host?.let { tv.screen.detach(it) }
        attached = false
        tv.shown(false)
        super.onStop()
    }

    override fun onDestroy() {
        started = false
        generation++
        host?.destroy()
        host = null
        super.onDestroy()
    }

    override fun dispatchKeyEvent(e: KeyEvent): Boolean {
        val down = e.action == KeyEvent.ACTION_DOWN
        if ((down || e.action == KeyEvent.ACTION_UP) && input.key(down, e.keyCode, e.repeatCount)) {
            bar.visibility = if (input.barShown) View.VISIBLE else View.GONE
            if (input.barShown) {
                // The bar says which mode is on and which the computer offers, then takes the keys.
                A11y.viewerMode(tv.screen.mode, tv.screen.modes, mirror, extend)
                listOf(mirror, extend, stop).firstOrNull { it.isEnabled }?.requestFocus()
            }
            return true
        }
        return super.dispatchKeyEvent(e)
    }

    // A Back or OK sequence cut in half by another window must not swallow the next key.
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) input.focusLost()
    }
}
