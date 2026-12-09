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

// Inset the whole stack so pushes stay in the same pane while the native tab bar keeps its window.
struct FoldNavigationPane: ViewModifier {
    @Environment(\.duoHinge) private var hinge
    @Environment(\.layoutDirection) private var direction
    @State private var insets: EdgeInsets?

    @ViewBuilder
    func body(content: Content) -> some View {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *), UIDevice.current.userInterfaceIdiom == .phone {
            content
                .padding(insets ?? EdgeInsets())
                .background {
                    if insets != nil { Backdrop().allowsHitTesting(false) }
                }
                // Measure outside the added padding so the fold stays in the measured region.
                .onGeometryChange(for: EdgeInsets?.self) { [hinge, direction] geometry in
                    guard let pane = hinge.panes(in: geometry)?.picture, !pane.isEmpty else { return nil }
                    let left = pane.minX
                    let right = geometry.size.width - pane.maxX
                    return EdgeInsets(top: pane.minY,
                                      leading: direction == .rightToLeft ? right : left,
                                      bottom: geometry.size.height - pane.maxY,
                                      trailing: direction == .rightToLeft ? left : right)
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
