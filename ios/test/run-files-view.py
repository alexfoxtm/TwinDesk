#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Pins the Files page's body, send row and transfer rows.

The runner reads ios/TwinDesk/UI/FilesView.swift and extracts the real sendButtons,
transfer, transferIcon, transferName, transferState and transferCancel declarations. It
compiles them in a harness whose SwiftUI views are recording stubs and whose Files.Batch is
the production shape. A regression in those declarations fails a scenario below. The page
body itself is pinned in the production text: it must keep PageScroll, and the Received
folder caption must keep wrapping with no line limit.

What the stubs can see: which views are built, the whole name handed to Text, the two-line
limit and middle truncation, every Cancel button and the batch it cancels, the progress bar's
native value and its label, the state words. The row labels also run once per shipped catalog
(Lang/<code>.json) against the production tr, so the localized templates are exercised, not only
English; the expected labels are filled from the raw catalog templates here, independently of
tr, so a tr that returns its key cannot move the expectation with the actual label. What they
cannot: layout, rendering, VoiceOver, a device or a Split View resize. Those stay in the receipt
as visual limits.

Run from the repository root: python3 ios/test/run-files-view.py
"""

import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SOURCE = os.path.join(ROOT, "ios", "TwinDesk", "UI", "FilesView.swift")
I18N = os.path.join(ROOT, "ios", "TwinDesk", "Core", "I18n.swift")
LANG = os.path.join(ROOT, "ios", "TwinDesk", "Lang")

# Each anchor is the exact first line; the declaration ends at the first following line that is
# exactly four spaces and a brace.
DECLARATIONS = {
    "sendButtons": "    private var sendButtons: some View {",
    "transfer": "    private func transfer(_ b: Files.Batch, _ labels: TransferLabelMap) -> some View {",
    "transferIcon": "    private func transferIcon(_ b: Files.Batch) -> some View {",
    "transferName": "    private func transferName(_ b: Files.Batch) -> some View {",
    "transferState": "    private func transferState(_ b: Files.Batch) -> some View {",
    "transferCancel": "    @ViewBuilder private func transferCancel(_ b: Files.Batch, _ cancels: [UUID: String]) -> some View {",
    "TransferLabelMap": "    struct TransferLabelMap {",
    "transferLabels": "    private func transferLabels() -> TransferLabelMap {",
}

# The page body is pinned in the production text, not compiled: the harness stubs only the
# rows, and the body needs the whole page. It is the first body in the file (FilesView).
PAGE = "    var body: some View {"


def extract(lines, anchor):
    try:
        start = lines.index(anchor)
    except ValueError:
        sys.exit(f"FilesView.swift no longer has the line: {anchor!r}. Update this pin with the view.")
    for end in range(start + 1, len(lines)):
        if lines[end] == "    }":
            return "\n".join(lines[start:end + 1])
    sys.exit(f"The declaration at {anchor!r} never closes at four-space indentation.")


def extract_i18n(lines):
    """The production placeholder scan, tr and plain, through plain()'s brace."""
    start = next((i for i, line in enumerate(lines) if line.startswith("private func placeholderWord")), None)
    if start is None:
        sys.exit("I18n.swift no longer declares placeholderWord.")
    plain = next((i for i in range(start, len(lines)) if lines[i].startswith("private func plain(")), None)
    if plain is None:
        sys.exit("I18n.swift no longer declares plain().")
    end = next((i for i in range(plain, len(lines)) if lines[i] == "}"), None)
    if end is None:
        sys.exit("plain() in I18n.swift never closes.")
    return "\n".join(lines[start:end + 1])


def modifiers_after(lines, first_line):
    """The chained modifiers on the first line that contains first_line and the lines under it.

    A modifier appended directly to the pinned expression (Text(...).lineLimit(2)) is on the
    same line, so the chain starts with whatever follows first_line there.
    """
    start = next((i for i, line in enumerate(lines) if first_line in line), None)
    if start is None:
        sys.exit(f"FilesView.swift no longer has the line: {first_line!r}. Update this pin with the view.")
    tail = lines[start].split(first_line, 1)[1].strip()
    chain = [tail] if tail else []
    for line in lines[start + 1:]:
        text = line.strip()
        if not text.startswith("."):
            break
        chain.append(text)
    return chain


