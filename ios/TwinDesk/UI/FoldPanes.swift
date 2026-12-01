// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import SwiftUI

struct FoldPanes: Equatable {
    let picture: CGRect
    let controls: CGRect

    static func split(in size: CGSize, division: CGRect?, active: Bool) -> Self? {
        guard active, let band = division, !band.isNull, !band.isInfinite else { return nil }
        if band.width > band.height {
            guard band.maxX > 0, band.minX < size.width, band.minY > 0, band.maxY < size.height else { return nil }
            return Self(picture: CGRect(x: 0, y: 0, width: size.width, height: band.minY),
                        controls: CGRect(x: 0, y: band.maxY, width: size.width, height: size.height - band.maxY))
        }
        guard band.maxY > 0, band.minY < size.height, band.minX > 0, band.maxX < size.width else { return nil }
        let left = CGRect(x: 0, y: 0, width: band.minX, height: size.height)
        let right = CGRect(x: band.maxX, y: 0, width: size.width - band.maxX, height: size.height)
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

// Keep existing navigation and sheet hierarchy mounted. Only its available rectangle changes.
struct FoldClearPane: ViewModifier {
    @Environment(\.duoHinge) private var hinge
    var actions = false

    @ViewBuilder
    func body(content: Content) -> some View {
        if hinge == .unknown {
            content
        } else {
            GeometryReader { geometry in
                let panes = hinge.panes(in: geometry)
                let rect = (actions ? panes?.controls : panes?.picture) ?? CGRect(origin: .zero, size: geometry.size)
                content.foldFrame(rect)
            }
        }
    }
}
#endif
