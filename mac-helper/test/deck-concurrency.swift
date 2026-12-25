// TwinDesk — GPL-3.0, see LICENSE.
// Deck.swift's concurrency guarantees:
//   1. Deck.handle dispatches onto a dedicated serial queue (never concurrent DispatchQueue.global),
//      so micLevelBeforeMute and hid are never raced.
//   2. Deck.wins() snapshots NSWorkspace on the main thread when called off-main (while keeping
//      window/AX enumeration off-main), and does not deadlock when called directly on main.
//   3. Deck.bright() snapshots NSScreen on the main thread when called off-main (while keeping
//      display/DisplayServices reads off-main), and does not deadlock when called directly on main.
// Run from mac-helper/:
//   xcrun swiftc -framework ApplicationServices -framework IOKit -o /tmp/deck-concurrency \
//     Sources/macshare-helper/Deck.swift test/deck-concurrency.swift && /tmp/deck-concurrency
import Cocoa

// ---- Minimal stubs for Deck.swift's surrounding symbols ----

struct HelperError: Error { let message: String }

private let stateLock = NSLock()
private var inFlight = 0
private var maxConcurrent = 0
private var replyOrder: [Int] = []
private var replyPayloads: [Int: [String: Any]] = [:]
private var replyDelaySeconds: Double = 0
private var onReplyDone: (() -> Void)?

func reply(_ id: Any?, _ fields: [String: Any] = [:]) {
  recordDispatch(id: id, payload: fields)
}

func replyError(_ id: Any?, _ message: String) {
  recordDispatch(id: id, payload: ["error": message])
}

private func recordDispatch(id: Any?, payload: [String: Any]) {
  stateLock.lock()
  inFlight += 1
  if inFlight > maxConcurrent { maxConcurrent = inFlight }
  let delay = replyDelaySeconds
  stateLock.unlock()

  if delay > 0 { Thread.sleep(forTimeInterval: delay) }

  stateLock.lock()
  if let i = id as? Int {
    replyOrder.append(i)
    replyPayloads[i] = payload
  }
  inFlight -= 1
  let cb = onReplyDone
  stateLock.unlock()
  cb?()
}

private var appsWindowsEntered = DispatchSemaphore(value: 0)
private var appsWindowsOnMain: Bool?

enum Apps {
  static func windows(pids: Set<Int>) -> [[String: Any]] {
    stateLock.lock()
    appsWindowsOnMain = Thread.isMainThread
    stateLock.unlock()
    appsWindowsEntered.signal()
    return []
  }

  static func axWindow(pid: Int, frame: CGRect) -> AXUIElement? { nil }
}

// ---- Harness ----

var failures = 0
func expect(_ condition: Bool, _ what: String) {
  if !condition {
    failures += 1
    FileHandle.standardError.write(Data("deck-concurrency: \(what)\n".utf8))
  }
}

func resetReplies(delay: Double = 0, expected: Int) -> DispatchSemaphore {
  let done = DispatchSemaphore(value: 0)
  var remaining = expected
  stateLock.lock()
  inFlight = 0
  maxConcurrent = 0
  replyOrder = []
  replyPayloads = [:]
  replyDelaySeconds = delay
  onReplyDone = {
    stateLock.lock()
    remaining -= 1
    let finished = remaining == 0
    stateLock.unlock()
    if finished { done.signal() }
  }
  stateLock.unlock()
  return done
}

func pumpMainUntil(_ sem: DispatchSemaphore, timeout: TimeInterval) -> Bool {
  let deadline = Date().addingTimeInterval(timeout)
  while Date() < deadline {
    if sem.wait(timeout: .now()) == .success { return true }
    RunLoop.main.run(until: Date().addingTimeInterval(0.01))
  }
  return sem.wait(timeout: .now()) == .success
}

