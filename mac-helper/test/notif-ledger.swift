// TwinDesk — GPL-3.0, see LICENSE.
// NotifLedger: a reported record that left the database is told from one not read yet, once,
// in order, and the ledger stays bounded.
@main
struct NotifLedgerTest {
  static func main() {
    var failures = 0
    func check(_ ok: Bool, _ what: String) {
      if !ok { failures += 1; print("FAIL \(what)") }
    }

    var l = NotifLedger()
    l.track(1); l.track(2); l.track(3); l.track(3)
    check(l.ids == [1, 2, 3], "each id once, in order")
    check(l.removed(alive: [1, 3]) == [2], "an absent record is removed")
    check(l.removed(alive: [1, 3]) == [], "and reported once")
    check(l.ids == [1, 3], "the removed one leaves")
    check(l.removed(alive: []) == [1, 3], "a cleared database removes all")
    check(l.ids == [], "and the ledger is empty")

    var b = NotifLedger(max: 2)
    b.track(1); b.track(2); b.track(3)
    check(b.ids == [2, 3], "bounded: the oldest id goes")
    check(b.removed(alive: [2]) == [3], "only what is still tracked can be removed")

    var c = NotifLedger()
    c.track(5)
    c.clear()
    check(c.ids == [] && c.removed(alive: []) == [], "clear drops it without a report")

    if failures > 0 { fatalError("\(failures) failed") }
    print("notif-ledger: ok")
  }
}
