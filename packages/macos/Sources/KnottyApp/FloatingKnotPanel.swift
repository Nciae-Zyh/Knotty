import AppKit
import Combine
import KnottyCore
import SwiftTerm
import SwiftUI

// MARK: - Non-Activating Transparent Floating Panel

@MainActor
final class FloatingKnotPanel: NSPanel {
    var canBecomeKeyHandler: () -> Bool = { false }
    var shouldActivateForWindowPoint: ((NSPoint) -> Bool)?
    var onEscapePressed: (() -> Bool)?

    init(contentRect: NSRect) {
        super.init(
            contentRect: contentRect,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        hidesOnDeactivate = false
        isMovable = false
        isFloatingPanel = true
        becomesKeyOnlyIfNeeded = true
        acceptsMouseMovedEvents = true
        isReleasedWhenClosed = false
        isExcludedFromWindowsMenu = true
    }

    override var canBecomeKey: Bool {
        canBecomeKeyHandler()
    }

    override var canBecomeMain: Bool {
        false
    }

    @discardableResult
    override func makeFirstResponder(_ responder: NSResponder?) -> Bool {
        let previous = firstResponder
        let accepted = super.makeFirstResponder(responder)
        if accepted {
            let current = firstResponder
            if previous !== current {
                if let prevTerm = Self.findKnottyTerminalView(previous as? NSView) {
                    prevTerm.syncFocusState(isFocused: current === prevTerm)
                }
                if let nextTerm = Self.findKnottyTerminalView(current as? NSView) {
                    nextTerm.syncFocusState(isFocused: current === nextTerm)
                }
            }
        }
        return accepted
    }

    override func resignKey() {
        super.resignKey()
        if isTerminalFirstResponder() {
            makeFirstResponder(nil)
        }
    }

    /// Intercepts `.scrollWheel` events targeting an embedded `KnottyTerminalView` before AppKit
    /// delivers them to SwiftTerm (whose `scrollWheel` is non-open). Returns `true` when forwarded
    /// straight to the enclosing `NSScrollView`, or `false` to let `super.sendEvent` scroll the terminal.
    @discardableResult
    func interceptTerminalScrollWheelIfNeeded(_ event: NSEvent, hitView: NSView?) -> Bool {
        guard let terminalView = Self.findKnottyTerminalView(hitView) else {
            return false
        }
        if !terminalView.shouldCaptureScrollWheel(event) {
            terminalView.forwardScrollWheelToEnclosingContainer(event)
            return true
        }
        return false
    }

    override func cancelOperation(_ sender: Any?) {
        if isTerminalFirstResponder() {
            return
        }
        if onEscapePressed?() == true {
            return
        }
        super.cancelOperation(sender)
    }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .scrollWheel, let contentView {
            let superPt = contentView.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow
            if interceptTerminalScrollWheelIfNeeded(event, hitView: contentView.hitTest(superPt)) {
                return
            }
        }

        if event.type == .keyDown, event.keyCode == 53 {
            if !isTerminalFirstResponder(), !isEditingWithMarkedText(), onEscapePressed?() == true {
                return
            }
        }

        if event.type == .leftMouseDown, let contentView {
            let superPt = contentView.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow
            let hitView = contentView.hitTest(superPt)
            if shouldActivateForWindowPoint?(event.locationInWindow) == true {
                if Self.isTerminalView(hitView) || Self.isTextInputView(hitView) {
                    activateAndMakeKeyIfPossible()
                } else if isTerminalFirstResponder() {
                    makeFirstResponder(nil)
                }
            } else if isTerminalFirstResponder() && !Self.isTerminalView(hitView) {
                makeFirstResponder(nil)
            }
        }

        super.sendEvent(event)

        if event.type == .leftMouseUp,
           shouldActivateForWindowPoint?(event.locationInWindow) == true,
           canBecomeKey,
           !isKeyWindow
        {
            makeKey()
        }
    }

