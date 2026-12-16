#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Run the actual Connect branches with synthetic networks, saved hosts and dial sinks."""
from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import run

root = Path(__file__).resolve().parents[1]
ios = root / 'ios/TwinDesk/Core'
android = root / 'android/app/src/main/java/com/twindesk/android'


def section(path, start, end, *, through_line=False):
    text = path.read_text()
    i = text.index(start)
    j = text.index(end, i)
    if through_line:
        j = text.index('\n', j) + 1
    return text[i:j]


swift = '''import Foundation
func tr(_ key: String) -> String { key }
enum Proto {
    static let phoneGrace: TimeInterval = 30
    static func randomHex(_ n: Int) -> String { UUID().uuidString }
}
func msg(_ type: String, _ fields: JSON) -> JSON { fields }
enum State { case running, starting, stopped }
class NWPathMonitor {
    enum Status { case satisfied, unsatisfied }
    enum Transport { case cellular, wifi, wiredEthernet }
    var status = Status.satisfied, transport = Transport.cellular
    var currentPath: NWPathMonitor { self }
    func usesInterfaceType(_ type: Transport) -> Bool { type == transport }
}
struct NetemRoute { var peer: String; static var configured: NetemRoute? }
struct Background { static let shared = Background(); let enabled = true }
''' + section(ios/'PairRun.swift', 'struct PairRecord:', '// What ending one phone id may drop') + section(
    ios/'Store.swift', 'struct Computer:', 'final class Store') + section(
    ios/'Store.swift', 'extension PairRecord {', '\n}\n', through_line=False) + '\n}\n' + '''
let mac = Computer(id:"mac", name:"Mac", os:"mac", address:"192.0.2.1", port:47800,
                   fp:"pin", token:"saved", lastSeen:0, tailnetNode:"bound")
class Store {
    var saved: Computer? = mac, lastHostId: String? = mac.id
    let lock = NSLock()
    func readHosts(_ list: String) -> [Computer] { saved.map { [$0] } ?? [] }
    func writeHosts(_ hosts: [Computer]) -> Bool { saved = hosts.first; return true }
''' + section(ios/'Store.swift', '    func welcomeTailnet', '    func forgetHost') + '''
    func putHost(_ h:Computer, _ list:String) { fatalError("saved dial bypassed checked write") }
    func commitWelcome(_ h:Computer, _ list:String, from:PairRecord?) -> Bool { fatalError("saved dial bypassed checked write") }
    var auto = true, lastTail = false
    func flag(_ key: String, _ value: Bool) -> Bool { key == "autoConnect" ? auto : lastTail }
    func host(_ id: String) -> Computer? { saved?.id == id ? saved : nil }
    func updateHostAddress(_ h: Computer, _ address: String, _ port: UInt16) -> Computer? { h }
}
class Discovery {
    var beacon: Computer? = mac
    func get(_ id: String) -> Computer? { beacon }
    static func interfaces() -> [Int] { [] }
}
''' + section(ios/'BleGuard.swift', 'enum ReverseBle', 'struct BleAttempt') + section(
    ios/'Link.swift', 'final class TailnetDial', 'final class Link:') + '''
// A bridge is just its candidate. Only the synthetic pinned endpoint reaches ready.
enum EmbeddedNetwork {
    static func dial(_ node:String, on: DispatchQueue, done: (String?) -> Void) { done(node) }
}
class EmbeddedWebSocket {
    let node:String
    init(bridge:String, fingerprint:String, queue:DispatchQueue) {
        precondition(fingerprint == mac.fp)
        node = bridge
    }
    var ready: (() -> Void)?
    func start(on: DispatchQueue, ready: @escaping () -> Void, text: (String) -> Void, failed: (String?) -> Void) {
        self.ready = ready
    }
    func close() {}
}
class FixtureSocket {
    func cancel(with: URLSessionWebSocketTask.CloseCode, reason: Data?) {}
}
typealias JSON = [String:Any]
extension Dictionary where Key == String, Value == Any {
    func str(_ key: String, max:Int = 0) -> String { self[key] as? String ?? "" }
}
class Link {
    var embeddedScreen: Int?, screenKey: String?
    func retireScreenTurn() {}
    var embeddedSocket: EmbeddedWebSocket?, helloTimer: DispatchWorkItem?, netemDial: Int?
    var nw = "", seenFp = "", pinFp = "", address = "", viaBle = false
    var hellos = 0
    func opened() { embeddedDial = nil; hellos += 1 }
    func onText(_ text:String, arrivedAt: UInt64) {}
    func findable(_ h:Computer) -> Computer { h }
    func welcome(_ id:String) { onWelcome(["os":"mac", "macId":id]) }
    var savedDial: TailnetDial?, startedPair: PairRecord?
    var connected: Bool { state == "connected" }
    var embeddedDial: UUID?, lastCode: String?, ws: FixtureSocket?
    var viaTailnet: Bool { embeddedTarget != nil }
    var store = Store(), state = "idle", pair: Int?, host: Computer?, list = "hosts", mode = "session"
    var embeddedTarget: (node:String, appID:String)?, route = "none"
    let q = DispatchQueue(label:"fixture")
    func connect(_ h: Computer, force: Bool = false) { route = "lan" }
    var resumable = false
    func move(to:String, port:UInt16, ble:Bool, _ done:(Bool)->Void) { done(false) }
    func pairedNetemHost(_ h: Computer) -> Computer? { NetemRoute.configured?.peer == h.id ? h : nil }
    func closeSocket() {}
    func clearTerminal() {}
    func setState(_ s:String, _ m:String) { state = s }
    var sessionID: UUID?, request = ""
    var wired: Bool { address == "127.0.0.1" && !viaBle }
    func raw(_ m: JSON) { request = m["request"] as! String }
    func changed() {}
    func localWelcome(_ h: Computer, _ m: JSON) {
        host = h; ws = FixtureSocket(); pinFp = h.fp; seenFp = h.fp
        address = "192.168.1.5"; onWelcome(m)
''' + section(ios/'Link.swift', '        sessionID = UUID()', '        if let dial = netemDial {') + '''
    }
    func moveSocket() { ws = FixtureSocket(); requestMacNode() }
    func receiveNode(_ key:String, _ node:String, _ id:String = "mac") {
        onMacNode(["request":key, "node":node, "macId":id])
    }
''' + section(ios/'Link.swift', '    private var macWelcomed', '    private func onWelcome') + section(
    ios/'Link.swift', '    private func openEmbedded(', '    private func receive(') + section(
    ios/'Link.swift', '    private func onWelcome(', '        if list == "hosts" {') + '''
    }
''' + section(ios/'Link.swift', '    private func refuseWelcome(', '\n    }\n') + '''
    }
    func failedBeforeHello() { onClose("identity") }
''' + section(ios/'Link.swift', '    private func onClose(', '        let failure = discoveryMiss') + '''
        precondition(wasTailnet)
        route = discoveryMiss ? "miss" : "closed"
    }
''' + section(ios/'Link.swift', '    func connectTailnet(', '    func rejectTailnetOffer') + '''
}
class Core {
    let link = Link(), discovery = Discovery()
    var store: Store { link.store }
    var peer: Core { self }; var usb: Core { self }; var ble: Core { self }; var embeddedNetwork: Core { self }
    var computerId: String?, bluetooth = false, connected = false, inFront = true, online = true
    var resumeUntil = Date.distantPast, resumeHost: Computer?, resumeLater: Computer?, message = ""
    var state = State.running
    var selfID: String? = "self"
    var peers: [Peer] { online ? nodes.map { Peer(id: $0, online: true) } : [] }
    var nodes = ["bound"]
''' + section(ios/'Core.swift', '    private var routeRevision', '    // Quiet links') + section(
    ios/'EmbeddedNetwork.swift', '    struct Peer:', '    enum State:') + section(
    ios/'EmbeddedNetwork.swift', '    func isOnline(', '    func restore()') + '''
    func local(_ transport: NWPathMonitor.Transport) { pathMonitor.transport = transport }
    func ready() { online = true; autoConnectTailnet(); link.q.sync {} }
    func revoke() { routeRevision += 1 }
    func start() {}
    func aim(_ id:String) {}
    func has(_ id:String) -> Bool { bluetooth }
    func connectWired(_ h: Computer, user: Bool = false) { link.route = "usb" }
    func connectBle(_ h: Computer) { link.route = "ble" }
    var mirror: Core { self }
    func networkBack() {}
    var unfocused = false, bleOffScreen = true
    func recheckBluetooth() { offBle() }
''' + section(ios/'Core.swift', '    func connect(_ h:', '    private func revokeTailnet') + section(
    ios/'Core.swift', '    func bleLinked(', '    // The computer asked over Bluetooth') + section(
    ios/'Core.swift', '    func bleInvite(', '    // Off the screen') + section(
    ios/'Core.swift', '    private var wantNetwork', '    // Onto the USB cable') + section(
    ios/'Core.swift', '    private func reconnect(', '    private func retryLater') + '''
    func dial(_ automatic: Bool, _ h: Computer = mac) -> String {
        if automatic { reconnect(h, preferBluetooth:true) } else { connect(h) }
        link.q.sync {}
        return link.embeddedTarget?.node ?? link.route
    }
}
let refresh = Core()
refresh.nodes = ["rotated"]
let localLink = refresh.link
precondition(refresh.candidates(for: mac).isEmpty)
localLink.localWelcome(mac, ["macId":"mac", "os":"mac"])
localLink.setRouteNetwork(true); localLink.q.sync {}
let first = localLink.request
localLink.state = "connecting"
localLink.localWelcome(mac, ["macId":"mac", "os":"mac"])
localLink.receiveNode(first, "old-session")
precondition(refresh.store.saved?.tailnetNode == "bound")
let retired = localLink.request
precondition(!retired.isEmpty)
localLink.moveSocket()
let key = localLink.request
localLink.receiveNode(retired, "late")
localLink.receiveNode(key, "bad/")
localLink.receiveNode(key, "wrong", "other")
precondition(refresh.store.saved?.tailnetNode == "bound")
refresh.store.saved?.address = "192.168.1.6"
localLink.receiveNode(key, "rotated")
precondition(refresh.candidates(for: refresh.store.saved!) == ["rotated"])
precondition(localLink.host?.tailnetNode == "rotated" && refresh.store.saved?.address == "192.168.1.6")
localLink.setRouteNetwork(false); localLink.q.sync {}
localLink.receiveNode(key, "stopped")
localLink.setRouteNetwork(true); localLink.q.sync {}
localLink.receiveNode(key, "previous")
precondition(refresh.store.saved?.tailnetNode == "rotated")
refresh.store.saved = mac
localLink.receiveNode(localLink.request, "replaced")
precondition(refresh.store.saved == mac)
refresh.store.saved = nil
localLink.receiveNode(localLink.request, "forgotten")
precondition(refresh.store.saved == nil && !refresh.store.welcomeLocalMac(mac))
print("iOS local refresh and stale event checks passed")
var failures = 0
for automatic in [false, true] {
    for beacon in [false, true] {
        let c = Core()
        if !beacon { c.discovery.beacon = nil }
        let result = c.dial(automatic)
        print("iOS automatic=\\(automatic) beacon=\\(beacon) route=\\(result)")
        if result != "bound" { failures += 1 }
    }
}
for change: (Core) -> Void in [
    { $0.store.auto = false }, { $0.store.lastHostId = nil }, { $0.store.lastHostId = "other" },
    { $0.inFront = false }, { $0.connected = true }, { $0.link.pair = 1 },
    { $0.online = false }, { $0.store.saved?.tailnetNode = nil }, { $0.store.saved = nil }
] {
    let c = Core(); change(c)
    if c.dial(true) == "bound" { failures += 1 }
}
var lan = mac; lan.tailnetNode = nil
for automatic in [false, true] {
    let c = Core(); c.store.saved = lan
    let result = c.dial(automatic, lan)
    print("iOS LAN-only automatic=\\(automatic) route=\\(result)")
    if result != "bound" { failures += 1 }
}
let retry = Core(); retry.nodes = ["another", "bound"]; retry.store.saved = lan
precondition(retry.dial(false, lan) == "another")
retry.link.failedBeforeHello()
precondition(retry.link.embeddedTarget?.node == "bound" && retry.link.hellos == 0)
retry.link.embeddedSocket?.ready?()
precondition(retry.link.hellos == 1 && retry.store.saved?.tailnetNode == nil)
retry.link.welcome(mac.id)
precondition(retry.store.saved?.tailnetNode == "bound" && retry.store.saved?.address == mac.address)
precondition(!retry.store.welcomeTailnet(lan, node: "different"))
precondition(!retry.store.welcomeTailnet(mac, node: "different"))
for change: (Core) -> Void in [
    { $0.revoke() }, { $0.store.saved = nil }, { $0.store.saved?.tailnetNode = "changed" },
    { $0.store.auto = false }, { $0.store.lastHostId = nil }, { $0.link.embeddedDial = nil },
    { $0.link.savedDial?.restrict(to: []) }
] {
    let c = Core(); c.nodes = ["another", "bound"]; c.store.saved = lan
    precondition(c.dial(true, lan) == "another")
    change(c); c.link.failedBeforeHello()
    precondition(c.link.embeddedTarget == nil && c.link.hellos == 0)
}
for reject in ["wrong-id", "revoked", "replaced", "stopped-before-hello"] {
    let c = Core(); c.store.saved = lan
    precondition(c.dial(false, lan) == "bound")
    if reject == "stopped-before-hello" { c.revoke() }
    c.link.embeddedSocket?.ready?()
    if reject == "revoked" { c.revoke() }
    if reject == "replaced" { c.store.saved?.tailnetNode = "different" }
    if reject == "stopped-before-hello" { precondition(c.link.hellos == 0) }
    else { c.link.welcome(reject == "wrong-id" ? "other" : mac.id) }
    precondition(c.store.saved?.tailnetNode != "bound" && c.link.embeddedTarget == nil)
}
for revoke in [false, true] {
    let c = Core(); c.online = false; c.store.saved = lan
    precondition(c.dial(true, lan) == "none")
    if revoke { c.revoke() }
    c.bluetooth = true
    c.ready()
    if c.link.embeddedTarget?.node != (revoke ? nil : "bound") { failures += 1 }
}
for transport in [NWPathMonitor.Transport.wifi, .wiredEthernet] {
    let local = Core(); local.local(transport)
    precondition(local.dial(false) == "lan")
}
let bounded = Core(); bounded.nodes = ["a", "b", "c", "d", "e"]; bounded.store.saved = lan
precondition(bounded.dial(false, lan) == "a")
for _ in 0..<4 { bounded.link.failedBeforeHello() }
precondition(bounded.link.embeddedTarget == nil && bounded.link.hellos == 0)
precondition(bounded.dial(false, lan) == "e")
let expired = Core(); expired.resumeUntil = Date().addingTimeInterval(-1)
precondition(expired.dial(true) == "none")
let netem = Core(); NetemRoute.configured = NetemRoute(peer: mac.id)
precondition(netem.dial(false) == "lan")
NetemRoute.configured = nil
let wired = Core(); wired.computerId = mac.id
precondition(wired.dial(false) == "usb")
for host in [mac, lan] {
    for automatic in [false, true] {
        let c = Core(); c.store.saved = host; c.bluetooth = true; c.discovery.beacon = nil
        let result = c.dial(automatic, host)
        print("iOS visible BLE automatic=\\(automatic) route=\\(result)")
        if result != "bound" { failures += 1 }
        let offline = Core(); offline.bluetooth = true; offline.online = false
        precondition(offline.dial(automatic) == "ble")
    }
}
let linked = Core(); linked.bluetooth = true; linked.discovery.beacon = nil
linked.bleLinked(mac.id); linked.link.q.sync {}
if linked.link.embeddedTarget?.node != "bound" || linked.link.route != "none" { failures += 1 }
let invited = Core(); invited.bluetooth = true; invited.discovery.beacon = nil
invited.bleInvite(mac.id); invited.link.q.sync {}
precondition(invited.link.route == "ble" && invited.link.embeddedTarget == nil)
let active = Core(); active.link.state = "connected"; active.link.host = mac; active.link.viaBle = true
active.recheckBluetooth()
if active.link.route != "none" { failures += 1 }
active.local(.wifi); active.recheckBluetooth()
precondition(active.link.route == "lan")
let connected = Core(); connected.link.state = "connected"; connected.link.host = mac
if connected.dial(false) != "none" { failures += 1 }

// ---- focused: a Disconnect, another device, or a changed epoch never takes the next session ----
func expectReturn(_ ok: Bool, _ name: String) {
    if ok { return }
    failures += 1
    print("FAIL: " + name)
}
let sessionStore = Store()
sessionStore.saved = mac
sessionStore.lastHostId = mac.id
let oldDial = TailnetDial(mac, nodes: ["bound"], automatic: true, until: Date().addingTimeInterval(30))
expectReturn(oldDial.allows("bound", store: sessionStore), "connected: an automatic return takes its own session")
sessionStore.lastHostId = nil // Disconnect
expectReturn(!oldDial.allows("bound", store: sessionStore), "after Disconnect an automatic return takes nothing")
expectReturn(oldDial.next(store: sessionStore) == nil, "the dial queued before Disconnect is spent")
sessionStore.lastHostId = "other" // another device appears
expectReturn(oldDial.next(store: sessionStore) == nil, "another device's session is never the old dial's")
sessionStore.lastHostId = mac.id // Connect again
expectReturn(oldDial.next(store: sessionStore) == nil, "Connect again does not revive the old dial")
let newDial = TailnetDial(mac, nodes: ["bound"], automatic: true, until: Date().addingTimeInterval(30))
expectReturn(newDial.next(store: sessionStore) == "bound", "a new dial returns to the chosen session")
sessionStore.lastHostId = nil
let explicit = TailnetDial(mac, nodes: ["bound"], automatic: false, until: Date().addingTimeInterval(30))
expectReturn(explicit.next(store: sessionStore) == "bound", "an explicit Connect still reaches the chosen computer after Disconnect")
expectReturn(!ReverseBle.accept(selected: mac.id, invited: mac.id, linkState: "connected", linkHost: mac.id),
              "a live session is not taken over by an invitation")
expectReturn(!ReverseBle.accept(selected: nil, invited: mac.id, linkState: "idle", linkHost: mac.id),
              "after Disconnect an invitation is not permission")
expectReturn(!ReverseBle.accept(selected: mac.id, invited: "other", linkState: "idle", linkHost: nil),
              "another device's invitation is refused")
expectReturn(ReverseBle.accept(selected: mac.id, invited: mac.id, linkState: "idle", linkHost: mac.id),
              "Connect again makes its own invitation eligible")
let afterDisconnect = Core(); afterDisconnect.bluetooth = true; afterDisconnect.discovery.beacon = nil
afterDisconnect.link.state = "idle"; afterDisconnect.link.host = mac; afterDisconnect.store.lastHostId = nil
afterDisconnect.bleInvite(mac.id); afterDisconnect.link.q.sync {}
expectReturn(afterDisconnect.link.route == "none", "a Bluetooth invitation after Disconnect starts nothing")
afterDisconnect.store.lastHostId = mac.id // Connect again
afterDisconnect.bleInvite(mac.id); afterDisconnect.link.q.sync {}
expectReturn(afterDisconnect.link.route == "ble", "Connect again lets its own Bluetooth invitation through")
let other = Computer(id: "other", name: "Other", os: "mac", address: "192.0.2.2", port: 47800,
                     fp: "pin2", token: "saved2", lastSeen: 0, tailnetNode: nil)
let otherInvite = Core(); otherInvite.bluetooth = true; otherInvite.discovery.beacon = nil
otherInvite.store.saved = other; otherInvite.store.lastHostId = mac.id
otherInvite.bleInvite(other.id); otherInvite.link.q.sync {}
expectReturn(otherInvite.link.route == "none", "another device's Bluetooth invitation starts nothing")
print("iOS session return checks passed")
exit(failures == 0 ? 0 : 1)
'''

