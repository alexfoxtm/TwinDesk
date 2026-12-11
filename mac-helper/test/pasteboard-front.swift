// TwinDesk — GPL-3.0, see LICENSE.
// The front app kept for a pasteboard generation: read on the first tick, not replaced by a later
// app switch. Run from mac-helper/:
//   swiftc -o /tmp/pasteboard-front Sources/macshare-helper/PasteboardFront.swift test/pasteboard-front.swift && /tmp/pasteboard-front
@main
struct PasteboardFrontTest {
  static func main() {
    var front = PasteboardFront()
    front.observe(5, front: "com.excluded")
    precondition(front.id(for: 5) == "com.excluded", "the first tick records the front app")
    front.observe(5, front: "com.allowed")
    precondition(front.id(for: 5) == "com.excluded", "a later app switch does not replace it")
    precondition(front.id(for: 6) == "", "another count has no id")

    front.emitted(5)
    precondition(front.id(for: 5) == "", "an emitted count is gone")

    front.observe(6, front: "com.allowed")
    precondition(front.id(for: 6) == "com.allowed")
    front.observe(7, front: "com.excluded")
    precondition(front.id(for: 7) == "com.excluded", "a new count is recorded on its own first tick")
    precondition(front.id(for: 6) == "", "the older count is not kept")
    print("pasteboard front: ok")
  }
}
