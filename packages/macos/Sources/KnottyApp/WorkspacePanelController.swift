import AppKit
import Combine
import KnottyCore
import SwiftTerm
import SwiftUI

// MARK: - Surface 3: Sleek Compact Movable & Resizable Frosted-Glass Task Hub NSWindow

@MainActor
final class WorkspacePanel: NSWindow {
    var onEscapePressed: (() -> Bool)?
    var onNewTaskShortcut: (() -> Void)?
    var onCloseRequested: (() -> Void)?
    var headerDragRect: CGRect = .zero
    var excludedHeaderControlRects: [CGRect] = []
    var onPerformWindowDrag: ((NSEvent) -> Void)?
    private(set) var isWindowDragInProgress: Bool = false

    init(contentRect: NSRect) {
        super.init(
            contentRect: contentRect,
            styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        title = "Knotty Task Hub"
        titlebarAppearsTransparent = true
        titleVisibility = .hidden
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        // All window dragging is owned strictly by WindowHeaderDragHandler
        isMovableByWindowBackground = false
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        isExcludedFromWindowsMenu = false
        acceptsMouseMovedEvents = true
        minSize = KnottyMetrics.workspaceMinSize

        // Hide native traffic-light buttons AND invisible NSTitlebarContainerView so y=0..28 never eats ×/📌/+ clicks
        standardWindowButton(.closeButton)?.isHidden = true
        standardWindowButton(.miniaturizeButton)?.isHidden = true
        standardWindowButton(.zoomButton)?.isHidden = true
        WindowHeaderDragHandler.hideInvisibleTitlebarContainer(on: self)
    }

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }

    override func performClose(_ sender: Any?) {
        if let onCloseRequested {
            onCloseRequested()
        } else {
            orderOut(sender)
        }
    }

