// TwinDesk — GPL-3.0, see LICENSE.
// The helper's tap walk (TextFocus.swift textFocus) on a stub Accessibility tree: roles, parents and windows,
// never a field's contents. Run from mac-helper/:
// swiftc -o /tmp/text-focus-walk Sources/macshare-helper/TextFocus.swift test/text-focus-walk.swift && /tmp/text-focus-walk
import ApplicationServices
import Foundation

struct Node { var role: String?; var subrole: String? = nil; var parent: Int? = nil; var frame: CGRect? = nil
  var roleFails = false; var subroleFails = false; var parentFails = false }
var tree: [Int: Node] = [:]
var focusedId: Int? = nil, focusError: AXError? = nil, hitId: Int? = nil, hitFails = false
let pidBase: Int32 = 2_200_000
func el(_ i: Int) -> AXUIElement { AXUIElementCreateApplication(pidBase + Int32(i)) }
func idOf(_ e: AXUIElement) -> Int? { var pid: pid_t = 0; AXUIElementGetPid(e, &pid); return pid >= pidBase ? Int(pid - pidBase) : nil }
let sys = AXUIElementCreateApplication(1)
func AXIsProcessTrusted() -> Bool { true }
func AXUIElementCreateSystemWide() -> AXUIElement { sys }
@discardableResult func AXUIElementSetMessagingTimeout(_ e: AXUIElement, _ s: Float) -> AXError { .success }
func AXUIElementCopyElementAtPosition(_ e: AXUIElement, _ x: Float, _ y: Float, _ out: inout AXUIElement?) -> AXError {
  if hitFails { return .cannotComplete }
  guard let h = hitId else { return .noValue }
  out = el(h); return .success
}
func AXUIElementCopyAttributeValue(_ e: AXUIElement, _ attr: CFString, _ out: inout CFTypeRef?) -> AXError {
  let k = attr as String
  if CFEqual(e, sys) {
    guard k == kAXFocusedUIElementAttribute else { return .noValue }
    if let err = focusError { return err }
    guard let f = focusedId else { return .noValue }
    out = el(f); return .success
  }
  guard let i = idOf(e), let n = tree[i] else { return .invalidUIElement }
  switch k {
  case kAXRoleAttribute: if n.roleFails { return .cannotComplete }; guard let r = n.role else { return .noValue }; out = r as CFString; return .success
  case kAXSubroleAttribute: if n.subroleFails { return .cannotComplete }; guard let s = n.subrole else { return .attributeUnsupported }; out = s as CFString; return .success
  case kAXParentAttribute: if n.parentFails { return .cannotComplete }; guard let p = n.parent else { return .noValue }; out = el(p); return .success
  case kAXPositionAttribute: guard var o = n.frame?.origin else { return .noValue }; out = AXValueCreate(.cgPoint, &o); return .success
  case kAXSizeAttribute: guard var s = n.frame?.size else { return .noValue }; out = AXValueCreate(.cgSize, &s); return .success
  default: return .noValue
  }
}
func base() {
  tree = [1: Node(role: kAXApplicationRole), 2: Node(role: kAXWindowRole, parent: 1, frame: CGRect(x: 0, y: 0, width: 800, height: 600)),
          3: Node(role: kAXGroupRole, parent: 2, frame: CGRect(x: 0, y: 0, width: 800, height: 600)),
          10: Node(role: kAXTextAreaRole, parent: 3, frame: CGRect(x: 100, y: 100, width: 300, height: 200)),
          11: Node(role: kAXStaticTextRole, parent: 10),
          20: Node(role: kAXButtonRole, parent: 3),
          21: Node(role: kAXStaticTextRole, parent: 20),
          30: Node(role: kAXStaticTextRole, parent: 3),
          40: Node(role: kAXTextFieldRole, subrole: "AXSearchField", parent: 3), 41: Node(role: kAXButtonRole, parent: 40),
          50: Node(role: kAXTextFieldRole, subrole: kAXSecureTextFieldSubrole, parent: 3)]
  focusedId = 10; focusError = nil; hitId = nil; hitFails = false
}
@main
struct TextFocusWalkTest {
  static func main() {
    let inside = CGPoint(x: 150, y: 150), outside = CGPoint(x: 600, y: 500)
    var failures = 0
    func run(_ name: String, _ p: CGPoint, want: String, _ setup: () -> Void) {
      base(); setup()
      let a = textFocus(at: p)
      let got = "text=\(a["text"].map { String($0) } ?? "unknown") secure=\(a["secure"] ?? false)"
      let ok = got == want
      if !ok { failures += 1 }
      print("\(ok ? "ok  " : "FAIL") \(name): \(got)\(ok ? "" : " want \(want)")")
    }
    run("a run inside the focused editor", inside, want: "text=true secure=false") { hitId = 11 }
run("a placeholder over the empty editor (static text, separate branch)", inside, want: "text=true secure=false") { hitId = 30 }
run("a button's label over the editor", inside, want: "text=false secure=false") { hitId = 21 }
run("a button elsewhere", outside, want: "text=false secure=false") { hitId = 20 }
run("blank space (the window's group)", outside, want: "text=false secure=false") { hitId = 3 }
run("the search field's clear button: inside that field", outside, want: "text=true secure=false") { hitId = 41 }
run("a password field not yet focused", outside, want: "text=true secure=true") { hitId = 50 }
run("a field not yet focused, its subrole unreadable", outside, want: "text=true secure=true") { hitId = 40; tree[40]!.subroleFails = true }
run("blank space, the focused editor's subrole unreadable", outside, want: "text=false secure=true") { hitId = 3; tree[10]!.subroleFails = true }
run("blank space, no focused element (noValue)", outside, want: "text=false secure=false") { hitId = 3; focusedId = nil }
run("blank space, focus read fails", outside, want: "text=unknown secure=false") { hitId = 3; focusError = .cannotComplete }
run("blank space, the focused element's role unreadable", outside, want: "text=unknown secure=false") { hitId = 3; tree[10]!.roleFails = true }
run("hit test fails inside the editor", inside, want: "text=unknown secure=false") { hitFails = true }
run("a label whose button's role is unreadable", inside, want: "text=unknown secure=false") { hitId = 21; tree[20]!.roleFails = true }
run("a run whose parent read fails on the way up", outside, want: "text=unknown secure=false") { hitId = 30; tree[30]!.parentFails = true }
run("the focused editor's frame unreadable, a container hit", inside, want: "text=unknown secure=false") { hitId = 3; tree[10]!.frame = nil }
run("deeper than the walk goes", outside, want: "text=unknown secure=false") {
  for i in 100..<140 { tree[i] = Node(role: kAXGroupRole, parent: i == 139 ? 3 : i + 1) }
  hitId = 100
}
run("inside a focused list (not a field)", outside, want: "text=false secure=false") {
  tree[60] = Node(role: kAXListRole, parent: 3); tree[61] = Node(role: kAXStaticTextRole, parent: 60); focusedId = 60; hitId = 61
}
run("hit has no readable role, over editor", inside, want: "text=unknown secure=false") { hitId = 20; tree[20]!.role = nil }
run("role missing on a hit outside the old field", outside, want: "text=unknown secure=false") { hitId = 40; tree[40]!.role = nil }
run("missing role and failed subrole on still-focused password field", outside, want: "text=unknown secure=false") {
  focusedId = 50; hitId = 20; tree[50]!.role = nil; tree[50]!.subroleFails = true
}
run("AXUnknown hit inside focused editor frame", inside, want: "text=unknown secure=false") { hitId = 20; tree[20]!.role = "AXUnknown" }
run("detached label with no parent outside old editor", outside, want: "text=unknown secure=false") { hitId = 11; tree[11]!.parent = nil }
run("AXMenu over the focused editor", inside, want: "text=false secure=false") { hitId = 20; tree[20]!.role = kAXMenuRole }
run("blank group in a separate floating window over the focused editor", inside, want: "text=false secure=false") {
  tree[70] = Node(role: kAXWindowRole, parent: 1, frame: CGRect(x: 120, y: 120, width: 180, height: 100))
  tree[71] = Node(role: kAXGroupRole, parent: 70)
  hitId = 71
}
run("interactive splitter sibling over the focused editor", inside, want: "text=false secure=false") {
  tree[72] = Node(role: kAXSplitterRole, parent: 3)
  hitId = 72
}
let legacy = { () -> [String: Bool] in base(); tree[10]!.subroleFails = true; return textFocus() }()
let legacyOK = legacy == ["editable": true, "secure": false]
if !legacyOK { failures += 1 }
print("\(legacyOK ? "ok  " : "FAIL") no point (Android, older iPhone), subrole unreadable: as before \(legacy.sorted { $0.key < $1.key })")
print(failures == 0 ? "neighbours: ok" : "neighbours: \(failures) failed")
    exit(failures == 0 ? 0 : 1)
  }
}
