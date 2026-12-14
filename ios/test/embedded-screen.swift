// TwinDesk — GPL-3.0, see LICENSE.
// swiftc ios/TwinDesk/Core/{Proto,EmbeddedScreen}.swift ios/test/embedded-screen.swift -o "$TMPDIR/screen" && "$TMPDIR/screen"
import Foundation

@main
struct ScreenFixture {
    static func main() {
        let server: JSON = ["urls": "turn:127.0.0.1:40000?transport=tcp", "username": "td", "credential": "fixture"]
        let ice: JSON = ["iceTransportPolicy": "relay", "iceServers": [server]]
        let offer = msg("rtc.offer", ["session": 8, "ice": ice, "_netemTurn": "untrusted",
                                     "sdp": "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=sendonly\r\n"])
        let route = EmbeddedScreen()
        let viewer = UUID()
        precondition(route.reply(msg("rtc.answer"), viewer: viewer) == nil)
        route.viewer = viewer
        let forwarded = route.offer(offer, port: 50000)!
        let local = forwarded.obj("ice")!
        precondition(local.str("iceTransportPolicy") == "relay")
        precondition((local["iceServers"] as! [JSON])[0].str("urls") == "turn:127.0.0.1:50000?transport=tcp")
        precondition(forwarded["_netemTurn"] == nil)
        let answer = msg("rtc.answer", ["session": 8, "_embeddedOffer": forwarded.str("_embeddedOffer"),
                                        "sdp": "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=recvonly\r\n"])
        precondition(route.reply(answer, viewer: viewer)?.count == 3)
        precondition(route.reply(answer, viewer: UUID()) == nil)
        let candidate = msg("rtc.ice", ["session": 8, "candidate": ["candidate": "candidate:1 1 udp 1 127.0.0.1 45000 typ relay"]])
        precondition(route.candidate(candidate) != nil)
        precondition(route.candidate(candidate.merging(["session": 7]) { _, n in n }) == nil)
        precondition(route.offer(offer, port: 50001) != nil)
        precondition(route.reply(answer, viewer: viewer) == nil)
        for bad in [[:], ["iceTransportPolicy": "all", "iceServers": [server]],
                    ["iceTransportPolicy": "relay", "iceServers": [server, server]],
                    ["iceTransportPolicy": "relay", "iceServers": [server.merging(["urls": "turn:10.0.0.1:80"]) { _, n in n }]]] as [JSON] {
            precondition(route.offer(offer.merging(["ice": bad]) { _, n in n }, port: 50000) == nil)
        }
        precondition(route.offer(offer.merging(["sdp": offer.str("sdp") + "m=audio 9 RTP/AVP 0\r\n"]) { _, n in n }, port: 50000) == nil)
        precondition(route.candidate(candidate) == nil)
        precondition(route.offer(offer, port: 0) == nil)
        let input = msg("stream.input", ["on": true, "session": 8, "inputEpoch": 17])
        precondition(!EmbeddedScreen.supportsInput(["es": 1]))
        precondition(!EmbeddedScreen.supportsInput(["es": 1, "esi": true]))
        precondition(EmbeddedScreen.supportsInput(["es": 1, "esi": 1]))
        _ = route.offer(offer, port: 50000)
        precondition(route.receiveControl(input) == nil)
        let controls = EmbeddedScreen(interactive: true)
        controls.viewer = viewer
        let first = controls.offer(offer, port: 50000)!.str("_embeddedOffer")
        let command = msg("in.md", ["session": 8, "inputEpoch": 17])
        precondition(controls.control(command, viewer: viewer, offer: first) == nil)
        precondition(controls.receiveControl(input)?.bool("on") == true)
        for type in ["in.md", "in.mm", "in.mu", "in.wh", "in.kd", "in.ku", "in.text", "screen.pick", "screen.ctl", "screen.desktops", "screen.space"] {
            precondition(controls.control(msg(type, ["session": 8, "inputEpoch": 17]), viewer: viewer, offer: first) != nil)
        }
        precondition(controls.control(command, viewer: UUID(), offer: first) == nil)
        precondition(controls.control(msg("remote.mm", ["session": 8, "inputEpoch": 17]), viewer: viewer, offer: first) == nil)
        let hint = msg("screen.textFocus", ["session": 8, "inputEpoch": 17, "focus": 1])
        precondition(controls.receiveControl(hint) != nil)
        _ = controls.receiveControl(msg("stream.input", ["on": false]))
        precondition(controls.receiveControl(hint) == nil && controls.control(command, viewer: viewer, offer: first) == nil)
        _ = controls.offer(offer, port: 50001)
        _ = controls.receiveControl(input)
        precondition(controls.control(command, viewer: viewer, offer: first) == nil)
        controls.retire()
        precondition(controls.receiveControl(input) == nil)
        print("embedded-screen: ok")
    }
}
