// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import ApplicationServices

// Only control metadata crosses the bridge: roles, subroles, frames and element identity. Never request
// AXValue or selected text.
//
// Without a tap point: is a text field focused (`editable`, `secure`), as before (Android, and an iPhone that
// does not ask to hear a miss). With one (an iPhone's tap that asked, mac/input.js): `text` also says whether
// the tap landed in a text field, so a click on blank space or a button while the app keeps its last field
// focused is a miss. `text` is left out whenever Accessibility could not tell (a failed read anywhere on the
// way); the phone then keeps its keyboard. A field whose subrole could not be read counts as secure.
func textFocus(at tap: CGPoint? = nil) -> [String: Bool] {
  guard AXIsProcessTrusted() else { return ["editable": false, "secure": false] }
  let system = AXUIElementCreateSystemWide()
  AXUIElementSetMessagingTimeout(system, 0.2)
  // The hit test first: an app nothing has asked over Accessibility yet can't name its focus until then.
  var hit: AXUIElement?
  let hitRead = tap.map { AXUIElementCopyElementAtPosition(system, Float($0.x), Float($0.y), &hit) }
  var value: CFTypeRef?
  let read = AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &value)
  let focused = read == .success ? axElement(value) : nil
  let field = focused.map(AXField.init)
  var r = ["editable": field?.legacyEditable == true, "secure": field?.legacySecure == true]
  guard let tap else { return r }
  // No focused element at all is known (nothing to type into); an unreadable one is not.
  let focus = read == .noValue ? TapElement(text: false, secure: false, control: false) : field?.element
  let path = hitRead == .success ? hit.flatMap { axPath(from: $0, focused: focused) } : nil
  if let answer = tapField(focus: focus, path: path, area: focused.flatMap(axFocusArea), at: tap) {
    r["text"] = answer.text
    r["secure"] = answer.secure
  }
  return r
}

/// One element's role, as a tap sees it. `secure` is nil when its subrole could not be read.
struct TapElement: Equatable {
  let text: Bool
  let secure: Bool?
  let control: Bool // a button, link, menu item and the like
}

/// What lies under a tap: the hit element and its ancestors, nearest first, up to the focused element or the
/// first text field. nil (in tapField) when the hit test or any read on the way failed, or it ran too deep.
enum TapPath: Equatable {
  case field(focused: Bool, secure: Bool?) // a text field: the focused one, or one taking focus
  case inFocus // inside the focused element, which is not a text field
  case control // a control (not inside a field), even over the focused field's frame
  case plain // containers, static text and the like, up to the window
}

/// Whether a tap landed in a text field (mac-helper/test/text-focus.swift). `focus`: the focused element, nil
/// when it could not be read. `area`: the focused field's frame (for one too small to tap, such as a code
/// editor's hidden input, its nearest ancestor big enough), nil when unknown. nil when it can't tell: a
/// failure is never a miss. `secure` on a miss is the focused field's, as keys typed by hand still go there.
func tapField(focus: TapElement?, path: TapPath?, area: @autoclosure () -> CGRect?, at p: CGPoint)
  -> (text: Bool, secure: Bool)? {
  guard let focus, let path else { return nil }
  let focusSecure = focus.secure ?? true // an unreadable subrole: secure until known
  let kept = focus.text && focusSecure
  switch path {
  case .field(let focused, let secure):
    return (true, focused ? focusSecure : ((secure ?? true) || kept))
  case .inFocus, .control:
    return (false, kept)
  case .plain:
    guard focus.text else { return (false, false) }
    // Some apps hit-test only to a container, and an editor may type through a hidden input: the field's
    // frame (or its editor's) decides; unreadable, it can't tell.
    guard let area = area() else { return nil }
    return area.contains(p) ? (true, focusSecure) : (false, kept)
  }
}

/// The numbered release a tap check is for (mac/input.js `probe`): only a release the injector really posted
/// is answered, so a click it dropped (Mission Control's overview, a window grab, a stale display or grant)
/// never counts as a miss.
struct TapRelease {
  private(set) var posted: Int?

  mutating func injected(_ ev: [String: Any], posted ok: Bool) {
    guard ev["t"] as? String == "in.mu", let n = (ev["probe"] as? NSNumber)?.intValue else { return }
    posted = ok ? n : nil
  }

  func answers(_ msg: [String: Any]) -> Bool {
    guard let n = (msg["probe"] as? NSNumber)?.intValue else { return false }
    return posted == n
  }
}

