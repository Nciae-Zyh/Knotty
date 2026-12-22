import AppKit
import KnottyCore
import SwiftUI

// MARK: - First-Mouse NSHostingView (Immediate Clicks on Unfocused Windows)

/// Custom `NSHostingView` subclass that:
/// 1. Clears automatic titlebar `safeAreaRegions` (`[]`) on `.titled + .fullSizeContentView`
///    windows so custom top-right `×` Close / `📌` Pin buttons at `y = 14..42` are NEVER shifted
///    or blocked by a phantom `28pt`/`32pt` titlebar hit-test dead zone.
/// 2. Accepts first-mouse clicks so buttons like top-right `×` Close and `📌` Pin respond
///    immediately on the very first click even when the window is unfocused.
/// 3. Reclaims hit-testing inside the top titlebar strip whenever stock `NSHostingView.hitTest(_:)`
///    returns `nil` for transparent titlebar regions, preventing clicks from leaking to `NSThemeFrame`.
@MainActor
final class FirstMouseHostingView<Content: View>: NSHostingView<Content> {
    required init(rootView: Content) {
        super.init(rootView: rootView)
        safeAreaRegions = []
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        true
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        if let hit = super.hitTest(point) {
            return hit
        }
        let localPoint = superview != nil ? convert(point, from: superview) : point
        return bounds.contains(localPoint) ? self : nil
    }
}

// MARK: - Shared Full-Header Native Window Drag Coordinate Tracking

enum KnottyWindowDrag {
    static let coordinateSpaceName = "knottyWindowRoot"
}

struct HeaderDragRectPreferenceKey: PreferenceKey {
    static let defaultValue: CGRect = .zero

    static func reduce(value: inout CGRect, nextValue: () -> CGRect) {
        let next = nextValue()
        if !next.isEmpty {
            value = next
        }
    }
}

struct HeaderExcludedRectsPreferenceKey: PreferenceKey {
    static let defaultValue: [CGRect] = []

    static func reduce(value: inout [CGRect], nextValue: () -> [CGRect]) {
        let next = nextValue()
        if !next.isEmpty {
            value.append(contentsOf: next)
        }
    }
}

extension View {
    /// Marks a custom header container as the full-width draggable region for its owning `NSWindow`.
    func windowDraggableHeader() -> some View {
        background(
            GeometryReader { proxy in
                Color.clear.preference(
                    key: HeaderDragRectPreferenceKey.self,
                    value: proxy.frame(in: .named(KnottyWindowDrag.coordinateSpaceName))
                )
            }
        )
    }

    /// Excludes an interactive control inside a draggable header so clicks hit the control
    /// normally without initiating a window drag.
    func nonDraggableHeaderControl() -> some View {
        background(
            GeometryReader { proxy in
                Color.clear.preference(
                    key: HeaderExcludedRectsPreferenceKey.self,
                    value: [proxy.frame(in: .named(KnottyWindowDrag.coordinateSpaceName))]
                )
            }
        )
    }

    /// Establishes the full-window top-left coordinate space (`knottyWindowRoot`) and forwards
    /// live header & excluded-control rects straight to the owning `NSWindow`.
    func windowDragGeometryReceiver(
        onHeaderRectChanged: @escaping @MainActor (CGRect) -> Void,
        onExcludedRectsChanged: @escaping @MainActor ([CGRect]) -> Void
    ) -> some View {
        coordinateSpace(name: KnottyWindowDrag.coordinateSpaceName)
            .onPreferenceChange(HeaderDragRectPreferenceKey.self) { rect in
                onHeaderRectChanged(rect)
            }
            .onPreferenceChange(HeaderExcludedRectsPreferenceKey.self) { rects in
                onExcludedRectsChanged(rects)
            }
    }
}

// MARK: - Shared AppKit `performDrag(with:)` Dispatcher

@MainActor
enum WindowHeaderDragHandler {
    /// Hides AppKit's invisible `28pt`-tall `NSTitlebarContainerView` sibling that `NSThemeFrame`
    /// places ABOVE `contentView` on `.titled + .fullSizeContentView` windows, preventing it from
    /// physically swallowing clicks on the upper half (`y = 0..28`) of custom header buttons (`×`, `📌`).
    /// Keeps `.titled` rounded corners, shadow, resize borders, Window menu, Dock list, and `⌘M` intact.
    static func hideInvisibleTitlebarContainer(on window: NSWindow) {
        let themeFrame = window.contentView?.superview
        if let titlebarView = window.standardWindowButton(.closeButton)?.superview {
            if let titlebarContainer = titlebarView.superview,
               titlebarContainer !== themeFrame,
               titlebarContainer !== window.contentView
            {
                titlebarContainer.isHidden = true
            } else if titlebarView !== themeFrame, titlebarView !== window.contentView {
                titlebarView.isHidden = true
            }
        }
    }

    /// Converts `event.locationInWindow` into top-left `contentView.bounds` coordinates
    /// (matching SwiftUI's `knottyWindowRoot` coordinate space regardless of `contentView.isFlipped`).
    static func topLeftContentPoint(for event: NSEvent, in contentView: NSView) -> CGPoint {
        let localPt = contentView.convert(event.locationInWindow, from: nil)
        return contentView.isFlipped
            ? localPt
            : CGPoint(x: localPt.x, y: contentView.bounds.height - localPt.y)
    }

    /// Intercepts single-click `leftMouseDown` events inside the measured header region
    /// (excluding interactive controls and outer resize borders) and starts native macOS
    /// `NSWindow.performDrag(with:)` before `NSHostingView` can swallow the mouse down.
    /// Returns `true` when the event was handled and `sendEvent(_:)` should return immediately.
    @discardableResult
    static func handleLeftMouseDownIfNeeded(
        panel: NSWindow,
        event: NSEvent,
        headerRect: CGRect,
        excludedControlRects: [CGRect],
        resizeEdgeInset: CGFloat = 5,
        isAllowed: Bool = true,
        resignTerminalIfNeeded: () -> Void = {},
        onDragWillBegin: () -> Void = {},
        onPerformWindowDrag: ((NSEvent) -> Void)? = nil
    ) -> Bool {
        guard event.type == .leftMouseDown,
              event.clickCount == 1,
              isAllowed,
              panel.attachedSheet == nil,
              let contentView = panel.contentView
        else {
            return false
        }

        // Ignore modified clicks (Command/Control/Option/Shift) while permitting Caps Lock
        let blockingMods = event.modifierFlags.intersection([.command, .control, .option, .shift])
        guard blockingMods.isEmpty else {
            return false
        }

        let topLeftPt = topLeftContentPoint(for: event, in: contentView)
        guard shouldInitiateHeaderWindowDrag(
            pointInTopLeft: topLeftPt,
            headerRect: headerRect,
            excludedControlRects: excludedControlRects,
            windowSize: contentView.bounds.size,
            resizeEdgeInset: resizeEdgeInset
        ) else {
            return false
        }

        resignTerminalIfNeeded()
        onDragWillBegin()
        if panel.isVisible {
            panel.makeKeyAndOrderFront(nil)
        }
        if let hook = onPerformWindowDrag {
            hook(event)
        } else {
            panel.performDrag(with: event)
        }
        return true
    }
}
