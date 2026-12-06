// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import ApplicationServices
import Foundation

// Only control metadata crosses the bridge: roles, subroles, frames and element identity. Never request
// AXValue or selected text.
//
// Without a tap point: is a text field focused (`editable`, `secure`), as before (Android, and an iPhone that
// does not ask to hear a miss). With one (an iPhone's tap that asked, mac/input.js): `text` also says whether
// the tap landed in a text field, so a click on blank space or a button while the app keeps its last field
// focused is a miss. `text` is left out whenever Accessibility could not tell (a failed read, a missing role
// or parent, or AXUnknown that is not a confirmed secure field); the phone then keeps its keyboard and its
// secure state. A field whose subrole could not be read counts as secure. The frame fallback is only a
// container or label of the focused field's own window. A field confirmed secure before keeps that
// classification when its subrole later reads absent on the same element (ordinary fields also have
// no subrole, so only a prior confirmation counts). A read that started earlier does not retire a
// confirmation a later read has already recorded, and it does not restore one a later read retired.
// That retirement stays until every older read of the same element has been applied, so one deep
// walk cannot drop it and let the older read put the field back.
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
  defer { if let field { SecureFieldMemory.endRead(field.ref, generation: field.generation) } }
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
  let control: Bool // a button, link, menu, splitter and the like
  var container = false // a group, label or other non-interactive wrapper
  var toolbar = false // a toolbar: walked through for its buttons, never a field fallback on its own
  var window = false
  var root = false // the application, the only element that may end a walk
}

/// What lies under a tap: the hit element and its ancestors, nearest first, up to the focused element or the
/// first text field. nil (in tapField) when the hit test or any read on the way failed, or it ran too deep.
enum TapPath: Equatable {
  case field(focused: Bool, secure: Bool?) // a text field: the focused one, or one taking focus
  case inFocus // inside the focused element, which is not a text field
  case control // a control (not inside a field), even over the focused field's frame
  case plain // a container or label of the focused field's own window
  case outside // a finished walk in some other window
}

/// Whether a tap landed in a text field (mac-helper/test/text-focus.swift, text-focus-walk.swift). `focus`:
/// the focused element, nil when it could not be read. `area`: the focused field's frame (for one too small
/// to tap, such as a code editor's hidden input, its nearest ancestor big enough), nil when unknown. nil when
/// it can't tell: a failure is never a miss, and it does not clear secure. `secure` on a miss is the focused
/// field's, as keys typed by hand still go there.
func tapField(focus: TapElement?, path: TapPath?, area: @autoclosure () -> CGRect?, at p: CGPoint)
  -> (text: Bool, secure: Bool)? {
  guard let focus, let path else { return nil }
  let focusSecure = focus.secure ?? true // an unreadable subrole: secure until known
  let kept = focus.text && focusSecure
  switch path {
  case .field(let focused, let secure):
    return (true, focused ? focusSecure : ((secure ?? true) || kept))
  case .inFocus, .control, .outside:
    return (false, kept)
  case .plain:
    guard focus.text else { return (false, false) }
    // Some apps hit-test only to a container, and an editor may type through a hidden input: the field's
    // frame (or its editor's) decides, and only for a container of that same window. Unreadable, it can't tell.
    guard let area = area() else { return nil }
    return area.contains(p) ? (true, focusSecure) : (false, kept)
  }
}

/// The numbered release a tap check is for (mac/input.js `probe`): only a release the injector really posted
/// is answered, so a click it dropped (Mission Control's overview, a window grab, a stale display or grant)
/// never counts as a miss. Every release also snapshots a secure focus while the evidence is fresh, so a
/// later transient subrole failure on the same element keeps it secure.
struct TapRelease {
  private(set) var posted: Int?

