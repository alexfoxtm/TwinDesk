#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
"""Pins the App refresh page's app list and its Refresh all condition.

Gap #5 (upstream eae26a13): shown keeps TwinDesk first (inserting it when the computer has not
listed it yet), and each app row's Refresh signs that app again while TwinDesk's signs TwinDesk.
Gap #6 (upstream 612e7e71): Refresh all is offered whenever another app can be signed, even
before the computer has listed any app.

The runner reads ios/TwinDesk/UI/SignerView.swift, extracts the real shown, appsCard and appRow
declarations, and compiles them in a harness whose Signer, Core and SwiftUI views are recording
stubs. A regression in those declarations fails a scenario below; the UI around them is stubbed,
so this does not exercise layout, rendering or TalkBack.

Run from the repository root: python3 ios/test/run-signer-view.py
"""

import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SOURCE = os.path.join(ROOT, "ios", "TwinDesk", "UI", "SignerView.swift")

# The declarations whose production text is compiled. Each anchor is the exact first line and
# the declaration ends at the first following line that is exactly four spaces and a brace.
DECLARATIONS = {
    "shown": "    private var shown: [Signer.App] {",
    "appsCard": "    private var appsCard: some View {",
    "appRow": "    private func appRow(_ a: Signer.App) -> some View {",
}


def extract(lines, anchor):
    try:
        start = lines.index(anchor)
    except ValueError:
        sys.exit(f"SignerView.swift no longer has the line: {anchor!r}. Update this pin with the view.")
    for end in range(start + 1, len(lines)):
        if lines[end] == "    }":
            return "\n".join(lines[start:end + 1])
    sys.exit(f"The declaration at {anchor!r} never closes at four-space indentation.")


