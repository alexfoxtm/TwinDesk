// TwinDesk — GPL-3.0, see LICENSE.
// Run on macOS with the duo-layout command in docs/tests.md.
import SwiftUI

@main
struct DuoLayoutTest {
    static func main() {
        shape()
        bleed()
        fit()
        guide()
        foldInset()
        print("duo-layout: window shape, edge bleed, media fit, guide height and fold inset passed")
    }

    static func expect(_ condition: Bool, _ message: String) {
        guard condition else {
            FileHandle.standardError.write(Data("duo-layout: \(message)\n".utf8))
            exit(EXIT_FAILURE)
        }
    }

    static func near(_ a: CGFloat, _ b: CGFloat) -> Bool { abs(a - b) < 0.001 }

    static func shape() {
        expect(WindowShape.isWide(CGSize(width: 800, height: 600)), "a landscape window is wide")
        expect(!WindowShape.isWide(CGSize(width: 600, height: 800)), "a portrait window is not wide")
        expect(!WindowShape.isWide(CGSize(width: 500, height: 500)), "a square window is not wide")
        expect(!WindowShape.isWide(.zero), "no size is not wide")
    }

    static func bleed() {
        let size = CGSize(width: 400, height: 300)
        let safe = EdgeInsets(top: 10, leading: 20, bottom: 30, trailing: 40)
        let all = EdgeBleed.rect(in: size, safe: safe, bleed: .all)
        expect(all == CGRect(x: -20, y: -10, width: 460, height: 340), "every edge grows by its own inset")
        let none = EdgeBleed.rect(in: size, safe: safe, bleed: [])
        expect(none == CGRect(origin: .zero, size: size), "no bleed is the plain bounds")
        let leading = EdgeBleed.rect(in: size, safe: safe, bleed: .leading)
        expect(leading == CGRect(x: -20, y: 0, width: 420, height: 300), "leading alone")
        let trailing = EdgeBleed.rect(in: size, safe: safe, bleed: .trailing)
        expect(trailing == CGRect(x: 0, y: 0, width: 440, height: 300), "trailing alone")
        let top = EdgeBleed.rect(in: size, safe: safe, bleed: .top)
        expect(top == CGRect(x: 0, y: -10, width: 400, height: 310), "top alone")
        let bottom = EdgeBleed.rect(in: size, safe: safe, bleed: .bottom)
        expect(bottom == CGRect(x: 0, y: 0, width: 400, height: 330), "bottom alone")
        let vertical = EdgeBleed.rect(in: size, safe: safe, bleed: [.top, .bottom])
        expect(vertical == CGRect(x: 0, y: -10, width: 400, height: 340), "top and bottom keep the sides")
        let zero = EdgeInsets()
        expect(EdgeBleed.rect(in: size, safe: zero, bleed: .all) == CGRect(origin: .zero, size: size),
               "zero insets change nothing")
    }

    static func fit() {
        expect(!MediaFit.fills(content: .zero, pane: CGSize(width: 100, height: 100)), "no content, no fill")
        expect(!MediaFit.fills(content: CGSize(width: 100, height: 100), pane: .zero), "no pane, no fill")
        expect(MediaFit.fills(content: CGSize(width: 100, height: 100), pane: CGSize(width: 100, height: 100)),
               "the same shape fills")
        // A 20:9 Android screen in a near-square pane: it fits.
        expect(!MediaFit.fills(content: CGSize(width: 20, height: 9), pane: CGSize(width: 100, height: 90)),
               "a tall content in a near-square pane must fit")
        // A 16:10 screen in a 16:9 pane: it fills, cropping exactly the allowed 10%.
        expect(MediaFit.fills(content: CGSize(width: 16, height: 10), pane: CGSize(width: 16, height: 9)),
               "a 16:10 content in a 16:9 pane fills")
        // One more than allowed: a 3:2 screen in a 16:9 pane crops 25% of its height.
        expect(!MediaFit.fills(content: CGSize(width: 3, height: 2), pane: CGSize(width: 16, height: 9)),
               "more than the allowed crop fits")
        expect(MediaFit.fills(content: CGSize(width: 16, height: 9), pane: CGSize(width: 16, height: 9), maxCrop: 0),
               "an exact match fills with no crop allowed")
    }

    static func foldInset() {
        let window = CGSize(width: 844, height: 390)
        // A vertical fold nearer the left: the right side is wider.
        let leftBand = CGRect(x: 200, y: 0, width: 24, height: 390)
        let keepRight = FoldInset.insets(in: window, avoiding: leftBand)
        expect(keepRight == EdgeInsets(top: 0, leading: 224, bottom: 0, trailing: 0),
               "a vertical fold keeps the wider right side, inset by the frame's far edge")
        // The region's margins are only the gutter inside the frame: this inset must not clear it.
        let marginsOnly = EdgeInsets(top: 8, leading: 8, bottom: 8, trailing: 8)
        expect(keepRight != marginsOnly && keepRight.leading >= leftBand.maxX,
               "the inset comes from the frame, not the margins")
        // A vertical fold nearer the right: the left side is wider.
        let rightBand = CGRect(x: 620, y: 0, width: 24, height: 390)
        expect(FoldInset.insets(in: window, avoiding: rightBand) == EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 224),
               "a vertical fold keeps the wider left side")
        // Right to left: the region is fixed, while EdgeInsets follows the layout direction.
        expect(FoldInset.insets(in: window, avoiding: leftBand, direction: .rightToLeft) ==
               EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 224),
               "under right-to-left the inset is trailing")
        // A tabletop fold is horizontal: the taller side is kept.
        let tabletop = CGRect(x: 0, y: 180, width: 844, height: 24)
        expect(FoldInset.insets(in: window, avoiding: tabletop) == EdgeInsets(top: 204, leading: 0, bottom: 0, trailing: 0),
               "a tabletop fold keeps the taller bottom side")
        // No usable frame or window: nothing to clear.
        expect(FoldInset.insets(in: window, avoiding: .null) == EdgeInsets(), "a null frame clears nothing")
        expect(FoldInset.insets(in: .zero, avoiding: leftBand) == EdgeInsets(), "no window clears nothing")
    }

    static func guide() {
        expect(near(GuideFrame.height(width: 210, window: CGSize(width: 500, height: 500)), 252),
               "a square window clamps to 1.2")
        expect(near(GuideFrame.height(width: 210, window: CGSize(width: 1024, height: 768)), 280),
               "a 4:3 window is 1.333, 280")
        expect(near(GuideFrame.height(width: 210, window: CGSize(width: 2532, height: 1170)), 340.2),
               "a 19.5:9 window clamps to 1.62")
        expect(near(GuideFrame.height(width: 210, window: .zero), 340.2),
               "no window keeps the tall default")
        expect(near(GuideFrame.height(width: 210, window: CGSize(width: 600, height: 800)), 280),
               "the ratio does not depend on which side is long")
    }
}