  mutating func injected(_ ev: [String: Any], posted ok: Bool) {
    if ev["t"] as? String == "in.mu" { snapshotSecureFocus() }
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
  kAXMenuItemRole, kAXMenuBarItemRole, kAXMenuRole, kAXSplitterRole, kAXSliderRole, kAXIncrementorRole,
  kAXDisclosureTriangleRole, kAXColorWellRole, kAXScrollBarRole, kAXValueIndicatorRole,
]
// The frame stands in only for these. A menu, a splitter and anything else interactive is a control
// above, so a separate floating window's group is not a field just because it covers the editor. A
// toolbar is walked through so its buttons still dismiss, but on its own it is never a field hit: a
// bare toolbar (or its caption) sends nothing, as before.
private let tapContainerRoles: Set<String> = [
  kAXGroupRole, kAXStaticTextRole, kAXScrollAreaRole, kAXSplitGroupRole, kAXLayoutAreaRole, "AXWebArea",
  kAXWindowRole, kAXApplicationRole,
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

/// Elements confirmed as secure text fields: a readable text role whose subrole read succeeded with
/// AXSecureTextFieldSubrole. A later read of the same element whose subrole is absent (noValue,
/// attributeUnsupported, or a success with no value) keeps that classification instead of turning
/// ordinary: ordinary fields also have no subrole, so only a prior confirmation counts. A later
/// successful read of a real non-secure subrole retires the record instead. Compared with
/// CFEqual, which names the same element across reads. Seeded both by a tap's answer-time check and by
/// its release, so a transient failure at answer time still finds it. Bounded and newest-wins, so a
/// reconfirmed field survives the next arrival.
///
/// The answer runs on the helper work queue and the release snapshot runs during input on the main
/// queue. A read can block after its subrole is in hand and finish later. Each read takes a generation
/// before that read returns. An earlier result does not retire a record a later read confirmed, and it
/// does not confirm a record a later read retired. The newest observation wins when it is applied.
/// A retirement is kept past the usual 32 while an older read of that same element is still open.
/// Once those reads have been applied, the extra record can be dropped. Confirmed passwords stay at 32.
private enum SecureFieldMemory {
  private struct Record {
    let element: AXUIElement
    let generation: UInt64
  }

  private static var confirmed: [Record] = []
  /// Newest observation that retired an element. Not one of the 32 password slots: a retirement must
  /// not evict a confirmed field, and a stale secure read must not put a retired record back.
  private static var retired: [Record] = []
  /// Attribute reads that have a generation and have not applied it yet.
  private static var open: [Record] = []
  private static var clock: UInt64 = 0
  private static let limit = 32
  private static let lock = NSLock()

  /// Order of this attribute read. Taken before the read returns, so a snapshot that runs while an
  /// older answer is still blocked inside that read gets a later generation.
  static func beginRead(_ e: AXUIElement) -> UInt64 {
    lock.lock(); defer { lock.unlock() }
    clock += 1
    open.append(Record(element: e, generation: clock))
    return clock
  }

  /// The read's confirm or forget has run, or the read made neither change. An older read no longer
  /// needs its element's retirement kept ahead of unrelated ones.
  static func endRead(_ e: AXUIElement, generation: UInt64) {
    lock.lock(); defer { lock.unlock() }
    open.removeAll { $0.generation == generation && CFEqual($0.element, e) }
    while retired.count > limit, dropOldestUnpinnedRetirement() {}
  }

  static func confirm(_ e: AXUIElement, generation: UInt64) {
    lock.lock(); defer { lock.unlock() }
    if let i = index(of: e, in: retired), retired[i].generation > generation { return }
    if let i = index(of: e, in: confirmed), confirmed[i].generation > generation { return }
    // A reconfirmation is fresh evidence: move the element to the newest slot instead of leaving
    // its old position, or the bounded memory would evict a field just confirmed secure.
    retired.removeAll(where: { CFEqual($0.element, e) })
    if let i = index(of: e, in: confirmed) { confirmed.remove(at: i) }
    else if confirmed.count >= limit { confirmed.removeFirst() }
    confirmed.append(Record(element: e, generation: generation))
  }

  static func forget(_ e: AXUIElement, generation: UInt64) {
    lock.lock(); defer { lock.unlock() }
    // A later confirmation is already the newest observation. Dropping the stale reply does not
    // restore a record this call would remove, so the older result must not remove it.
    if let i = index(of: e, in: confirmed), confirmed[i].generation > generation { return }
    if let i = index(of: e, in: retired), retired[i].generation > generation { return }
    confirmed.removeAll(where: { CFEqual($0.element, e) })
    if let i = index(of: e, in: retired) { retired.remove(at: i) }
    else if retired.count >= limit { _ = dropOldestUnpinnedRetirement() }
    retired.append(Record(element: e, generation: generation))
  }

  static func isConfirmed(_ e: AXUIElement) -> Bool {
    lock.lock(); defer { lock.unlock() }
    return confirmed.contains(where: { CFEqual($0.element, e) })
  }

  private static func index(of element: AXUIElement, in records: [Record]) -> Int? {
    records.firstIndex(where: { CFEqual($0.element, element) })
  }

  /// True when a read of `e` that started before `generation` has not been applied yet.
  private static func olderReadOpen(_ e: AXUIElement, than generation: UInt64) -> Bool {
    open.contains { $0.generation < generation && CFEqual($0.element, e) }
  }

  /// Drops the oldest retirement that no open older read of that element still needs. A retirement
  /// with an older read still open stays, and the caller may then pass 32 until that read is applied.
  private static func dropOldestUnpinnedRetirement() -> Bool {
    guard let i = retired.firstIndex(where: { !olderReadOpen($0.element, than: $0.generation) }) else { return false }
    retired.remove(at: i)
    return true
  }
}

/// The focused element's secure classification, if it reads as a secure field right now. Only a
/// successful subrole read records anything: a secure value confirms, a real non-secure value retires.
/// The generation is this attribute read, so a confirmation made here still stands when an older
/// answer applies its search-field result afterwards.
private func snapshotSecureFocus() {
  guard AXIsProcessTrusted() else { return }
  let system = AXUIElementCreateSystemWide()
  AXUIElementSetMessagingTimeout(system, 0.2)
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &value) == .success,
        let focused = axElement(value) else { return }
  _ = AXField(focused).element
}

private struct AXField {
  let ref: AXUIElement
  let role: AXRead<String>
  let subrole: AXRead<String>
  /// Taken before the attribute reads return. The answer and the release snapshot share this classification
  /// and can overlap: the read that started later is the one that updates the record.
  let generation: UInt64

