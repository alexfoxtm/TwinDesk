// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The frontmost app kept for a pasteboard generation. PasteboardWatch sees a new change count one
// tick before it accepts the item (the count must be stable); the app in front can change between
// those ticks. So the id is read on the first tick that sees the count and kept until it is emitted,
// together with the app in front on the tick before: a different one means a switch, not a copy.
struct PasteboardFront {
  private var count = -1
  private var bundleId = ""
  private var before = ""

  // The first observation of a change count wins; a later tick for the same count changes nothing.
  mutating func observe(_ changeCount: Int, front: String, previousTick: String) {
    guard changeCount != count else { return }
    count = changeCount
    bundleId = front
    before = previousTick
  }

  // The id recorded for this count, or "" when another generation is recorded.
  func id(for changeCount: Int) -> String {
    changeCount == count ? bundleId : ""
  }

  // The app in front on the tick before this count's first tick ("" when another generation is
  // recorded, or when the watch just started).
  func idBefore(for changeCount: Int) -> String {
    changeCount == count ? before : ""
  }

  // The generation was emitted: the next observation starts fresh.
  mutating func emitted(_ changeCount: Int) {
    guard changeCount == count else { return }
    count = -1
    bundleId = ""
    before = ""
  }
}