    private func activateAndMakeKeyIfPossible() {
        if !NSApp.isActive {
            NSApp.activate(ignoringOtherApps: true)
        }
        if !isKeyWindow && canBecomeKey {
            makeKeyAndOrderFront(nil)
        }
    }

    func isTerminalFirstResponder() -> Bool {
        if firstResponder is TerminalView || firstResponder is LocalProcessTerminalView {
            return true
        }
        if let view = firstResponder as? NSView {
            return Self.isTerminalView(view)
        }
        return false
    }

    func isEditingWithMarkedText() -> Bool {
        if let textView = firstResponder as? NSTextView {
            return textView.hasMarkedText()
        }
        return false
    }

    static func findKnottyTerminalView(_ view: NSView?) -> KnottyTerminalView? {
        var current = view
        while let v = current {
            if let knottyTerm = v as? KnottyTerminalView {
                return knottyTerm
            }
            current = v.superview
        }
        return nil
    }

    static func isTerminalView(_ view: NSView?) -> Bool {
        var current = view
        while let v = current {
            if v is TerminalView || v is LocalProcessTerminalView {
                return true
            }
            current = v.superview
        }
        return false
    }

    static func isTextInputView(_ view: NSView?) -> Bool {
        var current = view
        while let v = current {
            if v is NSTextField || v is NSTextView {
                return true
            }
            current = v.superview
        }
        return false
    }
}

// MARK: - Pixel-Accurate Native Click-Through NSHostingView

@MainActor
final class PassThroughHostingView<Content: View>: NSHostingView<Content> {
    var hitTestRectsProvider: () -> [CGRect] = { [] }
    var cordHitRectProvider: () -> CGRect = { .zero }
    var onOptionScrollCord: ((CGFloat) -> Void)?

    /// Always accept first-mouse clicks even when Knotty is not the active app or key window,
    /// so clicking the braided cord or hover-bubble actions works on the VERY FIRST CLICK without
    /// ever stealing focus from the user's IDE.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        true
    }

    func swiftUIPoint(fromWindowPoint windowPoint: NSPoint) -> CGPoint {
        let localPt = convert(windowPoint, from: nil)
        return isFlipped ? localPt : CGPoint(x: localPt.x, y: bounds.height - localPt.y)
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        let localPt = convert(point, from: superview)
        let swiftUIPoint = isFlipped ? localPt : CGPoint(x: localPt.x, y: bounds.height - localPt.y)
        let interactiveRects = hitTestRectsProvider()
        guard interactiveRects.contains(where: { $0.contains(swiftUIPoint) }) else {
            return nil
        }
        return super.hitTest(point)
    }

    override func scrollWheel(with event: NSEvent) {
        if event.modifierFlags.contains(.option) {
            let swiftUIPt = swiftUIPoint(fromWindowPoint: event.locationInWindow)
            let cordRect = cordHitRectProvider().insetBy(dx: -18, dy: -18)
            if cordRect.contains(swiftUIPt) {
                let delta = event.scrollingDeltaY
                if abs(delta) > 0.05 {
                    onOptionScrollCord?(delta)
                }
                return
            }
        }
        super.scrollWheel(with: event)
    }
}

// MARK: - Surface 1: Standalone Floating Braided Cord Controller

@MainActor
final class FloatingPanelController: NSObject {
    let store: KnottyStore
    let uiState: KnottyUIState
    let panel: FloatingKnotPanel

    private var hostingView: PassThroughHostingView<RootStageView>!
    private var cancellables: Set<AnyCancellable> = []

    // Pin drag state
    private var dragStartMouse: CGPoint = .zero
    private var dragStartOrigin: CGPoint = .zero
    private var dragLastX: CGFloat = 0

    // Option+Scroll accumulation for smooth ±5% steps on Magic Trackpad & mouse wheels
    private var scrollAccumulator: CGFloat = 0
    private var lastAppliedDockEdge: DockEdge
    private var pendingDynamicResizeScheduled: Bool = false