  init(_ e: AXUIElement) {
    ref = e
    generation = SecureFieldMemory.beginRead(e)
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

  /// For a tap: nil when the role is missing or unreadable, or the element is AXUnknown and its subrole does
  /// not confirm a secure field. A readable text role whose subrole failed stays a field and counts as secure.
  /// A readable text role whose subrole is absent stays ordinary, unless the same element was confirmed
  /// secure before: then it stays a field and counts as secure.
  var element: TapElement? {
    defer { SecureFieldMemory.endRead(ref, generation: generation) }
    guard case .value(let raw) = role, let role = raw, !role.isEmpty else { return nil }
    var secure: Bool?
    var subroleRead = false
    if case .value(let s) = subrole {
      subroleRead = true
      if let s, s == kAXSecureTextFieldSubrole {
        secure = true
        SecureFieldMemory.confirm(ref, generation: generation)
      } else if s == nil, tapTextRoles.contains(role), SecureFieldMemory.isConfirmed(ref) {
        secure = nil // secure until known, as for a failed read
      } else {
        // A successful read of a real non-secure subrole (a search field on the same element)
        // retires the old password record when this read is the newest observation. An earlier
        // search result does not retire a confirmation a later read already recorded. An absent
        // subrole (noValue, attributeUnsupported, success with no value) keeps the record.
        if s != nil { SecureFieldMemory.forget(ref, generation: generation) }
        secure = false
      }
    }
    if role == kAXUnknownRole && !(subroleRead && secure == true) { return nil }
    return TapElement(text: secure == true || tapTextRoles.contains(role), secure: secure,
                      control: tapControlRoles.contains(role), container: tapContainerRoles.contains(role),
                      toolbar: role == kAXToolbarRole,
                      window: role == kAXWindowRole, root: role == kAXApplicationRole)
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
  let focusWindow = focused.flatMap(axWindow)
  var control = false
  var throughToolbar = false // the walk crossed a toolbar without meeting a control or a field
  var window: AXUIElement?
  var next: AXUIElement? = hit
  for _ in 0..<tapDepth {
    guard let e = next else { return nil }
    let isFocus = focused.map { CFEqual(e, $0) } ?? false
    guard let element = AXField(e).element else { return nil }
    if element.window { window = e }
    if element.text { return .field(focused: isFocus, secure: element.secure) }
    if isFocus { return .inFocus }
    if element.control { control = true }
    else if element.toolbar { throughToolbar = true }
    else if !element.container { return nil }
    switch axParent(e) {
    case .failed: return nil
    case .value(nil):
      // A label or group with no parent is an incomplete walk, not the top. Only the application ends it.
      guard element.root else { return nil }
      return axWalkEnd(control: control, throughToolbar: throughToolbar, window: window, focusWindow: focusWindow, focused: focused)
    case .value(let parent):
      next = parent
    }
  }
  return nil
}

/// The window that owns `start`, or nil when the walk cannot name one. A failed or missing ancestor is not
/// guessed: the frame fallback must not treat another window as this editor.
private func axWindow(_ start: AXUIElement) -> AXUIElement? {
  var next: AXUIElement? = start
  for _ in 0..<tapDepth {
    guard let e = next, let element = AXField(e).element else { return nil }
    if element.window { return e }
    guard case .value(let parent) = axParent(e), let parent else { return nil }
    next = parent
  }
  return nil
}

private func axWalkEnd(control: Bool, throughToolbar: Bool, window: AXUIElement?, focusWindow: AXUIElement?, focused: AXUIElement?) -> TapPath? {
  if control { return .control }
  if throughToolbar { return nil } // a bare toolbar or its caption sends nothing, as before
  guard focused != nil else { return .plain }
  guard let focusWindow, let window else { return nil }
  return CFEqual(window, focusWindow) ? .plain : .outside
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
