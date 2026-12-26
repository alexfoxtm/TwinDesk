// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk's implementation of LocalSend Protocol v2.2 (https://github.com/localsend/protocol, MIT,
// Copyright (c) 2022-2024 Tien Do Nam). No LocalSend code is used. TwinDesk is not affiliated with
// LocalSend.
//
// The transport core for files with LocalSend-compatible apps, the same as shared/localsend/core.js
// on the computers. Nothing of Android is used here (java.net, javax.net.ssl, org.json), so it also
// runs on a plain JVM; LocalSend.kt is the phone around it (the switch, Downloads, the question).
//
// What it does not speak, and says so (LsPeer.why): "plain" a device with encryption off (HTTP),
// "v1" protocol v1, "newer" a major version after 2. Not here: the browser download API (section 5)
// and the address scan of section 3.2 (a device is added by its address instead: probe()).
package com.twindesk.android

import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.BindException
import java.net.DatagramPacket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.Socket
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Principal
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLException
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509ExtendedKeyManager
import javax.net.ssl.X509TrustManager

class LsException(val code: String, message: String = code) : IOException(message)

// A device as it says it is. verified: its certificate was seen at that address and is that fingerprint.
data class LsPeer(
    val id: String, val alias: String, val deviceModel: String, val deviceType: String, val fingerprint: String,
    val ip: String, val port: Int, val protocol: String, val version: String, val why: String,
    val verified: Boolean = false, val seen: Long = System.currentTimeMillis(),
) {
    val supported: Boolean get() = why.isEmpty()
}

// What a device asks to send. fingerprint: the certificate it showed on that connection ("" when it
// showed none: then verified is false and nobody knows which device it is). known: the person here
// took files from that certificate's device, or sent it files, before. imitates: its name is that
// of another device, a known one or one proven on this network. The name is its own word always.
data class LsOffer(
    val id: String, val ip: String, val alias: String, val deviceModel: String, val fingerprint: String, val known: Boolean,
    val names: List<String>, val files: Int, val total: Long, val text: String, val at: Long = System.currentTimeMillis(),
    val verified: Boolean = false, val imitates: Boolean = false,
)

// state: waiting (for the other person) | running | done | declined | cancelled | failed (error says why).
data class LsTransfer(
    val id: String, val incoming: Boolean, val peer: String, val ip: String, val names: List<String>, val files: Int,
    val total: Long, val done: Long, val state: String, val error: String = "", val arrived: Int = 0,
    val saved: List<String> = emptyList(), val at: Long = System.currentTimeMillis(),
) {
    val live: Boolean get() = state == "waiting" || state == "running"
}

// One file to send: its name (folders with "/"), its size and how to read it.
class LsSource(val name: String, val size: Long, val type: String, val sha256: String = "", val open: () -> InputStream)

// Each occupied name also records the first suffix not yet tried for that original.
internal class LsSourceNames {
    private val nextIndex = HashMap<String, Int>()

    fun next(original: String): String {
        var i = nextIndex[original]
        if (i == null) {
            nextIndex[original] = 2
            return original
        }
        val stem = original.substringBeforeLast('.')
        val extension = original.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }
        var name: String
        do { name = "$stem ${i++}$extension" } while (name in nextIndex)
        nextIndex[original] = i
        nextIndex[name] = 2
        return name
    }
}

// Written under the session lock, once for each committed file. A snapshot keeps a fixed
// prefix of the append-only array, so later arrivals cannot change a previous event.
internal class LsReceipts(val total: Int) {
    var arrived = 0
        private set
    private val paths = arrayOfNulls<String>(total)
    private var count = 0

    fun commit(where: String, inFolder: Boolean): Boolean {
        if (!inFolder || count == 0) paths[count++] = where
        return ++arrived == total
    }

    fun saved(): List<String> = object : AbstractList<String>() {
        override val size = count
        override fun get(index: Int): String {
            if (index !in indices) throw IndexOutOfBoundsException()
            return paths[index]!!
        }
    }
}

// Where accepted files go. The names it gets are already safe (Ls.splitName).
interface LsSink {
    fun free(): Long // bytes free there, or -1 when it can't be known
    fun open(session: String, folder: List<String>, name: String, type: String): LsOut
}

interface LsOut {
    val out: OutputStream
    fun commit(): String // the file is whole: keep it; → where it is
    fun discard()
}

interface LsEvents {
    fun changed()
    fun offer(o: LsOffer)
    fun offerEnd(id: String, accepted: Boolean, why: String)
    fun transfer(t: LsTransfer)
}

class LsOptions(
    var port: Int = Ls.PORT, var bind: String? = null, var multicast: Boolean = true,
    var deviceModel: String = "", var deviceType: String = "mobile",
    var approvalMs: Long = 60_000, var cooldownMs: Long = 10_000,
    var allow: (InetAddress) -> Boolean = Ls::isLocalAddress,
    var allowLocal: (InetAddress) -> Boolean = Ls::isLocalAddress, // which of this device's own addresses take connections
    var log: (String) -> Unit = {}, // what went wrong, for the app's log: never file contents or tokens
)

// UTF-8 width of the platform encoder: an unpaired surrogate is one '?' byte.
internal fun utf8Bytes(s: String): Int {
    var n = 0
    var i = 0
    val len = s.length
    while (i < len) {
        val c = s[i].code
        when {
            c <= 0x7f -> n += 1
            c <= 0x7ff -> n += 2
            c < 0xd800 || c > 0xdfff -> n += 3
            i + 1 < len && c <= 0xdbff && s[i + 1].code in 0xdc00..0xdfff -> {
                n += 4
                i++
            }
            else -> n += 1
        }
        i++
    }
    return n
}

// Shared with Files. Count whole code points up to the byte budget, using the platform
// encoder's replacement width for an isolated surrogate.
internal fun utf8Prefix(s: String, max: Int, end: Int = s.length): String {
    var left = max
    var i = 0
    while (i < end) {
        val cp = s.codePointAt(i)
        left -= when {
            cp < 0x80 -> 1
            cp < 0x800 -> 2
            cp in 0xd800..0xdfff -> 1
            cp < 0x10000 -> 3
            else -> 4
        }
        if (left < 0) break
        i += Character.charCount(cp)
    }
    return s.substring(0, i)
}

object Ls {
    const val PORT = 53317
    const val GROUP = "224.0.0.167"
    const val VERSION = "2.2"
    const val API = "/api/localsend/v2"

    const val ANSWER_WAIT_MS = 120_000 // how long we wait for the other side's person
    const val CONNECT_MS = 6000
    const val IO_MS = 30_000
    const val SESSION_IDLE_MS = 10 * 60_000L
    const val ANNOUNCE_S = 30L
    const val PEER_TTL_MS = 150_000L
    const val VERIFY_EVERY_MS = 5000L
    const val PROGRESS_MS = 150L
    const val MAX_JSON = 4 * 1024 * 1024
    const val MAX_SMALL_JSON = 64 * 1024
    const val MAX_FILES = 5000
    const val MAX_DEPTH = 32
    const val MAX_NAME_BYTES = 200
    const val MAX_PEERS = 64
    const val MAX_PENDING = 3
    const val MAX_OFFERING = 2 // per address: offers still being read
    const val MAX_KNOWN = 256 // devices remembered as ones the person here exchanged files with
    const val MAX_SESSIONS = 4
    const val MAX_CONNECTIONS = 64
    const val MAX_CONNECTIONS_PER_IP = 12
    const val MAX_VERIFYING = 8
    const val SPACE_MARGIN = 64L * 1024 * 1024
    val DEVICE_TYPES = listOf("mobile", "desktop", "web", "headless", "server")

    private val random = SecureRandom()
    private val CONTROL = Regex("[\\u0000-\\u001f\\u007f-\\u009f]")
    // Characters that reorder or hide text: with them a name reads as another one ("fdp.exe" shown
    // as "exe.pdf", or a name that only looks like a known device's).
    private val HIDDEN = Regex("[\\u061c\\u200b\\u200e\\u200f\\u202a-\\u202e\\u2060-\\u206f\\ufeff]")
    private val UNSEEN = Regex("[\\p{C}\\p{Z}]")
    private val FORBIDDEN = Regex("[<>:\"|?*]")
    private val RESERVED = Regex("^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])$")
    private val FP = Regex("^[0-9a-fA-F]{64}$")