    init(store: KnottyStore, uiState: KnottyUIState) {
        self.store = store
        self.uiState = uiState
        self.lastAppliedDockEdge = store.settings.dockEdge

        let initialRect = NSRect(
            x: 900,
            y: 220,
            width: KnottyMetrics.collapsedWindowWidth,
            height: 440
        )
        self.panel = FloatingKnotPanel(contentRect: initialRect)
        super.init()

        // Surface 1 NEVER steals keyboard focus from the user's IDE when hovering or clicking knots!
        self.panel.canBecomeKeyHandler = { false }
        self.panel.shouldActivateForWindowPoint = { _ in false }

        let rootView = RootStageView(
            store: store,
            uiState: uiState,
            onPinDragBegan: { [weak self] in self?.handlePinDragBegan() },
            onPinDragChanged: { [weak self] pt in self?.handlePinDragChanged(screenPoint: pt) },
            onPinDragEnded: { [weak self] in self?.handlePinDragEnded() }
        )

        let host = PassThroughHostingView(rootView: rootView)
        host.sizingOptions = []
        host.wantsLayer = true
        host.layer?.backgroundColor = NSColor.clear.cgColor
        host.hitTestRectsProvider = { [weak self] in
            self?.activeInteractiveRects() ?? []
        }
        host.cordHitRectProvider = { [weak self] in
            self?.currentCordHitStripRect() ?? .zero
        }
        host.onOptionScrollCord = { [weak self] deltaY in
            self?.handleOptionScroll(deltaY: deltaY)
        }
        self.hostingView = host
        self.panel.contentView = host

        observeStateChanges()
        positionPanelForCurrentSettings(animated: false)
    }

    func show() {
        positionPanelForCurrentSettings(animated: false)
        panel.orderFrontRegardless()
    }

    func close() {
        cancellables.removeAll()
        panel.orderOut(nil)
        panel.close()
    }

    func snapToEdge(_ edge: DockEdge, animated: Bool = true) {
        store.setDockEdge(edge, immediate: true)
        positionPanelForCurrentSettings(animated: animated)
    }

    // MARK: - Pixel-Accurate Interactive Click-Through Regions

    private func currentCordHitStripRect() -> CGRect {
        let isLeft = (store.settings.dockEdge == .left)
        let centerX = cordCenterXInPanel(panelWidth: panel.frame.width, isLeftDock: isLeft)
        let halfWidth: CGFloat = 22
        let topY: CGFloat = max(0, KnottyMetrics.outerPaddingTop - 4)
        let cordBottomY = uiState.cordFrame != .zero
            ? max(uiState.cordFrame.maxY + 8, 260)
            : 320
        return CGRect(
            x: centerX - halfWidth,
            y: topY,
            width: halfWidth * 2,
            height: max(240, cordBottomY - topY)
        )
    }

    private func activeInteractiveRects() -> [CGRect] {
        var rects: [CGRect] = [currentCordHitStripRect()]

        if uiState.hoveredTaskId != nil && uiState.hoverBubbleFrame != .zero {
            rects.append(uiState.hoverBubbleFrame.insetBy(dx: -8, dy: -8))
        }

        if uiState.isHoveringCord && uiState.opacityHudPercent == nil && uiState.cordQuickAddFrame != .zero {
            rects.append(uiState.cordQuickAddFrame.insetBy(dx: -6, dy: -6))
        }

        return rects
    }

    // MARK: - Option + Scroll Cord Opacity

    private func handleOptionScroll(deltaY: CGFloat) {
        scrollAccumulator += deltaY
        let threshold: CGFloat = 1.6
        guard abs(scrollAccumulator) >= threshold else { return }
        let stepDirection: Double = scrollAccumulator > 0 ? 1.0 : -1.0
        scrollAccumulator = 0

        let next = stepOpacity(store.settings.cordOpacity, deltaSteps: stepDirection, stepSize: 0.05)
        store.setCordOpacity(next, immediate: false)
        uiState.flashOpacityHud(Int((next * 100).rounded()))
    }

