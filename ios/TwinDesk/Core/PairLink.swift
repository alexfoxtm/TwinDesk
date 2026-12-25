// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Parsing, display sanitization, confirmation gating and pair.ok identity checks for
// twindesk://pair links (LAN and Tailscale). Kept free of UIKit/SwiftUI so offline tests
// run the exact production rules.
import Foundation

enum PairLinkOffer: Equatable {
    case lan(id: String, name: String, addresses: [String], port: UInt16, nonce: String)
    case tailnet(id: String, name: String, node: String, fp: String, nonce: String)

    var hostId: String {
        switch self {
        case .lan(let id, _, _, _, _): return id
        case .tailnet(let id, _, _, _, _): return id
        }
    }
}

enum PairLinkParseResult: Equatable {
    case notPairLink
    case invalidLan
    case invalidTailnet
    case valid(PairLinkOffer)
}

struct SavedPairHost: Equatable {
    let id: String
    let os: String
    let fp: String
    let tailnetNode: String?
}

struct PendingPairLink: Equatable, Identifiable {
    let id: UUID
    let offer: PairLinkOffer
    let displayName: String
    let addressSummary: String

    init(id: UUID = UUID(), offer: PairLinkOffer, displayName: String, addressSummary: String) {
        self.id = id
        self.offer = offer
        self.displayName = displayName
        self.addressSummary = addressSummary
    }
}

enum PairLinkDecision: Equatable {
    case reconnectLan(id: String, addresses: [String], port: UInt16, displayName: String)
    case reconnectTailnet(id: String, node: String, fp: String)
    case pairLan(id: String, name: String, addresses: [String], port: UInt16, nonce: String)
    case pairTailnet(id: String, name: String, node: String, fp: String, nonce: String)
    case confirm(PendingPairLink)
}

enum PairLink {
    static func parse(_ url: URL, expectedPort: UInt16 = 47800) -> PairLinkParseResult {
        guard url.scheme == "twindesk", url.host == "pair",
              let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return .notPairLink }
        let qv = { (k: String) in c.queryItems?.first { $0.name == k }?.value ?? "" }
        let id = String(qv("id").prefix(64))
        let port = UInt16(qv("p")) ?? 0
        let nonce = String(qv("k").prefix(64))
        let name = String(qv("n").prefix(64))
        if c.queryItems?.contains(where: { $0.name == "ts" }) == true {
            let node = qv("ts")
            let fingerprint = qv("fp").lowercased()
            let counts = Dictionary(grouping: c.queryItems ?? [], by: \.name)
            guard ["ts", "fp", "id", "k", "p"].allSatisfy({ counts[$0]?.count == 1 }),
                  port == expectedPort, counts["a"] == nil,
                  node.range(of: #"^[A-Za-z0-9_-]{1,128}\z"#, options: .regularExpression) != nil,
                  qv("id").range(of: #"^[A-Za-z0-9_-]{1,64}\z"#, options: .regularExpression) != nil,
                  fingerprint.range(of: #"^[0-9a-f]{64}\z"#, options: .regularExpression) != nil,
                  qv("k").range(of: #"^[0-9a-fA-F]{16,64}\z"#, options: .regularExpression) != nil else {
                return .invalidTailnet
            }
            return .valid(.tailnet(id: id, name: name, node: node, fp: fingerprint, nonce: nonce))
        }
        let addrs = Array(qv("a").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { $0.range(of: #"^[0-9a-fA-F.:]{3,45}\z"#, options: .regularExpression) != nil }.prefix(6))
        guard !id.isEmpty, port > 0, !addrs.isEmpty else { return .invalidLan }
        return .valid(.lan(id: id, name: name, addresses: addrs, port: port, nonce: nonce))
    }

    // One short single line for prompts and status text: control, bidi/format and line/paragraph
    // separators become spaces so an external link cannot forge or break the prompt layout.
    static func sanitizeName(_ raw: String) -> String {
        var scalars = String.UnicodeScalarView()
        for s in raw.unicodeScalars {
            switch s.properties.generalCategory {
            case .control, .format, .lineSeparator, .paragraphSeparator:
                scalars.append(" ")
            default:
                scalars.append(s)
            }
        }
        let plain = String(scalars)
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
        if plain.count > 40 { return String(plain.prefix(40)) + "…" }
        return plain
    }

    static func tailnetHostMatches(_ saved: SavedPairHost, fp: String, node: String) -> Bool {
        saved.os == "mac" && !saved.fp.isEmpty && saved.fp == fp &&
            (saved.tailnetNode == nil || saved.tailnetNode == node)
    }

    // Whether Link.pairTailnet may proceed when `saved` already holds this id.
    static func tailnetPairAllowed(saved: SavedPairHost?, fp: String, node: String) -> Bool {
        guard let saved else { return true }
        return tailnetHostMatches(saved, fp: fp, node: node)
    }

    // Whether Link.onPairOk may accept `macId` / `os` for this pairing.
    static func acceptsPairOk(expectedId: String, embeddedAppId: String?, macId: String, os: String) -> Bool {
        guard !macId.isEmpty else { return false }
        if !expectedId.isEmpty && macId != expectedId { return false }
        if let appId = embeddedAppId, macId != appId || os != "mac" { return false }
        return true
    }

    // External links ask before pairing an unpaired or non-matching computer. Already-paired
    // computers that qualify for a pinned reconnect proceed directly without asking.
    // The in-app scanner skips the prompt once for that scanned offer.
    static func decide(offer: PairLinkOffer, savedHost: SavedPairHost?, fromScanner: Bool,
                       pendingId: UUID = UUID()) -> PairLinkDecision {
        switch offer {
        case .lan(let id, let name, let addresses, let port, let nonce):
            let shown = sanitizeName(name)
            if savedHost != nil {
                return .reconnectLan(id: id, addresses: addresses, port: port, displayName: shown)
            }
            if fromScanner {
                return .pairLan(id: id, name: shown, addresses: addresses, port: port, nonce: nonce)
            }
            return .confirm(PendingPairLink(id: pendingId, offer: offer, displayName: shown,
                                            addressSummary: addresses.joined(separator: ", ")))
        case .tailnet(let id, let name, let node, let fp, let nonce):
            let shown = sanitizeName(name)
            if fromScanner {
                return .pairTailnet(id: id, name: shown, node: node, fp: fp, nonce: nonce)
            }
            if let savedHost, tailnetHostMatches(savedHost, fp: fp, node: node) {
                return .reconnectTailnet(id: id, node: node, fp: fp)
            }
            return .confirm(PendingPairLink(id: pendingId, offer: offer, displayName: shown,
                                            addressSummary: node))
        }
    }

    static func confirmedDecision(for pending: PendingPairLink) -> PairLinkDecision {
        switch pending.offer {
        case .lan(let id, _, let addresses, let port, let nonce):
            return .pairLan(id: id, name: pending.displayName, addresses: addresses, port: port, nonce: nonce)
        case .tailnet(let id, _, let node, let fp, let nonce):
            return .pairTailnet(id: id, name: pending.displayName, node: node, fp: fp, nonce: nonce)
        }
    }
}
