import AppKit
import Combine
import KnottyCore

/// Surface 2 Manager — owns a live `[String: TaskDetailPanelController]` registry keyed by `taskId`
/// so EVERY task can open its own independent movable & resizable native macOS window simultaneously!
/// Handles smart cascading placement, automatic teardown when tasks are deleted/cleared, and live
/// synchronization with `uiState.openTaskWindowIds`.
@MainActor
final class TaskWindowManager {
    let store: KnottyStore
    let uiState: KnottyUIState

    private(set) var controllers: [String: TaskDetailPanelController] = [:]
    private var openOrder: [String] = []
    private var cancellables: Set<AnyCancellable> = []

    init(store: KnottyStore, uiState: KnottyUIState) {
        self.store = store
        self.uiState = uiState
        observeStoreAndUIState()
    }

    var openWindowCount: Int {
        controllers.count
    }

    func isWindowOpen(taskId: String) -> Bool {
        controllers[taskId] != nil
    }

    func openTaskList() -> [(id: String, title: String)] {
        openOrder.compactMap { id in
            guard let ctrl = controllers[id] else { return nil }
            let liveTitle = store.tasks.first(where: { $0.id == id })?.title ?? ctrl.panel.title
            return (id: id, title: liveTitle)
        }
    }

    /// Opens an independent `TaskDetailPanel` window for `taskId`, or raises & focuses it if already open.
    func openOrFocusTaskWindow(taskId: String, focusSteer: Bool = false) {
        if let existing = controllers[taskId] {
            promoteInOpenOrder(taskId)
            existing.showAndFocus(focusSteer: focusSteer)
            return
        }

        guard let task = store.tasks.first(where: { $0.id == taskId }) else {
            return
        }

        let targetScreen = resolvedTargetScreen()
        let existingFrames = openOrder.compactMap { controllers[$0]?.panel.frame }
        let preferredSize = TaskDetailPanelController.savedDefaultSize()
        let cascadedFrame = computeCascadedTaskWindowFrame(
            preferredSize: preferredSize,
            minSize: KnottyMetrics.taskWindowMinSize,
            existingFrames: existingFrames,
            screenVisibleFrame: targetScreen.visibleFrame,
            dockEdge: store.settings.dockEdge,
            cascadeStep: KnottyMetrics.taskWindowCascadeStep
        )

        let controller = TaskDetailPanelController(
            taskId: taskId,
            initialTitle: task.title,
            initialFrame: cascadedFrame,
            store: store,
            uiState: uiState,
            pinnedByDefault: false
        )
        controller.onDidBecomeKey = { [weak self] activeTaskId in
            self?.promoteInOpenOrder(activeTaskId)
        }
        controller.onDidClose = { [weak self] closedTaskId in
            self?.handleControllerDidClose(taskId: closedTaskId)
        }

        controllers[taskId] = controller
        openOrder.append(taskId)
        syncPublishedOpenIds()

        controller.showAndFocus(focusSteer: focusSteer)
    }

    func closeTaskWindow(taskId: String) {
        guard let controller = controllers[taskId] else { return }
        controller.closeWindow()
    }

    func closeAllTaskWindows() {
        let allControllers = openOrder.compactMap { controllers[$0] }
        controllers.removeAll()
        openOrder.removeAll()
        syncPublishedOpenIds()
        for controller in allControllers {
            controller.onDidClose = nil
            controller.closeWindow()
        }
    }

    // MARK: - Private Helpers

    private func handleControllerDidClose(taskId: String) {
        controllers.removeValue(forKey: taskId)
        openOrder.removeAll { $0 == taskId }
        syncPublishedOpenIds()
    }

    private func promoteInOpenOrder(_ taskId: String) {
        guard controllers[taskId] != nil else { return }
        openOrder.removeAll { $0 == taskId }
        openOrder.append(taskId)
    }

    private func syncPublishedOpenIds() {
        let next = Set(controllers.keys)
        if uiState.openTaskWindowIds != next {
            uiState.openTaskWindowIds = next
        }
    }

    private func resolvedTargetScreen() -> NSScreen {
        // Prefer the screen hosting the most recently interacted task window so cascading feels cohesive
        if let lastId = openOrder.last, let screen = controllers[lastId]?.panel.screen {
            return screen
        }
        let mouse = NSEvent.mouseLocation
        if let screen = NSScreen.screens.first(where: { $0.frame.contains(mouse) }) {
            return screen
        }
        return NSScreen.main ?? NSScreen.screens.first!
    }

    private func observeStoreAndUIState() {
        // Automatically close any open task window if its task was deleted or cleared
        store.$snapshot
            .map { Set($0.tasks.map(\.id)) }
            .removeDuplicates()
            .sink { [weak self] liveTaskIds in
                guard let self else { return }
                let staleIds = self.controllers.keys.filter { !liveTaskIds.contains($0) }
                for staleId in staleIds {
                    self.closeTaskWindow(taskId: staleId)
                }
            }
            .store(in: &cancellables)

        // Ensure steer-focus requests raise the corresponding open task window
        uiState.$steerFocusTaskId
            .compactMap { $0 }
            .sink { [weak self] targetTaskId in
                guard let self, let controller = self.controllers[targetTaskId] else { return }
                NSApp.activate(ignoringOtherApps: true)
                controller.panel.makeKeyAndOrderFront(nil)
            }
            .store(in: &cancellables)
    }
}