HARNESS = r"""import SwiftUI
import Foundation

var events: [String] = []
var buttonLabels: [String] = []
var buttonActions: [() -> Void] = []
// Counts every read of a batch's name, so a label that rescans the list per send shows up.
var nameReads = 0

// The catalog surface tr() reads: the shipped Lang/<code>.json, loaded by the driver below.
final class I18n {
    static let shared = I18n()
    var catalog: [String: String] = [:]
    func text(_ key: String) -> String {
        if let v = catalog[key] { return v }
        guard let bar = key.firstIndex(of: "|") else { return key }
        return String(key[key.index(after: bar)...])
    }
}

// The production placeholder scan, tr and plain, extracted from ios/TwinDesk/Core/I18n.swift.
__TR__

// The production shape of Files.Batch, with a recording cancel and a counted name.
final class Files {
    struct Batch {
        let rowID = UUID()
        let id: String
        let dir: String
        private var leafName: String
        var name: String {
            get { nameReads += 1; return leafName }
            set { leafName = newValue }
        }
        var count: Int
        var bytes: Int64
        var got: Int64 = 0
        var done = 0
        var ok = true
        var finished = false
        var cancelled = false
        var pasteWithdrawn = false
        var at = Date()
        var progress: Double { bytes > 0 ? min(1, Double(got) / Double(bytes)) : (finished ? 1 : 0) }

        init(id: String, dir: String, name: String, count: Int, bytes: Int64) {
            self.id = id
            self.dir = dir
            self.leafName = name
            self.count = count
            self.bytes = bytes
        }
    }
    var batches: [Batch] = []
    var cancelled: [String] = []
    func cancel(_ id: String) { cancelled.append(id) }
}

final class Core {
    let files = Files()
    var connected = true
}

enum DynamicTypeSize {
    case large, accessibility5
    var isAccessibilitySize: Bool { self == .accessibility5 }
}

// Recording UI boundaries. A construction is an event; a Button keeps its action.
struct Text: View {
    init(_ value: String) { events.append("text:\(value)") }
    var body: some View { EmptyView() }
    func font(_ font: Font) -> Text { self }
    func foregroundStyle<S: ShapeStyle>(_ style: S) -> Text { self }
    func lineLimit(_ limit: Int?) -> Text { events.append("lineLimit:\(String(describing: limit))"); return self }
    func truncationMode(_ mode: SwiftUI.Text.TruncationMode) -> Text { events.append("truncate:\(mode)"); return self }
    func fixedSize(horizontal: Bool, vertical: Bool) -> Text { events.append("fixedSize:name"); return self }
}

struct Image: View {
    init(systemName: String) { events.append("image:\(systemName)") }
    var body: some View { EmptyView() }
    func foregroundStyle<S: ShapeStyle>(_ style: S) -> Image { self }
}

struct Label: View {
    init(_ title: String, systemImage: String) { events.append("label:\(title)") }
    var body: some View { EmptyView() }
}

struct Spacer: View {
    init(minLength: CGFloat? = nil) { events.append("spacer") }
    var body: some View { EmptyView() }
}

struct ProgressView: View {
    init(value: Double) { events.append("progress:\(value)") }
    var body: some View { EmptyView() }
    func accessibilityLabel(_ label: String) -> ProgressView { events.append("progressLabel:\(label)"); return self }
}

struct HStack<Content: View>: View {
    let content: Content
    var body: some View { content }
    init(alignment: VerticalAlignment = .center, spacing: CGFloat? = nil, @ViewBuilder content: () -> Content) {
        events.append("hstack")
        self.content = content()
    }
}

struct VStack<Content: View>: View {
    let content: Content
    var body: some View { content }
    init(alignment: HorizontalAlignment = .center, spacing: CGFloat? = nil, @ViewBuilder content: () -> Content) {
        events.append("vstack")
        self.content = content()
    }
}

struct Group<Content: View>: View {
    let content: Content
    var body: some View { content }
    init(@ViewBuilder content: () -> Content) { self.content = content() }
}

struct ViewThatFits<Content: View>: View {
    let content: Content
    var body: some View { content }
    init(in axes: Axis.Set = [.horizontal, .vertical], @ViewBuilder content: () -> Content) {
        events.append("fits")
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
    init(_ title: String, role: ButtonRole? = nil, action: @escaping () -> Void) where Label == EmptyView {
        events.append("button:\(title)")
        buttonLabels.append(title)
        buttonActions.append(action)
        self.label = EmptyView()
    }
}

struct PhotosPickerItem {}

struct PHPickerFilter {
    static let images = PHPickerFilter()
    static let videos = PHPickerFilter()
    static func any(of filters: [PHPickerFilter]) -> PHPickerFilter { PHPickerFilter() }
}

struct PhotosPicker<Label: View>: View {
    let label: Label
    var body: some View { label }
    init(selection: Binding<[PhotosPickerItem]>, maxSelectionCount: Int?, matching filter: PHPickerFilter?,
         @ViewBuilder label: () -> Label) {
        self.label = label()
    }
}

extension View {
    func primaryButton() -> some View { self }
    func secondaryButton() -> some View { self }
    func accessibilityLabel(_ label: String) -> some View { events.append("a11y:\(label)"); return self }
}

struct Harness {
    let core: Core
    @State var picking = false
    @State var photos: [PhotosPickerItem] = []
    var typeSize: DynamicTypeSize = .large

__SEND_BUTTONS__

__TRANSFER_LABEL_MAP__

__TRANSFER__

__TRANSFER_ICON__

__TRANSFER_NAME__

__TRANSFER_STATE__

__TRANSFER_CANCEL__

__TRANSFER_LABELS__
}

extension Harness {
    func testSendButtons() -> some View { sendButtons }
    func testTransfer(_ b: Files.Batch) -> some View { transfer(b, transferLabels()) }
    func testTransfer(_ b: Files.Batch, _ labels: TransferLabelMap) -> some View { transfer(b, labels) }
    func testCancel(_ b: Files.Batch) -> some View { transferCancel(b, transferLabels().cancel) }
    func testTransferLabels() -> TransferLabelMap { transferLabels() }
    func testProgressLabels() -> [UUID: String] { transferLabels().progress }
    func testCancelLabels() -> [UUID: String] { transferLabels().cancel }
}

var failures = 0
func check(_ ok: Bool, _ what: String) {
    if ok { print("ok: \(what)") } else { failures += 1; print("FAIL: \(what)") }
}

let core = Core()
var h = Harness(core: core)

// ---- send row ----
events = []; buttonActions = []
_ = h.testSendButtons()
check(events.contains("hstack") && !events.contains("vstack"), "default type: the two send actions sit side by side")
check(events.filter { $0.hasPrefix("label:") } == ["label:Files", "label:Photos"], "default type: both send actions are built")

h.typeSize = .accessibility5
events = []; buttonActions = []
_ = h.testSendButtons()
check(events.contains("vstack") && !events.contains("hstack"), "accessibility type: the send actions stack")
check(events.filter { $0.hasPrefix("label:") } == ["label:Files", "label:Photos"], "accessibility type: stacking keeps both send actions")

// ---- a long outgoing name ----
h.typeSize = .large
let longName = String(repeating: "a", count: 190) + ".pdf"
var outgoing = Files.Batch(id: "out-1", dir: "out", name: longName, count: 1, bytes: 1000)
outgoing.got = 250
events = []; buttonLabels = []; buttonActions = []
_ = h.testTransfer(outgoing)
check(events.filter { $0 == "text:\(longName)" }.count == 2, "the whole 194-unit name reaches both row variants")
check(events.filter { $0 == "lineLimit:Optional(2)" }.count == 2, "the name is limited to two lines in both variants")
check(events.filter { $0 == "truncate:middle" }.count == 2, "the name truncates in the middle, keeping the extension")
check(events.contains("progress:0.25"), "the progress bar follows the batch")
check(events.contains { $0.hasPrefix("progressLabel:") }, "the progress bar is labelled for its transfer")
check(events.contains("text:25%"), "the state shows the truncated percent")
check(buttonLabels == ["Cancel", "Cancel"], "each row variant offers Cancel for an unfinished send")
for action in buttonActions { action() }
check(core.files.cancelled == ["out-1", "out-1"], "each Cancel cancels that batch")

// ---- simultaneous sends: each Cancel names its own transfer, and never a path ----
var first = Files.Batch(id: "out-6", dir: "out", name: "Photos/IMG_0001.HEIC", count: 1, bytes: 100)
first.got = 10
var second = Files.Batch(id: "out-7", dir: "out", name: "report.pdf", count: 1, bytes: 200)
second.got = 50
core.files.batches = [second, first] // newest first, as the page keeps them
events = []; buttonLabels = []
_ = h.testTransfer(first)
_ = h.testTransfer(second)
let cancelNames = events.filter { $0.hasPrefix("a11y:") }
check(cancelNames.count == 4, "each row variant names its Cancel")
check(Set(cancelNames) == ["a11y:Cancel sending IMG_0001.HEIC", "a11y:Cancel sending report.pdf"],
      "two simultaneous sends have different Cancel names")
check(!cancelNames.contains { $0.contains("/") }, "a Cancel name never exposes a path")

// ---- two sends of one leaf name at once: each Cancel is still told apart ----
var photosSend = Files.Batch(id: "out-8", dir: "out", name: "Photos/IMG_0001.HEIC", count: 1, bytes: 100)
var backupSend = Files.Batch(id: "out-9", dir: "out", name: "Backup/IMG_0001.HEIC", count: 1, bytes: 100)
core.files.batches = [backupSend, photosSend]
events = []
_ = h.testTransfer(photosSend)
let photosLabels = events.filter { $0.hasPrefix("a11y:") }
events = []
_ = h.testTransfer(backupSend)
let backupLabels = events.filter { $0.hasPrefix("a11y:") }
check(photosLabels.count == 2 && Set(photosLabels).count == 1, "one send's two row variants name it the same")
check(Set(photosLabels) != Set(backupLabels), "two sends of the same leaf name have different Cancel names")
check(!(photosLabels + backupLabels).contains { $0.contains("/") }, "a numbered Cancel name never exposes a path")

// Two batches of several files share the count word, so they need numbering too.
var twoA = Files.Batch(id: "out-10", dir: "out", name: "2 items", count: 2, bytes: 10)
var twoB = Files.Batch(id: "out-11", dir: "out", name: "2 items", count: 2, bytes: 10)
core.files.batches = [twoB, twoA]
events = []
_ = h.testTransfer(twoA)
let twoALabels = Set(events.filter { $0.hasPrefix("a11y:") })
events = []
_ = h.testTransfer(twoB)
let twoBLabels = Set(events.filter { $0.hasPrefix("a11y:") })
check(twoALabels != twoBLabels, "two batches with equal item counts have different Cancel names")
core.files.batches = []

// A file literally named like a numbered batch ("2 items (1 of 2)") must not equal it.
var countA = Files.Batch(id: "out-12", dir: "out", name: "2 items", count: 2, bytes: 10)
var countB = Files.Batch(id: "out-13", dir: "out", name: "2 items", count: 2, bytes: 10)
var literal = Files.Batch(id: "out-14", dir: "out", name: "2 items (1 of 2)", count: 1, bytes: 10)
core.files.batches = [literal, countB, countA]
let labels: (Files.Batch) -> Set<String> = { b in
    events = []
    _ = h.testTransfer(b)
    return Set(events.filter { $0.hasPrefix("a11y:") })
}
let countALabels = labels(countA)
let countBLabels = labels(countB)
let literalLabels = labels(literal)
check(countALabels != literalLabels, "a numbered batch and a file named like it have different Cancel names")
check(countBLabels != literalLabels, "the other numbered batch differs from the file named like the first")
check(countALabels != countBLabels, "the two numbered batches still differ from each other")
check(!countALabels.union(countBLabels).union(literalLabels).contains { $0.contains("/") }, "a disambiguated Cancel name never exposes a path")
core.files.batches = []

// ---- whitespace-only twins: a screen reader collapses spacing, so they must be numbered ----
// `Q1 notes.txt`, `Q1  notes.txt` (two spaces) and `Q1 notes.txt ` (trailing) read the same
// once a screen reader trims and collapses runs, so each needs its own number.
var q1a = Files.Batch(id: "out-ws-a", dir: "out", name: "Q1 notes.txt", count: 1, bytes: 10)
var q1b = Files.Batch(id: "out-ws-b", dir: "out", name: "Q1  notes.txt", count: 1, bytes: 10)
var q1c = Files.Batch(id: "out-ws-c", dir: "out", name: "Q1 notes.txt ", count: 1, bytes: 10)
core.files.batches = [q1c, q1b, q1a] // newest first, as the page keeps them; q1a started first
// The trim and collapse a screen reader applies, used only to compare this test's labels.
let flat: (String) -> String = { text in
    text.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
}
let a11y: (Files.Batch) -> [String] = { b in
    events = []
    _ = h.testTransfer(b)
    return events.filter { $0.hasPrefix("a11y:") }.map { String($0.dropFirst("a11y:".count)) }
}
let q1aLabels = a11y(q1a)
let q1bLabels = a11y(q1b)
let q1cLabels = a11y(q1c)
check(q1aLabels.count == 2 && Set(q1aLabels).count == 1, "one send's two row variants name it the same")
check(Set(q1aLabels + q1bLabels + q1cLabels).count == 3, "three sends that differ only in spacing get three Cancel names")
check(Set((q1aLabels + q1bLabels + q1cLabels).map(flat)).count == 3, "the three names stay distinct once whitespace is collapsed")
check(q1aLabels.first?.hasSuffix("Q1 notes.txt (1 of 3)") == true, "the oldest whitespace twin is 1 of 3")
check(q1bLabels.first?.hasSuffix("Q1  notes.txt (2 of 3)") == true, "the second twin keeps its raw double space, 2 of 3")
check(q1cLabels.first?.hasSuffix("Q1 notes.txt  (3 of 3)") == true, "the trailing-space twin keeps it, 3 of 3")
core.files.batches = []

// ---- a spaced ordinal-looking name: numbering must still avoid a collapsed collision ----
// `x`, `x` and `x  (1 of 2)` (two spaces). The first two number to `x (1 of 2)` and
// `x (2 of 2)`; the third reads like the first once collapsed, so all three renumber.
var xa = Files.Batch(id: "out-x-a", dir: "out", name: "x", count: 1, bytes: 10)
var xb = Files.Batch(id: "out-x-b", dir: "out", name: "x", count: 1, bytes: 10)
var xLiteral = Files.Batch(id: "out-x-literal", dir: "out", name: "x  (1 of 2)", count: 1, bytes: 10)
core.files.batches = [xLiteral, xb, xa] // newest first; xa started first
let xaLabels = a11y(xa)
let xbLabels = a11y(xb)
let xLiteralLabels = a11y(xLiteral)
let xNames = [xaLabels.first ?? "", xbLabels.first ?? "", xLiteralLabels.first ?? ""]
check(Set(xNames).count == 3, "a spaced ordinal-looking name still leaves three different Cancel names")
check(Set(xNames.map(flat)).count == 3, "the three names stay distinct once whitespace is collapsed")
check(xNames[0].hasSuffix("(1 of 3)") && xNames[1].hasSuffix("(2 of 3)") && xNames[2].hasSuffix("(3 of 3)"), "the renumber pass numbers all three by place")
core.files.batches = []

// ---- 30 active sends: one Cancel reads each leaf a bounded number of times ----
// The page draws up to 30 rows, and every unfinished row draws Cancel in both row variants.
// A label that rescans all sends for each send reads a leaf once per pair; counts and
// indexes read each leaf once per send in the ordinary case, so this fails long before the
// pair count grows. When two labels would collide the renumber branch rereads each leaf once
// more, which is why the bound here and below is two per send, not one.
let leafReads: (Int) -> Int = { n in
    let sends = (0..<n).map { i in
        Files.Batch(id: "out-crowd-\(i)", dir: "out", name: "folder\(i)/file\(i).bin", count: 1, bytes: 10)
    }
    core.files.batches = Array(sends.reversed()) // newest first, as the page keeps them
    nameReads = 0
    _ = h.testCancel(sends[0])
    core.files.batches = []
    return nameReads
}
let reads30 = leafReads(30)
let reads60 = leafReads(60)
print("measured: \(reads30) leaf reads for 30 active sends, \(reads60) for 60")
check(reads30 <= 2 * 30, "30 active sends: Cancel reads at most two leaves per send, not a scan per label")
check(reads60 <= 2 * 60, "60 active sends: Cancel reads at most two leaves per send")
check(reads60 <= 2 * reads30 + 4, "leaf reads grow with the sends, not with their pairs")

// ---- the whole visible list: the page builds the Cancel labels once, not per row ----
let listReads: (Int) -> Int = { n in
    let sends = (0..<n).map { i in
        Files.Batch(id: "out-page-\(i)", dir: "out", name: "folder\(i)/file\(i).bin", count: 1, bytes: 10)
    }
    core.files.batches = Array(sends.reversed()) // newest first, as the page keeps them
    nameReads = 0
    let labels = h.testTransferLabels()
    for b in sends { _ = h.testTransfer(b, labels) }
    core.files.batches = []
    return nameReads
}
// A row also reads its own name for the two variants' Text, so the budget is one leaf per send
// plus two names per row in the ordinary case, where no two labels collide; a labels pass
// rebuilt per row would read a leaf per row per send. The +4 slack covers the collision branch,
// which reuses the cached leaves and never rescans the list.
let list30 = listReads(30)
let list60 = listReads(60)
print("measured: \(list30) leaf reads for the 30-row list, \(list60) for 60")
check(list30 <= 30 + 2 * 30 + 4, "30 rows: the list reads each leaf once, not once per row")
check(list60 <= 60 + 2 * 60 + 4, "60 rows: the list reads each leaf once, not once per row")
check(list60 <= 2 * list30 + 4, "list leaf reads grow with the sends, not rows times sends")

// ---- colliding labels: the renumber branch reuses the cached leaves, two per send at most ----
// A numbered name can equal another send's plain name ("2 items (1 of 2)"), which turns on the
// renumber-everything branch. It reuses the names read once above, so the bound stays the same
// two per send the single-Cancel checks allow.
let collisionReads: (Int) -> Int = { n in
    var sends = (0..<(n - 3)).map { i in
        Files.Batch(id: "out-other-\(i)", dir: "out", name: "folder\(i)/file\(i).bin", count: 1, bytes: 10)
    }
    sends.append(Files.Batch(id: "out-two-a", dir: "out", name: "2 items", count: 2, bytes: 10))
    sends.append(Files.Batch(id: "out-two-b", dir: "out", name: "2 items", count: 2, bytes: 10))
    sends.append(Files.Batch(id: "out-literal", dir: "out", name: "2 items (1 of 2)", count: 1, bytes: 10))
    core.files.batches = Array(sends.reversed()) // newest first, as the page keeps them
    nameReads = 0
    _ = h.testCancelLabels()
    core.files.batches = []
    return nameReads
}
let same30 = collisionReads(30)
print("measured: \(same30) leaf reads for 30 sends whose labels collide")
check(same30 <= 2 * 30, "colliding labels: the renumber pass rereads each leaf, still two per send")

// A count over one keeps the items note beside the bytes.
let many = Files.Batch(id: "out-2", dir: "out", name: "3 items", count: 3, bytes: 3000)
events = []
_ = h.testTransfer(many)
check(events.contains { $0.hasPrefix("text:") && $0.hasSuffix(" · 3 items") }, "several files keep their count note")

// ---- a finished batch, and an incoming one ----
var done = Files.Batch(id: "out-3", dir: "out", name: "report.pdf", count: 1, bytes: 10)
done.finished = true
events = []; buttonLabels = []; buttonActions = []
_ = h.testTransfer(done)
check(buttonLabels.isEmpty, "a finished batch offers no Cancel")
check(events.contains("text:Done"), "a finished batch says Done")
check(!events.contains { $0.hasPrefix("progress:") }, "a finished batch draws no progress bar")

var failed = Files.Batch(id: "out-4", dir: "out", name: "broken.pdf", count: 1, bytes: 10)
failed.finished = true; failed.ok = false
events = []
_ = h.testTransfer(failed)
check(events.contains("text:Failed"), "a failed batch says Failed")

var cancelled = Files.Batch(id: "out-5", dir: "out", name: "stopped.pdf", count: 1, bytes: 10)
cancelled.finished = true; cancelled.ok = false; cancelled.cancelled = true
events = []
_ = h.testTransfer(cancelled)
check(events.contains("text:Cancelled"), "a cancelled batch says Cancelled")

let incoming = Files.Batch(id: "in-1", dir: "in", name: "photo.heic", count: 1, bytes: 10)
events = []; buttonLabels = []; buttonActions = []
_ = h.testTransfer(incoming)
check(buttonLabels.isEmpty, "an incoming batch offers no Cancel")
check(events.filter { $0.hasPrefix("image:arrow.down") }.count == 2, "an incoming batch shows its direction")

// ---- progress bars name their transfer, keep the native value, and never a path ----
// The bar keeps SwiftUI's own value (the percentage VoiceOver reads); only its label is ours.
let progressOf: (Files.Batch) -> [String] = { b in
    events = []
    _ = h.testTransfer(b)
    return events.filter { $0.hasPrefix("progressLabel:") }.map { String($0.dropFirst("progressLabel:".count)) }
}
var barSend = Files.Batch(id: "out-bar", dir: "out", name: "Photos/IMG_0001.HEIC", count: 1, bytes: 100)
barSend.got = 25
core.files.batches = [barSend]
let barLabels = progressOf(barSend)
check(barLabels == ["Sending IMG_0001.HEIC"], "a progress bar names its send by leaf")
check(events.contains("progress:0.25"), "a labelled progress bar keeps its native value")
check(!barLabels.contains { $0.contains("/") || $0.contains("out-bar") }, "a progress label never exposes a path or id")

var barTwinA = Files.Batch(id: "out-bar-a", dir: "out", name: "IMG_0001.HEIC", count: 1, bytes: 10)
var barTwinB = Files.Batch(id: "out-bar-b", dir: "out", name: "Backup/IMG_0001.HEIC", count: 1, bytes: 10)
core.files.batches = [barTwinB, barTwinA] // newest first; barTwinA started first
check(progressOf(barTwinA) == ["Sending IMG_0001.HEIC (1 of 2)"], "the first of two same-named sends is 1 of 2")
check(progressOf(barTwinB) == ["Sending IMG_0001.HEIC (2 of 2)"], "the second of two same-named sends is 2 of 2")
check(progressOf(barTwinA) != progressOf(barTwinB), "two same-named sends have different progress labels")

var barInA = Files.Batch(id: "in-bar-a", dir: "in", name: "photo.heic", count: 1, bytes: 10)
var barInB = Files.Batch(id: "in-bar-b", dir: "in", name: "photo.heic", count: 1, bytes: 10)
core.files.batches = [barInB, barInA]
check(progressOf(barInA) == ["Receiving photo.heic (1 of 2)"], "an incoming progress bar says Receiving, 1 of 2")
check(progressOf(barInB) == ["Receiving photo.heic (2 of 2)"], "the second incoming is 2 of 2")

var mixOut = Files.Batch(id: "out-mix", dir: "out", name: "same.bin", count: 1, bytes: 10)
var mixIn = Files.Batch(id: "in-mix", dir: "in", name: "same.bin", count: 1, bytes: 10)
core.files.batches = [mixIn, mixOut]
check(progressOf(mixOut) == ["Sending same.bin"] && progressOf(mixIn) == ["Receiving same.bin"],
      "a send and a receive of one name read differently")

core.files.batches = [q1c, q1b, q1a] // newest first; q1a started first
check(Set([progressOf(q1a), progressOf(q1b), progressOf(q1c)].compactMap { $0.first }.map(flat)).count == 3,
      "whitespace twins get three progress labels once collapsed")
core.files.batches = []

var barDone = Files.Batch(id: "out-bar-done", dir: "out", name: "done.pdf", count: 1, bytes: 10)
barDone.finished = true
check(progressOf(barDone).isEmpty, "a finished transfer has no progress label")

// ---- localized Cancel labels: the shipped catalogs and the production tr ----
// The checks above run English through the production tr with an empty catalog. From here
// tr() reads ios/TwinDesk/Lang/<code>.json through the catalog stub. Only the label map
// transferLabels() returns is exercised, not the Cancel Button or its fallback, and every send's
// exact label is asserted by rowID: a template replaced by English fails even though it still
// contains the file name.
let langDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ""
func loadCatalog(_ code: String) {
    I18n.shared.catalog = [:]
    guard code != "en", !langDir.isEmpty else { return }
    let data = try! Data(contentsOf: URL(fileURLWithPath: langDir + "/\(code).json"))
    let all = try! JSONSerialization.jsonObject(with: data) as! [String: String]
    I18n.shared.catalog = all.filter { !$0.value.isEmpty }
}
let plainKey = "Cancel sending {name}"
let numberedKey = "Cancel sending {name} ({index} of {count})"
let leafOf: (String) -> String = { name in
    let n = (name as NSString).lastPathComponent
    return n.isEmpty ? name : n
}
// The raw catalog template for a key, or the English key itself when the catalog has none:
// exactly what production text() resolves before tr() fills placeholders.
let catalogText: (String) -> String = { key in I18n.shared.catalog[key] ?? key }
// Fills {placeholders} once, left to right, independently of the production tr: a tr replaced
// by its key must not also replace the expectation built here.
let fill: (String, [String: String]) -> String = { template, vars in
    var out = ""
    var rest = template[template.startIndex...]
    while let open = rest.firstIndex(of: "{") {
        let after = rest.index(after: open)
        guard let close = rest[after...].firstIndex(of: "}") else { break }
        out += String(rest[..<open])
        let token = String(rest[after..<close])
        out += vars[token] ?? String(rest[open...close])
        rest = rest[rest.index(after: close)...]
    }
    return out + String(rest)
}
// The exact label the shipped catalog gives a send, built from the raw catalog template with
// the substitution above, not from tr() and not from transferLabels()'s own template choices.
let plainLabel: (String) -> String = { name in fill(catalogText(plainKey), ["name": name]) }
let numberedLabel: (String, Int, Int) -> String = { name, index, count in
    fill(catalogText(numberedKey), ["name": name, "index": String(index), "count": String(count)])
}
// Every send must have exactly one entry, none missing, and each entry must be the expected
// label. The expected labels come from the catalog, so an English-only label fails.
let exactLabels: (String, String, [String], [String]) -> Void = { code, what, names, expected in
    let sends = names.enumerated().map {
        Files.Batch(id: "exact-\(code)-\(what)-\($0.offset)", dir: "out", name: $0.element, count: 1, bytes: 10)
    }
    core.files.batches = Array(sends.reversed()) // newest first, as the page keeps them
    let map = h.testCancelLabels()
    core.files.batches = []
    let missing = sends.enumerated().filter { map[$0.element.rowID] == nil }.map { $0.offset }
    check(missing.isEmpty && map.count == sends.count,
          "\(code): \(what) labels every rowID once, none missing")
    for (i, batch) in sends.enumerated() {
        check(map[batch.rowID] == expected[i], "\(code): \(what) row \(i) reads exactly \(expected[i])")
    }
}
// The literal name whose plain Cancel label would equal `name`'s numbered one, ignoring the
// leaf reduction: nil when the templates leave no such split (German, Turkish word order).
let literalSuffix: (String) -> String? = { name in
    let numbered = numberedLabel(name, 1, 2)
    let emptyPlain = plainLabel("")
    for cut in 0...emptyPlain.count {
        let p = String(emptyPlain.prefix(cut))
        let s = String(emptyPlain.dropFirst(cut))
        guard numbered.hasPrefix(p), numbered.hasSuffix(s), numbered.count >= p.count + s.count else { continue }
        let literal = String(numbered.dropFirst(p.count).dropLast(s.count))
        if plainLabel(literal) == numbered { return literal }
    }
    return nil
}
let sendingKey = "Sending {file}"
let receivingKey = "Receiving {file}"
let ordinalKey = " ({index} of {count})"
// The exact progress label the shipped catalog gives a running transfer: its own
// Sending/Receiving template, then the ordinal suffix only when the transfer is numbered.
let progressLabel: (String, String, (Int, Int)?) -> String = { dir, name, ordinal in
    let base = fill(catalogText(dir == "in" ? receivingKey : sendingKey), ["file": name])
    guard let ordinal = ordinal else { return base }
    return base + fill(catalogText(ordinalKey), ["index": String(ordinal.0), "count": String(ordinal.1)])
}
// Every running transfer must have exactly one progress entry, none missing, and it must read
// the expected label. The expected label comes from the raw catalog, so an English-only label
// fails.
let exactProgress: (String, String, [String], [(Int, Int)?]) -> Void = { code, dir, names, ordinals in
    let rows = names.enumerated().map {
        Files.Batch(id: "progress-\(code)-\(dir)-\($0.offset)", dir: dir, name: $0.element, count: 1, bytes: 10)
    }
    core.files.batches = Array(rows.reversed()) // newest first, as the page keeps them
    let map = h.testProgressLabels()
    core.files.batches = []
    let missing = rows.enumerated().filter { map[$0.element.rowID] == nil }.map { $0.offset }
    check(missing.isEmpty && map.count == rows.count,
          "\(code): \(dir) progress labels every rowID once, none missing")
    for (i, batch) in rows.enumerated() {
        let expected = progressLabel(dir, leafOf(batch.name), ordinals[i])
        check(map[batch.rowID] == expected, "\(code): \(dir) progress row \(i) reads exactly \(expected)")
    }
}
// No two running transfers may read alike once a screen reader collapses their whitespace.
let progressDistinct: (String, [String]) -> Void = { code, names in
    let rows = names.enumerated().map {
        Files.Batch(id: "progress-distinct-\(code)-\($0.offset)", dir: "out", name: $0.element, count: 1, bytes: 10)
    }
    core.files.batches = Array(rows.reversed())
    let map = h.testProgressLabels()
    core.files.batches = []
    let heard = rows.compactMap { map[$0.rowID] }.map(flat)
    check(heard.count == rows.count && Set(heard).count == rows.count,
          "\(code): progress labels for \(names) stay distinct once collapsed")
}

for code in ["de", "es", "he", "pt-BR", "ru", "tr", "zh-CN", "zh-TW"] {
    loadCatalog(code)
    print("===== \(code) =====")
    check(catalogText(plainKey) != plainKey, "\(code): the catalog translates the plain Cancel template")
    check(catalogText(numberedKey) != numberedKey, "\(code): the catalog translates the numbered Cancel template")
    exactLabels(code, "plain", ["report.pdf"], [plainLabel("report.pdf")])
    exactLabels(code, "path", ["Photos/IMG_0001.HEIC"], [plainLabel("IMG_0001.HEIC")])
    let twins = ["Q1 notes.txt", "Q1  notes.txt", "Q1 notes.txt "]
    exactLabels(code, "twins", twins,
                [numberedLabel(twins[0], 1, 3), numberedLabel(twins[1], 2, 3), numberedLabel(twins[2], 3, 3)])
    let shared = ["IMG_0001.HEIC", "IMG_0001.HEIC"]
    exactLabels(code, "ordinal", shared, [numberedLabel(shared[0], 1, 2), numberedLabel(shared[1], 2, 2)])
    check(catalogText(ordinalKey) != ordinalKey, "\(code): the catalog translates the ordinal suffix")
    exactProgress(code, "out", ["report.pdf"], [nil])
    exactProgress(code, "out", ["Photos/IMG_0001.HEIC"], [nil])
    exactProgress(code, "in", ["photo.heic"], [nil])
    exactProgress(code, "out", twins, [(1, 3), (2, 3), (3, 3)])
    exactProgress(code, "in", shared, [(1, 2), (2, 2)])
    progressDistinct(code, shared)
    if let literal = literalSuffix("2 items") {
        let names = ["2 items", "2 items", literal]
        progressDistinct(code, names)
        let leaves = names.map(leafOf)
        let bases = [numberedLabel(leaves[0], 1, 2), numberedLabel(leaves[1], 2, 2), plainLabel(leaves[2])]
        let renumbered = Set(bases.map(flat)).count < bases.count
        let expected = renumbered
            ? names.indices.map { numberedLabel(leaves[$0], $0 + 1, names.count) }
            : bases
        exactLabels(code, "collision", names, expected)
        if leaves[2] == literal {
            check(renumbered, "\(code): a literal ordinal name renumbers every send")
        } else {
            check(!renumbered, "\(code): a slash-bearing literal stays distinct from the numbered sends")
        }
    } else {
        check(code == "de" || code == "tr", "\(code): no literal ordinal suffix is reachable (word order)")
    }
}

if failures > 0 { print("\(failures) files view check(s) failed"); exit(1) }
print("files-view: send row and transfer rows passed")
"""


