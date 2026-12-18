// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import SwiftUI

struct FoldPanes: Equatable {
    let picture: CGRect
    let controls: CGRect

    static func split(in size: CGSize, division: CGRect?, active: Bool) -> Self? {
        guard active, let band = division, !band.isNull, !band.isInfinite else { return nil }
        guard band.maxX > 0, band.minX < size.width, band.maxY > 0, band.minY < size.height else { return nil }
        if band.width > band.height {
            let end = max(0, band.minY)
            let start = min(size.height, band.maxY)
            let top = CGRect(x: 0, y: 0, width: size.width, height: end)
            let bottom = CGRect(x: 0, y: start, width: size.width, height: size.height - start)
            if top.height == 0 { return Self(picture: bottom, controls: bottom) }
            if bottom.height == 0 { return Self(picture: top, controls: top) }
            return Self(picture: top, controls: bottom)
        }
        let end = max(0, band.minX)
        let start = min(size.width, band.maxX)
        let left = CGRect(x: 0, y: 0, width: end, height: size.height)
        let right = CGRect(x: start, y: 0, width: size.width - start, height: size.height)
        if left.width == 0 { return Self(picture: right, controls: right) }
        if right.width == 0 { return Self(picture: left, controls: left) }
        return left.width >= right.width ? Self(picture: left, controls: right) : Self(picture: right, controls: left)
    }
}

// Pure layout helpers, shared by the app and the macOS fixture (no UIKit).
enum WindowShape {
    static func isWide(_ s: CGSize) -> Bool { s.width > s.height }
}

enum EdgeBleed {
    // The window rectangle grown past the safe area only on the edges in `bleed`, each by its own
    // inset. The origin keeps the -inset convention the viewer has always used.
    static func rect(in size: CGSize, safe: EdgeInsets, bleed: Edge.Set) -> CGRect {
        let left = bleed.contains(.leading) ? safe.leading : 0
        let right = bleed.contains(.trailing) ? safe.trailing : 0
        let top = bleed.contains(.top) ? safe.top : 0
        let bottom = bleed.contains(.bottom) ? safe.bottom : 0
        return CGRect(x: -left, y: -top, width: size.width + left + right, height: size.height + top + bottom)
    }
}

enum MediaFit {
    // True when aspect-fill crops at most `maxCrop` of the content's width or height.
    static func fills(content: CGSize, pane: CGSize, maxCrop: CGFloat = 0.10) -> Bool {
        guard content.width > 0, content.height > 0, pane.width > 0, pane.height > 0 else { return false }
        let scale = max(pane.width / content.width, pane.height / content.height)
        let drawn = CGSize(width: content.width * scale, height: content.height * scale)
        let cropW = (drawn.width - pane.width) / drawn.width
        let cropH = (drawn.height - pane.height) / drawn.height
        return cropW <= maxCrop && cropH <= maxCrop
    }
}

enum GuideFrame {
    // The guide's device drawing: its width times the window's long-to-short ratio, clamped to the
    // range today's sizes use. A window with no size keeps the tall default.
    static func height(width: CGFloat, window: CGSize) -> CGFloat {
        let short = min(window.width, window.height), long = max(window.width, window.height)
        guard short > 0 else { return width * 1.62 }
        return width * min(max(long / short, 1.2), 1.62)
    }
}

enum FoldInset {
    // The inset that keeps a single-column page out of an active division. The fold's extent is the
    // region's frame (the margins are only the gutter inside it), so the page is pushed off one side
    // of the frame: the wider side for a vertical fold, the taller one for a horizontal fold. The
    // frame is fixed (not mirrored), while EdgeInsets follows the layout direction.
    static func insets(in size: CGSize, avoiding frame: CGRect, direction: LayoutDirection = .leftToRight) -> EdgeInsets {
        guard size.width > 0, size.height > 0, !frame.isNull, !frame.isInfinite else { return EdgeInsets() }
        var edge = EdgeInsets()
        if frame.width <= frame.height {
            // A vertical fold: keep the wider side.
            if size.width - frame.maxX >= frame.minX { edge.leading = max(0, frame.maxX) }
            else { edge.trailing = max(0, size.width - frame.minX) }
        } else {
            // A horizontal fold: keep the taller side.
            if size.height - frame.maxY >= frame.minY { edge.top = max(0, frame.maxY) }
            else { edge.bottom = max(0, size.height - frame.minY) }
        }
        return direction == .rightToLeft
            ? EdgeInsets(top: edge.top, leading: edge.trailing, bottom: edge.bottom, trailing: edge.leading)
            : edge
    }
}

