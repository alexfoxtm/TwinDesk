// TwinDesk — GPL-3.0, see LICENSE.
// Run on macOS with the fold-panes command in docs/tests.md.
import AppKit
import SwiftUI

@main
@MainActor
struct FoldPanesTest {
    static func main() {
        let size = CGSize(width: 720, height: 840)
        let crease = CGRect(x: 0, y: 408, width: size.width, height: 24)
        guard let panes = FoldPanes.split(in: size, division: crease, active: true) else {
            fatalError("An active tabletop hinge must split the display")
        }
        precondition(panes.picture == CGRect(x: 0, y: 0, width: 720, height: 408), "The picture belongs above the hinge")
        precondition(panes.controls == CGRect(x: 0, y: 432, width: 720, height: 408), "The controls belong below the hinge")
        // Use positive area since CGRect.intersects can count a shared edge.
        precondition(panes.picture.intersection(crease).isEmpty && panes.controls.intersection(crease).isEmpty,
                     "The crease must stay outside both panes")
        precondition(FoldPanes.split(in: size, division: crease, active: false) == nil, "An inactive hinge must not split the display")
        print("fold-panes: tabletop placement and crease exclusion passed")

        _ = NSApplication.shared
        let cover = CGRect(x: 0, y: 0, width: 400, height: 600)
        let inner = CGRect(origin: .zero, size: size)
        checkHits(in: cover, picture: cover, controls: cover, pose: "closed")
        checkHits(in: inner, picture: inner, controls: inner, pose: "flat")
        checkHits(in: inner, picture: panes.picture, controls: panes.controls, crease: crease, pose: "tabletop")
        // The toolbar handle and Dock are wider than the remaining pane in this fixture.
        let bookCrease = CGRect(x: 645, y: 0, width: 24, height: inner.height)
        guard let book = FoldPanes.split(in: size, division: bookCrease, active: true) else {
            fatalError("An active book hinge must split the display")
        }
        checkHits(in: inner, picture: book.picture, controls: book.controls, crease: bookCrease, pose: "narrow book")
        print("fold-panes: picture, toolbar, Dock and crease hit tests passed")
    }

    private static func checkHits(in bounds: CGRect, picture: CGRect, controls: CGRect,
                                  crease: CGRect? = nil, pose: String) {
        for barOpen in [false, true] {
            let scene = ZStack {
                HitProbe(isPicture: false).foldFrame(bounds)
                HitProbe(isPicture: true).foldHitPane(picture)
                VStack(spacing: 0) {
                    target("Controls", width: 132)
                    if barOpen { target("Toolbar action", width: 180) }
                }
                .foldControls(controls, alignment: .top)
                target("Dock", width: 72)
                    .foldControls(controls, alignment: .bottom)
            }
            .frame(width: bounds.width, height: bounds.height)

            let host = NSHostingView(rootView: scene)
            let container = NSView(frame: bounds)
            let window = NSWindow(contentRect: bounds, styleMask: .borderless, backing: .buffered, defer: false)
            window.contentView = container
            host.frame = bounds
            container.addSubview(host)
            host.layoutSubtreeIfNeeded()
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))

            func hit(_ x: CGFloat, _ y: CGFloat) -> NSView? {
                // SwiftUI lays out from the top. AppKit hitTest takes the unflipped parent's coordinates.
                host.hitTest(CGPoint(x: x, y: bounds.height - y))
            }
            func expectControl(_ x: CGFloat, _ y: CGFloat, _ name: String) {
                expect(hit(x, y) === host, "\(pose): \(name) must receive hits")
            }

            expect(hit(picture.midX, picture.midY) is HitProbe.Picture,
                   "\(pose), bar open \(barOpen): the picture center must receive hits")
            expectControl(controls.midX, controls.minY + 22, "toolbar handle")
            if barOpen { expectControl(controls.midX, controls.minY + 66, "open toolbar") }
            expectControl(controls.midX, controls.maxY - 22, "Dock")
            if let crease {
                for point in [CGPoint(x: crease.midX, y: crease.midY),
                              CGPoint(x: crease.midX, y: crease.minY + min(22, crease.height / 2)),
                              CGPoint(x: crease.midX, y: crease.maxY - min(22, crease.height / 2))] {
                    expect(hit(point.x, point.y) is HitProbe.Background,
                           "\(pose): the crease must pass through both panes at \(point)")
                }
            } else {
                expect(hit(16, controls.minY + 22) is HitProbe.Picture,
                       "\(pose): the picture beside the toolbar handle must receive hits")
                expect(hit(16, controls.maxY - 22) is HitProbe.Picture,
                       "\(pose): the picture beside the Dock must receive hits")
            }
        }
    }

    private static func target(_ title: String, width: CGFloat) -> some View {
        Button {} label: {
            Text(title)
                .frame(width: width, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private static func expect(_ condition: Bool, _ message: String) {
        guard condition else {
            FileHandle.standardError.write(Data("fold-panes: \(message)\n".utf8))
            exit(EXIT_FAILURE)
        }
    }

    private struct HitProbe: NSViewRepresentable {
        final class Picture: NSView {}
        final class Background: NSView {}

        let isPicture: Bool

        func makeNSView(context: Context) -> NSView { isPicture ? Picture() : Background() }
        func updateNSView(_ view: NSView, context: Context) {}
    }
}
