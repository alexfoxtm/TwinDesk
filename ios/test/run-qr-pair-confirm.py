#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline verification for iOS twindesk://pair external-link confirmation and pair.ok id checks.

1. Compiles and runs PairLink.swift together with the real sliced methods from
   ios/TwinDesk/Core/Core.swift and ios/TwinDesk/Core/Link.swift (openURL, openScannedURL,
   confirmPendingPairURL, cancelPendingPairURL, startPairing, pairTailnet, onPairOk) against
   ios/test/qr-pair-confirm.swift.
2. Typechecks the real PairPrompts modifier (ios/TwinDesk/UI/RootView.swift) and PairScanButton
   (ios/TwinDesk/UI/HomeView.swift) against the real iPhoneOS SwiftUI SDK at arm64-apple-ios16.0.
3. Verifies TwinDeskApp.swift routes .onOpenURL only to core.openURL($0) (never openScannedURL).

Run from the repository root: python3 ios/test/run-qr-pair-confirm.py
"""

import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
CORE = ROOT / "ios/TwinDesk/Core/Core.swift"
LINK = ROOT / "ios/TwinDesk/Core/Link.swift"
PAIR_LINK = ROOT / "ios/TwinDesk/Core/PairLink.swift"
PAIR_RUN = ROOT / "ios/TwinDesk/Core/PairRun.swift"
STORE = ROOT / "ios/TwinDesk/Core/Store.swift"
I18N = ROOT / "ios/TwinDesk/Core/I18n.swift"
ROOT_VIEW = ROOT / "ios/TwinDesk/UI/RootView.swift"
HOME_VIEW = ROOT / "ios/TwinDesk/UI/HomeView.swift"
APP_FILE = ROOT / "ios/TwinDesk/App/TwinDeskApp.swift"
FIXTURE = ROOT / "ios/test/qr-pair-confirm.swift"


def extract_block(path: Path, anchor: str, close_line: str = "    }") -> str:
    lines = path.read_text(encoding="utf-8").splitlines()
    try:
        start = lines.index(anchor)
    except ValueError:
        sys.exit(f"Pinned declaration missing in {path.name}: {anchor!r}")
    for end in range(start + 1, len(lines)):
        if lines[end] == close_line:
            return "\n".join(lines[start:end + 1])
    sys.exit(f"Pinned declaration never closes in {path.name}: {anchor!r}")


def section(path: Path, start: str, end: str) -> str:
    text = path.read_text(encoding="utf-8")
    i = text.index(start)
    j = text.index(end, i)
    return text[i:j]


def build_runtime_harness() -> str:
    pair_state = extract_block(LINK, "struct PairState: Equatable {", close_line="}")
    pair_tailnet = extract_block(LINK, "    func pairTailnet(node: String, fp: String, id: String, name: String, nonce: String) {")
    start_pairing = extract_block(
        LINK,
        '    func startPairing(address: String, port: UInt16, name: String, nonce: String = "", ble: Bool = false, expectedId: String = "") {',
    )
    on_pair_ok = extract_block(LINK, "    private func onPairOk(_ m: JSON) {")

    core_methods = "\n\n".join([
        extract_block(CORE, "    func openURL(_ url: URL) -> Bool {"),
        extract_block(CORE, "    func openScannedURL(_ url: URL) -> Bool {"),
        extract_block(CORE, "    func confirmPendingPairURL(_ id: UUID) {"),
        extract_block(CORE, "    func cancelPendingPairURL(_ id: UUID? = nil) {"),
        extract_block(CORE, "    private func setPendingPairURL(_ pending: PendingPairLink?) {"),
        extract_block(CORE, "    private func openPairURL(_ url: URL, fromScanner: Bool) -> Bool {"),
        extract_block(CORE, "    private func executePairDecision(_ decision: PairLinkDecision) {"),
        extract_block(CORE, "    private func runLanOffer(id: String, addresses: [String], port: UInt16, displayName: String, nonce: String, mayPair: Bool) {"),
    ])

    computer_def = section(STORE, "struct Computer:", "final class Store")
    pair_record_ext = section(STORE, "extension PairRecord {", "\n}\n") + "\n}\n"

    return f"""import Foundation

typealias JSON = [String: Any]
extension Dictionary where Key == String, Value == Any {{
    func str(_ k: String, max: Int = 0) -> String {{
        let s = self[k] as? String ?? ""
        return max > 0 ? String(s.prefix(max)) : s
    }}
}}

func tr(_ key: String, _ vars: [String: Any] = [:]) -> String {{ key }}
enum Device {{ static let word = "iPhone" }}
enum Proto {{
    static let port: UInt16 = 47800
    static let phoneGrace: TimeInterval = 30
}}
enum TaskAlerts {{ static func preferenceKey(_ id: String) -> String {{ "taskAlerts.\\(id)" }} }}
enum LaptopPower {{
    static func preferenceKey(_ id: String) -> String {{ "laptopPower.\\(id)" }}
    static func firedKey(_ id: String) -> String {{ "laptopPower.fired.\\(id)" }}
}}
struct NetemRoute {{ var peer: String; static var configured: NetemRoute? = nil }}