extension View {
    // A stable placement modifier. Moving a pane changes the proposal to the existing view.
    func foldFrame(_ rect: CGRect) -> some View {
        frame(width: rect.width, height: rect.height)
            .clipped()
            .position(x: rect.midX, y: rect.midY)
    }

    // The picture and the open Dock's dismissal target intentionally accept hits across their pane.
    func foldHitPane(_ rect: CGRect) -> some View {
        frame(width: rect.width, height: rect.height)
            .contentShape(.interaction, Rectangle())
            .clipped()
            .position(x: rect.midX, y: rect.midY)
    }

    func foldControls(_ rect: CGRect, alignment: Alignment) -> some View {
        FoldControlBounds { self }
            // Shape only the controls before the outer frame fills the pane.
            .contentShape(.interaction, Rectangle())
            .clipped()
            .frame(width: rect.width, height: rect.height, alignment: alignment)
            .position(x: rect.midX, y: rect.midY)
    }
}

// Allow the controls to hug their contents, including when one pane is shorter or narrower than them.
private struct FoldControlBounds: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let size = subviews[0].sizeThatFits(proposal)
        return CGSize(width: min(size.width, proposal.width ?? size.width),
                      height: min(size.height, proposal.height ?? size.height))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews[0].place(at: CGPoint(x: bounds.midX, y: bounds.midY), anchor: .center,
                          proposal: ProposedViewSize(bounds.size))
    }
}

#if os(iOS)
enum DuoHinge: Equatable {
    case unknown, closed, partial, flat

    func panes(in geometry: GeometryProxy) -> FoldPanes? {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *), self != .closed {
            // The active region decides layout even if the angle report arrives a frame later.
            let division = geometry.reservedRegions(kind: .division, options: .includeInactive, layoutDirectionBehavior: .fixed)
                .first(where: \.isActive)
            return FoldPanes.split(in: geometry.size, division: division?.frame, active: division != nil)
        }
        #endif
        return nil
    }
}

private struct DuoHingeKey: EnvironmentKey {
    static let defaultValue: DuoHinge = .unknown
}

extension EnvironmentValues {
    var duoHinge: DuoHinge {
        get { self[DuoHingeKey.self] }
        set { self[DuoHingeKey.self] = newValue }
    }
}

struct ReadDuoHinge: ViewModifier {
    @State private var hinge: DuoHinge = .unknown

    func body(content: Content) -> some View {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) {
            content.environment(\.duoHinge, hinge).onHingeChange { _, update in
                guard let status = update.hinge?.status else { hinge = .unknown; return }
                if status == .closed { hinge = .closed }
                else if status == .fullyOpen { hinge = .flat }
                else { hinge = .partial }
            }
        } else { content }
        #else
        content
        #endif
    }
}

// Inset a single-column page by the active division's own reserved frame, so no row sits under
// the fold. The region's margins are only its inner gutter; the frame is the fold's extent.
struct ReservedRegionClear: ViewModifier {
    @Environment(\.layoutDirection) private var direction
    @State private var insets = EdgeInsets()

    @ViewBuilder
    func body(content: Content) -> some View {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) {
            content
                .safeAreaPadding(insets)
                // The later modifier is the outer one, so this measures the view before its
                // padding: the region read never depends on the inset it drives.
                .onGeometryChange(for: EdgeInsets.self) { [direction] geometry in
                    guard let region = geometry.reservedRegions(kind: .division, layoutDirectionBehavior: .fixed)
                        .first(where: \.isActive) else { return EdgeInsets() }
                    guard !region.frame.isNull, !region.frame.isInfinite else { return region.margins }
                    return FoldInset.insets(in: geometry.size, avoiding: region.frame, direction: direction)
                } action: { insets = $0 }
        } else {
            content
        }
        #else
        content
        #endif
    }
}

// Keep existing navigation and sheet hierarchy mounted. Only its available rectangle changes.
struct FoldClearPane: ViewModifier {
    @Environment(\.duoHinge) private var hinge
    var actions = false

    @ViewBuilder
    func body(content: Content) -> some View {
        if #available(iOS 27.1, *) {
            GeometryReader { geometry in
                let panes = hinge.panes(in: geometry)
                let rect = (actions ? panes?.controls : panes?.picture) ?? CGRect(origin: .zero, size: geometry.size)
                content.foldFrame(rect)
            }
        } else {
            content
        }
    }
}
#endif
