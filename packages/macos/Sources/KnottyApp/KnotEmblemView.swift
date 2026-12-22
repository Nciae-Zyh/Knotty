import AppKit
import SwiftUI

/// Tactile diagonal reef-knot vector emblem matching Knotty's macOS icon badge.
struct KnotEmblemView: View {
    var size: CGFloat = 22
    var showTile: Bool = true
    var isDark: Bool = false

    var body: some View {
        Group {
            if showTile {
                emblemCanvas
                    .frame(width: size, height: size)
                    .padding(6)
                    .background(
                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                            .fill(isDark ? Color.white.opacity(0.10) : Color.white.opacity(0.92))
                            .shadow(color: Color.black.opacity(isDark ? 0.28 : 0.08), radius: 4, y: 1.5)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                            .strokeBorder(
                                isDark ? Color.white.opacity(0.16) : Color.black.opacity(0.06),
                                lineWidth: 0.75
                            )
                    )
            } else {
                emblemCanvas
                    .frame(width: size, height: size)
            }
        }
    }

    private var emblemCanvas: some View {
        Canvas { context, canvasSize in
            let s = min(canvasSize.width, canvasSize.height) / 32.0
            let ox = (canvasSize.width - 32.0 * s) / 2.0
            let oy = (canvasSize.height - 32.0 * s) / 2.0
            func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
                CGPoint(x: ox + x * s, y: oy + y * s)
            }

            let grad = GraphicsContext.Shading.linearGradient(
                Gradient(colors: isDark
                    ? [Color(hex: "#D7DFEF"), Color(hex: "#9EAAC5"), Color(hex: "#C5D0E6")]
                    : [Color(hex: "#353D52"), Color(hex: "#566078"), Color(hex: "#2B3245")]),
                startPoint: pt(4, 28),
                endPoint: pt(28, 4)
            )
            let strokeStyle = StrokeStyle(lineWidth: 3.7 * s, lineCap: .round, lineJoin: .round)

            var tails = Path()
            tails.move(to: pt(4.5, 27.5))
            tails.addLine(to: pt(11.3, 20.7))
            tails.move(to: pt(20.7, 11.3))
            tails.addLine(to: pt(27.5, 4.5))
            context.stroke(tails, with: grad, style: strokeStyle)

            var upperLoop = Path()
            upperLoop.move(to: pt(11, 21))
            upperLoop.addCurve(to: pt(11, 11), control1: pt(7.6, 18.2), control2: pt(7.6, 13.8))
            upperLoop.addCurve(to: pt(21, 11), control1: pt(13.8, 7.6), control2: pt(18.2, 7.6))
            context.stroke(upperLoop, with: grad, style: strokeStyle)

            var lowerLoop = Path()
            lowerLoop.move(to: pt(21, 11))
            lowerLoop.addCurve(to: pt(21, 21), control1: pt(24.4, 13.8), control2: pt(24.4, 18.2))
            lowerLoop.addCurve(to: pt(11, 21), control1: pt(18.2, 24.4), control2: pt(13.8, 24.4))
            context.stroke(lowerLoop, with: grad, style: strokeStyle)

            var glint = Path()
            glint.move(to: pt(12.2, 19.8))
            glint.addLine(to: pt(19.8, 12.2))
            context.stroke(
                glint,
                with: .color(Color.white.opacity(isDark ? 0.35 : 0.65)),
                style: StrokeStyle(lineWidth: 1.4 * s, lineCap: .round)
            )

            var cross = Path()
            cross.move(to: pt(12.8, 12.8))
            cross.addCurve(to: pt(19.2, 19.2), control1: pt(15.1, 15.1), control2: pt(16.9, 16.9))
            context.stroke(cross, with: grad, style: StrokeStyle(lineWidth: 3.6 * s, lineCap: .round))
        }
    }
}

/// CoreGraphics template braided-knot icon for macOS Menu Bar (`NSStatusItem`).
@MainActor
enum MenuBarIconRenderer {
    static func makeTemplateImage(size: CGFloat = 18) -> NSImage {
        let img = NSImage(size: NSSize(width: size, height: size), flipped: true) { rect in
            guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
            let s = min(rect.width, rect.height) / 32.0
            let ox = (rect.width - 32.0 * s) / 2.0
            let oy = (rect.height - 32.0 * s) / 2.0
            func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
                CGPoint(x: ox + x * s, y: oy + y * s)
            }

            ctx.setStrokeColor(NSColor.labelColor.cgColor)
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)
            ctx.setLineWidth(3.4 * s)

            // Diagonal cord tails
            ctx.beginPath()
            ctx.move(to: pt(4.5, 27.5))
            ctx.addLine(to: pt(11.2, 20.8))
            ctx.move(to: pt(20.8, 11.2))
            ctx.addLine(to: pt(27.5, 4.5))
            ctx.strokePath()

            // Upper braided loop
            ctx.beginPath()
            ctx.move(to: pt(11, 21))
            ctx.addCurve(to: pt(11, 11), control1: pt(7.8, 18.2), control2: pt(7.8, 13.8))
            ctx.addCurve(to: pt(21, 11), control1: pt(13.8, 7.8), control2: pt(18.2, 7.8))
            ctx.strokePath()

            // Lower braided loop
            ctx.beginPath()
            ctx.move(to: pt(21, 11))
            ctx.addCurve(to: pt(21, 21), control1: pt(24.2, 13.8), control2: pt(24.2, 18.2))
            ctx.addCurve(to: pt(11, 21), control1: pt(18.2, 24.2), control2: pt(13.8, 24.2))
            ctx.strokePath()

            // Center cross lock
            ctx.setLineWidth(3.2 * s)
            ctx.beginPath()
            ctx.move(to: pt(13.2, 13.2))
            ctx.addLine(to: pt(18.8, 18.8))
            ctx.strokePath()

            return true
        }
        img.isTemplate = true
        return img
    }
}
