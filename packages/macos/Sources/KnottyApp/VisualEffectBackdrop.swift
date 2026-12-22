import AppKit
import SwiftUI

/// Visual-only `NSVisualEffectView` subclass that never steals mouse hits or blocks first-click delivery
/// from SwiftUI controls layered above it inside a non-activating floating `NSPanel`.
@MainActor
final class NonInteractiveVisualEffectView: NSVisualEffectView {
    override func hitTest(_ point: NSPoint) -> NSView? {
        nil
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        true
    }
}

/// Native macOS `NSVisualEffectView` wrapper delivering authentic behind-window frosted glass.
struct NativeVisualEffectView: NSViewRepresentable {
    var material: NSVisualEffectView.Material
    var blendingMode: NSVisualEffectView.BlendingMode = .behindWindow
    var isDark: Bool
    var alphaValue: CGFloat

    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NonInteractiveVisualEffectView()
        view.material = material
        view.blendingMode = blendingMode
        view.state = .active
        view.wantsLayer = true
        view.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
        view.alphaValue = alphaValue
        return view
    }

    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {
        nsView.material = material
        nsView.blendingMode = blendingMode
        nsView.state = .active
        nsView.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
        nsView.alphaValue = alphaValue
    }
}

/// Unified frosted-glass surface used by the expanded Knotty card, hover bubbles, and popovers.
/// Uses true `NSVisualEffectView` at runtime and a realistic translucent frosted tint in headless snapshots.
struct VisualEffectBackdrop: View {
    let isDark: Bool
    let panelOpacity: Double
    var cornerRadius: CGFloat = KnottyMetrics.cardCornerRadius
    var isSnapshotMode: Bool = false

    private var clampedOpacity: Double {
        max(0.30, min(1.0, panelOpacity))
    }

    var body: some View {
        let palette = KnottyPalette(isDark: isDark)
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)

        ZStack {
            if isSnapshotMode {
                // High-craft translucent frosted glass simulation for offscreen Retina QA snapshots
                shape
                    .fill(
                        LinearGradient(
                            colors: isDark
                                ? [
                                    Color(hex: "#1B202C").opacity(clampedOpacity * 0.90),
                                    Color(hex: "#141824").opacity(clampedOpacity * 0.86),
                                ]
                                : [
                                    Color(hex: "#FFFFFF").opacity(clampedOpacity * 0.82),
                                    Color(hex: "#F4F2EE").opacity(clampedOpacity * 0.76),
                                ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
            } else {
                NativeVisualEffectView(
                    material: isDark ? .hudWindow : .popover,
                    blendingMode: .behindWindow,
                    isDark: isDark,
                    alphaValue: CGFloat(max(0.45, clampedOpacity))
                )
                .clipShape(shape)

                // Warm alabaster / slate frosted glass tint scaled cleanly by `panelOpacity`
                shape
                    .fill(
                        palette.cardTintBase.opacity(
                            isDark
                                ? (clampedOpacity * 0.54)
                                : (clampedOpacity * 0.62)
                        )
                    )
            }

            // Soft top specular sheen
            shape
                .fill(
                    LinearGradient(
                        colors: [
                            Color.white.opacity(isDark ? 0.08 : 0.42 * clampedOpacity),
                            Color.white.opacity(0.0),
                        ],
                        startPoint: .top,
                        endPoint: UnitPoint(x: 0.5, y: 0.28)
                    )
                )

            // Crisp inner glass highlight
            shape
                .strokeBorder(palette.cardBorder, lineWidth: 1.0)

            // Subtle outer contrast hairline
            shape
                .stroke(palette.cardOuterStroke, lineWidth: 0.75)
        }
        .allowsHitTesting(false)
    }
}
