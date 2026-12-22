import AppKit
import Combine
import KnottyCore
import SwiftUI

// MARK: - Surface 4: Standalone Independent New Task Window (NSWindow)

@MainActor
final class CreateTaskPanel: NSWindow {
    var onEscapePressed: (() -> Bool)?
    var onCloseRequested: (() -> Void)?
    var headerDragRect: CGRect = .zero
    var excludedHeaderControlRects: [CGRect] = []
    var onPerformWindowDrag: ((NSEvent) -> Void)?
    private(set) var isWindowDragInProgress: Bool = false

    init(contentRect: NSRect) {
        super.init(
            contentRect: contentRect,
            styleMask: [.titled, .closable, .miniaturizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        title = "New Task"
        titlebarAppearsTransparent = true
        titleVisibility = .hidden
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        // All window dragging is owned strictly by WindowHeaderDragHandler
        isMovableByWindowBackground = false
        level = .floating
        collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        isExcludedFromWindowsMenu = false
        acceptsMouseMovedEvents = true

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

    override func cancelOperation(_ sender: Any?) {
        if onEscapePressed?() == true {
            return
        }
        super.cancelOperation(sender)
    }

    override func sendEvent(_ event: NSEvent) {
        if WindowShortcutHandler.handleKeyDownIfNeeded(window: self, event: event) {
            return
        }
        if event.type == .keyDown, event.keyCode == 53 {
            if !isEditingWithMarkedText(), onEscapePressed?() == true {
                return
            }
        }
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
        // Full-header native window drag (non-resizable window -> resizeEdgeInset: 0)
        if WindowHeaderDragHandler.handleLeftMouseDownIfNeeded(
            panel: self,
            event: event,
            headerRect: headerDragRect,
            excludedControlRects: excludedHeaderControlRects,
            resizeEdgeInset: 0,
            onDragWillBegin: { [weak self] in
                self?.isWindowDragInProgress = true
            },
            onPerformWindowDrag: onPerformWindowDrag
        ) {
            return
        }
        super.sendEvent(event)
    }

    private func isEditingWithMarkedText() -> Bool {
        if let textView = firstResponder as? NSTextView {
            return textView.hasMarkedText()
        }
        return false
    }
}

// MARK: - Surface 3 Controller (Auto-Fitting Height, Centered Presentation, Clean Escape)

@MainActor
final class CreateTaskPanelController: NSObject, NSWindowDelegate {
    let store: KnottyStore
    let uiState: KnottyUIState
    let panel: CreateTaskPanel

    private var hostingView: FirstMouseHostingView<CreateTaskModalRootView>!
    private var measuredContentHeight: CGFloat = 468
    private var openGeneration: Int = 0
    private var cancellables: Set<AnyCancellable> = []

    init(store: KnottyStore, uiState: KnottyUIState) {
        self.store = store
        self.uiState = uiState

        let initialRect = NSRect(
            x: 420,
            y: 300,
            width: KnottyMetrics.createTaskModalWidth,
            height: 468
        )
        self.panel = CreateTaskPanel(contentRect: initialRect)
        super.init()

        self.panel.delegate = self
        self.panel.onEscapePressed = { [weak self] in
            self?.hide()
            return true
        }
        self.panel.onCloseRequested = { [weak self] in
            self?.hide()
        }

        let rootView = CreateTaskModalRootView(
            store: store,
            uiState: uiState,
            onContentHeightChanged: { [weak self] newHeight in
                self?.updateWindowHeightIfNeeded(newHeight)
            },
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
        host.layer?.cornerRadius = KnottyMetrics.createTaskModalCornerRadius
        host.layer?.masksToBounds = true
        self.hostingView = host
        self.panel.contentView = host
        WindowHeaderDragHandler.hideInvisibleTitlebarContainer(on: self.panel)
        applyPinnedState(uiState.isCreateTaskPinnedOnTop)
        self.panel.title = L10n.tr("New Task", "新建任务", lang: store.language)
        store.$snapshot
            .map(\.settings.language)
            .removeDuplicates()
            .sink { [weak self] lang in
                self?.panel.title = L10n.tr("New Task", "新建任务", lang: lang)
            }
            .store(in: &cancellables)
    }

    func show(initialTarget: AgentTarget? = nil) {
        openGeneration += 1
        uiState.createTaskInitialTarget = initialTarget

        // Always center cleanly on the active monitor — completely independent of whether Task Hub is open!
        let targetScreen = resolvedTargetScreen()
        let desiredHeight = max(360, min(680, measuredContentHeight))
        let frame = computeCenteredModalFrame(
            size: CGSize(width: KnottyMetrics.createTaskModalWidth, height: desiredHeight),
            anchorFrame: nil,
            screenVisibleFrame: targetScreen.visibleFrame
        )
        panel.setFrame(frame, display: true)
        applyPinnedState(uiState.isCreateTaskPinnedOnTop)

        uiState.isCreateTaskModalVisible = true
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        uiState.requestCreateTaskFocus()
    }

    func setPinnedOnTop(_ pinned: Bool) {
        applyPinnedState(pinned)
    }

    private func applyPinnedState(_ pinned: Bool) {
        panel.level = pinned ? .floating : .normal
        panel.collectionBehavior = pinned
            ? [.canJoinAllSpaces, .fullScreenAuxiliary]
            : [.moveToActiveSpace, .fullScreenAuxiliary]
    }

    func hide() {
        if panel.firstResponder != nil {
            panel.makeFirstResponder(nil)
        }
        uiState.isCreateTaskModalVisible = false
        panel.orderOut(nil)
    }

    func close() {
        cancellables.removeAll()
        if panel.firstResponder != nil {
            panel.makeFirstResponder(nil)
        }
        uiState.isCreateTaskModalVisible = false
        panel.orderOut(nil)
        panel.close()
    }

    // MARK: - NSWindowDelegate

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        hide()
        return false
    }

    // MARK: - Helpers

    private func updateWindowHeightIfNeeded(_ rawHeight: CGFloat) {
        let clampedHeight = max(360, min(680, ceil(rawHeight)))
        guard abs(clampedHeight - measuredContentHeight) > 1.5 else { return }
        measuredContentHeight = clampedHeight

        let current = panel.frame
        let topY = current.maxY
        var nextFrame = NSRect(
            x: current.origin.x,
            y: topY - clampedHeight,
            width: KnottyMetrics.createTaskModalWidth,
            height: clampedHeight
        )
        if let screen = panel.screen ?? NSScreen.main {
            let visible = screen.visibleFrame
            let minY = visible.minY + 16
            if nextFrame.minY < minY {
                nextFrame.origin.y = minY
            }
        }
        panel.setFrame(nextFrame, display: true, animate: panel.isVisible)
    }

    private func resolvedTargetScreen() -> NSScreen {
        let mouse = NSEvent.mouseLocation
        if let screen = NSScreen.screens.first(where: { $0.frame.contains(mouse) }) {
            return screen
        }
        return NSScreen.main ?? NSScreen.screens.first!
    }
}

// MARK: - SwiftUI Root Wrapper for Surface 3

struct CreateTaskModalRootView: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let onContentHeightChanged: (CGFloat) -> Void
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
        CreateTaskModalView(
            store: store,
            uiState: uiState,
            palette: palette
        )
        .background(
            GeometryReader { geo in
                Color.clear
                    .onAppear { onContentHeightChanged(geo.size.height) }
                    .onChange(of: geo.size.height) { _, newHeight in
                        onContentHeightChanged(newHeight)
                    }
            }
        )
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .windowDragGeometryReceiver(
            onHeaderRectChanged: onHeaderRectChanged,
            onExcludedRectsChanged: onExcludedRectsChanged
        )
        .preferredColorScheme(preferredScheme)
    }
}
