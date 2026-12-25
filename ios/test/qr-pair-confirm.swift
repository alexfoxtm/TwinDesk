// TwinDesk — GPL-3.0, see LICENSE.
// Offline verification of iOS twindesk://pair external-link confirmation, in-app scanner bypass,
// Tailscale conflict protection, and Link.onPairOk expectedId enforcement.
// Driven by ios/test/run-qr-pair-confirm.py, which compiles PairLink.swift, slices the real
// Core and Link pairing methods from ios/TwinDesk/Core/{Core,Link}.swift, and links this fixture.
import Foundation

func check(_ condition: Bool, _ message: String) {
    if !condition {
        fputs("FAIL: \(message)\n", stderr)
        exit(1)
    }
}

@main
struct QrPairConfirmTest {
    static let fpA = String(repeating: "a", count: 64)
    static let fpB = String(repeating: "b", count: 64)
    static let nonce = "0123456789abcdef0123456789abcdef"

    static func lanURL(id: String = "mac-new", name: String = "Studio Mac",
                       addrs: String = "192.168.1.42", port: Int = 47800, k: String = nonce) -> URL {
        var c = URLComponents()
        c.scheme = "twindesk"
        c.host = "pair"
        c.queryItems = [
            URLQueryItem(name: "id", value: id),
            URLQueryItem(name: "n", value: name),
            URLQueryItem(name: "a", value: addrs),
            URLQueryItem(name: "p", value: String(port)),
            URLQueryItem(name: "k", value: k),
        ]
        return c.url!
    }

    static func tailnetURL(id: String = "mac-ts", name: String = "Remote Mac",
                           node: String = "node-mac-1", fp: String = fpA, port: Int = 47800,
                           k: String = nonce) -> URL {
        var c = URLComponents()
        c.scheme = "twindesk"
        c.host = "pair"
        c.queryItems = [
            URLQueryItem(name: "ts", value: node),
            URLQueryItem(name: "fp", value: fp),
            URLQueryItem(name: "id", value: id),
            URLQueryItem(name: "k", value: k),
            URLQueryItem(name: "p", value: String(port)),
            URLQueryItem(name: "n", value: name),
        ]
        return c.url!
    }

