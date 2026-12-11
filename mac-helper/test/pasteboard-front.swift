// TwinDesk — GPL-3.0, see LICENSE.
// The front app kept for a pasteboard generation: read on the first tick, not replaced by a later
// app switch, and paired with the tick before so a switch can be told from a copy. Run from
// mac-helper/:
//   swiftc -o /tmp/pasteboard-front Sources/macshare-helper/PasteboardFront.swift test/pasteboard-front.swift && /tmp/pasteboard-front
@main
struct PasteboardFrontTest {
  static func main() {
    var front = PasteboardFront()
    front.observe(5, front: "com.excluded", previousTick: "com.excluded")
    precondition(front.id(for: 5) == "com.excluded", "the first tick records the front app")
    precondition(front.idBefore(for: 5) == "com.excluded", "… and the tick before it")
    front.observe(5, front: "com.allowed", previousTick: "com.allowed")
    precondition(front.id(for: 5) == "com.excluded", "a later app switch does not replace it")
    precondition(front.idBefore(for: 5) == "com.excluded", "… nor the tick before it")
    precondition(front.id(for: 6) == "", "another count has no id")
    precondition(front.idBefore(for: 6) == "", "another count has no previous tick")

    front.emitted(5)
    precondition(front.id(for: 5) == "", "an emitted count is gone")
    precondition(front.idBefore(for: 5) == "", "… with its previous tick")

    front.observe(6, front: "com.allowed", previousTick: "com.excluded")
    precondition(front.id(for: 6) == "com.allowed")
    precondition(front.idBefore(for: 6) == "com.excluded", "a switch between ticks is reported")
    front.observe(7, front: "com.excluded", previousTick: "com.allowed")
    precondition(front.id(for: 7) == "com.excluded", "a new count is recorded on its own first tick")
    precondition(front.idBefore(for: 7) == "com.allowed")
    precondition(front.id(for: 6) == "", "the older count is not kept")
    print("pasteboard front: ok")
  }
}
