// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keep the pointer here while the front app covers a display (#373). A zoomed window leaves
// the menu bar, so it doesn't count. The hotkey still switches.
import AppKit

enum FullscreenGuard {
  private static let lock = NSLock()
  private static var enabled = false
  private static var pending = false
  private static var revision: UInt64 = 0
  private static var last: (at: TimeInterval, displays: UInt64, value: Bool)?

  // Create and activate the source at configuration time. The tap only signals it.
  private static let requests: DispatchSourceUserDataAdd = {
    let queue = DispatchQueue(label: "twindesk.fullscreen", qos: .userInitiated)
    let source = DispatchSource.makeUserDataAddSource(queue: queue)
    source.setEventHandler {
      let version: UInt64? = lock.withLock {
        guard enabled else { pending = false; return nil }
        return revision
      }
      guard let version else { return }
      let displays = Screens.generation
      let value = autoreleasepool { compute() }
      let now = ProcessInfo.processInfo.systemUptime
      lock.withLock {
        pending = false
        guard version == revision else { refresh(); return }
        last = (now, displays, value)
      }
    }
    source.activate()
    return source
  }()

  private static let observe: Void = {
    _ = requests
    let center = NSWorkspace.shared.notificationCenter
    for name in [NSWorkspace.didActivateApplicationNotification, NSWorkspace.activeSpaceDidChangeNotification] {
      _ = center.addObserver(forName: name, object: nil, queue: nil) { _ in
        lock.withLock {
          guard enabled else { return }
          revision &+= 1
          last = nil
          refresh()
        }
      }
    }
  }()

  static func setEnabled(_ on: Bool) {
    if on { _ = observe }
    lock.withLock {
      enabled = on
      revision &+= 1
      last = nil
    }
  }

  // Edge motion also catches borderless games and videos that never change Space or app.
  // Start a little early during a sustained push. Never let an unknown or stale answer cross.
  static func active() -> Bool {
    let now = ProcessInfo.processInfo.systemUptime
    let displays = Screens.generation
    return lock.withLock {
      guard let last, last.displays == displays, now - last.at < 0.3 else {
        refresh()
        return true
      }
      if now - last.at >= 0.25 { refresh() }
      return last.value
    }
  }

  // Called with the lock held. Coalesce motion and discard results superseded during IPC.
  private static func refresh() {
    guard enabled, !pending else { return }
    pending = true
    requests.add(data: 1)
  }

  private static func compute() -> Bool {
    guard let app = NSWorkspace.shared.frontmostApplication, app.bundleIdentifier != "com.apple.finder" else { return false }
    let pid = app.processIdentifier
    // Validate the whole list before a match, without bridging every window value to Swift.
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [NSDictionary],
          list.allSatisfy({ $0.keyEnumerator().allSatisfy { $0 is NSString } }) else { return false }
    let screens = Screens.activeDisplays().prefix(16)
    for w in list {
      guard (w[kCGWindowOwnerPID as String] as? Int32) == pid, (w[kCGWindowLayer as String] as? Int) == 0,
            let dict = w[kCGWindowBounds as String] as? NSDictionary,
            let r = CGRect(dictionaryRepresentation: dict as CFDictionary) else { continue }
      if screens.contains(where: { r.minX <= $0.minX && r.minY <= $0.minY && r.maxX >= $0.maxX && r.maxY >= $0.maxY }) { return true }
    }
    return false
  }
}