kotlin = '''
data class Host(val id:String="mac", val fp:String="pin", val token:String="saved", val os:String="mac",
                val address:String="192.0.2.1", val relay:String?=null, var embeddedNode:String?="bound",
                val port:Int=47800, val rc:Boolean=true, val diagnosticOs:String?=null,
                val pairLifetime:String="") {
''' + section(android/'Store.kt', '    internal fun sameSavedPair', '    internal fun sameWidgetPair') + '''
}
object Tailnet {
    fun address(h:Host):String? = null
    fun onIt() = true
    fun isTailnet(address:String) = address == "100.64.0.1"
}
object NetworkCapabilities {
    const val TRANSPORT_CELLULAR = 0; const val TRANSPORT_WIFI = 1; const val TRANSPORT_ETHERNET = 2
}
object MainActivity { var shown = true }
object NetemRoute { val configured:Host? = null; const val CONTROL_PORT = 47800 }
class ConnectivityManager {
    var activeNetwork = 0
    var allNetworks = listOf(0)
    val linkAddresses = listOf(1)
    fun hasTransport(value:Int) = activeNetwork == value
    fun getNetworkCapabilities(n:Int):ConnectivityManager? = ConnectivityManager().apply { activeNetwork = n }
    fun getLinkProperties(n:Int):ConnectivityManager? = this
}
class Core {
    val store = this; val link = this; val ble = this; val serve = this
    var connected = false; var host:Host? = null; var cableOnly = false; var tailscale = false
    var saved = Host(); var beacon = true; var bluetooth = false; var bleOn = true
    var route = "none"; var online = true
    fun hosts() = listOf(saved)
    fun isNear(id:String) = beacon || bluetooth
    fun get(id:String) = if (bluetooth) id else null
    val ctx = this
    val cm = ConnectivityManager()
    fun getSystemService(cls:Class<ConnectivityManager>):ConnectivityManager? = cm
    fun stopReturn() {}
    fun connect(h:Host, skipNet:Boolean) {
        val admit: (() -> Boolean)? = null
''' + section(android/'Core.kt', '        val seen = if (skipNet)', '        val target = if (seen') + section(
    android/'Core.kt', '        val viaBle = seen == null', '        triedNet = !viaBle') + '''
        route = if (viaBle) "ble" else "ordinary"
    }
    fun connectEmbedded(h:Host):Boolean {
        if (!online) return false
        route = h.embeddedNode ?: "unbound"; return true
    }
    val discovery = this; val peer = this
    val found get() = if (beacon) mapOf(saved.id to saved) else emptyMap()
    val RETURN_OS = setOf("mac")
    enum class ReturnRoute { IP, EMBEDDED }
    var lastReturnRoute:ReturnRoute? = null
    var returnAfter = 0L; var returnGeneration = 0; var returnTailTurn = false; var denyCode = ""
    var awayAttempts = 0; val interactive = true
    fun canReturn() = !connected
    fun returnHost():Host? = saved
    fun returnEmbeddedNode():String? = null
    class HomeRoute(val address:String, val port:Int, val network:Int)
    fun preferredHomeRoute(h:Host, allowSaved:Boolean):HomeRoute? = null
    fun hasRoute(address:String) = true // a cellular default route matches the stale address
    fun pairedNetemHost(h:Host):Host? = null
    fun isNetemPeer(h:Host) = false
    fun inBackground() = false
    fun staleDialDelay(away:Boolean, attempts:Int) = 5000L
    fun embeddedCandidates(h:Host) = if (online) listOf("bound") else emptyList()
    fun nextEmbeddedCandidates(h:Host, nodes:List<String>) = nodes
    val embeddedNetwork = this
    var embeddedTargetId:String? = null
    fun savedEmbeddedHost(h:Host) = saved.takeIf { it.sameEmbeddedPair(h) }
    fun connectEmbedded(network:Core, nodes:List<String>, h:Host, reclaim:Boolean, admit:()->Boolean) {
        check(reclaim && nodes == listOf("bound") && admit())
        route = "reclaim"
    }
    fun connect(h:Host, reclaim:Boolean, network:Int?, admit:()->Boolean) { if (admit()) route = "ip" }
''' + section(android/'Core.kt', '    private fun cellularOnly()', '    @Synchronized\n    internal fun connectFromWidget') + section(
    android/'Core.kt', '    @Synchronized internal fun returnTick(', '    @Volatile private var triedNet') + '''
}
typealias WebSocket = Any
class JSONObject(val fields:Map<String,String>) { fun opt(key:String):Any? = fields[key] }
fun msg(type:String, field:Pair<String,String>) = JSONObject(mapOf(field))
object Proto { var next = 0; fun randomHex(n:Int) = (++next).toString() }
object Lan { fun isPrivate(ip:String) = ip.startsWith("192.168."); fun isLinkLocal(ip:String) = false }
''' + section(android/'embedded/EmbeddedRoute.kt', 'internal val stableNode', 'private val fingerprint') + '''
object Log {
    val lines = mutableListOf<String>()
    fun i(tag:String, line:String) { check(tag == "TwinDeskNetwork"); lines.add(line) }
}
class EmbeddedNetwork {
    var runningEpoch:Any? = Any()
    val store = this; fun hosts() = listOf(Host())
    var status = Status("running", setOf("rotated")); val desired = true
''' + section(android/'embedded/EmbeddedNetwork.kt', '    data class Status(', '    private val ctx') + section(
    android/'embedded/EmbeddedNetwork.kt', '    private var remainingLines', '    private fun call(') + '''
''' + section(android/'embedded/EmbeddedNetwork.kt', '    fun onlineCandidates', '    fun dial(') + '''
}
class LocalLink {
    val store = this
    var saved: Host? = Host(); var host: Host? = saved?.copy()
    fun hosts() = listOfNotNull(saved?.copy())
    fun saveHosts(hosts:List<Host>) { saved = hosts.single() }
    var ws:Any? = Any(); var parting = false; var state = "connected"; var request = ""
    // This fixture creates a fresh socket on every move, so it also identifies the route revision.
    private val widgetRouteRevision get() = ws
    val embedded = false; var ble = true; val wired = false; val lastCode:String? = null
    fun cableOnly() = false
    fun endpoint():Pair<String,Int>? = "192.168.1.5" to 47800
    fun raw(m:JSONObject) { request = m.opt("request") as String }
    fun welcome(m:JSONObject) {
        val h = host!!; val hostsKey = "hosts"; val dial:Any? = null; val netemDial:Any? = null; val seenFp = h.fp
''' + section(android/'Link.kt', '        macWelcomed = hostsKey', '        setState("connected", "")') + '''
        requestMacNode()
    }
    fun move() { ws = Any(); ble = false; requestMacNode() }
    fun receive(socket:Any, key:String, node:String, id:String = "mac") =
        onMacNode(socket, JSONObject(mapOf("request" to key, "node" to node, "macId" to id)))
''' + section(android/'Link.kt', '    class TrustedRoute', '    internal fun currentTrustedRoute()', through_line=True) + section(
    android/'Link.kt', '    internal var routeNetwork:', '    private fun onEmbeddedMedia') + section(
    android/'Store.kt', '    internal fun refreshMacNode', '    @Synchronized\n    fun forgetHost') + '''
}
fun main() {
    with(EmbeddedNetwork()) {
        reportRoutes(); reportRoutes()
        check(Log.lines.single() == "state=running selfPresent=false online=1 saved=1 bound=1 matched=0 missing=1")
        status = EmbeddedNetwork.Status("running", setOf("bound"), selfPresent=true); reportRoutes()
        check(Log.lines.last().endsWith("matched=1 missing=0"))
        status = EmbeddedNetwork.Status("running"); reportRoutes()
        check("online=0" in Log.lines.last())
        status = EmbeddedNetwork.Status("private-value", setOf("private-value")); reportRoutes()
        reportDial(false); reportDial(false); reportBinding(true, false); reportBinding(true, false)
        check(Log.lines.size == 6 && Log.lines.none { "private-value" in it })
        repeat(100) { reportDial(it % 2 == 0) }
        check(Log.lines.size == 64)
        println("Android bounded transition diagnostics passed")
    }
    val network = EmbeddedNetwork()
    with(LocalLink()) {
        routeNetwork = network
        check(network.onlineCandidates(saved!!.embeddedNode).isEmpty())
        welcome(JSONObject(mapOf("os" to "mac", "macId" to "mac")))
        val first = request
        ws = Any()
        welcome(JSONObject(mapOf("os" to "mac", "macId" to "mac")))
        receive(ws!!, first, "old-session")
        check(saved!!.embeddedNode == "bound")
        val old = ws!!; val previous = request
        check(previous.isNotEmpty())
        val beforeMove = checkNotNull(currentTrustedRoute()?.revision)
        move()
        check(checkNotNull(currentTrustedRoute()?.revision) !== beforeMove)
        receive(old, request, "late"); receive(ws!!, previous, "late"); receive(ws!!, request, "bad/")
        receive(ws!!, request, "wrong", "other")
        check(saved!!.embeddedNode == "bound")
        saved = saved!!.copy(address="192.168.1.6")
        receive(ws!!, request, "rotated")
        check(network.onlineCandidates(saved!!.embeddedNode) == listOf("rotated"))
        check(host!!.embeddedNode == "rotated" && saved!!.address == "192.168.1.6")
        val beforeStop = request
        network.runningEpoch = null; receive(ws!!, request, "stopped")
        network.runningEpoch = Any(); networkChanged(); receive(ws!!, beforeStop, "previous")
        check(saved!!.embeddedNode == "rotated")
        saved = saved!!.copy(token="new")
        receive(ws!!, request, "replaced")
        check(saved!!.embeddedNode == "rotated")
        saved = null; receive(ws!!, request, "forgotten"); check(saved == null)
        println("Android local refresh and stale event checks passed")
    }
    var failures = 0
    for (seen in listOf(false, true)) {
        val c = Core(); c.beacon = seen; c.connect(c.saved)
        println("Android beacon=$seen route=${c.route}")
        if (c.route != "bound") failures++
    }
    for (change in listOf<Core.() -> Unit>(
        { cm.activeNetwork = 1 }, { cm.allNetworks = listOf(0, 1) }, { cm.allNetworks = listOf(0, 2) }, { cableOnly = true }, { online = false },
        { saved = saved.copy(relay = "legacy") }, { saved = saved.copy(address = "100.64.0.1") }
    )) {
        val c = Core(); c.change(); c.connect(c.saved)
        check(c.route in listOf("none", "ordinary"))
    }
    val lan = Core(); lan.saved = lan.saved.copy(embeddedNode = null)
    lan.connect(lan.saved)
    println("Android LAN-only route=${lan.route}")
    check(lan.route == "unbound")
    for (node in listOf("bound", null)) {
        val c = Core(); c.bluetooth = true; c.beacon = false; c.saved = c.saved.copy(embeddedNode = node)
        c.connect(c.saved)
        println("Android visible BLE route=${c.route}")
        if (c.route != (node ?: "unbound")) failures++
        for (cached in listOf(false, true)) {
            val offline = Core(); offline.saved = c.saved; offline.bluetooth = true; offline.beacon = cached; offline.online = false
            offline.connect(offline.saved)
            if (offline.route != "ble") failures++
        }
        val returning = Core(); returning.saved = c.saved; returning.bluetooth = true
        returning.returnTick()
        println("Android cached beacon on return route=${returning.route}")
        if (returning.route != "reclaim") failures++
    }
    val local = Core(); local.cm.allNetworks = listOf(0, 1); local.returnTick()
    check(local.route == "ip")
    val active = Core(); active.connected = true; active.host = active.saved; active.bluetooth = true
    active.connect(active.saved); active.returnTick()
    check(active.route == "none")
    check(failures == 0)
}
'''

with TemporaryDirectory() as scratch:
    tmp = Path(scratch)
    (tmp/'main.swift').write_text(swift)
    (tmp/'Connect.kt').write_text(kotlin)
    run(['swiftc', 'main.swift', '-o', 'connect'], cwd=tmp, check=True)
    apple = run(['./connect'], cwd=tmp)
    run(['kotlinc', 'Connect.kt', '-include-runtime', '-d', 'connect.jar'], cwd=tmp, check=True)
    galaxy = run(['java', '-jar', 'connect.jar'], cwd=tmp)
    raise SystemExit(apple.returncode or galaxy.returncode)
