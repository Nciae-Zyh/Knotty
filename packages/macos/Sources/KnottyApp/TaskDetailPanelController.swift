import AppKit
import Combine
import KnottyCore
import SwiftTerm
import SwiftUI

// MARK: - Per-Task Window Reactive State

@MainActor
final class TaskDetailWindowState: ObservableObject {
    @Published var isPinnedOnTop: Bool
    @Published var isWindowVisible: Bool = true
    @Published var localToastMessage: String? = nil

    var onTogglePin: (() -> Void)?
    var onClose: (() -> Void)?

    private var toastClearTask: Task<Void, Never>?

    init(isPinnedOnTop: Bool = false) {
        self.isPinnedOnTop = isPinnedOnTop
    }

    func showLocalToast(_ message: String, duration: TimeInterval = 2.2) {
        withAnimation(.easeOut(duration: 0.16)) {
            localToastMessage = message
        }
        toastClearTask?.cancel()
        let sleepNs = UInt64(max(0.5, duration) * 1_000_000_000)
        toastClearTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: sleepNs)
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.22)) {
                self?.localToastMessage = nil
            }
        }
    }

    func cancelTimers() {
        toastClearTask?.cancel()
        toastClearTask = nil
    }
}

// MARK: - Surface 2: Per-Task Independent Movable & Resizable Frosted-Glass NSWindow

@MainActor
final class TaskDetailPanel: NSWindow {
    var onEscapePressed: (() -> Bool)?
    var onNewTaskShortcut: (() -> Void)?
    var onCloseRequested: (() -> Void)?
    var headerDragRect: CGRect = .zero
    var excludedHeaderControlRects: [CGRect] = []
    var onPerformWindowDrag: ((NSEvent) -> Void)?
    private(set) var isWindowDragInProgress: Bool = false

