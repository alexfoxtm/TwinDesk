// TwinDesk — GPL-3.0, see LICENSE.
import Foundation

// Link queue only. The WebView sees a local TURN URL and an opaque offer ID, never the
// bridge proof or media key. Reused Mac capture numbers cannot revive a retired answer.
final class EmbeddedScreen {
    var viewer: UUID?
    private var capture: (session: Int, id: String)?

    let interactive: Bool
    private var inputEpoch: Int?

    init(interactive: Bool = false) { self.interactive = interactive }

    private static func positive(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              let n = value as? Int, n > 0 else { return nil }
        return n
    }

    static func supportsInput(_ welcome: JSON) -> Bool {
        positive(welcome["es"]) == 1 && positive(welcome["esi"]) == 1
    }

    func retire() {
        capture = nil
        inputEpoch = nil
    }

    // Only a policy from the Mac can give the current offer an epoch. Keep the
    // offer identity local so queued commands cannot follow a reused session.
    func receiveControl(_ m: JSON) -> JSON? {
        guard interactive, let viewer, let capture else { return nil }
        var result = m
        switch m.str("t") {
        case "stream.input":
            inputEpoch = nil
            if let on = m["on"] as? NSNumber, CFGetTypeID(on) == CFBooleanGetTypeID(), on.boolValue,
               Self.positive(m["session"]) == capture.session, let epoch = Self.positive(m["inputEpoch"]) {
                inputEpoch = epoch
                result = msg("stream.input", ["on": true, "session": capture.session, "inputEpoch": epoch])
            } else {
                result = msg("stream.input", ["on": false, "inputEpoch": NSNull()])
            }
        case "screen.pick.result", "screen.desktops", "screen.space.result", "screen.textFocus":
            guard let inputEpoch, Self.positive(m["session"]) == capture.session,
                  Self.positive(m["inputEpoch"]) == inputEpoch else { return nil }
        default: return nil
        }
        result["_viewer"] = viewer
        result["_embeddedOffer"] = capture.id
        return result
    }

    func control(_ m: JSON, viewer: UUID, offer: String) -> JSON? {
        guard interactive, self.viewer == viewer, let capture, capture.id == offer, let inputEpoch,
              Self.positive(m["session"]) == capture.session, Self.positive(m["inputEpoch"]) == inputEpoch,
              m["wid"] == nil, m["multi"] == nil, m["ch"] == nil else { return nil }
        switch m.str("t") {
        case "in.mm", "in.md", "in.mu", "in.wh", "in.kd", "in.ku", "in.text",
             "screen.ctl", "screen.pick", "screen.desktops", "screen.space": return m
        default: return nil
        }
    }

    private static func relay(_ line: String) -> Bool {
        let fields = line.split(separator: " ")
        return fields.count >= 8 && fields[0].hasPrefix("candidate:") && fields[2].lowercased() == "udp" &&
            fields[4] == "127.0.0.1" && (UInt16(fields[5]) ?? 0) > 0 && fields[6] == "typ" && fields[7] == "relay"
    }

    private static func video(_ sdp: String, direction: String) -> Bool {
        let lines = sdp.split(whereSeparator: \.isNewline)
        let media = lines.filter { $0.hasPrefix("m=") }
        return media.count == 1 && media[0].hasPrefix("m=video ") && lines.contains("a=" + direction) &&
            lines.allSatisfy { !$0.hasPrefix("a=candidate:") || relay(String($0.dropFirst(2))) }
    }

    func offer(_ m: JSON, port: UInt16) -> JSON? {
        retire()
        guard viewer != nil, port > 0, m.str("t") == "rtc.offer",
              let number = m["session"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              let session = m["session"] as? Int, session > 0, session <= Int(Int32.max),
              let sdp = m["sdp"] as? String, Self.video(sdp, direction: "sendonly"),
              let ice = m.obj("ice"), ice["iceTransportPolicy"] as? String == "relay",
              let servers = ice["iceServers"] as? [JSON], servers.count == 1,
              let url = servers[0]["urls"] as? String,
              let source = UInt16(url.dropFirst("turn:127.0.0.1:".count).prefix(while: \.isNumber)), source > 0,
              url == "turn:127.0.0.1:\(source)?transport=tcp",
              let user = servers[0]["username"] as? String, !user.isEmpty,
              let credential = servers[0]["credential"] as? String, !credential.isEmpty else { return nil }
        let id = UUID().uuidString
        capture = (session, id)
        let server = ["urls": "turn:127.0.0.1:\(port)?transport=tcp", "username": user, "credential": credential]
        let local: JSON = ["iceTransportPolicy": "relay", "iceServers": [server]]
        return msg("rtc.offer", ["session": session, "sdp": sdp, "ice": local, "_embeddedOffer": id])
    }

    func candidate(_ m: JSON) -> JSON? {
        guard let capture, m["session"] as? Int == capture.session, m.str("t") == "rtc.ice",
              let candidate = m.obj("candidate"), let line = candidate["candidate"] as? String,
              Self.relay(line) else { return nil }
        return msg("rtc.ice", ["session": capture.session, "candidate": candidate])
    }

    func reply(_ m: JSON, viewer: UUID) -> JSON? {
        guard self.viewer == viewer, let capture, m["session"] as? Int == capture.session,
              m["_embeddedOffer"] as? String == capture.id else { return nil }
        if m.str("t") == "rtc.ice" { return candidate(m) }
        guard m.str("t") == "rtc.answer", let sdp = m["sdp"] as? String,
              Self.video(sdp, direction: "recvonly") else { return nil }
        return msg("rtc.answer", ["session": capture.session, "sdp": sdp])
    }
}
