// TwinDesk — GPL-3.0, see LICENSE.
// Run on macOS with the orientation-ask command in docs/tests.md.
struct Allowed: OptionSet, Equatable {
    let rawValue: Int
    static let portrait = Allowed(rawValue: 1)
    static let landscape = Allowed(rawValue: 2)
    static let all: Allowed = [.portrait, .landscape]
}

@main
struct OrientationAskTest {
    static func main() {
        var ask = OrientationAsk(mask: Allowed.all)
        precondition(ask.mask == .all && ask.refusals == 0, "It starts with what the app allows")

        // The window takes the turn: the mask stays where it was asked.
        precondition(ask.begin(.landscape) == .landscape)
        precondition(ask.mask == .landscape)
        precondition(ask.finish(refused: false) == nil)
        precondition(ask.mask == .landscape && ask.refusals == 0)

        // A window in Stage Manager or Split View refuses: nothing is committed, and a page
        // waiting on the turn is told.
        let refusals = ask.refusals
        _ = ask.begin(.portrait)
        precondition(ask.mask == .portrait)
        precondition(ask.finish(refused: true, showing: .landscape) == .landscape)
        precondition(ask.mask == .landscape, "A refused turn must not stay committed")
        precondition(ask.refusals == refusals + 1, "A refusal must end the page's wait")

        // The mask put back never leaves out where the window is: an ask from portrait that a
        // landscape window refuses allows both.
        var locked = OrientationAsk(mask: Allowed.portrait)
        _ = locked.begin(.landscape)
        precondition(locked.finish(refused: true, showing: .landscape) == .all)
        precondition(locked.mask == .all, "A refusal must never lock out the window's own orientation")

        print("orientation-ask: a refused turn rolls the mask back and ends the wait")
    }
}
