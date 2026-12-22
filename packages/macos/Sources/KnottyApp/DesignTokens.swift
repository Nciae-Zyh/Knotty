import AppKit
import KnottyCore
import SwiftUI

/// Explicit property-wrapper alias for `SwiftUI.State<Value>`.
/// On macOS 27.2 SDK + Command Line Tools (without Xcode's `SwiftUIMacros` plugin),
/// `@State` resolves to `macro State()`, whereas `@LocalState` binds directly to
/// SwiftUI's `@propertyWrapper struct State<Value>` with identical runtime semantics.
typealias LocalState<Value> = SwiftUI.State<Value>

// MARK: - Hex Color Helpers

extension Color {
    init(hex: String, opacity: Double = 1.0) {
        let clean = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: clean).scanHexInt64(&int)
        let r, g, b: Double
        switch clean.count {
        case 6:
            r = Double((int >> 16) & 0xFF) / 255.0
            g = Double((int >> 8) & 0xFF) / 255.0
            b = Double(int & 0xFF) / 255.0
        case 3:
            r = Double(((int >> 8) & 0xF) * 17) / 255.0
            g = Double(((int >> 4) & 0xF) * 17) / 255.0
            b = Double((int & 0xF) * 17) / 255.0
        default:
            r = 0.5
            g = 0.5
            b = 0.5
        }
        self.init(.sRGB, red: r, green: g, blue: b, opacity: opacity)
    }
}

extension NSColor {
    convenience init(hex: String, alpha: CGFloat = 1.0) {
        let clean = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: clean).scanHexInt64(&int)
        let r = CGFloat((int >> 16) & 0xFF) / 255.0
        let g = CGFloat((int >> 8) & 0xFF) / 255.0
        let b = CGFloat(int & 0xFF) / 255.0
        self.init(srgbRed: r, green: g, blue: b, alpha: alpha)
    }
}

// MARK: - Strand & Knot Palettes

struct StrandPalette: Sendable {
    let light: Color
    let mid: Color
    let dark: Color
    let outline: Color

    static let linen = StrandPalette(
        light: Color(hex: "#F3EAD7"),
        mid: Color(hex: "#D7C3A1"),
        dark: Color(hex: "#A58C68"),
        outline: Color(hex: "#7B6548")
    )

    static let tightKnot = StrandPalette(
        light: Color(hex: "#5A657F"),
        mid: Color(hex: "#3D465C"),
        dark: Color(hex: "#252B3B"),
        outline: Color(hex: "#191E2A")
    )

    static let openLoop = StrandPalette(
        light: Color(hex: "#F3EAD7"),
        mid: Color(hex: "#D5C09D"),
        dark: Color(hex: "#A28965"),
        outline: Color(hex: "#7A6447")
    )

    static let accentTie = StrandPalette(
        light: Color(hex: "#F27D6D"),
        mid: Color(hex: "#DF5A49"),
        dark: Color(hex: "#AC392B"),
        outline: Color(hex: "#7B251A")
    )

    /// Alias for Knotty's signature coral-red priority thread palette.
    static let coral = accentTie

    static let activeWeave = StrandPalette(
        light: Color(hex: "#7B94FF"),
        mid: Color(hex: "#4F6BF0"),
        dark: Color(hex: "#2E43AD"),
        outline: Color(hex: "#1F2F7E")
    )

    static let pausedLoop = StrandPalette(
        light: Color(hex: "#F4BC68"),
        mid: Color(hex: "#D98A2B"),
        dark: Color(hex: "#9D5E16"),
        outline: Color(hex: "#6D3F0C")
    )

    static let failedKnot = StrandPalette(
        light: Color(hex: "#EF6D6D"),
        mid: Color(hex: "#D13B3B"),
        dark: Color(hex: "#962121"),
        outline: Color(hex: "#691414")
    )

    static func forState(_ state: KnotVisualState) -> StrandPalette {
        switch state {
        case .tightKnot: return .tightKnot
        case .openLoop: return .openLoop
        case .accentTie: return .accentTie
        case .activeWeave: return .activeWeave
        case .pausedLoop: return .pausedLoop
        case .failedKnot: return .failedKnot
        }
    }
}

// MARK: - Adaptive Light / Dark UI Palette

struct KnottyPalette: Sendable {
    let isDark: Bool

    var textPrimary: Color {
        isDark ? Color(hex: "#F1F3F8") : Color(hex: "#1C212E")
    }

    var textSecondary: Color {
        isDark ? Color(hex: "#A9B2C5") : Color(hex: "#5F687B")
    }

    var textMuted: Color {
        isDark ? Color(hex: "#7A8499") : Color(hex: "#8A92A3")
    }

    var cardTintBase: Color {
        isDark ? Color(hex: "#181C26") : Color(hex: "#FBF9F5")
    }