{computer_def}
{pair_record_ext}
{pair_state}

final class TailnetDial {{
    let host: Computer
    let nodes: [String]
    let automatic: Bool
    let until: Date
    init(_ host: Computer, nodes: [String], automatic: Bool, until: Date) {{
        self.host = host
        self.nodes = nodes
        self.automatic = automatic
        self.until = until
    }}
}}

final class TestStore {{
    private var records: [String: [Computer]] = [:]
    private var strings: [String: String] = [:]
    var lastHostId: String?

    func hosts(_ list: String = "hosts") -> [Computer] {{ records[list] ?? [] }}
    func host(_ id: String, _ list: String = "hosts") -> Computer? {{ hosts(list).first {{ $0.id == id }} }}

    @discardableResult
    func putHost(_ h: Computer, _ list: String = "hosts", newPairing: Bool = false) -> Computer? {{
        var arr = records[list] ?? []
        arr.removeAll {{ $0.id == h.id }}
        arr.insert(h, at: 0)
        records[list] = arr
        return h
    }}

    @discardableResult
    func forgetHost(_ id: String, _ list: String = "hosts") -> Bool {{
        var arr = records[list] ?? []
        arr.removeAll {{ $0.id == id }}
        records[list] = arr
        return true
    }}

    func setString(_ k: String, _ v: String) {{ strings[k] = v }}
}}

final class TestEmbeddedNetwork {{
    var onlineNodes: Set<String> = []
    func isOnline(_ node: String) -> Bool {{ onlineNodes.contains(node) }}
}}

final class TestFiles {{
    var adopted: [URL] = []
    func adopt(_ url: URL) {{ adopted.append(url) }}
    func flushShares() {{}}
}}

final class TestLink {{
    let list = "hosts"
    let q = DispatchQueue(label: "td.test.link")
    let store: TestStore
    var state = "idle"
    var message = ""
    var pair: PairState?
    var host: Computer?
    var lastDoctorEvent: Int?
    var mode = ""
    var viaBle = false
    var pairNonce = ""
    var seenFp = ""
    var pinFp: String?
    var startedPair: PairRecord?
    var embeddedTarget: (node: String, appID: String)?
    var viaTailnet: Bool {{ embeddedTarget != nil }}

    var startPairingCalls: [(address: String, port: UInt16, name: String, nonce: String, expectedId: String)] = []
    var pairTailnetCalls: [(node: String, fp: String, id: String, name: String, nonce: String)] = []
    var connectCalls: [Computer] = []
    var connectTailnetCalls: [TailnetDial] = []
    var openEmbeddedCalls: [(mode: String, node: String, appID: String, fp: String)] = []
    var rejectedOffers: [String] = []
    var helloCalls = 0

    init(store: TestStore) {{ self.store = store }}

    func resetPair() {{
        q.sync {{
            self.pair = nil
            self.mode = ""
            self.embeddedTarget = nil
        }}
    }}

    func setPairWaiting() {{
        pair?.phase = "waiting"
    }}

    func deliverPairOk(_ m: JSON) {{
        onPairOk(m)
    }}

    func connect(_ h: Computer) {{
        q.async {{ self.connectCalls.append(h) }}
    }}

    func connectTailnet(_ dial: TailnetDial) {{
        q.async {{ self.connectTailnetCalls.append(dial) }}
    }}

    func rejectTailnetOffer(_ error: String) {{
        q.async {{
            self.rejectedOffers.append(error)
            guard self.pair == nil || self.pair?.phase == "failed" else {{ return }}
            self.pair = PairState(phase: "failed", address: "", port: Proto.port, name: "Tailscale", error: error)
        }}
    }}

    private func closeSocket() {{
        embeddedTarget = nil
    }}

    private func changed() {{}}
    private func setState(_ s: String, _ m: String) {{ state = s; message = m }}
    private func findable(_ h: Computer) -> Computer {{ h }}
    private func hello() {{ helloCalls += 1 }}

    private func open(_ m: String, _ address: String, _ port: UInt16, _ fp: String?) {{
        mode = m
        pinFp = fp
        if m == "pair", let p = pair {{
            startPairingCalls.append((address, port, p.name, pairNonce, p.expectedId))
        }}
    }}

    private func openEmbedded(_ mode: String, node: String, appID: String, fp: String) {{
        self.mode = mode
        pinFp = fp
        embeddedTarget = (node, appID)
        openEmbeddedCalls.append((mode, node, appID, fp))
        if mode == "pair", let p = pair {{
            pairTailnetCalls.append((node, fp, appID, p.name, pairNonce))
        }}
    }}

    private func pairFailed(_ error: String) {{
        guard var p = pair else {{ return }}
        p.phase = "failed"
        p.error = error
        p.code = ""
        pair = p
        closeSocket()
    }}

{pair_tailnet}

{start_pairing}

{on_pair_ok}
}}

final class TestCore {{
    static var active: TestCore?
    let store = TestStore()
    lazy var link = TestLink(store: store)
    let embeddedNetwork = TestEmbeddedNetwork()
    let files = TestFiles()