    fun hex(b: ByteArray): String = b.toHexString()
    fun unhex(s: String): ByteArray = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    fun sha256(b: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(b)
    fun fingerprintOf(der: ByteArray): String = hex(sha256(der))
    fun isFp(s: String?): Boolean = s != null && FP.matches(s)
    fun token(): String = ByteArray(18).also { random.nextBytes(it) }.let(::hex)
    fun clip(v: String?, n: Int): String = (v ?: "").replace(CONTROL, " ").replace(HIDDEN, "").trim().take(n)
    // What two names that read the same have in common: no case, no spaces, nothing invisible.
    fun skeleton(v: String?): String = java.text.Normalizer.normalize(v ?: "", java.text.Normalizer.Form.NFKC).replace(UNSEEN, "").lowercase(Locale.ROOT)

    // Only the networks LocalSend is for: private, link-local, carrier NAT (a tailnet) and this device.
    fun isLocalAddress(addr: InetAddress): Boolean {
        val b = (addr as? Inet4Address)?.address ?: return false
        val a = b[0].toInt() and 0xff
        val c = b[1].toInt() and 0xff
        return a == 10 || a == 127 || (a == 172 && c in 16..31) || (a == 192 && c == 168) || (a == 169 && c == 254) || (a == 100 && c in 64..127)
    }

    private fun utf8(s: String) = utf8Bytes(s)

    // One path segment as it may be stored on a phone or a computer.
    fun cleanSegment(raw: String): String {
        var name = java.text.Normalizer.normalize(raw, java.text.Normalizer.Form.NFC)
            .replace(CONTROL, "_").replace(HIDDEN, "_").replace(FORBIDDEN, "_")
            .replace('/', '_').replace('\\', '_').trim().trimEnd('.', ' ')
        if (utf8(name) > MAX_NAME_BYTES) {
            val dot = name.lastIndexOf('.')
            val end = if (dot > 0 && name.length - dot <= 16) dot else name.length
            val extension = name.substring(end)
            name = (utf8Prefix(name, MAX_NAME_BYTES - utf8(extension), end) + extension).trimEnd('.', ' ')
            if (name.isEmpty()) name = "file" // the part that fit was only dots and spaces
        }
        val stem = name.substringBefore('.').trimEnd().uppercase(Locale.ROOT)
        return if (RESERVED.matches(stem)) "_$name" else name
    }
    // A LocalSend fileName ("holiday/day 1/a.jpg", or with backslashes) → its folders and its name.
    // Never a path that leaves the folder: ".", ".." and empty segments are gone.
    fun splitName(raw: String?): Pair<List<String>, String> {
        val parts = raw.orEmpty().split('/', '\\').map(::cleanSegment).filter(String::isNotEmpty)
        return parts.dropLast(1).take(MAX_DEPTH) to (parts.lastOrNull() ?: "file")
    }
    // What a version string means to us: "" (we speak it), or why not.
    fun versionWhy(v: String): String = when (v.substringBefore('.').toIntOrNull()) {
        2 -> ""
        1 -> "v1"
        else -> "newer"
    }

    fun peerId(fingerprint: String, ip: String, port: Int): String =
        if (isFp(fingerprint)) "cert:${fingerprint.lowercase(Locale.ROOT)}" else "addr:$ip:$port"

    fun str(o: JSONObject, k: String): String = if (o.isNull(k)) "" else o.optString(k, "")

    // What a device says about itself (an announce, /register, /info, prepare-upload's info) as a
    // peer, or null when it isn't usable. Nothing here is proven: `verified` is set by the TLS check.
    fun peerFrom(dto: JSONObject?, ip: String, fallbackPort: Int = PORT): LsPeer? {
        if (dto == null) return null
        val alias = clip(str(dto, "alias"), 64)
        if (alias.isEmpty()) return null
        val protocol = if (str(dto, "protocol").lowercase(Locale.ROOT) == "http") "http" else "https"
        val port = dto.optInt("port", 0).takeIf { it in 1..65535 } ?: fallbackPort
        // Over HTTPS the fingerprint is the certificate's hash; over HTTP it's any string the device made up.
        val said = str(dto, "fingerprint")
        if (protocol == "https" && !isFp(said)) return null
        val fingerprint = if (protocol == "https") said.lowercase(Locale.ROOT) else clip(said, 128)
        val version = clip(str(dto, "version"), 16).ifEmpty { "2.0" }
        val why = if (protocol == "http") "plain" else versionWhy(version)
        return LsPeer(peerId(fingerprint, ip, port), alias, clip(str(dto, "deviceModel"), 64), str(dto, "deviceType").takeIf { it in DEVICE_TYPES } ?: "desktop", fingerprint, ip, port, protocol, version, why)
    }

    // True when a peer held as HTTPS is described again as HTTP. The caller keeps the entry it has.
    fun downgrades(known: LsPeer?, update: LsPeer): Boolean =
        known?.protocol == "https" && update.protocol == "http"

    fun parse(body: ByteArray): JSONObject? = runCatching { JSONObject(String(body, Charsets.UTF_8)) }.getOrNull()
}

// ---- The identity: a self-signed certificate; its SHA-256 is the LocalSend fingerprint ----

class LsIdentity(val key: PrivateKey, val cert: X509Certificate) {
    val fingerprint: String = Ls.fingerprintOf(cert.encoded)

    companion object {
        private fun tlv(tag: Int, vararg fields: ByteArray): ByteArray {
            val size = fields.sumOf { it.size }
            val encoded = java.io.ByteArrayOutputStream()
            encoded.write(tag)
            if (size < 128) {
                encoded.write(size)
            } else {
                val length = java.math.BigInteger.valueOf(size.toLong()).toByteArray()
                val offset = if (length[0] == 0.toByte()) 1 else 0
                encoded.write(0x80 or (length.size - offset))
                encoded.write(length, offset, length.size - offset)
            }
            for (field in fields) encoded.write(field)
            return encoded.toByteArray()
        }
        private fun utc(ms: Long): ByteArray {
            val format = SimpleDateFormat("yyyyMMddHHmmss'Z'", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("UTC")
            }
            val time = format.format(Date(ms))
            val short = time.take(4).toInt() in 1950..2049
            return tlv(if (short) 0x17 else 0x18,
                (if (short) time.drop(2) else time).toByteArray(Charsets.US_ASCII))
        }
        private fun certOf(der: ByteArray) = CertificateFactory.getInstance("X.509").generateCertificate(der.inputStream()) as X509Certificate

        // ECDSA P-256, X.509 v3, CN=TwinDesk, ten years.
        fun make(now: Long = System.currentTimeMillis()): LsIdentity {
            val keys = KeyPairGenerator.getInstance("EC").apply {
                initialize(ECGenParameterSpec("secp256r1"))
            }.generateKeyPair()
            val subject = javax.security.auth.x500.X500Principal("CN=TwinDesk").encoded
            val signatureType = tlv(0x30, tlv(0x06, Ls.unhex("2a8648ce3d040302")))
            val serial = java.math.BigInteger(127, SecureRandom()).setBit(126).toByteArray()
            val day = 86_400_000L
            val body = tlv(0x30,
                tlv(0xa0, tlv(0x02, byteArrayOf(2))), tlv(0x02, serial), signatureType,
                subject, tlv(0x30, utc(now - day), utc(now + 3650 * day)), subject, keys.public.encoded)
            val signature = Signature.getInstance("SHA256withECDSA").run {
                initSign(keys.private)
                update(body)
                sign()
            }
            return LsIdentity(keys.private, certOf(tlv(0x30, body, signatureType,
                tlv(0x03, byteArrayOf(0), signature))))
        }

        // The saved identity (dir/localsend-identity.json, the app's own files), a new one when it's
        // missing, broken or within a month of running out. A new one is a new device to the others.
        fun load(dir: File): LsIdentity {
            val file = File(dir, "localsend-identity.json")
            runCatching {
                val o = JSONObject(file.readText())
                val key = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(Ls.unhex(o.getString("key"))))
                val cert = certOf(Ls.unhex(o.getString("cert")))
                // The key is the certificate's: what one signs, the other checks.
                val probe = ByteArray(32).also { SecureRandom().nextBytes(it) }
                val sig = Signature.getInstance("SHA256withECDSA").run { initSign(key); update(probe); sign() }
                val ok = Signature.getInstance("SHA256withECDSA").run { initVerify(cert.publicKey); update(probe); verify(sig) }
                if (ok && cert.notAfter.time - System.currentTimeMillis() > 30L * 24 * 3600 * 1000) return LsIdentity(key, cert)
            }
            val id = make()
            runCatching {
                dir.mkdirs()
                val tmp = File(dir, "localsend-identity.json.tmp")
                tmp.writeText(JSONObject().put("key", Ls.hex(id.key.encoded)).put("cert", Ls.hex(id.cert.encoded)).toString())
                tmp.setReadable(false, false); tmp.setWritable(false, false)
                tmp.setReadable(true, true); tmp.setWritable(true, true)
                if (!tmp.renameTo(file)) { file.delete(); tmp.renameTo(file) }
            }
            return id
        }
    }
}