@main
struct DeckConcurrencyTest {
  static func main() {
    precondition(Thread.isMainThread, "test must start on the main thread")

    // 1. Deck.handle serializes commands in FIFO order (would fail with DispatchQueue.global).
    do {
      let count = 16
      let done = resetReplies(delay: 0.005, expected: count)
      for i in 0..<count {
        Deck.handle("unknown", [:], i)
      }
      expect(done.wait(timeout: .now() + 10) == .success, "all 16 Deck.handle calls finish")
      stateLock.lock()
      let mc = maxConcurrent
      let ord = replyOrder
      stateLock.unlock()
      expect(mc == 1, "Deck.handle must execute serially (maxConcurrent=\(mc))")
      expect(ord == Array(0..<count), "Deck.handle preserves FIFO order on its serial queue")
    }

    // 2. Concurrent callers hitting deckState (which touches static hid) execute serially without racing.
    do {
      let count = 8
      let done = resetReplies(delay: 0.005, expected: count)
      DispatchQueue.concurrentPerform(iterations: count) { i in
        Deck.handle("deckState", [:], 100 + i)
      }
      expect(done.wait(timeout: .now() + 10) == .success, "all 8 deckState calls finish")
      stateLock.lock()
      let mc = maxConcurrent
      let payloads = replyPayloads
      stateLock.unlock()
      expect(mc == 1, "deckState calls serialize on Deck's queue (maxConcurrent=\(mc))")
      for i in 0..<count {
        expect(payloads[100 + i]?["dark"] is Bool, "deckState \(i) returned a valid state dictionary")
      }
    }

    // 3. Deck.wins() called off-main waits for main thread to snapshot NSWorkspace, then runs Apps.windows off-main.
    do {
      appsWindowsEntered = DispatchSemaphore(value: 0)
      stateLock.lock()
      appsWindowsOnMain = nil
      stateLock.unlock()

      let done = DispatchSemaphore(value: 0)
      var result: [String: Any]?
      DispatchQueue.global(qos: .userInitiated).async {
        result = Deck.wins()
        done.signal()
      }

      // While main is NOT pumping its run loop, Deck.wins() must block on DispatchQueue.main.sync
      // before reaching Apps.windows (if NSWorkspace were read off-main, this wait would succeed).
      let enteredWhileMainBlocked = appsWindowsEntered.wait(timeout: .now() + 0.15) == .success
      expect(!enteredWhileMainBlocked, "Deck.wins() must snapshot NSWorkspace on the main thread before calling Apps.windows")

      let finished = pumpMainUntil(done, timeout: 5.0)
      expect(finished, "Deck.wins() completes once the main run loop runs")
      stateLock.lock()
      let onMain = appsWindowsOnMain
      stateLock.unlock()
      expect(onMain == false, "Apps.windows stays off the main thread after the NSWorkspace snapshot")
      expect(result?["windows"] != nil && result?["minimized"] != nil && result?["front"] != nil,
             "Deck.wins() returns windows, minimized, and front")
    }

    // 4. Deck.wins() called directly on the main thread does not deadlock.
    do {
      let result = Deck.wins()
      expect(result["windows"] != nil && result["minimized"] != nil && result["front"] != nil,
             "Deck.wins() on main thread returns without deadlocking")
    }

    // 5. Deck.handle("deckWins") runs end-to-end while main pumps its run loop.
    do {
      let done = resetReplies(delay: 0, expected: 1)
      Deck.handle("deckWins", [:], 99)
      let finished = pumpMainUntil(done, timeout: 5.0)
      expect(finished, "Deck.handle(deckWins) finishes when main run loop runs")
      stateLock.lock()
      let payload = replyPayloads[99]
      stateLock.unlock()
      expect(payload?["windows"] != nil && payload?["minimized"] != nil && payload?["front"] != nil,
             "Deck.handle(deckWins) replies with windows, minimized, and front")
    }

    // 6. Deck.bright() called off-main waits for main thread to snapshot NSScreen, then queries displays off-main.
    do {
      let displaysEntered = DispatchSemaphore(value: 0)
      var displaysOnMain: Bool?
      let done = DispatchSemaphore(value: 0)
      var result: [String: Any]?
      DispatchQueue.global(qos: .userInitiated).async {
        result = Deck.bright(readDisplays: {
          stateLock.lock()
          displaysOnMain = Thread.isMainThread
          stateLock.unlock()
          displaysEntered.signal()
          return []
        })
        done.signal()
      }

      // While main is NOT pumping its run loop, Deck.bright() must block on DispatchQueue.main.sync
      // before querying displays (if NSScreen were read off-main, this wait would succeed).
      let enteredWhileMainBlocked = displaysEntered.wait(timeout: .now() + 0.15) == .success
      expect(!enteredWhileMainBlocked, "Deck.bright() must snapshot NSScreen on the main thread before querying displays")

      let finished = pumpMainUntil(done, timeout: 5.0)
      expect(finished, "Deck.bright() completes once the main run loop runs")
      stateLock.lock()
      let onMain = displaysOnMain
      stateLock.unlock()
      expect(onMain == false, "display/DisplayServices lookup stays off the main thread after the NSScreen snapshot")
      expect(result?["displays"] is [[String: Any]], "Deck.bright() returns displays")
    }

    // 7. Deck.bright() called directly on the main thread does not deadlock.
    do {
      let result = Deck.bright()
      expect(result["displays"] is [[String: Any]],
             "Deck.bright() on main thread returns without deadlocking")
    }

    // 8. Deck.handle("deckBright") runs end-to-end while main pumps its run loop.
    do {
      let done = resetReplies(delay: 0, expected: 1)
      Deck.handle("deckBright", [:], 98)
      let finished = pumpMainUntil(done, timeout: 5.0)
      expect(finished, "Deck.handle(deckBright) finishes when main run loop runs")
      stateLock.lock()
      let payload = replyPayloads[98]
      stateLock.unlock()
      expect(payload?["displays"] is [[String: Any]],
             "Deck.handle(deckBright) replies with displays")
    }

    if failures > 0 { exit(1) }
    print("deck concurrency: ok")
  }
}
