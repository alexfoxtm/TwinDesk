// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// Injected keys carry the flags a Mac keyboard gives them, so Carbon hot keys such as Rectangle's
// ⌃⌥↑ match. Run: swiftc -o /tmp/key-flags Sources/macshare-helper/KeyCodes.swift test/key-flags.swift && /tmp/key-flags
import CoreGraphics
import Carbon.HIToolbox

// Two synthetic keyboards. No lookup should be needed for a layout-independent key.
private var keyboard: UInt8 = 1
private var reads = 0
func LMGetKbdType() -> UInt8 { reads += 1; return keyboard }
func KBGetLayoutType(_ t: Int16) -> UInt32 { t == 1 ? UInt32(kKeyboardANSI) : UInt32(kKeyboardISO) }

@main
struct KeyFlagsTest {
  static func main() {
    for code in ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] {
      precondition(KeyCodes.keyFlags(KeyCodes.toMac[code]!) == [.maskSecondaryFn, .maskNumericPad], code)
    }
    for code in ["Home", "End", "PageUp", "PageDown", "Delete", "F1", "F12", "F20"] {
      precondition(KeyCodes.keyFlags(KeyCodes.toMac[code]!) == [.maskSecondaryFn], code)
    }
    for code in ["Numpad0", "NumpadEnter", "NumpadAdd"] {
      precondition(KeyCodes.keyFlags(KeyCodes.toMac[code]!) == [.maskNumericPad], code)
    }
    for code in ["KeyA", "Digit1", "Space", "Enter", "Escape", "Tab"] {
      precondition(KeyCodes.keyFlags(KeyCodes.toMac[code]!).isEmpty, code)
    }
    let arrows = Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"])
    let fn = Set(["Insert", "Home", "End", "PageUp", "PageDown", "Delete"] + (1...20).map { "F\($0)" })
    for vk in UInt16.min...UInt16.max {
      let name = KeyCodes.fromMac[vk] ?? ""
      var flags: CGEventFlags = []
      if fn.contains(name) || arrows.contains(name) { flags.insert(.maskSecondaryFn) }
      if arrows.contains(name) || name == "NumLock" ||
          (name.hasPrefix("Numpad") && name != "NumpadComma") { flags.insert(.maskNumericPad) }
      precondition(KeyCodes.keyFlags(vk) == flags, "flags for \(vk)")
    }
    precondition(KeyCodes.vk("KeyA") == 0 && KeyCodes.code(0) == "KeyA" && reads == 0)
    precondition(KeyCodes.vk("Backquote") == 0x32 && KeyCodes.code(0x0A) == "IntlBackslash")
    keyboard = 2
    precondition(KeyCodes.vk("Backquote") == 0x0A && KeyCodes.code(0x0A) == "Backquote")
    precondition(KeyCodes.vk("IntlBackslash") == 0x32 && KeyCodes.code(0x32) == "IntlBackslash")
    precondition(KeyCodes.code(0x32, kbType: 1) == "Backquote" && reads == 6)
    print("key flags: ok")
  }
}