    // MARK: - Top Pin Dragging & Magnetic Screen-Edge Snapping

    private func handlePinDragBegan() {
        dragStartMouse = NSEvent.mouseLocation
        dragStartOrigin = panel.frame.origin
        dragLastX = dragStartMouse.x
    }

    private func handlePinDragChanged(screenPoint: CGPoint) {
        let dx = screenPoint.x - dragStartMouse.x
        let dy = screenPoint.y - dragStartMouse.y
        let velX = screenPoint.x - dragLastX
        dragLastX = screenPoint.x

        var nextOrigin = CGPoint(x: dragStartOrigin.x + dx, y: dragStartOrigin.y + dy)
        if let screen = screenContaining(point: screenPoint) ?? panel.screen ?? NSScreen.main {
            let visible = screen.visibleFrame
            let minY = visible.minY - panel.frame.height + 160
            let maxY = visible.maxY - panel.frame.height + KnottyMetrics.outerPaddingTop
            nextOrigin.y = max(minY, min(maxY, nextOrigin.y))
        }

        panel.setFrameOrigin(nextOrigin)

        if abs(velX) > 2.5 {
            let sway = max(-5.5, min(5.5, Double(-velX * 0.35)))
            uiState.swayAngle = sway
        }
    }

    private func handlePinDragEnded() {
        let screen = screenContaining(point: NSEvent.mouseLocation) ?? panel.screen ?? NSScreen.main
        guard let screen else {
            uiState.triggerSway(0)
            return
        }

        let visible = screen.visibleFrame
        let isLeftCurrent = (store.settings.dockEdge == .left)
        let cordScreenX = panel.frame.minX + cordCenterXInPanel(
            panelWidth: panel.frame.width,
            isLeftDock: isLeftCurrent
        )

        // Snap magnetically to whichever horizontal screen edge is closer to the cord pin
        let distToLeft = abs(cordScreenX - visible.minX)
        let distToRight = abs(visible.maxX - cordScreenX)
        let nextEdge: DockEdge = (distToLeft < distToRight) ? .left : .right

        let topOffsetFromMenuBar = max(4.0, min(max(4.0, visible.height - 240.0), visible.maxY - panel.frame.maxY))
        uiState.isDraggingPin = true
        store.setDockEdge(nextEdge, immediate: true)
        store.setCordPosition(x: nil, y: Double(topOffsetFromMenuBar.rounded()), immediate: true)
        uiState.isDraggingPin = false

        uiState.triggerSway(nextEdge == .left ? 4.2 : -4.2)
        positionPanel(
            dockEdge: nextEdge,
            cordY: Double(topOffsetFromMenuBar.rounded()),
            animated: true,
            targetScreen: screen
        )
    }

    // MARK: - Geometry & Screen Positioning