private let tapDepth = 32 // a field's runs and groups, a web page's nesting; deeper is unknown
private let tapMinSide: CGFloat = 4 // a focused element thinner than this is an editor's hidden input
private let tapTextRoles: Set<String> = [kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole]
private let tapControlRoles: Set<String> = [
  kAXButtonRole, kAXCheckBoxRole, kAXRadioButtonRole, kAXPopUpButtonRole, kAXMenuButtonRole, "AXLink",
  kAXMenuItemRole, kAXMenuBarItemRole, kAXSliderRole, kAXIncrementorRole, kAXDisclosureTriangleRole,
  kAXColorWellRole, kAXScrollBarRole, kAXValueIndicatorRole,
]

/// An attribute read: its value (nil when the element has none), or a failure.
private enum AXRead<T> {
  case value(T?)
  case failed
}

private func axRead(_ e: AXUIElement, _ name: String) -> AXRead<CFTypeRef> {
  var value: CFTypeRef?
  switch AXUIElementCopyAttributeValue(e, name as CFString, &value) {
  case .success: return .value(value)
  case .noValue, .attributeUnsupported: return .value(nil)
  default: return .failed
  }
}

private struct AXField {
  let role: AXRead<String>
  let subrole: AXRead<String>

  init(_ e: AXUIElement) {
    AXUIElementSetMessagingTimeout(e, 0.2)
    func string(_ name: String) -> AXRead<String> {
      if case .value(let v) = axRead(e, name) { return .value(v as? String) }
      return .failed
    }
    role = string(kAXRoleAttribute)
    subrole = string(kAXSubroleAttribute)
  }

  // As before for Android and older iPhones: a failed read counts as none.
  var legacySecure: Bool {
    if case .value(let s) = subrole { return s == kAXSecureTextFieldSubrole }
    return false
  }
  var legacyEditable: Bool {
    if case .value(let r) = role, tapTextRoles.contains(r ?? "") { return true }
    return legacySecure
  }

  /// For a tap: nil when the role could not be read.
  var element: TapElement? {
    guard case .value(let r) = role else { return nil }
    var secure: Bool?
    if case .value(let s) = subrole { secure = s == kAXSecureTextFieldSubrole }
    return TapElement(text: secure == true || tapTextRoles.contains(r ?? ""), secure: secure,
                      control: tapControlRoles.contains(r ?? ""))
  }
}

private func axElement(_ value: CFTypeRef?) -> AXUIElement? {
  guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
  return unsafeBitCast(value, to: AXUIElement.self)
}

private func axParent(_ e: AXUIElement) -> AXRead<AXUIElement> {
  switch axRead(e, kAXParentAttribute) {
  case .value(let v): return .value(axElement(v))
  case .failed: return .failed
  }
}

private func axPath(from hit: AXUIElement, focused: AXUIElement?) -> TapPath? {
  var control = false
  var next: AXUIElement? = hit
  for _ in 0..<tapDepth {
    guard let e = next else { return control ? .control : .plain } // the top: nothing above
    let isFocus = focused.map { CFEqual(e, $0) } ?? false
    guard let element = AXField(e).element else { return nil }
    if element.text { return .field(focused: isFocus, secure: element.secure) }
    if isFocus { return .inFocus }
    if element.control { control = true }
    guard case .value(let parent) = axParent(e) else { return nil }
    next = parent
  }
  return nil
}

private func axFrame(_ e: AXUIElement) -> CGRect? {
  var pv: CFTypeRef?, sv: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, kAXPositionAttribute as CFString, &pv) == .success,
        AXUIElementCopyAttributeValue(e, kAXSizeAttribute as CFString, &sv) == .success,
        let pv, let sv, CFGetTypeID(pv) == AXValueGetTypeID(), CFGetTypeID(sv) == AXValueGetTypeID() else { return nil }
  var p = CGPoint.zero, s = CGSize.zero
  guard AXValueGetValue(pv as! AXValue, .cgPoint, &p), AXValueGetValue(sv as! AXValue, .cgSize, &s) else { return nil }
  return CGRect(origin: p, size: s)
}

private func axFocusArea(_ focused: AXUIElement) -> CGRect? {
  var next: AXUIElement? = focused
  for _ in 0..<tapDepth {
    guard let e = next, let frame = axFrame(e) else { return nil }
    if frame.width >= tapMinSide && frame.height >= tapMinSide { return frame }
    guard case .value(let parent) = axParent(e) else { return nil }
    next = parent
  }
  return nil
}
