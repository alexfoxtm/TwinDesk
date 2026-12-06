// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import ApplicationServices

// Only control metadata crosses the bridge: roles, subroles, frames and element identity. Never request
// AXValue or selected text.
//
// Without a tap point: is a text field focused (`editable`, `secure`), as before (Android, and an iPhone that
// does not ask to hear a miss). With one (an iPhone's tap that asked, mac/input.js): `text` also says whether
// the tap landed in a text field, so a click on blank space or a button while the app keeps its last field
// focused is a miss. `text` is left out when Accessibility could not tell; the phone then keeps its keyboard.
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
  let field = focused.flatMap(axField)
  var r = ["editable": field?.text == true, "secure": field?.secure == true]
  guard let tap else { return r }
  // No focused element at all is known (nothing to type into); an unreadable one is not.
  let focus = read == .noValue ? (text: false, secure: false) : field
  let chain = hitRead == .success ? hit.map { axChain(from: $0, focused: focused) } : nil
  if let answer = tapField(focus: focus, chain: chain, area: focused.flatMap(axFocusArea), at: tap) {
    r["text"] = answer.text
    r["secure"] = answer.secure
  }
  return r
}

/// One element under a tap (nearest first): whether it is the focused element, and its text role.
struct TapElement {
  let isFocus: Bool
  let text: Bool
  let secure: Bool
}

/// Whether a tap landed in a text field, from what Accessibility gave (mac-helper/test/text-focus.swift).
/// `focus`: the focused element's role, nil when it could not be read. `chain`: the element under the tap and
/// its ancestors, nearest first, up to the focused element or the first text field; nil when the hit test
/// failed. `area`: the focused element's frame (for one too small to tap, such as a code editor's hidden
/// input, its nearest ancestor big enough), nil when unknown. nil when it can't tell: a failure is no miss.
/// `secure` on a miss is the focused field's, as keys typed by hand still go there.
func tapField(focus: (text: Bool, secure: Bool)?, chain: [TapElement]?, area: @autoclosure () -> CGRect?,
              at p: CGPoint) -> (text: Bool, secure: Bool)? {
  guard let focus else { return nil }
  let kept = focus.text && focus.secure
  if let chain {
    for e in chain {
      // A text field under the tap: the focused one, or one that takes focus a moment later.
      if e.text { return (true, e.isFocus ? focus.secure : (e.secure || kept)) }
      if e.isFocus { break } // inside the focused element, but not in a text field
    }
  }
  if focus.text {
    // Some apps hit-test only to a container, and an editor may type through a hidden input: the field's
    // frame (or its editor's) decides; unreadable, it can't tell.
    guard let area = area() else { return nil }
    if area.contains(p) { return (true, focus.secure) }
  }
  return chain == nil ? nil : (false, kept) // no hit test: the tap may be on a field taking focus
}

private let tapDepth = 12 // a field's runs and groups; never this many levels under it
private let tapMinSide: CGFloat = 4 // a focused element thinner than this is an editor's hidden input

private func axElement(_ value: CFTypeRef?) -> AXUIElement? {
  guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
  return unsafeBitCast(value, to: AXUIElement.self)
}

private func axString(_ e: AXUIElement, _ name: String) -> String? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, name as CFString, &value) == .success else { return nil }
  return value as? String
}

private func axField(_ e: AXUIElement) -> (text: Bool, secure: Bool)? {
  AXUIElementSetMessagingTimeout(e, 0.2)
  let role = axString(e, kAXRoleAttribute), subrole = axString(e, kAXSubroleAttribute)
  if role == nil && subrole == nil { return nil }
  let secure = subrole == kAXSecureTextFieldSubrole
  return (secure || role == kAXTextFieldRole || role == kAXTextAreaRole || role == kAXComboBoxRole, secure)
}

private func axParent(_ e: AXUIElement) -> AXUIElement? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, kAXParentAttribute as CFString, &value) == .success else { return nil }
  return axElement(value)
}

private func axChain(from hit: AXUIElement, focused: AXUIElement?) -> [TapElement] {
  var chain: [TapElement] = []
  var next: AXUIElement? = hit
  while let e = next, chain.count < tapDepth {
    let isFocus = focused.map { CFEqual(e, $0) } ?? false
    let field = axField(e)
    chain.append(TapElement(isFocus: isFocus, text: field?.text == true, secure: field?.secure == true))
    if isFocus || field?.text == true { break }
    next = axParent(e)
  }
  return chain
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
    next = axParent(e)
  }
  return nil
}