    @discardableResult
    override func makeFirstResponder(_ responder: NSResponder?) -> Bool {
        let previous = firstResponder
        let accepted = super.makeFirstResponder(responder)
        if accepted {
            let current = firstResponder
            if previous !== current {
                if let prevTerm = FloatingKnotPanel.findKnottyTerminalView(previous as? NSView) {
                    prevTerm.syncFocusState(isFocused: current === prevTerm)
                }
                if let nextTerm = FloatingKnotPanel.findKnottyTerminalView(current as? NSView) {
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

    @discardableResult
    func interceptTerminalScrollWheelIfNeeded(_ event: NSEvent, hitView: NSView?) -> Bool {
        guard let terminalView = FloatingKnotPanel.findKnottyTerminalView(hitView) else {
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
        // 0. Intercept scrollWheel events over embedded SwiftTerm terminals BEFORE AppKit dispatches
        //    to SwiftTerm, so unfocused terminals and outer trackpad inertia glide smoothly across
        //    the task list ScrollView without ever getting trapped inside tmux copy-mode!
        if event.type == .scrollWheel, let contentView {
            let superPt = contentView.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow
            if interceptTerminalScrollWheelIfNeeded(event, hitView: contentView.hitTest(superPt)) {
                return
            }
        }

        // 1. Intercept core macOS window/app shortcuts (⌘~ / ⌘`, ⌘⇧`, ⌘W, ⌘N, ⌘M, ⌘H, ⌘Q)
        if WindowShortcutHandler.handleKeyDownIfNeeded(
            window: self,
            event: event,
            onNewTaskShortcut: onNewTaskShortcut
        ) {
            return
        }

        // 2. Escape key closes popovers / overlays first, then hides the Workspace Panel
        //    (respecting active IME composition via `hasMarkedText()`, and ALWAYS passing Esc
        //    straight through to an active embedded SwiftTerm terminal so "esc to interrupt" works!).
        if event.type == .keyDown, event.keyCode == 53 {
            if !isTerminalFirstResponder(), !isEditingWithMarkedText(), onEscapePressed?() == true {
                return
            }
        }

        // 3. Swallow stray .leftMouseDragged / .leftMouseUp originating from a header window drag
        if isWindowDragInProgress {
            if event.type == .leftMouseDragged {
                return
            }
            if event.type == .leftMouseUp {
                isWindowDragInProgress = false
                return
            }
            if event.type == .leftMouseDown {
                isWindowDragInProgress = false
            }
        }

        // 4. Full-header native window drag (covers brand, live pill, task counts, and spacer
        //    while excluding right-side action buttons, popovers, and outer 5pt resize borders).
        if WindowHeaderDragHandler.handleLeftMouseDownIfNeeded(
            panel: self,
            event: event,
            headerRect: headerDragRect,
            excludedControlRects: excludedHeaderControlRects,
            resizeEdgeInset: 5,
            resignTerminalIfNeeded: {
                if self.isTerminalFirstResponder() {
                    self.makeFirstResponder(nil)
                }
            },
            onDragWillBegin: { [weak self] in
                self?.isWindowDragInProgress = true
            },
            onPerformWindowDrag: onPerformWindowDrag
        ) {
            return
        }

        // 4. Clicking outside an active embedded terminal resigns terminal focus immediately so
        //    subsequent Esc and task-list scroll-wheel events work on the very next interaction.
        if event.type == .leftMouseDown, let contentView {
            let superPt = contentView.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow
            let hitView = contentView.hitTest(superPt)
            if isTerminalFirstResponder() && !FloatingKnotPanel.isTerminalView(hitView) {
                makeFirstResponder(nil)
            }
        }

        super.sendEvent(event)
    }

    func isTerminalFirstResponder() -> Bool {
        if firstResponder is TerminalView || firstResponder is LocalProcessTerminalView {
            return true
        }
        if let view = firstResponder as? NSView {
            return FloatingKnotPanel.isTerminalView(view)
        }
        return false
    }

    func isEditingWithMarkedText() -> Bool {
        if let textView = firstResponder as? NSTextView {
            return textView.hasMarkedText()
        }
        return false
    }
}

// MARK: - Surface 3 Controller (Compact Task Hub Lifecycle, Persistence & Pinning)

@MainActor
final class WorkspacePanelController: NSObject, NSWindowDelegate {
    private static let savedFrameKey = "knotty.taskHub.windowFrame"

    let store: KnottyStore
    let uiState: KnottyUIState
    let panel: WorkspacePanel

    private var hostingView: FirstMouseHostingView<WorkspacePanelRootView>!
    private var cancellables: Set<AnyCancellable> = []

    var visiblePanelFrame: CGRect? {
        guard panel.isVisible && uiState.isWorkspacePanelVisible else { return nil }
        return panel.frame
    }

    init(store: KnottyStore, uiState: KnottyUIState) {
        self.store = store
        self.uiState = uiState

        let initialFrame = Self.restoredInitialFrame(dockEdge: store.settings.dockEdge)
        self.panel = WorkspacePanel(contentRect: initialFrame)
        super.init()

        self.panel.delegate = self
        self.panel.onEscapePressed = { [weak self] in
            self?.handleEscapeKey() ?? false
        }
        self.panel.onNewTaskShortcut = { [weak self] in
            self?.uiState.openCreateTaskPanel(initialTarget: nil)
        }
        self.panel.onCloseRequested = { [weak self] in
            self?.hide()
        }

        let rootView = WorkspacePanelRootView(
            store: store,
            uiState: uiState,
            onHeaderRectChanged: { [weak panel = self.panel] rect in
                panel?.headerDragRect = rect
            },
            onExcludedRectsChanged: { [weak panel = self.panel] rects in
                panel?.excludedHeaderControlRects = rects
            }
        )
        let host = FirstMouseHostingView(rootView: rootView)
        host.sizingOptions = []
        host.wantsLayer = true
        host.layer?.backgroundColor = NSColor.clear.cgColor
        host.layer?.cornerRadius = KnottyMetrics.workspaceCornerRadius
        host.layer?.masksToBounds = true
        self.hostingView = host
        self.panel.contentView = host
        WindowHeaderDragHandler.hideInvisibleTitlebarContainer(on: self.panel)

        applyPinnedState(uiState.isWorkspacePinnedOnTop)
        panel.title = L10n.tr("Knotty Task Hub", "Knotty 任务总览", lang: store.language)
        observeStateChanges()
    }

    func showAndFocus(focusingTaskId taskId: String? = nil) {
        if let taskId {
            uiState.activeOverlay = .none
            uiState.showOpacityPopover = false
            let currentlyVisible = filterTasks(store.sortedTasks, mode: uiState.filterMode)
            if !currentlyVisible.contains(where: { $0.id == taskId }) {
                uiState.filterMode = .all
            }
            uiState.scrollToTaskId = taskId
        }

        ensureFrameOnConnectedScreen()
        uiState.isWorkspacePanelVisible = true
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
    }

    func hide() {
        if panel.firstResponder != nil {
            panel.makeFirstResponder(nil)
        }
        uiState.showOpacityPopover = false
        uiState.isWorkspacePanelVisible = false
        panel.orderOut(nil)
    }

    func toggleVisibility() {
        if uiState.isWorkspacePanelVisible && panel.isVisible {
            hide()
        } else {
            showAndFocus()
        }
    }

    func setPinnedOnTop(_ pinned: Bool) {
        applyPinnedState(pinned)
    }

    func close() {
        cancellables.removeAll()
        if panel.firstResponder != nil {
            panel.makeFirstResponder(nil)
        }
        uiState.isWorkspacePanelVisible = false
        panel.orderOut(nil)
        panel.close()
    }

    // MARK: - NSWindowDelegate

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        hide()
        return false
    }

    func windowDidMove(_ notification: Notification) {
        persistCurrentFrame()
    }

    func windowDidResize(_ notification: Notification) {
        persistCurrentFrame()
    }

    // MARK: - Private Helpers

    private func applyPinnedState(_ pinned: Bool) {
        panel.level = pinned ? .floating : .normal
        panel.collectionBehavior = pinned
            ? [.canJoinAllSpaces, .fullScreenAuxiliary]
            : [.moveToActiveSpace, .fullScreenAuxiliary]
    }

    private func handleEscapeKey() -> Bool {
        if uiState.showOpacityPopover {
            withAnimation(.easeOut(duration: 0.14)) {
                uiState.showOpacityPopover = false
            }
            return true
        }
        if uiState.activeOverlay != .none {
            uiState.closeOverlay()
            return true
        }
        if uiState.isWorkspacePanelVisible {
            hide()
            return true
        }
        return false
    }

    private func observeStateChanges() {
        store.$snapshot
            .map(\.settings.language)
            .removeDuplicates()
            .sink { [weak self] lang in
                self?.panel.title = L10n.tr("Knotty Task Hub", "Knotty 任务总览", lang: lang)
            }
            .store(in: &cancellables)

        NotificationCenter.default.publisher(for: NSApplication.didChangeScreenParametersNotification)
            .sink { [weak self] _ in
                self?.ensureFrameOnConnectedScreen()
            }
            .store(in: &cancellables)
    }

    private func persistCurrentFrame() {
        guard panel.frame.width >= KnottyMetrics.workspaceMinWidth,
              panel.frame.height >= KnottyMetrics.workspaceMinHeight
        else { return }
        UserDefaults.standard.set(NSStringFromRect(panel.frame), forKey: Self.savedFrameKey)
    }

    private func ensureFrameOnConnectedScreen() {
        let screens = NSScreen.screens.map(\.visibleFrame)
        guard let primary = (panel.screen ?? NSScreen.main ?? NSScreen.screens.first)?.visibleFrame else {
            return
        }
        let clamped = computeWorkspacePanelFrame(
            savedFrame: panel.frame,
            availableVisibleFrames: screens,
            primaryVisibleFrame: primary,
            defaultSize: KnottyMetrics.workspaceDefaultSize,
            minSize: KnottyMetrics.workspaceMinSize,
            dockEdge: store.settings.dockEdge
        )
        if abs(clamped.minX - panel.frame.minX) > 1
            || abs(clamped.minY - panel.frame.minY) > 1
            || abs(clamped.width - panel.frame.width) > 1
            || abs(clamped.height - panel.frame.height) > 1
        {
            panel.setFrame(clamped, display: true)
        }
    }

    private static func restoredInitialFrame(dockEdge: DockEdge) -> NSRect {
        let screens = NSScreen.screens.map(\.visibleFrame)
        let primary = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame
            ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
        let saved: CGRect? = {
            guard let raw = UserDefaults.standard.string(forKey: savedFrameKey), !raw.isEmpty else {
                return nil
            }
            let rect = NSRectFromString(raw)
            return (rect.width > 100 && rect.height > 100) ? rect : nil
        }()
        return computeWorkspacePanelFrame(
            savedFrame: saved,
            availableVisibleFrames: screens,
            primaryVisibleFrame: primary,
            defaultSize: KnottyMetrics.workspaceDefaultSize,
            minSize: KnottyMetrics.workspaceMinSize,
            dockEdge: dockEdge
        )
    }
}

// MARK: - SwiftUI Root Wrapper for Surface 2

struct WorkspacePanelRootView: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    var onHeaderRectChanged: @MainActor (CGRect) -> Void = { _ in }
    var onExcludedRectsChanged: @MainActor ([CGRect]) -> Void = { _ in }

    @Environment(\.colorScheme) private var systemColorScheme

    private var palette: KnottyPalette {
        KnottyPalette.resolve(theme: store.settings.theme, systemIsDark: systemColorScheme == .dark)
    }

    private var visibleTasks: [KnottyTask] {
        filterTasks(store.sortedTasks, mode: uiState.filterMode)
    }

    private var preferredScheme: ColorScheme? {
        switch store.settings.theme {
        case .light: return .light
        case .dark: return .dark
        case .system: return nil
        }
    }

    var body: some View {
        ExpandedPanelView(
            store: store,
            uiState: uiState,
            palette: palette,
            visibleTasks: visibleTasks
        )
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .windowDragGeometryReceiver(
            onHeaderRectChanged: onHeaderRectChanged,
            onExcludedRectsChanged: onExcludedRectsChanged
        )
        .preferredColorScheme(preferredScheme)
    }
}
