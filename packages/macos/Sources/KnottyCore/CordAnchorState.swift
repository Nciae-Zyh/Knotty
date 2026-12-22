import Combine
import CoreGraphics
import Foundation

/// Dedicated high-frequency scroll/eyelet geometry state observed ONLY by `KnotCordView`.
/// Isolating per-scroll-frame eyelet Y-anchors and task-list viewport bounds outside `KnottyUIState`
/// ensures scrolling NEVER triggers `objectWillChange` on `RootStageView`, `ExpandedPanelView`,
/// `QuickCreateBarView`, `TaskRowView`, or `EmbeddedTmuxTerminalView`.
@MainActor
public final class CordAnchorState: ObservableObject {
    public static let defaultQuantizationThreshold: CGFloat = 1.5

    @Published public private(set) var rowEyeletAnchors: [String: CGFloat] = [:]
    @Published public private(set) var scrollViewportMinY: CGFloat = 0
    @Published public private(set) var scrollViewportMaxY: CGFloat = 0

    public let quantizationThreshold: CGFloat

    public init(quantizationThreshold: CGFloat = CordAnchorState.defaultQuantizationThreshold) {
        self.quantizationThreshold = max(0.25, quantizationThreshold)
    }

    public var hasValidScrollViewport: Bool {
        scrollViewportMaxY > scrollViewportMinY + 1.0
    }

    /// Updates `rowEyeletAnchors` only when keys change or any row's Y coordinate shifts by at least
    /// `quantizationThreshold` points (default `1.5pt`), preventing sub-pixel scroll jitter from
    /// forcing redundant `KnotCordView` Canvas redraws.
    @discardableResult
    public func updateRowEyeletAnchors(_ rawAnchors: [String: CGFloat]) -> Bool {
        let finiteAnchors = rawAnchors.filter { $0.value.isFinite }
        guard shouldApplyAnchors(finiteAnchors) else {
            return false
        }
        rowEyeletAnchors = finiteAnchors
        return true
    }

    /// Updates the measured task-list `ScrollView` vertical bounds in CordColumn-local coordinates,
    /// quantized by `quantizationThreshold`.
    @discardableResult
    public func updateScrollViewport(minY: CGFloat, maxY: CGFloat) -> Bool {
        guard minY.isFinite, maxY.isFinite else { return false }
        let normalizedMin = min(minY, maxY)
        let normalizedMax = max(minY, maxY)
        if abs(normalizedMin - scrollViewportMinY) < quantizationThreshold,
           abs(normalizedMax - scrollViewportMaxY) < quantizationThreshold
        {
            return false
        }
        scrollViewportMinY = normalizedMin
        scrollViewportMaxY = normalizedMax
        return true
    }

    /// Resets cached anchors and viewport bounds (e.g. when collapsing the panel).
    public func reset() {
        if !rowEyeletAnchors.isEmpty {
            rowEyeletAnchors = [:]
        }
        if scrollViewportMinY != 0 {
            scrollViewportMinY = 0
        }
        if scrollViewportMaxY != 0 {
            scrollViewportMaxY = 0
        }
    }

    private func shouldApplyAnchors(_ next: [String: CGFloat]) -> Bool {
        if next.count != rowEyeletAnchors.count {
            return true
        }
        for (key, nextVal) in next {
            guard let oldVal = rowEyeletAnchors[key] else {
                return true
            }
            if abs(nextVal - oldVal) >= quantizationThreshold {
                return true
            }
        }
        return false
    }
}