    var connected = false
    var message = ""
    var pendingPairURL: PendingPairLink?
    var routeRevision = 0
    var resumeUntil = Date.distantPast
    var resumeHost: Computer?
    var resumeLater: Computer?
    weak var tailnetDial: TailnetDial?
    var reachabilityChecks = 0
    var pendingAsync = 0
    var onReachableHook: (() -> Void)?

    init() {{ TestCore.active = self }}

    func wake() {{}}

    static func reachable(_ address: String, _ port: UInt16) -> Bool {{
        if let c = active {{
            c.reachabilityChecks += 1
            c.onReachableHook?()
        }}
        return true
    }}

{core_methods.replace("DispatchQueue.global().async {", "self.pendingAsync += 1; DispatchQueue.global().async { defer { DispatchQueue.main.async { self.pendingAsync -= 1 } }")}
}}
"""


def build_swiftui_typecheck_harness() -> str:
    pair_prompts = extract_block(ROOT_VIEW, "private struct PairPrompts: ViewModifier {", close_line="}")
    pair_scan_button = extract_block(HOME_VIEW, "private struct PairScanButton: View {", close_line="}")
    return f"""import SwiftUI
import Foundation

enum Device {{ static let word = "iPhone" }}
struct Found: Identifiable {{ let id: String; let name: String }}
struct PairState: Equatable {{ var phase = ""; var name = "" }}
struct PeerPairRequest {{ let name: String }}
struct UsbAsk {{ let name: String }}
struct PeerAsk {{ let name: String }}

final class PeerModel {{
    var hostPairing: PeerPairRequest?
    var asked: PeerAsk?
    func respondPair(_ ok: Bool) {{}}
    func answerAsk(_ ok: Bool) {{}}
}}

final class UsbModel {{
    var linkAsk: UsbAsk?
    func answerLink(_ ok: Bool) {{}}
}}

final class Core: ObservableObject {{
    @Published var pair: PairState?
    @Published var invite: Found?
    @Published var pendingPairURL: PendingPairLink?
    @Published var tick = 0
    let peer = PeerModel()
    let usb = UsbModel()

    func cancelPairing() {{}}
    func dismissInvite() {{}}
    func pair(_ f: Found) {{}}
    @discardableResult func openURL(_ url: URL) -> Bool {{ false }}
    @discardableResult func openScannedURL(_ url: URL) -> Bool {{ false }}
    func confirmPendingPairURL(_ id: UUID) {{}}
    func cancelPendingPairURL(_ id: UUID? = nil) {{}}
}}

struct PairSheet: View {{ var body: some View {{ EmptyView() }} }}
struct PeerPairAsk: View {{ let p: PeerPairRequest; var body: some View {{ EmptyView() }} }}
struct PairScanner: View {{ let accept: (URL) -> Bool; var body: some View {{ EmptyView() }} }}

{pair_prompts}

{pair_scan_button}

struct TypecheckAnchor: View {{
    @StateObject private var core = Core()
    var body: some View {{
        VStack {{ PairScanButton() }}
            .environmentObject(core)
            .modifier(PairPrompts())
            .onOpenURL {{ core.openURL($0) }}
    }}
}}
"""


def check_app_wiring():
    app_src = APP_FILE.read_text(encoding="utf-8")
    if ".onOpenURL { core.openURL($0) }" not in app_src:
        sys.exit("TwinDeskApp.swift must route .onOpenURL to core.openURL($0)")
    if "openScannedURL" in app_src:
        sys.exit("TwinDeskApp.swift must never call openScannedURL")
    home_src = HOME_VIEW.read_text(encoding="utf-8")
    if "core.openScannedURL(url)" not in home_src:
        sys.exit("HomeView.swift PairScanButton must call core.openScannedURL(url)")


def main():
    check_app_wiring()
    scratch = Path(os.environ.get("TMPDIR") or Path.home() / "orca/tmp")
    scratch.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="td-ios-qr-pair-confirm-", dir=scratch) as folder:
        work = Path(folder)
        harness = work / "harness.swift"
        harness.write_text(build_runtime_harness(), encoding="utf-8")
        exe = work / "qr-pair-confirm"
        subprocess.run(
            ["swiftc", "-whole-module-optimization", "-Onone", "-swift-version", "5",
             str(PAIR_LINK), str(PAIR_RUN), str(harness), str(FIXTURE),
             "-o", str(exe)],
            check=True,
        )
        subprocess.run([str(exe)], check=True)

        ui_check = work / "pair-prompts-typecheck.swift"
        ui_check.write_text(build_swiftui_typecheck_harness(), encoding="utf-8")
        subprocess.run(
            ["xcrun", "--sdk", "iphoneos", "swiftc", "-typecheck",
             "-target", "arm64-apple-ios16.0",
             str(I18N), str(PAIR_LINK), str(ui_check)],
            check=True,
        )
        print("qr-pair-confirm: PairPrompts and PairScanButton typecheck against iPhoneOS SwiftUI SDK at iOS 16")


if __name__ == "__main__":
    main()
