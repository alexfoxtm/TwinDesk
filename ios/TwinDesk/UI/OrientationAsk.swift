// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The allowed-orientation mask, and the one turn of it in flight. A turn is asked of the window
// first and kept only if the window takes it: a refusal (Stage Manager, Split View) puts the mask
// from before the ask back, widened to allow where the window already is, and counts the refusal.
// So the app is never locked to an orientation the window did not take, and a page waiting on the
// turn can stop instead of holding for the full wait.
struct OrientationAsk<Mask: OptionSet> {
    // What the app allows now, and how many turns a window has refused.
    private(set) var mask: Mask
    private(set) var refusals = 0
    // What was allowed before the ask in flight.
    private var before: Mask

    init(mask: Mask) {
        self.mask = mask
        self.before = mask
    }

    // The ask starts: the app allows the target while the window turns.
    mutating func begin(_ want: Mask) -> Mask {
        before = mask
        mask = want
        return want
    }

    // The window answered. A taken turn keeps the mask and returns nil. A refusal restores the
    // mask from before the ask, widened to the orientation the window is in now, and returns it
    // so the caller can hand that back to the window.
    mutating func finish(refused: Bool, showing now: Mask? = nil) -> Mask? {
        guard refused else { return nil }
        refusals += 1
        mask = now.map { before.union($0) } ?? before
        return mask
    }

    // An Info.plist orientation name as its UIInterfaceOrientationMask raw bit. An unknown name
    // is ignored. Kept free of UIKit so the macOS fixture compiles it.
    static func maskBits(_ names: [String]) -> UInt {
        var bits: UInt = 0
        for name in names {
            switch name {
            case "UIInterfaceOrientationPortrait": bits |= 2
            case "UIInterfaceOrientationPortraitUpsideDown": bits |= 4
            case "UIInterfaceOrientationLandscapeLeft": bits |= 16
            case "UIInterfaceOrientationLandscapeRight": bits |= 8
            default: break
            }
        }
        return bits
    }
}