    static func drain(_ core: TestCore) {
        let deadline = Date().addingTimeInterval(2)
        while core.pendingAsync > 0 && Date() < deadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.01))
        }
        core.link.q.sync {}
    }

    static func main() {
        // ---- 1. Name sanitization (control, bidi/format, line/paragraph separators, truncation) ----
        check(PairLink.sanitizeName("My\n\r\t\u{202E}Mac\u{2066}Pro\u{2028}Line\u{2029}Break") == "My Mac Pro Line Break",
              "control, bidi and line-break characters collapse to single-line spaces")
        check(PairLink.sanitizeName("   \n\u{202E}\t  ") == "", "only hidden/control chars becomes empty")
        let longName = String(repeating: "M", count: 55)
        check(PairLink.sanitizeName(longName) == String(repeating: "M", count: 40) + "…",
              "names longer than 40 characters truncate with ellipsis")

        // ---- 2. Parsing guards ----
        check(PairLink.parse(URL(string: "https://example.com/pair")!) == .notPairLink, "non-twindesk rejected")
        check(PairLink.parse(lanURL(addrs: "192.168.1.10\nevil")) == .invalidLan,
              "newline-smuggled LAN address rejected")
        check(PairLink.parse(tailnetURL(port: 47801)) == .invalidTailnet, "wrong tailnet port rejected")
        check(PairLink.parse(tailnetURL(fp: "not-a-hex-fp")) == .invalidTailnet, "bad tailnet fp rejected")

        // ---- 3. External LAN link for an unknown host requires confirmation ----
        do {
            let core = TestCore()
            let dirtyName = "Evil\n\u{202E}Mac"
            let url = lanURL(id: "mac-new", name: dirtyName, addrs: "192.168.1.42,10.0.0.5")
            check(core.openURL(url), "external LAN link is accepted into confirmation state")
            drain(core)
            check(core.link.startPairingCalls.isEmpty, "external LAN link must NOT start pairing before confirmation")
            check(core.link.pair == nil, "external LAN link must NOT set link.pair before confirmation")
            check(core.reachabilityChecks == 0, "external LAN link must NOT probe addresses before confirmation")
            guard let pending = core.pendingPairURL else {
                check(false, "external LAN link sets pendingPairURL")
                return
            }
            check(pending.displayName == "Evil Mac", "pendingPairURL sanitizes display name")
            check(pending.addressSummary == "192.168.1.42, 10.0.0.5", "pendingPairURL lists sanitized addresses")

            // Cancelling clears pendingPairURL and pairs nothing.
            core.cancelPendingPairURL(pending.id)
            drain(core)
            check(core.pendingPairURL == nil, "cancel clears pendingPairURL")
            check(core.link.startPairingCalls.isEmpty && core.link.pair == nil, "cancel pairs nothing")
            check(core.store.hosts().isEmpty, "cancel stores nothing")

            // Re-opening and confirming starts pairing with expectedId.
            check(core.openURL(url), "external LAN link asks again")
            guard let pending2 = core.pendingPairURL else { check(false, "second pending missing"); return }
            core.confirmPendingPairURL(pending2.id)
            drain(core)
            check(core.pendingPairURL == nil, "confirm clears pendingPairURL")
            check(core.link.startPairingCalls.count == 1, "confirm starts pairing once")
            check(core.link.startPairingCalls[0].expectedId == "mac-new", "confirm passes expectedId to startPairing")
            check(core.link.startPairingCalls[0].name == "Evil Mac", "confirm passes sanitized name to startPairing")
            check(core.link.pair?.expectedId == "mac-new", "PairState stores expectedId")
        }

        // ---- 4. External LAN link for an already-paired host reconnects without asking ----
        do {
            let core = TestCore()
            let saved = Computer(id: "mac-saved", name: "Saved Mac", os: "mac",
                                 address: "192.168.1.10", port: 47800, fp: fpA, token: "tok-saved", lastSeen: 1)
            _ = core.store.putHost(saved)
            check(core.openURL(lanURL(id: "mac-saved", addrs: "192.168.1.99")), "external LAN reconnect accepted")
            drain(core)
            check(core.pendingPairURL == nil, "already-paired LAN host does not prompt")
            check(core.link.startPairingCalls.isEmpty, "already-paired LAN host does not start pairing")
            check(core.link.connectCalls.count == 1 && core.link.connectCalls[0].id == "mac-saved",
                  "already-paired LAN host reconnects directly")
            check(core.link.connectCalls[0].address == "192.168.1.99", "reconnect dials reachable address")
            check(core.store.host("mac-saved")?.address == "192.168.1.10",
                  "unverified external link does not overwrite saved address before welcome")
        }

        // ---- 5. External LAN reconnect whose host is forgotten during reachability never falls back to pairing ----
        do {
            let core = TestCore()
            let saved = Computer(id: "mac-gone", name: "Gone Mac", os: "mac",
                                 address: "192.168.1.10", port: 47800, fp: fpA, token: "tok-gone", lastSeen: 1)
            _ = core.store.putHost(saved)
            core.onReachableHook = { _ = core.store.forgetHost("mac-gone") }
            check(core.openURL(lanURL(id: "mac-gone", addrs: "192.168.1.99")), "external LAN reconnect starts")
            drain(core)
            check(core.link.startPairingCalls.isEmpty && core.link.connectCalls.isEmpty,
                  "forgotten host during reachability probe neither connects nor silently pairs")
        }

        // ---- 6. External Tailscale link for an unknown host requires confirmation ----
        do {
            let core = TestCore()
            core.embeddedNetwork.onlineNodes = ["node-mac-1"]
            let url = tailnetURL(id: "mac-ts", name: "Home\u{202E}Mac", node: "node-mac-1", fp: fpA)
            check(core.openURL(url), "external Tailscale link accepted into confirmation state")
            drain(core)
            check(core.link.pairTailnetCalls.isEmpty && core.link.pair == nil,
                  "external Tailscale link must NOT call pairTailnet before confirmation")
            guard let pending = core.pendingPairURL else {
                check(false, "external Tailscale link sets pendingPairURL")
                return
            }
            check(pending.displayName == "Home Mac", "Tailscale pendingPairURL sanitizes display name")
            check(pending.addressSummary == "node-mac-1", "Tailscale pendingPairURL shows node")

            core.cancelPendingPairURL(pending.id)
            drain(core)
            check(core.pendingPairURL == nil && core.link.pairTailnetCalls.isEmpty && core.link.pair == nil,
                  "cancelling Tailscale link pairs nothing")

            check(core.openURL(url), "external Tailscale link asks again")
            guard let pending2 = core.pendingPairURL else { check(false, "second Tailscale pending missing"); return }
            core.confirmPendingPairURL(pending2.id)
            drain(core)
            check(core.link.pairTailnetCalls.count == 1, "confirming Tailscale link calls pairTailnet once")
            check(core.link.pairTailnetCalls[0].id == "mac-ts", "Tailscale pairing targets link id")
            check(core.link.pair?.expectedId == "mac-ts", "Tailscale PairState stores expectedId")
        }

        // ---- 7. External Tailscale link for matching saved Mac reconnects directly; conflicting host asks and refuses overwrite ----
        do {
            let core = TestCore()
            core.embeddedNetwork.onlineNodes = ["node-mac-1", "node-evil"]
            let saved = Computer(id: "mac-ts", name: "Saved Mac", os: "mac", address: "10.0.0.2",
                                 port: 47800, fp: fpA, token: "tok-ts", lastSeen: 1, tailnetNode: "node-mac-1")
            _ = core.store.putHost(saved)

            // Matching saved Mac -> plain reconnect via connectTailnet without asking or re-pairing.
            check(core.openURL(tailnetURL(id: "mac-ts", node: "node-mac-1", fp: fpA)), "matching Tailscale reconnect accepted")
            drain(core)
            check(core.pendingPairURL == nil, "matching saved Tailscale host does not prompt")
            check(core.link.pairTailnetCalls.isEmpty, "matching saved Tailscale host does not call pairTailnet")
            check(core.link.connectTailnetCalls.count == 1 && core.link.connectTailnetCalls[0].host.id == "mac-ts",
                  "matching saved Tailscale host uses plain TailnetDial reconnect")

            // Conflicting tailnetNode -> does NOT silently reconnect or pair; even after confirm, Link.pairTailnet rejects it.
            check(core.openURL(tailnetURL(id: "mac-ts", node: "node-evil", fp: fpA)), "conflicting node external link asks")
            drain(core)
            check(core.link.pairTailnetCalls.isEmpty && core.link.connectTailnetCalls.count == 1,
                  "conflicting node does not dial or pair before confirmation")
            guard let pendingNode = core.pendingPairURL else { check(false, "conflicting node sets pendingPairURL"); return }
            core.confirmPendingPairURL(pendingNode.id)
            drain(core)
            check(core.link.pair?.phase == "failed", "Link.pairTailnet rejects conflicting tailnetNode")
            check(core.link.openEmbeddedCalls.isEmpty, "Link.pairTailnet does not dial conflicting tailnetNode")
            check(core.store.host("mac-ts")?.tailnetNode == "node-mac-1", "saved tailnetNode stays intact")

            // Conflicting fp -> asks and Link.pairTailnet rejects without overwriting.
            core.link.resetPair()
            check(core.openURL(tailnetURL(id: "mac-ts", node: "node-mac-1", fp: fpB)), "conflicting fp external link asks")
            drain(core)
            guard let pendingFp = core.pendingPairURL else { check(false, "conflicting fp sets pendingPairURL"); return }
            core.confirmPendingPairURL(pendingFp.id)
            drain(core)
            check(core.link.pair?.phase == "failed", "Link.pairTailnet rejects conflicting fingerprint")
            check(core.link.openEmbeddedCalls.isEmpty, "Link.pairTailnet does not dial conflicting fingerprint")
            check(core.store.host("mac-ts")?.fp == fpA, "saved fingerprint stays intact")
        }

        // ---- 8. In-app scanner proceeds once without asking; external openURL still asks ----
        do {
            let core = TestCore()
            core.embeddedNetwork.onlineNodes = ["node-scan"]
            let lan = lanURL(id: "mac-scan-lan", name: "Scanned LAN", addrs: "192.168.1.50")
            check(core.openScannedURL(lan), "in-app scanner accepts LAN link")
            drain(core)
            check(core.pendingPairURL == nil, "in-app scanner skips confirmation alert for LAN")
            check(core.link.startPairingCalls.count == 1 && core.link.startPairingCalls[0].expectedId == "mac-scan-lan",
                  "in-app scanner starts LAN pairing with expectedId")

            // A subsequent external openURL for the same URL (with a fresh unpaired link state) MUST still ask.
            core.link.resetPair()
            check(core.openURL(lan), "external openURL after scan still asks")
            drain(core)
            check(core.pendingPairURL != nil, "in-app scan grants no persistent pass to external openURL")
            check(core.link.startPairingCalls.count == 1, "external openURL did not start a second pairing")

            // In-app scanner for Tailscale proceeds without asking and clears any stale pendingPairURL.
            let ts = tailnetURL(id: "mac-scan-ts", name: "Scanned TS", node: "node-scan", fp: fpA)
            check(core.openScannedURL(ts), "in-app scanner accepts Tailscale link")
            drain(core)
            check(core.pendingPairURL == nil, "in-app scanner skips confirmation alert for Tailscale and clears stale prompt")
            check(core.link.pairTailnetCalls.count == 1 && core.link.pairTailnetCalls[0].id == "mac-scan-ts",
                  "in-app scanner starts Tailscale pairing directly")
        }

        // ---- 9. Link.onPairOk rejects and persists nothing when macId != expectedId ----
        do {
            let core = TestCore()
            let existing = Computer(id: "mac-victim", name: "Victim Mac", os: "mac",
                                    address: "192.168.1.5", port: 47800, fp: fpA, token: "victim-token", lastSeen: 10)
            _ = core.store.putHost(existing)

            // Malicious server for link id=mac-attacker returns macId=mac-victim in pair.ok.
            core.link.startPairing(address: "192.168.1.99", port: 47800, name: "Attacker", nonce: nonce, expectedId: "mac-attacker")
            core.link.q.sync {
                core.link.seenFp = fpB
                core.link.setPairWaiting()
                core.link.deliverPairOk(["macId": "mac-victim", "macName": "Fake Victim", "os": "mac", "token": "evil-token"])
            }
            check(core.link.pair?.phase == "failed", "mismatched macId fails pairing")
            check(core.link.pair?.error == "The Mac does not match the QR code.", "mismatched macId sets clear error")
            check(core.link.helloCalls == 0, "mismatched macId never sends hello")
            check(core.store.hosts().count == 1, "mismatched macId stores no new host")
            check(core.store.host("mac-victim")?.token == "victim-token" && core.store.host("mac-victim")?.fp == fpA,
                  "mismatched macId does NOT overwrite the already-paired Mac's Keychain record")
            check(core.store.host("mac-attacker") == nil, "mismatched macId saves nothing for expected id either")

            // Matching macId succeeds and persists.
            core.link.startPairing(address: "192.168.1.77", port: 47800, name: "Real New", nonce: nonce, expectedId: "mac-real")
            core.link.q.sync {
                core.link.seenFp = fpB
                core.link.setPairWaiting()
                core.link.deliverPairOk(["macId": "mac-real", "macName": "Real New", "os": "mac", "token": "real-token"])
            }
            check(core.link.pair == nil && core.link.helloCalls == 1, "matching macId advances to hello")
            check(core.store.host("mac-real")?.token == "real-token", "matching macId persists record")

            // Non-link pairing (expectedId == "") still saves whatever computer answered.
            core.link.startPairing(address: "192.168.1.88", port: 47800, name: "By Address")
            core.link.q.sync {
                core.link.seenFp = fpB
                core.link.setPairWaiting()
                core.link.deliverPairOk(["macId": "mac-addr", "macName": "By Address", "os": "mac", "token": "addr-token"])
            }
            check(core.link.pair == nil && core.link.helloCalls == 2, "pairing without expectedId still works")
            check(core.store.host("mac-addr")?.token == "addr-token", "pairing without expectedId saves host")

            // Tailscale pair.ok rejects non-mac os or wrong id.
            check(!PairLink.acceptsPairOk(expectedId: "mac-ts", embeddedAppId: "mac-ts", macId: "mac-ts", os: "linux"),
                  "Tailscale pair.ok rejects non-mac os")
            check(!PairLink.acceptsPairOk(expectedId: "mac-ts", embeddedAppId: "mac-ts", macId: "other", os: "mac"),
                  "Tailscale pair.ok rejects wrong macId")
            check(PairLink.acceptsPairOk(expectedId: "mac-ts", embeddedAppId: "mac-ts", macId: "mac-ts", os: "mac"),
                  "Tailscale pair.ok accepts matching mac")
        }

        print("qr-pair-confirm: all external-link confirmation, scanner, tailnet conflict and pair.ok id checks passed")
    }
}