// ---- HTTP, as little of it as the protocol needs ----

private fun readLine(inp: InputStream, max: Int): String? {
    val b = ByteArrayOutputStream()
    while (true) {
        val c = inp.read()
        if (c < 0) return if (b.size() == 0) null else throw EOFException()
        if (c == '\n'.code) break
        if (b.size() >= max) throw IOException("line too long")
        b.write(c)
    }
    return b.toString("ISO-8859-1").trimEnd('\r')
}

// The first line and the headers (names in lower case), or null when nothing came.
private fun readHead(inp: InputStream): Pair<String, Map<String, String>>? {
    val first = readLine(inp, 8192) ?: return null
    val headers = HashMap<String, String>()
    var total = first.length
    while (true) {
        val line = readLine(inp, 8192) ?: throw EOFException()
        if (line.isEmpty()) break
        total += line.length
        if (total > 32768 || headers.size > 100) throw IOException("headers")
        val i = line.indexOf(':')
        if (i <= 0) throw IOException("header")
        val key = line.substring(0, i).trim().lowercase(Locale.ROOT)
        val value = line.substring(i + 1).trim()
        if (key == "content-length" && (key in headers || value.toLongOrNull() == null || value.any { it !in '0'..'9' }))
            throw IOException("content-length")
        headers[key] = if (key in headers) "${headers[key]},$value" else value
    }
    if ("transfer-encoding" in headers && ("content-length" in headers || !headers["transfer-encoding"].equals("chunked", true)))
        throw IOException("transfer-encoding")
    return first to headers
}

private fun persistent(version: String, headers: Map<String, String>) =
    version == "HTTP/1.1" && headers["connection"].orEmpty().split(',').none { it.trim().equals("close", true) }

private class LimitedIn(private val src: InputStream, private var left: Long) : InputStream() {
    val consumed get() = left == 0L
    override fun read(): Int {
        val one = ByteArray(1)
        return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 0xff
    }
    override fun read(b: ByteArray, off: Int, len: Int): Int {
        if (left <= 0) return -1
        val n = src.read(b, off, minOf(len.toLong(), left).toInt())
        if (n < 0) throw EOFException("the body ended early")
        left -= n
        return n
    }
}

private class ChunkedIn(private val src: InputStream) : InputStream() {
    private var left = 0L
    var consumed = false
        private set
    override fun read(): Int {
        val one = ByteArray(1)
        return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 0xff
    }
    override fun read(b: ByteArray, off: Int, len: Int): Int {
        if (consumed) return -1
        if (left == 0L) {
            val size = (readLine(src, 1024) ?: throw EOFException()).substringBefore(';').trim().toLongOrNull(16)
            if (size == null || size < 0) throw IOException("chunk")
            if (size == 0L) {
                var total = 0
                while (true) {
                    val line = readLine(src, 8192) ?: throw EOFException()
                    if (line.isEmpty()) break
                    total += line.length
                    if (total > 32768) throw IOException("trailers")
                }
                consumed = true
                return -1
            }
            left = size
        }
        val n = src.read(b, off, minOf(len.toLong(), left).toInt())
        if (n < 0) throw EOFException("the body ended early")
        left -= n
        if (left == 0L && readLine(src, 16) != "") throw IOException("chunk terminator")
        return n
    }
}

// readHead has rejected ambiguous lengths and transfer encodings.
private fun bodyOf(inp: InputStream, headers: Map<String, String>): InputStream =
    if ("transfer-encoding" in headers) ChunkedIn(inp)
    else LimitedIn(inp, headers["content-length"]?.toLong() ?: 0)

private fun InputStream.consumed() = when (this) {
    is LimitedIn -> consumed
    is ChunkedIn -> consumed
    else -> false
}

private fun readAll(inp: InputStream, max: Int): ByteArray {
    val out = ByteArrayOutputStream()
    val buf = ByteArray(16384)
    while (true) {
        val n = inp.read(buf)
        if (n < 0) break
        if (out.size() + n > max) throw LsException("big", "too long")
        out.write(buf, 0, n)
    }
    return out.toByteArray()
}

private fun queryOf(target: String): Map<String, String> {
    val q = target.substringAfter('?', "")
    if (q.isEmpty()) return emptyMap()
    return q.split('&').mapNotNull { kv ->
        val k = kv.substringBefore('=')
        runCatching { URLDecoder.decode(k, "UTF-8") to URLDecoder.decode(kv.substringAfter('=', ""), "UTF-8") }.getOrNull()
    }.toMap()
}

private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

private val REASONS = mapOf(200 to "OK", 400 to "Bad Request", 401 to "Unauthorized", 403 to "Forbidden", 404 to "Not Found", 409 to "Conflict", 422 to "Unprocessable Entity", 429 to "Too Many Requests", 500 to "Internal Server Error", 507 to "Insufficient Storage")

private class HttpRes(val status: Int, val body: ByteArray, val fingerprint: String)

// ---- The node ----

