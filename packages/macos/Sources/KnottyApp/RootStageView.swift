import KnottyCore
import SwiftUI

/// Surface 1 SwiftUI stage hosting ONLY the standalone floating braided linen cord,
/// top silver pin, frayed tassel, Option+Scroll Opacity HUD, and crisp hover micro-tooltip bubble.
struct RootStageView: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let onPinDragBegan: () -> Void
    let onPinDragChanged: (CGPoint) -> Void
    let onPinDragEnded: () -> Void

    @Environment(\.colorScheme) private var systemColorScheme

    private var palette: KnottyPalette {
        KnottyPalette.resolve(theme: store.settings.theme, systemIsDark: systemColorScheme == .dark)
    }

    private var isLeftDock: Bool {
        store.settings.dockEdge == .left
    }

    var body: some View {
        ZStack(alignment: isLeftDock ? .topLeading : .topTrailing) {
            Color.clear

            KnotCordView(
                store: store,
                uiState: uiState,
                palette: palette,
                tasks: store.sortedTasks,
                onPinDragBegan: onPinDragBegan,
                onPinDragChanged: onPinDragChanged,
                onPinDragEnded: onPinDragEnded
            )
            .padding(.horizontal, KnottyMetrics.outerPaddingH)
            .padding(.top, KnottyMetrics.outerPaddingTop)
            .padding(.bottom, KnottyMetrics.outerPaddingBottom)
        }
        .frame(
            minWidth: uiState.isSnapshotMode ? KnottyMetrics.collapsedWindowWidth : 0,
            maxWidth: uiState.isSnapshotMode ? KnottyMetrics.collapsedWindowWidth : .infinity,
            maxHeight: uiState.isSnapshotMode ? nil : .infinity,
            alignment: isLeftDock ? .topLeading : .topTrailing
        )
        .coordinateSpace(name: KnottyMetrics.stageCoordinateSpace)
        .onPreferenceChange(CordFramePreferenceKey.self) { frame in
            if Self.rectChangedSignificantly(frame, uiState.cordFrame) {
                uiState.cordFrame = frame
            }
        }
        .onPreferenceChange(HoverBubbleFramePreferenceKey.self) { frame in
            if Self.rectChangedSignificantly(frame, uiState.hoverBubbleFrame) {
                uiState.hoverBubbleFrame = frame
            }
        }
        .onPreferenceChange(CordQuickAddFramePreferenceKey.self) { frame in
            if Self.rectChangedSignificantly(frame, uiState.cordQuickAddFrame) {
                uiState.cordQuickAddFrame = frame
            }
        }
        .preferredColorScheme(preferredScheme)
    }

    private static func rectChangedSignificantly(_ a: CGRect, _ b: CGRect, threshold: CGFloat = 1.0) -> Bool {
        if (a == .zero) != (b == .zero) { return true }
        return abs(a.minX - b.minX) >= threshold
            || abs(a.minY - b.minY) >= threshold
            || abs(a.width - b.width) >= threshold
            || abs(a.height - b.height) >= threshold
    }

    private var preferredScheme: ColorScheme? {
        switch store.settings.theme {
        case .light: return .light
        case .dark: return .dark
        case .system: return nil
        }
    }
}