    init(contentRect: NSRect, title: String = "Knotty Task") {
        super.init(
            contentRect: contentRect,
            styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        self.title = title
        titlebarAppearsTransparent = true
        titleVisibility = .hidden
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        // All window dragging is owned strictly by WindowHeaderDragHandler so drags never leak to terminal!
        isMovableByWindowBackground = false
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        isExcludedFromWindowsMenu = false
        acceptsMouseMovedEvents = true
        minSize = KnottyMetrics.taskWindowMinSize

        // Hide native traffic-light buttons AND invisible NSTitlebarContainerView so y=0..28 never eats ×/📌 clicks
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
        if let term = FloatingKnotPanel.findKnottyTerminalView(firstResponder as? NSView) {
            term.syncFocusState(isFocused: false)
        }
    }

    func findEmbeddedTerminalView() -> KnottyTerminalView? {
        guard let contentView else { return nil }
        return Self.findDescendantTerminalView(in: contentView)
    }

    private static func findDescendantTerminalView(in view: NSView) -> KnottyTerminalView? {
        if let term = view as? KnottyTerminalView {
            return term
        }
        for subview in view.subviews {
            if let found = findDescendantTerminalView(in: subview) {
                return found
            }
        }
        return nil
    }

    /// Auto-focuses the embedded `SwiftTerm` terminal by default so keyboard & scroll work
    /// immediately without a click-to-activate gate (while never stealing focus from Steer input).
    @discardableResult
    func focusEmbeddedTerminalIfAvailable(preserveTextInput: Bool = true) -> Bool {
        guard attachedSheet == nil else { return false }
        if preserveTextInput, FloatingKnotPanel.isTextInputView(firstResponder as? NSView) {
            return false
        }
        guard let term = findEmbeddedTerminalView(), !term.isHiddenOrHasHiddenAncestor else {
            return false
        }
        if firstResponder === term {
            term.syncFocusState(isFocused: true)
            return true
        }
        return makeFirstResponder(term)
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
        //    to SwiftTerm, preserving smooth unfocused scroll forwarding & focused terminal scrollback.
        if event.type == .scrollWheel, let contentView {
            let superPt = contentView.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow
            if interceptTerminalScrollWheelIfNeeded(event, hitView: contentView.hitTest(superPt)) {
                return
            }
        }

        // 1. Intercept core macOS window/app shortcuts (⌘~ / ⌘`, ⌘⇧`, ⌘W, ⌘N, ⌘M, ⌘H, ⌘Q)
        //    BEFORE SwiftTerm can swallow them, so window cycling and close always work!
        if WindowShortcutHandler.handleKeyDownIfNeeded(
            window: self,
            event: event,
            onNewTaskShortcut: onNewTaskShortcut
        ) {
            return
        }

        // 2. Escape passes STRAIGHT to embedded SwiftTerm (codex / agy / claude "esc to interrupt")
        //    when focused, respects IME composition (`hasMarkedText()`), and closes ONLY this task
        //    window when unfocused (e.g. memo tasks or Logs tab)!
        if event.type == .keyDown, event.keyCode == 53 {
            if !isTerminalFirstResponder(), !isEditingWithMarkedText(), onEscapePressed?() == true {
                return
            }
        }

        // 3. Swallow stray .leftMouseDragged / .leftMouseUp originating from a header window drag
        //    so mouse drags NEVER fall through into SwiftTerm and trigger tmux copy-mode selection!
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

        // 4. Full-header native window drag (covers title, metadata strip, and header padding
        //    while excluding interactive header controls and outer 5pt resize borders).
        //    Keeps embedded terminal active after dragging so user can type immediately!
        if WindowHeaderDragHandler.handleLeftMouseDownIfNeeded(
            panel: self,
            event: event,
            headerRect: headerDragRect,
            excludedControlRects: excludedHeaderControlRects,
            resizeEdgeInset: 5,
            onDragWillBegin: { [weak self] in
                self?.isWindowDragInProgress = true
            },
            onPerformWindowDrag: onPerformWindowDrag
        ) {
            return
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

// MARK: - Surface 2 Controller (Single-Task Independent Window Lifecycle & Isolation)

@MainActor
final class TaskDetailPanelController: NSObject, NSWindowDelegate {
    static let defaultSizeDefaultsKey = "knotty.taskWindow.defaultSize"

    let taskId: String
    let store: KnottyStore
    let uiState: KnottyUIState
    let windowState: TaskDetailWindowState
    let panel: TaskDetailPanel

    var onDidBecomeKey: ((String) -> Void)?
    var onDidClose: ((String) -> Void)?

    private var hostingView: FirstMouseHostingView<TaskDetailPanelRootView>?
    private var cancellables: Set<AnyCancellable> = []
    private var isClosed: Bool = false

    init(
        taskId: String,
        initialTitle: String,
        initialFrame: NSRect,
        store: KnottyStore,
        uiState: KnottyUIState,
        pinnedByDefault: Bool = false
    ) {
        self.taskId = taskId
        self.store = store
        self.uiState = uiState
        self.windowState = TaskDetailWindowState(isPinnedOnTop: pinnedByDefault)
        self.panel = TaskDetailPanel(contentRect: initialFrame, title: initialTitle)
        super.init()

        self.panel.delegate = self
        self.panel.onEscapePressed = { [weak self] in
            self?.closeWindow()
            return true
        }
        self.panel.onNewTaskShortcut = { [weak self] in
            self?.uiState.openCreateTaskPanel(initialTarget: nil)
        }
        self.panel.onCloseRequested = { [weak self] in
            self?.closeWindow()
        }

        self.windowState.onTogglePin = { [weak self] in
            self?.togglePinnedOnTop()
        }
        self.windowState.onClose = { [weak self] in
            self?.closeWindow()
        }

        let rootView = TaskDetailPanelRootView(
            taskId: taskId,
            store: store,
            uiState: uiState,
            windowState: windowState,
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
        host.layer?.cornerRadius = KnottyMetrics.taskWindowCornerRadius
        host.layer?.masksToBounds = true
        self.hostingView = host
        self.panel.contentView = host
        WindowHeaderDragHandler.hideInvisibleTitlebarContainer(on: self.panel)

        applyPinnedState(windowState.isPinnedOnTop)
        observeTaskUpdates()
    }

    func showAndFocus(focusSteer: Bool = false) {
        guard !isClosed else { return }
        ensureFrameOnConnectedScreen()
        windowState.isWindowVisible = true
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)

        Task {
            await store.hydrateTaskLogs(taskId: taskId)
        }

        if focusSteer {
            uiState.steerFocusTaskId = taskId
        } else {
            DispatchQueue.main.async { [weak self] in
                self?.panel.focusEmbeddedTerminalIfAvailable(preserveTextInput: true)
            }
        }
    }

    func togglePinnedOnTop() {
        setPinnedOnTop(!windowState.isPinnedOnTop, showFeedback: true)
    }

    func setPinnedOnTop(_ pinned: Bool, showFeedback: Bool = false) {
        guard windowState.isPinnedOnTop != pinned else { return }
        windowState.isPinnedOnTop = pinned
        applyPinnedState(pinned)
        if showFeedback {
            let lang = store.language
            windowState.showLocalToast(
                pinned
                    ? L10n.tr("Task window pinned on top", "此任务窗口已置顶悬浮", lang: lang)
                    : L10n.tr("Task window unpinned", "此任务窗口已取消置顶", lang: lang),
                duration: 1.8
            )
        }
    }

    /// Closes ONLY this task's independent window and immediately dismantles its SwiftUI view hierarchy
    /// (tearing down ONLY its own `knotty-view-*` tmux grouped view while leaving the task, primary
    /// `knotty` tmux session, and all other open task windows completely untouched!).
    func closeWindow() {
        guard !isClosed else { return }
        isClosed = true
        cancellables.removeAll()
        windowState.cancelTimers()
        windowState.isWindowVisible = false

        if panel.firstResponder != nil {
            panel.makeFirstResponder(nil)
        }
        panel.delegate = nil
        panel.contentView = nil
        hostingView = nil
        panel.orderOut(nil)
        panel.close()

        onDidClose?(taskId)
    }

    // MARK: - Persisted Preferred Window Size

    static func savedDefaultSize() -> CGSize {
        guard let raw = UserDefaults.standard.string(forKey: defaultSizeDefaultsKey), !raw.isEmpty else {
            return KnottyMetrics.taskWindowDefaultSize
        }
        let parsed = NSSizeFromString(raw)
        guard parsed.width >= KnottyMetrics.taskWindowMinWidth,
              parsed.height >= KnottyMetrics.taskWindowMinHeight
        else {
            return KnottyMetrics.taskWindowDefaultSize
        }
        return CGSize(width: parsed.width, height: parsed.height)
    }

    private func persistPreferredSize() {
        let size = panel.frame.size
        guard size.width >= KnottyMetrics.taskWindowMinWidth,
              size.height >= KnottyMetrics.taskWindowMinHeight
        else { return }
        UserDefaults.standard.set(NSStringFromSize(size), forKey: Self.defaultSizeDefaultsKey)
    }

    // MARK: - NSWindowDelegate

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        closeWindow()
        return false
    }

    func windowDidBecomeKey(_ notification: Notification) {
        onDidBecomeKey?(taskId)
        DispatchQueue.main.async { [weak self] in
            guard let self, self.uiState.steerFocusTaskId != self.taskId else { return }
            self.panel.focusEmbeddedTerminalIfAvailable(preserveTextInput: true)
        }
    }

    func windowDidResize(_ notification: Notification) {
        persistPreferredSize()
    }

    // MARK: - Private Helpers

    private func applyPinnedState(_ pinned: Bool) {
        panel.level = pinned ? .floating : .normal
        panel.collectionBehavior = pinned
            ? [.canJoinAllSpaces, .fullScreenAuxiliary]
            : [.moveToActiveSpace, .fullScreenAuxiliary]
    }

    private func observeTaskUpdates() {
        store.$snapshot
            .map { snap in snap.tasks.first(where: { $0.id == self.taskId })?.title }
            .removeDuplicates()
            .sink { [weak self] latestTitle in
                guard let self, let latestTitle, !latestTitle.isEmpty else { return }
                if self.panel.title != latestTitle {
                    self.panel.title = latestTitle
                }
            }
            .store(in: &cancellables)

        NotificationCenter.default.publisher(for: NSApplication.didChangeScreenParametersNotification)
            .sink { [weak self] _ in
                self?.ensureFrameOnConnectedScreen()
            }
            .store(in: &cancellables)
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
            defaultSize: Self.savedDefaultSize(),
            minSize: KnottyMetrics.taskWindowMinSize,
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
}

// MARK: - SwiftUI Root Wrapper for Surface 2

struct TaskDetailPanelRootView: View {
    let taskId: String
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    @ObservedObject var windowState: TaskDetailWindowState
    var onHeaderRectChanged: @MainActor (CGRect) -> Void = { _ in }
    var onExcludedRectsChanged: @MainActor ([CGRect]) -> Void = { _ in }

    @Environment(\.colorScheme) private var systemColorScheme

    private var palette: KnottyPalette {
        KnottyPalette.resolve(theme: store.settings.theme, systemIsDark: systemColorScheme == .dark)
    }

    private var preferredScheme: ColorScheme? {
        switch store.settings.theme {
        case .light: return .light
        case .dark: return .dark
        case .system: return nil
        }
    }

    var body: some View {
        TaskDetailView(
            taskId: taskId,
            store: store,
            uiState: uiState,
            windowState: windowState,
            palette: palette
        )
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .windowDragGeometryReceiver(
            onHeaderRectChanged: onHeaderRectChanged,
            onExcludedRectsChanged: onExcludedRectsChanged
        )
        .preferredColorScheme(preferredScheme)
    }
}
