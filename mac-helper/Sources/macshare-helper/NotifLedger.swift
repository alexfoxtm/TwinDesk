// TwinDesk — GPL-3.0, see LICENSE.
// The notification records this watch has already reported, so one that leaves the database
// can be told from one it has simply not read yet (that one is always newer than the last read).
// Bounded: the oldest id goes first. Plain Swift, no database, so it is tested on its own.
struct NotifLedger {
  private(set) var ids: [Int64] = []
  private var known: Set<Int64> = []
  let max: Int

  init(max: Int = 200) { self.max = max }

  mutating func track(_ id: Int64) {
    guard known.insert(id).inserted else { return }
    ids.append(id)
    while ids.count > max { known.remove(ids.removeFirst()) }
  }

  /// The tracked ids no longer present, each once; they leave the ledger.
  mutating func removed(alive: Set<Int64>) -> [Int64] {
    let gone = ids.filter { !alive.contains($0) }
    guard !gone.isEmpty else { return [] }
    ids = ids.filter { alive.contains($0) }
    known = Set(ids)
    return gone
  }

  mutating func clear() {
    ids.removeAll()
    known.removeAll()
  }
}