HARNESS = r"""import SwiftUI
import Foundation

var events: [String] = []
var buttonActions: [() -> Void] = []

func tr(_ key: String, _ vars: [String: String] = [:]) -> String { key }
func day(_ seconds: Double) -> String { seconds > 0 ? "day" : "" }
func left(_ expires: Double) -> String { expires > 0 ? "left" : "" }

enum TDColor {
    static let good = Color.green
    static let bad = Color.red
    static let accent = Color.blue
    static let text = Color.black
}

final class Updates { var current = "" }
struct Host { let name: String }
final class Core {
    let signer = Signer()
    let updates = Updates()
    var host: Host?
}

final class Signer {
    struct App: Identifiable {
        let id: String, name: String, version: String, teamName: String, expires: Double, twindesk: Bool, cached: Bool
    }
    static var expires: Double = 0
    var apps: [App] = []
    var seen = false
    var anyIpa = false
    var running = false
    var canStart = false
    var runningFor: String?
    var facts: (email: String, until: Double, signedIn: Bool) = ("", 0, false)
    var calls: [String] = []
    func refresh() { calls.append("") }
    func refresh(app id: String) { calls.append(id) }
    func refreshAll() { calls.append("#all") }
}

// Recording UI boundaries: a construction is an event, and a Button keeps its action.
struct Text: View {
    var body: some View { EmptyView() }
    init(_ s: String) { events.append("text:\(s)") }
}
struct Label: View {
    var body: some View { EmptyView() }
    init(_ title: String, systemImage: String) { events.append("label:\(title)") }
}
struct Image: View {
    var body: some View { EmptyView() }
    init(systemName: String) { events.append("image:\(systemName)") }
}
struct Divider: View { var body: some View { EmptyView() } }
struct Spacer: View { var body: some View { EmptyView() } }
struct ProgressView: View {
    var body: some View { EmptyView() }
    init() {}
}
struct CardHeader: View {
    var body: some View { EmptyView() }
    init(symbol: String, color: Color, title: String, detail: String = "") { events.append("card:\(title)") }
}
struct VStack<Content: View>: View {
    let content: Content
    var body: some View { content }
    init(alignment: HorizontalAlignment = .center, spacing: CGFloat? = nil, @ViewBuilder content: () -> Content) {
        self.content = content()
    }
}
struct HStack<Content: View>: View {
    let content: Content
    var body: some View { content }
    init(alignment: VerticalAlignment = .center, spacing: CGFloat? = nil, @ViewBuilder content: () -> Content) {
        self.content = content()
    }
}
struct Button<Label: View>: View {
    let label: Label
    var body: some View { label }
    init(action: @escaping () -> Void, @ViewBuilder label: () -> Label) {
        buttonActions.append(action)
        self.label = label()
    }
}
struct ForEach<Data: RandomAccessCollection, ID: Hashable, Content: View>: View {
    var body: some View { EmptyView() }
    init(_ data: Data, id: KeyPath<Data.Element, ID>, @ViewBuilder content: @escaping (Data.Element) -> Content) {
        for element in data { _ = content(element) }
    }
}
extension View {
    func glassCard(tint: Color? = nil) -> some View { self }
    func primaryButton() -> some View { self }
    func secondaryButton() -> some View { self }
}

struct Harness {
    let core: Core
    @State var picking = false
    init(core: Core) { self.core = core }
    var s: Signer { core.signer }
    var pc: String { core.host?.name ?? tr("the computer") }

__SHOWN__

__APPS_CARD__

__APP_ROW__
}

extension Harness {
    func testShown() -> [Signer.App] { shown }
    func testAppsCard() -> some View { appsCard }
}

func app(_ id: String, _ name: String, twindesk: Bool = false, expires: Double = 100) -> Signer.App {
    Signer.App(id: id, name: name, version: "1.0", teamName: "", expires: expires, twindesk: twindesk, cached: false)
}

var failures = 0
func check(_ ok: Bool, _ what: String) {
    if ok { print("ok: \(what)") } else { failures += 1; print("FAIL: \(what)") }
}
func labels() -> [String] { events.filter { $0.hasPrefix("label:") } }

func makeCore(_ apps: [Signer.App], signedIn: Bool = true, anyIpa: Bool = true, seen: Bool = true,
              running: Bool = false, expires: Double = 500) -> Core {
    let core = Core()
    core.updates.current = "3.3.4"
    core.host = Host(name: "Mac")
    Signer.expires = expires
    core.signer.apps = apps
    core.signer.seen = seen
    core.signer.anyIpa = anyIpa
    core.signer.running = running
    core.signer.canStart = true
    core.signer.facts = ("me@example.com", 0, signedIn)
    return core
}

// ---- gap #5: shown order, TwinDesk insertion, per-app Refresh ----

var core5 = makeCore([app("com.a", "A"), app("com.t", "TwinDesk", twindesk: true), app("com.b", "B")])
var h5 = Harness(core: core5)
check(h5.testShown().map(\.name) == ["TwinDesk", "A", "B"],
      "#5 shown puts TwinDesk first and keeps the others' order (one TwinDesk, not two)")

core5 = makeCore([app("com.a", "A"), app("com.b", "B")])
h5 = Harness(core: core5)
let inserted = h5.testShown()
check(inserted.map(\.name) == ["TwinDesk", "A", "B"] && inserted.first?.version == "3.3.4"
      && inserted.first?.expires == 500 && inserted.first?.twindesk == true,
      "#5 shown inserts TwinDesk with its profile date and the current release when the computer lists none")

core5 = makeCore([app("com.a", "A")], expires: 0)
check(Harness(core: core5).testShown().map(\.name) == ["A"],
      "#5 shown does not invent TwinDesk without a profile date")

core5 = makeCore([app("com.a", "A"), app("com.b", "B")])
h5 = Harness(core: core5)
events = []; buttonActions = []
_ = h5.testAppsCard()
check(buttonActions.count == 5, "#5 appsCard builds one Refresh per app plus Refresh all and Install an IPA")
if buttonActions.count == 5 {
    buttonActions[0]() // TwinDesk row
    buttonActions[1]() // A row
    buttonActions[2]() // B row
    buttonActions[3]() // Refresh all
    check(core5.signer.calls == ["", "com.a", "com.b", "#all"],
          "#5 TwinDesk's row refreshes TwinDesk, another app's row refreshes that app, Refresh all runs all")
}

// ---- gap #6: Refresh all before the computer lists the apps ----

var core6 = makeCore([])
events = []; buttonActions = []
_ = Harness(core: core6).testAppsCard()
check(labels().contains("label:Refresh all"),
      "#6 Refresh all is offered with no listed apps when another app can still be signed")

core6 = makeCore([app("com.a", "A")])
events = []
_ = Harness(core: core6).testAppsCard()
check(labels().contains("label:Refresh all"), "#6 Refresh all is offered while other apps are listed")

core6 = makeCore([app("com.t", "TwinDesk", twindesk: true)])
events = []
_ = Harness(core: core6).testAppsCard()
check(!labels().contains("label:Refresh all"),
      "#6 Refresh all is hidden when only TwinDesk is listed and no other IPA can be signed")

core6 = makeCore([], signedIn: false)
events = []
_ = Harness(core: core6).testAppsCard()
check(!labels().contains("label:Refresh all"), "#6 Refresh all is hidden when not signed in")

core6 = makeCore([], anyIpa: false)
events = []
_ = Harness(core: core6).testAppsCard()
check(!labels().contains("label:Refresh all"), "#6 Refresh all is hidden when the computer cannot sign another IPA")

if failures > 0 { print("\(failures) signer view check(s) failed"); exit(1) }
print("signer-view: app list and Refresh all checks passed")
"""


def main():
    with open(SOURCE, encoding="utf-8") as f:
        lines = f.read().splitlines()
    parts = {name: extract(lines, anchor) for name, anchor in DECLARATIONS.items()}
    harness = (HARNESS
               .replace("__SHOWN__", parts["shown"])
               .replace("__APPS_CARD__", parts["appsCard"])
               .replace("__APP_ROW__", parts["appRow"]))
    scratch = os.path.expanduser("~/orca/tmp")
    os.makedirs(scratch, exist_ok=True)
    work = tempfile.mkdtemp(prefix="twindesk-signer-view.", dir=scratch)
    source = os.path.join(work, "signer-view.swift")
    binary = os.path.join(work, "signer-view")
    with open(source, "w", encoding="utf-8") as f:
        f.write(harness)
    subprocess.run(["xcrun", "swiftc", "-o", binary, source], check=True)
    subprocess.run([binary], check=True)


if __name__ == "__main__":
    main()