class LocalSendCore(
    private val dir: File, private val alias: () -> String, private val sink: LsSink, private val events: LsEvents,
    private val opts: LsOptions = LsOptions(),
    private val configureTls: (SSLSocket) -> Unit = {},
) {
    val identity = LsIdentity.load(dir)
    val fingerprint: String get() = identity.fingerprint
    @Volatile var running = false; private set
    @Volatile var receiving = false; private set // our server has a TCP port (else another app here receives, or the bind failed)
    @Volatile var port = opts.port; private set // the bound TCP port once listen() has it; until then the requested one, which is not announced
    @Volatile var error = ""; private set

    private class InFile(val id: String, val folder: List<String>, val name: String, val size: Long, val type: String, val sha256: String, val text: String) {
        val token = Ls.token()
        var state = "waiting" // waiting | uploading | done
    }
    private class Session(val id: String, val ip: String, val files: Map<String, InFile>, val alias: String, val names: List<String>, val total: Long) {
        val done = AtomicLong(0)
        val receipts = LsReceipts(files.size)
        val sockets = HashSet<Socket>() // one request per socket at a time: size is the active upload count
        @Volatile var cancelled = false
        @Volatile var active = System.currentTimeMillis()
        @Volatile var last = 0L
        val at = System.currentTimeMillis()
        val transferId = "in-$id"
    }
    private class Pending(val offer: LsOffer, val socket: SSLSocket) {
        val latch = CountDownLatch(1)
        @Volatile var accepted = false
        @Volatile var why = ""
    }
    private class Out(val id: String, val peer: LsPeer, val names: List<String>, val files: Int, @Volatile var total: Long) {
        val done = AtomicLong(0)
        @Volatile var state = "waiting"
        @Volatile var cancelled = false
        @Volatile var socket: Socket? = null
        @Volatile var last = 0L
        val at = System.currentTimeMillis()
    }

    private val lock = Any()
    private val peers = LinkedHashMap<String, LsPeer>()
    private val offers = LinkedHashMap<String, Pending>()
    private val sessions = LinkedHashMap<String, Session>()
    private val outs = LinkedHashMap<String, Out>()
    private val verifiedAt = HashMap<String, Long>()
    private val cooldown = HashMap<String, Long>()
    private val offering = HashMap<String, Int>() // address -> offers of it still being read
    private val knownBefore = LinkedHashMap<String, Pair<String, Long>>() // fingerprint -> its name and when: exchanged files with before
    private val life = Any() // a start and a stop, one after the other
    private val verifying = AtomicInteger(0)
    private val connections = HashSet<SSLSocket>()
    private val perIp = HashMap<String, Int>() // address -> its open connections
    private val pool = Executors.newCachedThreadPool { r -> Thread(r, "td-localsend").apply { isDaemon = true } }
    private var ticker: ScheduledExecutorService? = null
    private var server: SSLServerSocket? = null
    private var udp: MulticastSocket? = null
    private val group: InetAddress by lazy { InetAddress.getByName(Ls.GROUP) }
    // Screen off and nothing moving: the 30s tick still expires peers, and it does not multicast.
    // The TCP socket stays open. Set from LocalSend's life thread; the tick thread only reads it.
    @Volatile var multicastPaused: Boolean = false
    internal var announceObserver: (() -> Unit)? = null

    fun pauseAnnounce(paused: Boolean) {
        val was = multicastPaused
        multicastPaused = paused
        if (was && !paused) announceNow()
    }

    // One announce, off the caller. A screen-on and an unpause both come through here.
    fun announceNow() {
        pool.execute { runCatching { announce() } }
    }

    internal fun discoveryTick() {
        expire()
        if (!multicastPaused) announce()
    }

    fun info(announce: Boolean? = null): JSONObject = JSONObject()
        .put("alias", Ls.clip(alias(), 64).ifEmpty { "TwinDesk" }).put("version", Ls.VERSION)
        .put("deviceModel", opts.deviceModel).put("deviceType", opts.deviceType)
        .put("fingerprint", fingerprint).put("port", port).put("protocol", "https").put("download", false)
        .also { if (announce != null) it.put("announce", announce) }

    fun peers(): List<LsPeer> = synchronized(lock) { peers.values.sortedWith(compareBy({ it.alias.lowercase(Locale.ROOT) }, { it.ip })) }
    fun offers(): List<LsOffer> = synchronized(lock) { offers.values.map { it.offer } }

    // ---- start and stop ----

    // Opens the sockets: not on the main thread. A stop() that comes meanwhile waits and then closes
    // what was opened (it used to find nothing to close yet, and the port stayed open).
    fun start() {
        synchronized(life) {
            synchronized(lock) {
                if (running) return
                running = true
                error = ""
            }
            listen() // sets port from the bound socket before any announce. UDP below stays on 53317.
            if (opts.multicast) openUdp()
            ticker = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "td-localsend-tick").apply { isDaemon = true } }.also { t ->
                t.scheduleWithFixedDelay({ runCatching { discoveryTick() } }, Ls.ANNOUNCE_S, Ls.ANNOUNCE_S, TimeUnit.SECONDS)
                // Opening bursts. Skipped while paused, including one that was scheduled and then the screen went off.
                for (ms in listOf(100L, 500L, 2000L)) t.schedule({ runCatching { if (!multicastPaused) announce() } }, ms, TimeUnit.MILLISECONDS)
            }
        }
        events.changed()
    }

    fun stop() {
        val close = synchronized(life) {
            val open = synchronized(lock) {
                if (!running) return
                running = false
                receiving = false
                // Pending offers still need their decline response.
                connections - offers.values.map { it.socket }.toSet()
            }
            ticker?.shutdownNow()
            ticker = null
            runCatching { udp?.close() }
            udp = null
            runCatching { server?.close() }
            server = null
            open
        }
        for (s in close) runCatching { s.close() }
        for (id in synchronized(lock) { offers.keys.toList() }) answer(id, false)
        for (s in synchronized(lock) { sessions.values.toList() }) endSession(s, "cancelled")
        for (id in synchronized(lock) { outs.keys.toList() }) cancel(id)
        synchronized(lock) { peers.clear() }
        events.changed()
    }

    // Our certificate: as the server, and on the connections we make (a device that asks who is
    // sending gets it; LocalSend 1.17 and later take nothing from a sender without one).
    private val keys = object : X509ExtendedKeyManager() {
        private val chain = arrayOf(identity.cert)
        private fun ours(keyType: String?) = keyType == null || keyType == "EC" || keyType == "EC_EC" || keyType == "ECDSA" // ours is an EC key
        private fun forType(keyType: String?) = if (ours(keyType)) "ls" else null
        private fun forTypes(keyTypes: Array<out String>?) = if (keyTypes == null || keyTypes.any(::ours)) "ls" else null
        override fun chooseServerAlias(keyType: String?, issuers: Array<out Principal>?, socket: Socket?) = forType(keyType)
        override fun chooseEngineServerAlias(keyType: String?, issuers: Array<out Principal>?, engine: SSLEngine?) = forType(keyType)
        override fun chooseClientAlias(keyTypes: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?) = forTypes(keyTypes)
        override fun chooseEngineClientAlias(keyTypes: Array<out String>?, issuers: Array<out Principal>?, engine: SSLEngine?) = forTypes(keyTypes)
        override fun getCertificateChain(alias: String?) = chain
        override fun getPrivateKey(alias: String?) = identity.key
        override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?) = arrayOf("ls")
        override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?) = arrayOf("ls")
    }

    private fun serverContext(): SSLContext {
        // A sender is asked for its certificate. It is self-signed by design, so there is no chain to
        // check: TLS has checked that the sender holds its key, and which device it is, is its hash
        // (serve). That says who is asking, never that it is to be trusted.
        val anyone = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) { if (chain.isNullOrEmpty()) throw CertificateException("no certificate") }
            override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) = throw CertificateException("not a server")
            override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
        }
        return SSLContext.getInstance("TLS").apply { init(arrayOf(keys), arrayOf(anyone), null) }
    }

    // TCP 53317 is the protocol default. When it is taken, bind an OS-chosen port and advertise
    // that one, so the LocalSend app on this phone can keep 53317. Any other requested port is
    // exact: taken means send-only. UDP discovery is always 53317 (openUdp), never this TCP port.
    // start() holds life across this, so a stop() waits and then closes whatever was published.
    private fun listen() {
        try {
            serveOn(opts.port)
        } catch (e: IOException) {
            if (e is BindException && opts.port == Ls.PORT) {
                try {
                    serveOn(0)
                } catch (e2: IOException) {
                    refuseListen(e2)
                }
            } else refuseListen(e)
        }
    }

    private fun refuseListen(e: IOException) {
        receiving = false
        error = if (e is BindException) "port" else (e.message ?: "error")
    }

    private fun serveOn(bindPort: Int) {
        val ss = serverContext().serverSocketFactory.createServerSocket() as SSLServerSocket
        try {
            ss.reuseAddress = true
            ss.wantClientAuth = true // asked for, not demanded: a sender without one is heard as a device nobody can name
            ss.bind(opts.bind?.let { InetSocketAddress(InetAddress.getByName(it), bindPort) } ?: InetSocketAddress(bindPort), 50)
        } catch (e: IOException) {
            runCatching { ss.close() }
            throw e
        }
        if (!running) { runCatching { ss.close() }; return } // stopped before the socket was published
        server = ss
        port = ss.localPort // advertise this, never the port we hoped for
        error = ""
        receiving = true
        Thread({
            while (running) {
                val s = try { ss.accept() as SSLSocket } catch (e: IOException) { break }
                // The port is open on every network this device is on; a connection that came in on
                // an address that isn't a local one (a public one) is closed before a byte of it is read.
                if (s.localAddress?.let(opts.allowLocal) != true) { runCatching { s.close() }; continue }
                // One address can't hold every connection (and so keep everyone else out).
                val from = s.inetAddress?.hostAddress ?: ""
                val room = synchronized(lock) {
                    val n = perIp[from] ?: 0
                    if (!running || ss.isClosed || connections.size >= Ls.MAX_CONNECTIONS || n >= Ls.MAX_CONNECTIONS_PER_IP) false
                    else {
                        perIp[from] = n + 1
                        connections.add(s)
                    }
                }
                if (!room) { runCatching { s.close() }; continue }
                pool.execute {
                    try { serve(s) } finally {
                        synchronized(lock) {
                            connections.remove(s)
                            val n = (perIp[from] ?: 1) - 1
                            if (n <= 0) perIp.remove(from) else perIp[from] = n
                        }
                    }
                }
            }
        }, "td-localsend-accept").apply { isDaemon = true }.start()
    }

    // ---- discovery ----

    private fun interfaces(): List<NetworkInterface> = runCatching {
        NetworkInterface.getNetworkInterfaces().toList().filter { ni ->
            runCatching { ni.isUp && !ni.isLoopback && ni.supportsMulticast() && ni.inetAddresses.toList().any { it is Inet4Address } }.getOrDefault(false)
        }
    }.getOrDefault(emptyList())

    private val joined = HashSet<String>()

    private fun openUdp() {
        try {
            val s = MulticastSocket(null as java.net.SocketAddress?)
            s.reuseAddress = true
            s.bind(InetSocketAddress(Ls.PORT))
            udp = s
            synchronized(joined) { joined.clear() }
            join()
            Thread({
                val buf = ByteArray(8192)
                while (running) {
                    val p = DatagramPacket(buf, buf.size)
                    try { s.receive(p) } catch (e: IOException) { break }
                    if (p.length >= buf.size) continue
                    val text = String(p.data, p.offset, p.length, Charsets.UTF_8)
                    runCatching { heard(text, p.address) }
                }
            }, "td-localsend-udp").apply { isDaemon = true }.start()
        } catch (e: IOException) { /* no discovery by itself: devices are added by address */ }
    }

    private fun join() {
        val s = udp ?: return
        for (ni in interfaces()) synchronized(joined) {
            if (joined.add(ni.name)) runCatching { s.joinGroup(InetSocketAddress(group, Ls.PORT), ni) }.onFailure { joined.remove(ni.name) }
        }
    }

    // Says we're here on every network. The others answer with /register.
    fun announce() {
        announceObserver?.invoke()
        val s = udp ?: return
        if (!running) return
        join()
        val msg = info(receiving).toString().toByteArray(Charsets.UTF_8)
        for (ni in interfaces()) runCatching {
            s.networkInterface = ni
            s.send(DatagramPacket(msg, msg.size, group, Ls.PORT))
        }
    }

    // A datagram as it arrived (tests hand one in the same way).
    fun heard(text: String, from: InetAddress) {
        if (!running || !opts.allow(from)) return
        val dto = runCatching { JSONObject(text) }.getOrNull() ?: return
        if (Ls.str(dto, "fingerprint") == fingerprint) return
        val peer = Ls.peerFrom(dto, from.hostAddress ?: return) ?: return
        heard(peer, dto.optBoolean("announce", false) || dto.optBoolean("announcement", false))
    }

    // A device said it's at this address (an announce, or /register from it). It's listed as it says;
    // then its certificate is checked, which also tells it about us.
    private fun heard(peer: LsPeer, announce: Boolean) {
        val now = System.currentTimeMillis()
        synchronized(lock) {
            val known = peers[peer.id]
            if (Ls.downgrades(known, peer)) return
            if (!peer.supported) { upsert(peer); return }
            // A device that was proven keeps what was proven of it (its name too): a datagram is
            // anyone's. The check below is what brings a new name or address, from the device itself.
            if (known == null || !known.verified) upsert(peer)
            val key = "${peer.ip}:${peer.port}"
            if (now - (verifiedAt[key] ?: 0) < Ls.VERIFY_EVERY_MS) return
            if (verifying.get() >= Ls.MAX_VERIFYING) return // a flood of announces opens only so many connections
            verifiedAt[key] = now
            if (verifiedAt.size > 1024) verifiedAt.clear()
        }
        verifying.incrementAndGet()
        pool.execute {
            try { verify(peer.ip, peer.port, peer.fingerprint) } catch (e: Exception) {
                // No server there (a device that only sends), or it isn't that device: the multicast answer.
                if (announce && receiving) runCatching {
                    val msg = info(false).toString().toByteArray(Charsets.UTF_8)
                    udp?.send(DatagramPacket(msg, msg.size, group, Ls.PORT))
                }
            } finally { verifying.decrementAndGet() }
        }
    }

    // Asks ip:port who it is over TLS (POST /register when we receive, so it learns of us; else GET
    // /info). fingerprint: what it must be; null: whatever its certificate is.
    private fun verify(ip: String, port: Int, fingerprint: String?): LsPeer {
        val register = receiving
        val res = Client(ip, port, fingerprint).use {
            if (register) it.request("POST", "${Ls.API}/register", body = info().toString().toByteArray(Charsets.UTF_8), type = "application/json")
            else it.request("GET", "${Ls.API}/info")
        }
        val dto = (if (res.status in 200..299) Ls.parse(res.body) else null) ?: throw LsException("answer", "HTTP ${res.status}")
        // What it is, is what its certificate is: the fingerprint in the body counts for nothing.
        dto.put("fingerprint", res.fingerprint).put("protocol", "https")
        val said = Ls.peerFrom(dto, ip, port) ?: throw LsException("answer", "not a device")
        if (said.fingerprint == this.fingerprint) throw LsException("answer", "this device")
        val peer = said.copy(port = port, id = Ls.peerId(said.fingerprint, ip, port), verified = true) // the port that answered
        synchronized(lock) { upsert(peer) }
        return peer
    }

    // Add a device by its address (the network doesn't carry multicast). Throws LsException:
    // "address", "unreachable", "fingerprint", "plain" (it answers without encryption, which we don't speak).
    fun probe(host: String, port: Int = Ls.PORT): LsPeer {
        val ip = host.trim()
        if (!Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(ip) || ip.split('.').any { it.toInt() > 255 } || port !in 1..65535) throw LsException("address") // never a name to look up
        val addr = runCatching { InetAddress.getByName(ip) }.getOrNull()
        if (addr == null || !opts.allow(addr)) throw LsException("address")
        try {
            return verify(ip, port, null)
        } catch (e: LsException) {
            if (e.code != "unreachable") throw e
            val plain = runCatching {
                Socket().use { s ->
                    s.connect(InetSocketAddress(addr, port), 3000)
                    s.soTimeout = 3000
                    s.getOutputStream().write("GET ${Ls.API}/info HTTP/1.1\r\nHost: $ip:$port\r\nConnection: close\r\n\r\n".toByteArray(Charsets.ISO_8859_1))
                    (readLine(s.getInputStream(), 256) ?: "").let { it.startsWith("HTTP/1.") && it.contains(" 200") }
                }
            }.getOrDefault(false)
            throw if (plain) LsException("plain", "that device has encryption off") else e
        }
    }

    // (lock held)
    private fun upsert(peer: LsPeer) {
        if (peer.fingerprint.isNotEmpty() && peer.fingerprint == fingerprint) return
        val known = peers[peer.id]
        if (Ls.downgrades(known, peer)) return
        if (known == null && peers.size >= Ls.MAX_PEERS) {
            // Full of claims: one that was never proven makes room for a device that was.
            val claim = if (peer.verified) peers.values.firstOrNull { !it.verified } else null
            peers.remove(claim?.id ?: return)
        }
        if (known != null && known.verified && !peer.verified) return // what's proven isn't replaced by what's said
        peers[peer.id] = peer
        if (known == null || known.copy(seen = peer.seen) != peer) pool.execute { events.changed() }
    }

    private fun expire() {
        val now = System.currentTimeMillis()
        var gone = false
        val idle = synchronized(lock) {
            gone = peers.values.removeAll { now - it.seen > Ls.PEER_TTL_MS }
            cooldown.values.removeAll { it < now }
            sessions.values.filter { now - it.active > Ls.SESSION_IDLE_MS }
        }
        for (s in idle) endSession(s, "cancelled")
        if (gone) events.changed()
    }

    // ---- the server ----

    private class Response(val output: OutputStream, val body: InputStream, var keep: Boolean) {
        fun reply(status: Int, json: JSONObject? = null) {
            keep = keep && status == 200 && body.consumed()
            val data = json?.toString()?.toByteArray(Charsets.UTF_8)
            val head = StringBuilder("HTTP/1.1 $status ${REASONS[status] ?: "Error"}\r\n")
            head.append("Connection: ${if (keep) "keep-alive" else "close"}\r\n")
            if (data != null) head.append("Content-Type: application/json\r\n")
            head.append("Content-Length: ${data?.size ?: 0}\r\n\r\n")
            output.write(head.toString().toByteArray(Charsets.ISO_8859_1))
            if (data != null) output.write(data)
            output.flush()
        }
    }
    private fun msg(text: String) = JSONObject().put("message", text)

    private fun serve(sock: SSLSocket) {
        try {
            sock.soTimeout = 10_000
            configureTls(sock)
            sock.startHandshake()
            sock.soTimeout = Ls.IO_MS
            // The certificate it showed on this connection, as its fingerprint, or "" when it showed none.
            val cert = runCatching { Ls.fingerprintOf(sock.session.peerCertificates[0].encoded) }.getOrDefault("")
            val inp = BufferedInputStream(sock.inputStream, 65536)
            val output = BufferedOutputStream(sock.outputStream, 16384)
            val from = sock.inetAddress
            val ip = from.hostAddress ?: return
            while (running) {
                val (first, headers) = readHead(inp) ?: return
                val parts = first.split(' ')
                if (parts.size < 2) return
                val method = parts[0]
                val target = parts[1]
                val path = target.substringBefore('?')
                val body = bodyOf(inp, headers)
                val out = Response(output, body, persistent(parts.getOrNull(2).orEmpty(), headers))
                try {
                    if (!running || !opts.allow(from)) return out.reply(403, msg("Not from this network"))
                    if (headers["expect"]?.lowercase(Locale.ROOT) == "100-continue") { output.write("HTTP/1.1 100 Continue\r\n\r\n".toByteArray(Charsets.ISO_8859_1)); output.flush() }
                    when ("$method $path") {
                        "GET ${Ls.API}/info" -> out.reply(200, info())
                        "POST ${Ls.API}/register" -> {
                            val dto = runCatching { Ls.parse(readAll(body, Ls.MAX_SMALL_JSON)) }.getOrNull()
                            // A sender that showed a certificate is that device: it can't register another one's fingerprint.
                            if (dto != null && Ls.str(dto, "fingerprint") != fingerprint) Ls.peerFrom(dto, ip)?.let { if (cert.isEmpty() || it.protocol != "https" || cert == it.fingerprint) heard(it, false) }
                            out.reply(200, info())
                        }
                        "POST ${Ls.API}/prepare-upload" -> prepare(sock, inp, body, out, ip, cert)
                        "POST ${Ls.API}/upload" -> upload(sock, headers, body, out, ip, queryOf(target))
                        "POST ${Ls.API}/cancel" -> {
                            val session = synchronized(lock) { sessions[queryOf(target)["sessionId"]] }
                            if (session != null && session.ip == ip) endSession(session, "cancelled")
                            out.reply(200)
                        }
                        else -> out.reply(404, msg("Not found"))
                    }
                } catch (e: LsException) {
                    opts.log("$method $path: $e")
                    runCatching { out.reply(if (e.code == "big") 400 else 500, msg("error")) }
                }
                if (!out.keep) {
                    // Give an early rejection a chance to reach a sender still writing its body.
                    if (!body.consumed()) runCatching {
                        sock.soTimeout = 500
                        val junk = ByteArray(8192)
                        var n = 0
                        while (n < 262144) { val r = inp.read(junk); if (r < 0) break; n += r }
                    }
                    return
                }
            }
        } catch (e: Exception) { /* it hung up, or it wasn't TLS */ } finally { runCatching { sock.close() } }
    }

    private companion object {
        val FILE_SIZE = Regex("^\\d{1,15}$")
    }

    private class Offered(val info: JSONObject, val files: List<InFile>, val total: Long)

    // The offer in a prepare-upload request, or null when it was answered here as not one.
    private fun offered(body: InputStream, out: Response): Offered? {
        val bad = { out.reply(400, msg("Invalid body")); null }
        val dto = runCatching { Ls.parse(readAll(body, Ls.MAX_JSON)) }.getOrNull() ?: return bad()
        val list = dto.optJSONObject("files")
        val infoDto = dto.optJSONObject("info")
        if (list == null || infoDto == null || list.length() == 0 || list.length() > Ls.MAX_FILES) return bad()
        // Join each path once for the stable sort. Drop the keys before waiting for approval.
        val files = ArrayList<Pair<String, InFile>>(list.length())
        val ids = HashSet<String>()
        var total = 0L
        for (key in list.keys()) {
            val f = list.optJSONObject(key) ?: return bad()
            val id = Ls.str(f, "id").ifEmpty { key }
            val fileName = Ls.str(f, "fileName")
            val size = f.opt("size")?.toString()?.takeIf { FILE_SIZE.matches(it) }?.toLong() // a whole number of bytes, nothing else
            if (id.length > 256 || !ids.add(id) || fileName.isEmpty() || fileName.length > 4096 || size == null) return bad()
            val (folder, name) = Ls.splitName(fileName)
            total += size
            val type = Ls.clip(Ls.str(f, "fileType"), 128)
            val sha = Ls.str(f, "sha256")
            val path = if (folder.isEmpty()) name else (folder + name).joinToString("/")
            files.add(path to InFile(id, folder, name, size, type, if (Ls.isFp(sha)) sha.lowercase(Locale.ROOT) else "",
                if (type.startsWith("text/")) Ls.clip(Ls.str(f, "preview"), 2000) else "")) // a message: shown with the question
        }
        files.sortBy { it.first }
        val free = runCatching { sink.free() }.getOrDefault(-1)
        if (free in 0 until total + Ls.SPACE_MARGIN) { out.reply(507, msg("Not enough space")); return null }
        return Offered(infoDto, files.map { it.second }, total)
    }

    // (lock held) Why this address isn't asked about now (the status to answer with), or 0.
    private fun refused(ip: String): Int = when {
        (cooldown[ip] ?: 0) > System.currentTimeMillis() -> 429
        offers.size >= Ls.MAX_PENDING || offers.values.any { it.offer.ip == ip } -> 429
        sessions.size >= Ls.MAX_SESSIONS -> 409
        else -> 0
    }

    // (lock held) Whether another device the person here knows, or one proven on this network, has
    // this name: a name is free to take, so the question says when it is someone else's.
    private fun imitates(alias: String, fingerprint: String): Boolean {
        val name = Ls.skeleton(alias)
        if (name.isEmpty()) return false
        return knownBefore.any { it.key != fingerprint && Ls.skeleton(it.value.first) == name } ||
            peers.values.any { it.verified && it.fingerprint != fingerprint && Ls.skeleton(it.alias) == name }
    }

    // An offer: nothing is written and no token is given until the person here says yes.
    // cert: the certificate the sender showed on this connection ("" for none). It is who the
    // sender is, and nothing it says is: not the fingerprint in its offer, not its address.
    private fun prepare(sock: SSLSocket, inp: BufferedInputStream, body: InputStream, out: Response, ip: String, cert: String) {
        fun no(status: Int) = out.reply(status, msg(if (status == 409) "Blocked by another session" else if (status == 403) "Rejected" else "Too many requests"))
        // Looked at before the offer is read (a sender that's refused uploads nothing) and again
        // under the same lock that lists it: of offers that arrive together only the first is asked about.
        val early = synchronized(lock) {
            val n = offering[ip] ?: 0
            (refused(ip).takeIf { it != 0 } ?: if (n >= Ls.MAX_OFFERING) 429 else 0).also { if (it == 0) offering[ip] = n + 1 }
        }
        if (early != 0) return no(early)
        val o = (try { offered(body, out) } finally {
            synchronized(lock) { val n = (offering[ip] ?: 1) - 1; if (n > 0) offering[ip] = n else offering.remove(ip) }
        }) ?: return
        val files = o.files
        val total = o.total
        val alias = Ls.clip(Ls.str(o.info, "alias"), 64).ifEmpty { ip }
        val names = files.map { it.folder.firstOrNull() ?: it.name }.distinct()
        var pending: Pending? = null
        val late = synchronized(lock) {
            val status = if (!running) 403 else refused(ip)
            if (status == 0) {
                val offer = LsOffer(Ls.token(), ip, alias, Ls.clip(Ls.str(o.info, "deviceModel"), 64), cert, cert.isNotEmpty() && knownBefore.containsKey(cert),
                    names, files.size, total, if (files.size == 1) files[0].text else "", verified = cert.isNotEmpty(), imitates = imitates(alias, cert))
                pending = Pending(offer, sock).also { offers[offer.id] = it }
            }
            status
        }
        val asked = pending ?: return no(late)
        val offer = asked.offer
        events.offer(offer)
        // The person may take a minute; the sender that gives up meanwhile ends its question.
        // Keep a single reader: a background disconnect watcher could steal the next request.
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(opts.approvalMs)
        while (asked.latch.count != 0L) {
            val left = deadline - System.nanoTime()
            if (left <= 0) { answer(offer.id, false, "timeout"); break }
            sock.soTimeout = TimeUnit.NANOSECONDS.toMillis(left).coerceIn(1, 150).toInt()
            try {
                inp.mark(1)
                if (inp.read() < 0) answer(offer.id, false, "gone")
                else {
                    inp.reset()
                    if (!asked.latch.await(deadline - System.nanoTime(), TimeUnit.NANOSECONDS)) answer(offer.id, false, "timeout")
                }
                break
            } catch (_: SocketTimeoutException) {
                // Check for an answer or expiry.
            } catch (_: IOException) {
                answer(offer.id, false, "gone")
                break
            }
        }
        asked.latch.await()
        sock.soTimeout = Ls.IO_MS
        if (!asked.accepted || !running) {
            // After a no, that address waits before it may ask again (a sender that gave up itself doesn't).
            if (asked.why != "gone") synchronized(lock) { cooldown[ip] = System.currentTimeMillis() + opts.cooldownMs }
            return no(403)
        }
        val session = Session(Ls.token(), ip, files.associateBy { it.id }, offer.alias, names, total)
        synchronized(lock) {
            if (!running) return no(403)
            if (sessions.size >= Ls.MAX_SESSIONS) return no(409)
            sessions[session.id] = session
        }
        remember(cert, alias) // the person here said yes to this device
        events.transfer(snapshot(session, "running"))
        val tokens = JSONObject()
        for (f in files) tokens.put(f.id, f.token)
        out.reply(200, JSONObject().put("sessionId", session.id).put("files", tokens))
    }

    // A device the person here took files from or sent files to: known from now on, by its
    // certificate (dir/localsend-known.json, the app's own files: fingerprint -> { alias, at }).
    private fun remember(fingerprint: String, alias: String) {
        if (!Ls.isFp(fingerprint)) return
        synchronized(lock) {
            knownBefore.remove(fingerprint)
            knownBefore[fingerprint] = Ls.clip(alias, 64) to System.currentTimeMillis()
            while (knownBefore.size > Ls.MAX_KNOWN) knownBefore.remove(knownBefore.keys.first()) // the one longest ago
            runCatching {
                val o = JSONObject()
                for ((fp, v) in knownBefore) o.put(fp, JSONObject().put("alias", v.first).put("at", v.second))
                dir.mkdirs()
                val tmp = File(dir, "localsend-known.json.tmp")
                tmp.writeText(o.toString())
                tmp.setReadable(false, false); tmp.setWritable(false, false)
                tmp.setReadable(true, true); tmp.setWritable(true, true)
                val file = File(dir, "localsend-known.json")
                if (!tmp.renameTo(file)) { file.delete(); tmp.renameTo(file) }
            }
        }
    }

    init {
        runCatching {
            val o = JSONObject(File(dir, "localsend-known.json").readText())
            val savedFingerprint = Regex("^[0-9a-f]{64}$")
            val read = o.keys().asSequence().mapNotNull { fp -> o.optJSONObject(fp)?.takeIf { savedFingerprint.matches(fp) }?.let { fp to (Ls.str(it, "alias").take(64) to it.optLong("at")) } }
            for ((fp, v) in read.sortedBy { it.second.second }.toList().takeLast(Ls.MAX_KNOWN)) knownBefore[fp] = v
        }
    }

    // The person's answer to an offer. → whether there was such an offer.
    fun answer(id: String, accept: Boolean, why: String = ""): Boolean {
        val p = synchronized(lock) { offers.remove(id) } ?: return false
        p.accepted = accept
        p.why = if (accept) "" else why.ifEmpty { "declined" }
        p.latch.countDown()
        events.offerEnd(id, accept, p.why)
        return true
    }

    private fun upload(sock: SSLSocket, headers: Map<String, String>, body: InputStream, out: Response, ip: String, q: Map<String, String>) {
        val sid = q["sessionId"].orEmpty()
        val fid = q["fileId"].orEmpty()
        val tok = q["token"].orEmpty()
        if (sid.isEmpty() || fid.isEmpty() || tok.isEmpty()) return out.reply(400, msg("Missing parameters"))
        var session: Session? = null
        var f: InFile? = null
        var mismatch = false
        synchronized(lock) {
            val s = sessions[sid]
            val x = s?.files?.get(fid)
            // The same answer for no session, another address, a wrong token and a file already here.
            if (s == null || x == null || s.ip != ip || x.state != "waiting" || !MessageDigest.isEqual(tok.toByteArray(Charsets.UTF_8), x.token.toByteArray(Charsets.UTF_8))) return@synchronized
            // The bytes are counted against the size in the offer. Any other length fails the upload.
            val declared = headers["content-length"]?.toLongOrNull()
            if (declared != null && declared != x.size) { mismatch = true; return@synchronized }
            x.state = "uploading"
            s.active = System.currentTimeMillis()
            s.sockets.add(sock)
            session = s
            f = x
        }
        if (mismatch) return out.reply(400, msg("Size mismatch"))
        val s = session ?: return out.reply(403, msg("Invalid token or IP address"))
        val file = f!!
        var got = 0L
        var counted = 0L // what of it the progress already shows
        var dest: LsOut? = null
        val all = try {
            dest = sink.open(s.id, file.folder, file.name, file.type)
            val md = MessageDigest.getInstance("SHA-256")
            val buf = ByteArray(65536)
            while (true) {
                if (s.cancelled) throw LsException("cancelled")
                val n = body.read(buf)
                if (n < 0) break
                got += n
                if (got > file.size) throw LsException("size", "more than was offered")
                md.update(buf, 0, n)
                dest.out.write(buf, 0, n)
                s.active = System.currentTimeMillis()
                s.done.addAndGet(n.toLong())
                counted += n
                progress(s)
            }
            if (got != file.size) throw LsException("size", "less than was offered")
            if (file.sha256.isNotEmpty() && Ls.hex(md.digest()) != file.sha256) throw LsException("integrity")
            dest.out.flush()
            synchronized(lock) {
                if (!running || s.cancelled || !sessions.containsKey(s.id)) throw LsException("cancelled")
                val where = dest.commit()
                file.state = "done"
                s.sockets.remove(sock)
                s.receipts.commit(where, file.folder.isNotEmpty())
            }
        } catch (e: Exception) {
            // The code, never the exception's text: an IOException message can carry the MediaStore
            // path and the received file's name.
            val code = (e as? LsException)?.code ?: "io"
            opts.log("upload: $code")
            runCatching { dest?.discard() }
            s.done.addAndGet(-counted)
            val live = synchronized(lock) {
                s.sockets.remove(sock)
                if (file.state == "uploading") file.state = "waiting" // the sender may send this file again
                sessions.containsKey(s.id)
            }
            if (live && counted > 0) events.transfer(snapshot(s, "running")) // what was shown of it is taken back
            return out.reply(if (!live) 409 else if (code == "size") 400 else if (code == "integrity") 422 else 500,
                msg(if (!live) "Cancelled" else if (code == "size") "Size mismatch" else if (code == "integrity") "Checksum mismatch" else "Upload interrupted"))
        }
        if (all) endSession(s, "done")
        // A lost acknowledgement must never discard a file already committed.
        out.reply(200)
    }

    private fun snapshot(s: Session, state: String): LsTransfer = synchronized(lock) {
        LsTransfer(s.transferId, true, s.alias, s.ip, s.names, s.receipts.total, s.total, if (state == "done") s.total else s.done.get(), state,
            arrived = s.receipts.arrived, saved = s.receipts.saved(), at = s.at)
    }

    private fun progress(s: Session) {
        val now = System.currentTimeMillis()
        if (now - s.last < Ls.PROGRESS_MS) return
        s.last = now
        events.transfer(snapshot(s, "running"))
    }

    private fun endSession(s: Session, state: String) {
        val open = synchronized(lock) {
            if (sessions.remove(s.id) == null) return
            s.cancelled = state != "done"
            s.sockets.toList()
        }
        if (state != "done") for (x in open) runCatching { x.close() } // what's arriving stops now
        events.transfer(snapshot(s, state))
    }

    // ---- the client side: every connection is TLS and its certificate is checked first ----

    private class Channel(val socket: SSLSocket, val fingerprint: String) {
        val input = BufferedInputStream(socket.inputStream, 16384)
        val output = BufferedOutputStream(socket.outputStream, 65536)
        val buffer = ByteArray(65536)
    }

    // One immutable destination and pin per transfer. Discovery and cancellation are one-shot.
    private inner class Client(val ip: String, val port: Int, fingerprint: String?, val out: Out? = null) : java.io.Closeable {
        private val expected = fingerprint?.lowercase(Locale.ROOT)
        private var channel: Channel? = null
        private val trust = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = throw CertificateException("no clients")
            override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                // Check during the handshake, before the peer can receive our certificate.
                val cert = chain?.firstOrNull() ?: throw CertificateException("no certificate")
                if (expected != null && Ls.fingerprintOf(cert.encoded) != expected) throw CertificateException("the certificate is not that device's")
            }
            override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
        }
        private val factory = SSLContext.getInstance("TLS").apply { init(arrayOf(keys), arrayOf(trust), null) }.socketFactory

        override fun close() {
            runCatching { channel?.socket?.close() }
            channel = null
            out?.socket = null
        }

        private fun connect(): Channel {
            val raw = Socket()
            out?.socket = raw
            try {
                if (out?.cancelled == true) throw LsException("cancelled")
                raw.connect(InetSocketAddress(InetAddress.getByName(ip), port), Ls.CONNECT_MS)
                val s = factory.createSocket(raw, ip, port, true) as SSLSocket
                s.soTimeout = Ls.CONNECT_MS
                configureTls(s)
                try { s.startHandshake() } catch (e: IOException) {
                    var c: Throwable? = e
                    while (c != null && c !is CertificateException) c = c.cause
                    if (c != null) throw LsException("fingerprint")
                    throw e
                }
                // A resumed TLS session may not call the trust manager again.
                val got = Ls.fingerprintOf(s.session.peerCertificates.first().encoded)
                if (expected != null && got != expected) throw LsException("fingerprint")
                return Channel(s, got).also { channel = it }
            } catch (e: Exception) {
                runCatching { raw.close() }
                throw e
            }
        }

        fun request(method: String, path: String, body: ByteArray? = null, file: LsSource? = null,
                    type: String = "", waitMs: Int = Ls.IO_MS, max: Int = Ls.MAX_SMALL_JSON): HttpRes {
            var retry = channel != null && file != null
            val before = out?.done?.get() ?: 0L
            while (true) {
                try {
                    if (out?.cancelled == true) throw LsException("cancelled")
                    val c = channel ?: connect()
                    if (expected != null && c.fingerprint != expected) throw LsException("fingerprint")
                    c.socket.soTimeout = waitMs
                    val head = StringBuilder("$method $path HTTP/1.1\r\nHost: $ip:$port\r\nConnection: ${if (out != null) "keep-alive" else "close"}\r\n")
                    if (type.isNotEmpty()) head.append("Content-Type: $type\r\n")
                    if (method == "POST") head.append("Content-Length: ${body?.size?.toLong() ?: file?.size ?: 0}\r\n")
                    head.append("\r\n")
                    c.output.write(head.toString().toByteArray(Charsets.ISO_8859_1))
                    if (body != null) c.output.write(body)
                    if (file != null && file.size > 0) writeFile(c, file)
                    c.output.flush()
                    // A closed idle connection may accept a write and give EOF on the first read.
                    c.input.mark(1)
                    if (c.input.read() < 0) throw EOFException()
                    c.input.reset()
                    retry = false
                    return response(c, max)
                } catch (e: IOException) {
                    close()
                    if (out?.cancelled == true) throw LsException("cancelled")
                    if (e is LsException) throw e
                    if (e is SocketTimeoutException) throw LsException("timeout", "no answer")
                    if (!retry || (e !is EOFException && e !is SocketException && e !is SSLException))
                        throw LsException("unreachable", e.message ?: "unreachable")
                    // Only retry an upload on a stale connection, once, with the same single-use
                    // file token. Never repeat an offer, a local read error or an HTTP response.
                    retry = false
                    out?.done?.set(before)
                }
            }
        }

        private fun writeFile(c: Channel, file: LsSource) {
            val transfer = checkNotNull(out)
            val src = try { file.open() } catch (e: IOException) { throw LsException("read") }
            src.use {
                var left = file.size
                while (left > 0) {
                    if (transfer.cancelled) throw LsException("cancelled")
                    val n = try { src.read(c.buffer, 0, minOf(c.buffer.size.toLong(), left).toInt()) }
                        catch (e: IOException) { throw LsException("read") }
                    if (n < 0) throw LsException("read", "the file changed while it was sent")
                    c.output.write(c.buffer, 0, n)
                    left -= n
                    transfer.done.addAndGet(n.toLong())
                    val now = System.currentTimeMillis()
                    if (now - transfer.last >= Ls.PROGRESS_MS) { transfer.last = now; events.transfer(snapshot(transfer)) }
                }
            }
        }

        private fun response(c: Channel, max: Int): HttpRes {
            val inp = c.input
            var status: Int
            var headers: Map<String, String>
            var version: String
            do {
                val (first, h) = readHead(inp) ?: throw LsException("unreachable", "no answer")
                version = first.substringBefore(' ')
                status = first.split(' ').getOrNull(1)?.toIntOrNull() ?: throw LsException("answer", "not HTTP")
                headers = h
            } while (status == 100)
            val body = when {
                status == 204 || status == 304 -> LimitedIn(inp, 0)
                "transfer-encoding" in headers || "content-length" in headers -> bodyOf(inp, headers)
                else -> inp // until it closes
            }
            val data = try { readAll(body, max) } catch (e: LsException) { throw LsException("answer", "the answer is too long") }
            if (out == null || status !in 200..299 || !body.consumed() || !persistent(version, headers)) close()
            return HttpRes(status, data, c.fingerprint)
        }
    }

    // ---- sending ----

    private fun snapshot(o: Out, error: String = "") = LsTransfer(o.id, false, o.peer.alias, o.peer.ip, o.names, o.files, o.total, if (o.state == "done") o.total else o.done.get(), o.state, error, at = o.at)

    // Files to a device that was found. pin: the PIN that device asks for. → the transfer's id; its
    // states arrive as transfer events. Throws LsException: "peer", "empty", or why it isn't supported.
    fun send(peerId: String, sources: List<LsSource>, pin: String? = null): String {
        val peer = synchronized(lock) { peers[peerId] } ?: throw LsException("peer", "that device is gone")
        if (!peer.supported) throw LsException(peer.why, "that device is not supported")
        val list = sources.take(Ls.MAX_FILES)
        if (list.isEmpty()) throw LsException("empty", "nothing to send")
        val names = list.map { Ls.splitName(it.name).let { (folder, name) -> folder.firstOrNull() ?: name } }.distinct()
        val o = Out("out-${Ls.token()}", peer, names, list.size, list.sumOf { it.size })
        synchronized(lock) { outs[o.id] = o }
        events.transfer(snapshot(o))
        pool.execute {
            var error = ""
            o.state = try { run(o, list, pin); "done" } catch (e: Exception) {
                error = (e as? LsException)?.code ?: "failed"
                if (error == "cancelled" || o.cancelled) "cancelled" else if (error == "declined") "declined" else "failed"
            }
            synchronized(lock) { outs.remove(o.id) }
            events.transfer(snapshot(o, if (o.state == "failed") error else ""))
        }
        return o.id
    }

    private fun run(o: Out, list: List<LsSource>, pin: String?) =
        Client(o.peer.ip, o.peer.port, o.peer.fingerprint, o).use { sendFiles(it, o, list, pin) }

    private fun sendFiles(client: Client, o: Out, list: List<LsSource>, pin: String?) {
        val peer = o.peer
        val files = JSONObject()
        val ids = ArrayList<String>()
        list.forEachIndexed { i, f ->
            val id = "f$i"
            ids.add(id)
            val (folder, name) = Ls.splitName(f.name)
            files.put(id, JSONObject().put("id", id).put("fileName", (folder + name).joinToString("/")).put("size", f.size).put("fileType", f.type.ifEmpty { "application/octet-stream" })
                .also { if (Ls.isFp(f.sha256)) it.put("sha256", f.sha256.lowercase(Locale.ROOT)) })
        }
        val q = if (!pin.isNullOrEmpty()) "?pin=${enc(pin)}" else ""
        val res = client.request("POST", "${Ls.API}/prepare-upload$q",
            body = JSONObject().put("info", info()).put("files", files).toString().toByteArray(Charsets.UTF_8), type = "application/json", waitMs = Ls.ANSWER_WAIT_MS, max = Ls.MAX_JSON)
        when (res.status) {
            204 -> return // it has them, or needs none
            401 -> throw LsException("pin", "that device asks for a PIN")
            403 -> throw LsException("declined")
            409 -> throw LsException("busy", "that device is busy with another transfer")
            429 -> throw LsException("rate", "that device asks to wait")
        }
        val ok = (if (res.status == 200) Ls.parse(res.body) else null) ?: throw LsException("answer", "HTTP ${res.status}")
        val sid = Ls.str(ok, "sessionId")
        val tokens = ok.optJSONObject("files")
        if (sid.isEmpty() || tokens == null) throw LsException("answer", "HTTP ${res.status}")
        o.state = "running"
        events.transfer(snapshot(o))
        try {
            list.forEachIndexed { i, f ->
                val tok = Ls.str(tokens, ids[i])
                if (tok.isEmpty()) { o.total -= f.size; return@forEachIndexed } // it took only some of them
                val target = "${Ls.API}/upload?sessionId=${enc(sid)}&fileId=${enc(ids[i])}&token=${enc(tok)}"
                val up = client.request("POST", target, file = f, type = "application/octet-stream", waitMs = Ls.IO_MS * 2)
                if (up.status == 422) throw LsException("integrity", "a file arrived changed")
                if (up.status !in 200..299) throw LsException("answer", "HTTP ${up.status}")
            }
        } catch (e: Exception) {
            // The other side is told, so it doesn't keep waiting for the rest.
            client.close()
            runCatching {
                Client(peer.ip, peer.port, peer.fingerprint).use { it.request("POST", "${Ls.API}/cancel?sessionId=${enc(sid)}", waitMs = 5000) }
            }
            throw e
        }
        remember(peer.fingerprint, peer.alias) // files went to it: a device the person here knows
    }

    // Stops a transfer of ours (the other side is told), or an arriving one.
    fun cancel(id: String): Boolean {
        val o = synchronized(lock) { outs[id] }
        if (o != null) {
            o.cancelled = true
            runCatching { o.socket?.close() }
            return true
        }
        val s = synchronized(lock) { sessions.values.firstOrNull { it.transferId == id } } ?: return false
        endSession(s, "cancelled")
        return true
    }
}