    var cardBorder: Color {
        isDark ? Color.white.opacity(0.14) : Color.white.opacity(0.78)
    }

    var cardOuterStroke: Color {
        isDark ? Color.black.opacity(0.45) : Color(hex: "#232A38").opacity(0.11)
    }

    var divider: Color {
        isDark ? Color.white.opacity(0.09) : Color(hex: "#1F2636").opacity(0.085)
    }

    var inputBackground: Color {
        isDark ? Color.white.opacity(0.07) : Color.white.opacity(0.72)
    }

    var inputBorder: Color {
        isDark ? Color.white.opacity(0.14) : Color(hex: "#1F2636").opacity(0.12)
    }

    var chipBackground: Color {
        isDark ? Color.white.opacity(0.08) : Color(hex: "#1F2636").opacity(0.055)
    }

    var chipBorder: Color {
        isDark ? Color.white.opacity(0.12) : Color(hex: "#1F2636").opacity(0.09)
    }

    var subcardBackground: Color {
        isDark ? Color.white.opacity(0.055) : Color.white.opacity(0.62)
    }

    var activeRowTint: Color {
        isDark ? Color(hex: "#4F6BF0").opacity(0.13) : Color(hex: "#4F6BF0").opacity(0.065)
    }

    var hoverRowTint: Color {
        isDark ? Color.white.opacity(0.04) : Color(hex: "#1F2636").opacity(0.03)
    }

    // Accent tones
    var navyKnot: Color { Color(hex: "#3B4255") }
    var coralRed: Color { Color(hex: "#DF5A49") }
    var indigo: Color { Color(hex: "#4F6BF0") }
    var amber: Color { Color(hex: "#D98A2B") }
    var emerald: Color { Color(hex: "#22A45D") }
    var crimson: Color { Color(hex: "#D13B3B") }
    var linenStone: Color { Color(hex: "#8B7960") }

    // Console ink tones
    var consoleBg: Color { Color(hex: "#131824") }
    var consoleHeaderBg: Color { Color(hex: "#1A2131") }
    var consoleBorder: Color { Color.white.opacity(0.10) }

    static func resolve(theme: KnottyTheme, systemIsDark: Bool) -> KnottyPalette {
        switch theme {
        case .light: return KnottyPalette(isDark: false)
        case .dark: return KnottyPalette(isDark: true)
        case .system: return KnottyPalette(isDark: systemIsDark)
        }
    }
}

// MARK: - Layout Metrics

enum KnottyMetrics {
    // Surface 1 — Standalone Floating Braided Cord
    static let cordColumnWidth: CGFloat = 92
    static let outerPaddingH: CGFloat = 18
    static let outerPaddingTop: CGFloat = 8
    static let outerPaddingBottom: CGFloat = 18
    static let collapsedBubbleWidth: CGFloat = 308
    static let collapsedWindowWidth: CGFloat = cordColumnWidth + collapsedBubbleWidth + outerPaddingH * 2
    static let minCollapsedPanelHeight: CGFloat = 296

    // Surface 2 — Per-Task Independent Movable & Resizable Detail Window
    static let taskWindowDefaultWidth: CGFloat = 680
    static let taskWindowDefaultHeight: CGFloat = 580
    static let taskWindowMinWidth: CGFloat = 520
    static let taskWindowMinHeight: CGFloat = 440
    static let taskWindowDefaultSize = CGSize(width: taskWindowDefaultWidth, height: taskWindowDefaultHeight)
    static let taskWindowMinSize = CGSize(width: taskWindowMinWidth, height: taskWindowMinHeight)
    static let taskWindowCornerRadius: CGFloat = 16
    static let taskWindowCascadeStep: CGFloat = 28

    // Surface 3 — Sleek Compact Task Hub / Overview Window
    static let workspaceDefaultWidth: CGFloat = 460
    static let workspaceDefaultHeight: CGFloat = 600
    static let workspaceMinWidth: CGFloat = 380
    static let workspaceMinHeight: CGFloat = 420
    static let workspaceDefaultSize = CGSize(width: workspaceDefaultWidth, height: workspaceDefaultHeight)
    static let workspaceMinSize = CGSize(width: workspaceMinWidth, height: workspaceMinHeight)
    static let workspaceCornerRadius: CGFloat = 16

    // Surface 4 — Standalone Independent New Task Window
    static let createTaskModalWidth: CGFloat = 580
    static let createTaskModalCornerRadius: CGFloat = 16

    // Embedded Terminal & Card Metrics
    static let compactTerminalHeight: CGFloat = 260
    static let wideTerminalHeight: CGFloat = 340
    static let cardCornerRadius: CGFloat = 16
    static let defaultAvailableScreenHeight: CGFloat = 920

    static let stageCoordinateSpace = "KnottyStageSpace"

    static func cordX(isLeftDock: Bool) -> CGFloat {
        isLeftDock ? 34 : 58
    }
}
