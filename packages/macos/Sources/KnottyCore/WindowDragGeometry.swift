import CoreGraphics
import Foundation

/// Pure hit-test geometry helper deciding whether a `leftMouseDown` in top-left content coordinates
/// (matching SwiftUI's root coordinate space) should initiate a native AppKit window drag via
/// `NSWindow.performDrag(with:)`.
///
/// - Covers the entire custom header region (title text, metadata strip, and header padding),
///   bypassing `NSHostingView`'s mouse interception that otherwise restricts dragging to the tiny
///   28pt transparent titlebar strip.
/// - Preserves native macOS resize borders along outer edges (`resizeEdgeInset`, default `5pt`)
///   for resizable panels; pass `0` for non-resizable panels such as `CreateTaskPanel`.
/// - Never steals clicks from interactive header controls (`excludedControlRects`), applying a
///   small safety cushion (`controlExclusionPadding`, default `2pt`) around each control rect.
public func shouldInitiateHeaderWindowDrag(
    pointInTopLeft: CGPoint,
    headerRect: CGRect,
    excludedControlRects: [CGRect],
    windowSize: CGSize,
    resizeEdgeInset: CGFloat = 5,
    controlExclusionPadding: CGFloat = 2
) -> Bool {
    guard !headerRect.isEmpty,
          headerRect.width > 0,
          headerRect.height > 0,
          windowSize.width > 0,
          windowSize.height > 0
    else {
        return false
    }

    guard headerRect.contains(pointInTopLeft) else {
        return false
    }

    let inset = max(0, resizeEdgeInset)
    if inset > 0 {
        if pointInTopLeft.y < inset
            || pointInTopLeft.x < inset
            || pointInTopLeft.x > (windowSize.width - inset)
            || pointInTopLeft.y > (windowSize.height - inset)
        {
            return false
        }
    }

    let pad = max(0, controlExclusionPadding)
    for rect in excludedControlRects {
        guard !rect.isEmpty, rect.width > 0, rect.height > 0 else { continue }
        let expanded = pad > 0 ? rect.insetBy(dx: -pad, dy: -pad) : rect
        if expanded.contains(pointInTopLeft) {
            return false
        }
    }

    return true
}

/// Computes the next window index when cycling across visible app windows (`⌘\`` forward,
/// `⌘⇧\`` reverse). Returns `nil` when there are no cyclable windows.
public func computeNextWindowCycleIndex(
    currentIndex: Int?,
    count: Int,
    reverse: Bool = false
) -> Int? {
    guard count > 0 else { return nil }
    guard count > 1 else { return 0 }
    guard let current = currentIndex, current >= 0, current < count else {
        return reverse ? (count - 1) : 0
    }
    if reverse {
        return (current - 1 + count) % count
    } else {
        return (current + 1) % count
    }
}