def main():
    with open(SOURCE, encoding="utf-8") as f:
        lines = f.read().splitlines()
    with open(I18N, encoding="utf-8") as f:
        i18n_lines = f.read().splitlines()
    parts = {name: extract(lines, anchor) for name, anchor in DECLARATIONS.items()}
    page = extract(lines, PAGE)
    tr_block = extract_i18n(i18n_lines)

    # What the recording stubs cannot observe stays pinned in the production text.
    pins = [
        ("page", "PageScroll(title: tr(\"File Sharing\"))", "the files page is measured by PageScroll"),
        ("sendButtons", "typeSize.isAccessibilitySize", "the send row asks the text size"),
        ("sendButtons", "VStack(spacing: 12) { buttons }", "the send row stacks at an accessibility size"),
        ("sendButtons", "HStack(spacing: 12) { buttons }", "the send row stays side by side otherwise"),
        ("transfer", "transferState(b).fixedSize()", "the state keeps its size beside the name"),
        ("transfer", "transferCancel(b, labels.cancel).fixedSize()", "Cancel keeps its size beside the name"),
        ("transfer", "ProgressView(value: b.progress)", "the progress bar keeps its native value"),
        ("transfer", ".accessibilityLabel(labels.progress[b.rowID]", "the progress bar is labelled per transfer"),
        ("page", "let labels = transferLabels()", "the page builds the row labels once"),
        ("page", "transfer(b, labels)", "each row gets the shared row labels"),
        ("transferName", ".lineLimit(2)", "the name keeps two lines"),
        ("transferName", ".truncationMode(.middle)", "the name truncates in the middle"),
        ("transferCancel", ".controlSize(.small)", "Cancel is a small control"),
    ]
    failed = False
    sources = dict(parts, page=page)
    for part, text, what in pins:
        if text in sources[part]:
            print(f"ok: {what}")
        else:
            failed = True
            print(f"FAIL: {what} ({part} lost {text!r})")

    # A substring pin still passes when the line moves inside the row loop, so pin the shape:
    # exactly one labels pass, and it comes strictly before the ForEach that draws the rows.
    # Count occurrences, not lines that hold one: a single line such as
    # `let labels = transferLabels().isEmpty ? ... : transferLabels()` calls it twice.
    page_lines = page.splitlines()
    calls = [(i, line.count("transferLabels()")) for i, line in enumerate(page_lines) if "transferLabels()" in line]
    total = sum(count for _, count in calls)
    loops = [i for i, line in enumerate(page_lines) if "ForEach(" in line]
    if total != 1:
        failed = True
        print(f"FAIL: the page calls transferLabels() {total} times; build the labels exactly once")
    elif not loops or calls[0][0] >= loops[0]:
        failed = True
        print("FAIL: the page builds the row labels inside the row loop; build them once before it")
    else:
        print("ok: the page builds the row labels exactly once, before the rows")

    # The Received caption ends with the destination, so a line limit truncates it away at a
    # large German size in a 320 pt column. Pin the real page body's caption chain.
    caption = 'Text(tr("Files › On My {device} › TwinDesk", ["device": Device.word]))'
    chain = " ".join(modifiers_after(page.splitlines(), caption))
    if ".lineLimit" in chain:
        failed = True
        print("FAIL: the Received folder caption has a line limit")
    elif ".multilineTextAlignment(.leading)" not in chain:
        failed = True
        print("FAIL: the Received folder caption lost its leading alignment")
    else:
        print("ok: the Received folder caption wraps without a line limit")

    harness = HARNESS
    harness = harness.replace("__TR__", tr_block)
    # Camel case to the placeholder spelling used above: sendButtons -> __SEND_BUTTONS__.
    for name, text in parts.items():
        key = "".join("_" + c if c.isupper() else c.upper() for c in name).lstrip("_")
        harness = harness.replace("__" + key + "__", text)

    scratch = os.path.expanduser("~/orca/tmp")
    os.makedirs(scratch, exist_ok=True)
    work = tempfile.mkdtemp(prefix="twindesk-files-view.", dir=scratch)
    source = os.path.join(work, "files-view.swift")
    binary = os.path.join(work, "files-view")
    with open(source, "w", encoding="utf-8") as f:
        f.write(harness)
    subprocess.run(["xcrun", "swiftc", "-o", binary, source], check=True)
    subprocess.run([binary, LANG], check=True)
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
