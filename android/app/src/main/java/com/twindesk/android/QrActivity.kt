// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pairing by the computer's QR code (Connection › Pair with a QR code there), next to Nearby and
// the code, which stay as they are: twindesk://pair?id=…&n=<name>&a=<address,address>&p=<port>&k=<nonce>.
// Reached two ways: the phone's camera app opening the link, or Scan QR code in TwinDesk (Google's
// code scanner, where the phone has it). Then Core.connectQr: the first address that answers, and
// only Allow on the computer (its nonce), or a computer already paired just connects.
// The nonce proves the phone to the computer, never the computer to the phone, and any page or chat
// can carry a link. So a link from outside for a computer not paired yet asks here first.
package com.twindesk.android

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.twindesk.android.embedded.EmbeddedOffer
import java.util.concurrent.atomic.AtomicReference

class QrActivity : Activity() {
    companion object {
        // The link Scan QR code just read, which pairs without asking. Kept here in the process and
        // spent by the next start of this activity: an intent extra could be set by any app.
        private val scanned = AtomicReference<String?>(null)

        private val HIDDEN = setOf(CharCategory.CONTROL, CharCategory.FORMAT, CharCategory.LINE_SEPARATOR, CharCategory.PARAGRAPH_SEPARATOR)

        // A scanned text: true when it was TwinDesk's and it's going.
        fun open(ctx: Context, text: String): Boolean {
            val u = runCatching { Uri.parse(text.trim()) }.getOrNull() ?: return false
            if (u.scheme != "twindesk" || u.host != "pair") return false
            scanned.set(u.toString())
            ctx.startActivity(Intent(ctx, QrActivity::class.java).setData(u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return true
        }
    }

    private var mayPair = false
    private var dialog: AlertDialog? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val u = intent?.data
        val pass = scanned.getAndSet(null) // spent whatever this link is
        // The answer carries over a rotation only in memory: a restored activity asks again.
        mayPair = u != null && pass == u.toString() || lastNonConfigurationInstance == true
        if (u?.isHierarchical == false) {
            finish()
            return
        }
        if (u != null && ("ts" in u.queryParameterNames || u.getQueryParameter("ts") != null)) {
            val offer = if (u.scheme == "twindesk" && u.host == "pair") EmbeddedOffer.parse(u) else null
            if (offer == null) {
                Toast.makeText(this, tr("That isn’t a TwinDesk pairing code"), Toast.LENGTH_SHORT).show()
                finish()
                return
            }
            val core = Core.get(this)
            val go = { pairEmbedded(offer) }
            if (mayPair || core.canReconnectEmbedded(offer)) go() else ask(offer.name, listOf(offer.node), go)
            return
        }
        val id = u?.getQueryParameter("id").orEmpty().take(64)
        val port = u?.getQueryParameter("p")?.toIntOrNull() ?: 0
        val addrs = u?.getQueryParameter("a").orEmpty().split(',').map { it.trim() }.filter { it.matches(Regex("[0-9a-fA-F.:]{3,45}")) }.take(6)
        val nonce = u?.getQueryParameter("k").orEmpty().take(64)
        val name = u?.getQueryParameter("n").orEmpty().take(64)
        if (u?.scheme != "twindesk" || u.host != "pair" || id.isEmpty() || addrs.isEmpty() || port !in 1..65535) {
            Toast.makeText(this, tr("That isn’t a TwinDesk pairing code"), Toast.LENGTH_SHORT).show()
            finish()
            return
        }
        val go = { connect(id, addrs, port, nonce, name) }
        // A computer already paired connects (its certificate is checked): nothing new is trusted.
        if (mayPair || Core.get(this).hosts().any { it.id == id }) go() else ask(name, addrs, go)
    }

    // Every address of the link, as it is: the first that answers is the one used.
    private fun ask(name: String, addrs: List<String>, pair: () -> Unit) {
        dialog = MaterialAlertDialogBuilder(this, com.google.android.material.R.style.Theme_Material3_DayNight_Dialog_Alert)
            .setTitle(tr("Pair a computer"))
            .setMessage(tr("Pair with {name} at {address}?", "name" to shownName(name).ifEmpty { tr("the computer") }, "address" to addrs.joinToString(", ")))
            .setPositiveButton(tr("Pair")) { _, _ -> mayPair = true; pair() }
            .setNegativeButton(tr("Cancel")) { _, _ -> finish() }
            .setOnCancelListener { finish() } // Back, or a tap outside
            .show()
    }

    // The name comes from the link: one short line, with no characters that move the text around it.
    private fun shownName(name: String): String {
        val plain = name.map { if (it.category in HIDDEN) ' ' else it }.joinToString("").trim()
        return if (plain.length > 40) plain.take(40) + "…" else plain
    }

    override fun onRetainNonConfigurationInstance(): Any = mayPair

    override fun onDestroy() {
        dialog?.dismiss() // rebuilt (rotation): the new one asks again
        dialog = null
        super.onDestroy()
    }

    private fun pairEmbedded(offer: EmbeddedOffer) {
        val core = Core.get(this)
        if (!core.pairEmbedded(offer, mayPair = mayPair)) {
            Toast.makeText(this, tr("Can’t pair over TwinDesk Network. Check that both devices are signed in and scan a fresh code."), Toast.LENGTH_LONG).show()
        } else runCatching { TwinService.start(this) }
        showTwinDesk(connection = true)
    }

    private fun connect(id: String, addrs: List<String>, port: Int, nonce: String, name: String) {
        runCatching { TwinService.start(this) }
        val core = Core.get(this)
        val allowed = mayPair
        val shown = shownName(name)
        core.bg.execute {
            val ok = core.connectQr(id, addrs, port, nonce, name, mayPair = allowed)
            runOnUiThread {
                Toast.makeText(this, if (ok) tr("Pairing with {name}. Allow it there.", "name" to shown.ifEmpty { tr("your computer") }) else tr("Can’t reach {name}. Is the phone on the same Wi-Fi?", "name" to shown.ifEmpty { tr("the computer") }), Toast.LENGTH_LONG).show()
                showTwinDesk()
            }
        }
    }

    private fun showTwinDesk(connection: Boolean = false) {
        val launch = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        if (connection) launch.putExtra("tab", Tab.Connection.name)
        startActivity(launch)
        finish()
    }
}