    private func scheduleDynamicHeightSync() {
        guard !pendingDynamicResizeScheduled else { return }
        pendingDynamicResizeScheduled = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.pendingDynamicResizeScheduled = false
            guard !self.uiState.isDraggingPin else { return }
            self.positionPanelForCurrentSettings(animated: false)
        }
    }

    private func observeStateChanges() {
        uiState.$cordFrame
            .map { Int($0.height.rounded()) }
            .removeDuplicates()
            .dropFirst()
            .sink { [weak self] _ in
                self?.scheduleDynamicHeightSync()
            }
            .store(in: &cancellables)

        store.$snapshot
            .map { (edge: $0.settings.dockEdge, cordY: $0.settings.cordY) }
            .removeDuplicates { $0.edge == $1.edge && abs($0.cordY - $1.cordY) < 0.5 }
            .dropFirst()
            .sink { [weak self] next in
                guard let self, !self.uiState.isDraggingPin else { return }
                let edgeChanged = (next.edge != self.lastAppliedDockEdge)
                self.positionPanel(
                    dockEdge: next.edge,
                    cordY: next.cordY,
                    animated: edgeChanged
                )
            }
            .store(in: &cancellables)

        // Resize cord dynamically whenever knots are added, completed, reprioritized, or removed
        store.$snapshot
            .map { snap in
                snap.tasks.map { "\($0.id):\($0.status.rawValue):\($0.priority.rawValue)" }
            }
            .removeDuplicates()
            .dropFirst()
            .sink { [weak self] _ in
                self?.scheduleDynamicHeightSync()
            }
            .store(in: &cancellables)

        NotificationCenter.default.publisher(for: NSApplication.didChangeScreenParametersNotification)
            .sink { [weak self] _ in
                self?.positionPanelForCurrentSettings(animated: false)
            }
            .store(in: &cancellables)
    }

    private func cordCenterXInPanel(panelWidth: CGFloat, isLeftDock: Bool) -> CGFloat {
        if isLeftDock {
            return KnottyMetrics.outerPaddingH + KnottyMetrics.cordX(isLeftDock: true)
        } else {
            let cordOriginX = panelWidth - KnottyMetrics.outerPaddingH - KnottyMetrics.cordColumnWidth
            return cordOriginX + KnottyMetrics.cordX(isLeftDock: false)
        }
    }

    private func screenContaining(point: CGPoint) -> NSScreen? {
        NSScreen.screens.first(where: { $0.frame.contains(point) })
    }

    private func computePreferredCordPanelHeight(screenVisibleHeight: CGFloat) -> CGFloat {
        let maxScreenHeight = max(360, screenVisibleHeight - 20)
        let naturalCordHeight = computedCollapsedCordHeight(for: store.sortedTasks)
        let desiredHeight = max(
            KnottyMetrics.minCollapsedPanelHeight,
            naturalCordHeight + KnottyMetrics.outerPaddingTop + KnottyMetrics.outerPaddingBottom + 36
        )
        return min(maxScreenHeight, desiredHeight)
    }

    func positionPanelForCurrentSettings(animated: Bool, targetScreen: NSScreen? = nil) {
        positionPanel(
            dockEdge: store.settings.dockEdge,
            cordY: store.settings.cordY,
            animated: animated,
            targetScreen: targetScreen
        )
    }

    func positionPanel(
        dockEdge: DockEdge,
        cordY: Double,
        animated: Bool,
        targetScreen: NSScreen? = nil
    ) {
        guard let screen = targetScreen ?? panel.screen ?? NSScreen.main else { return }
        lastAppliedDockEdge = dockEdge

        let maxUsableScreenHeight = max(420, screen.visibleFrame.height - 20)
        if abs(uiState.availableScreenHeight - maxUsableScreenHeight) > 1.0 {
            uiState.availableScreenHeight = maxUsableScreenHeight
        }

        let targetWidth = KnottyMetrics.collapsedWindowWidth
        let preferredHeight = computePreferredCordPanelHeight(screenVisibleHeight: screen.visibleFrame.height)

        let targetFrame = computeFloatingPanelFrame(
            visibleFrame: screen.visibleFrame,
            isExpanded: false,
            dockEdge: dockEdge,
            cordY: cordY,
            targetWidth: targetWidth,
            preferredHeight: preferredHeight,
            outerPaddingH: KnottyMetrics.outerPaddingH
        )

        let current = panel.frame
        if !animated,
           abs(current.origin.x - targetFrame.origin.x) < 0.5,
           abs(current.origin.y - targetFrame.origin.y) < 0.5,
           abs(current.width - targetFrame.width) < 0.5,
           abs(current.height - targetFrame.height) < 0.5
        {
            return
        }

        if animated {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.28
                ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
                panel.animator().setFrame(targetFrame, display: true)
            }
        } else {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0
                panel.animator().setFrame(targetFrame, display: true)
            }
            panel.setFrame(targetFrame, display: true)
        }
    }
}
