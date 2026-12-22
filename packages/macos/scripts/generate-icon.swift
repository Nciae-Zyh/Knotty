#!/usr/bin/env swift
import AppKit
import CoreGraphics
import Foundation

// Generates Knotty's macOS AppIcon.icns programmatically with Retina crispness.
// Usage: swift generate-icon.swift [output-icns-path]

let outputPath: String = CommandLine.arguments.count > 1
    ? CommandLine.arguments[1]
    : FileManager.default.currentDirectoryPath + "/AppIcon.icns"

let outputURL = URL(fileURLWithPath: outputPath)
let tempDir = FileManager.default.temporaryDirectory
    .appendingPathComponent("knotty-icon-\(UUID().uuidString)", isDirectory: true)
let iconsetURL = tempDir.appendingPathComponent("AppIcon.iconset", isDirectory: true)

try FileManager.default.createDirectory(at: iconsetURL, withIntermediateDirectories: true)
defer {
    try? FileManager.default.removeItem(at: tempDir)
}

func color(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1.0) -> CGColor {
    CGColor(srgbRed: r / 255.0, green: g / 255.0, blue: b / 255.0, alpha: a)
}

func renderIconPNG(pixels: Int) -> Data {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: pixels,
        pixelsHigh: pixels,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    )!
    rep.size = NSSize(width: pixels, height: pixels)

    NSGraphicsContext.saveGraphicsState()
    let nsCtx = NSGraphicsContext(bitmapImageRep: rep)!
    NSGraphicsContext.current = nsCtx
    let ctx = nsCtx.cgContext

    let size = CGFloat(pixels)
    // Flip to top-left origin so curves match SwiftUI emblem math cleanly
    ctx.translateBy(x: 0, y: size)
    ctx.scaleBy(x: 1, y: -1)
    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)

    let pad = size * 0.085
    let tileRect = CGRect(x: pad, y: pad, width: size - pad * 2, height: size - pad * 2)
    let cornerRadius = tileRect.width * 0.228
    let tilePath = CGPath(roundedRect: tileRect, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)

    // 1. Soft icon drop shadow
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -size * 0.022),
        blur: size * 0.045,
        color: color(18, 22, 34, 0.28)
    )
    ctx.addPath(tilePath)
    ctx.setFillColor(color(248, 245, 239))
    ctx.fillPath()
    ctx.restoreGState()

    // 2. Warm pearl-linen gradient inside squircle
    ctx.saveGState()
    ctx.addPath(tilePath)
    ctx.clip()

    let bgColors = [
        color(255, 253, 249),
        color(243, 237, 227),
        color(228, 218, 202),
    ] as CFArray
    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
    let bgGrad = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 0.56, 1.0])!
    ctx.drawLinearGradient(
        bgGrad,
        start: CGPoint(x: tileRect.minX, y: tileRect.minY),
        end: CGPoint(x: tileRect.maxX, y: tileRect.maxY),
        options: []
    )

    // Subtle top specular highlight band
    let sheenColors = [
        color(255, 255, 255, 0.72),
        color(255, 255, 255, 0.0),
    ] as CFArray
    let sheenGrad = CGGradient(colorsSpace: colorSpace, colors: sheenColors, locations: [0.0, 1.0])!
    ctx.drawLinearGradient(
        sheenGrad,
        start: CGPoint(x: size * 0.5, y: tileRect.minY),
        end: CGPoint(x: size * 0.5, y: tileRect.minY + tileRect.height * 0.44),
        options: []
    )
    ctx.restoreGState()

    // Crisp rim border
    ctx.addPath(tilePath)
    ctx.setStrokeColor(color(255, 255, 255, 0.85))
    ctx.setLineWidth(max(1.0, size * 0.012))
    ctx.strokePath()

    ctx.addPath(tilePath)
    ctx.setStrokeColor(color(42, 49, 66, 0.14))
    ctx.setLineWidth(max(0.75, size * 0.008))
    ctx.strokePath()

    // 3. Signature Diagonal Reef Knot Emblem (charcoal-navy + warm linen + coral highlight strand)
    let emblemInset = size * 0.19
    let emblemSize = size - emblemInset * 2
    let s = emblemSize / 32.0
    func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
        CGPoint(x: emblemInset + x * s, y: emblemInset + y * s)
    }

    func strokePath(_ path: CGPath, width: CGFloat, strokeColor: CGColor, dash: [CGFloat]? = nil) {
        ctx.saveGState()
        ctx.addPath(path)
        ctx.setLineWidth(width)
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        if let dash {
            ctx.setLineDash(phase: 0, lengths: dash)
        }
        ctx.setStrokeColor(strokeColor)
        ctx.strokePath()
        ctx.restoreGState()
    }

    // Build knot paths
    let tails = CGMutablePath()
    tails.move(to: pt(4.5, 27.5))
    tails.addLine(to: pt(11.3, 20.7))
    tails.move(to: pt(20.7, 11.3))
    tails.addLine(to: pt(27.5, 4.5))

    let upperLoop = CGMutablePath()
    upperLoop.move(to: pt(11, 21))
    upperLoop.addCurve(to: pt(11, 11), control1: pt(7.6, 18.2), control2: pt(7.6, 13.8))
    upperLoop.addCurve(to: pt(21, 11), control1: pt(13.8, 7.6), control2: pt(18.2, 7.6))

    let lowerLoop = CGMutablePath()
    lowerLoop.move(to: pt(21, 11))
    lowerLoop.addCurve(to: pt(21, 21), control1: pt(24.4, 13.8), control2: pt(24.4, 18.2))
    lowerLoop.addCurve(to: pt(11, 21), control1: pt(18.2, 24.4), control2: pt(13.8, 24.4))

    let centerCross = CGMutablePath()
    centerCross.move(to: pt(12.8, 12.8))
    centerCross.addCurve(to: pt(19.2, 19.2), control1: pt(15.1, 15.1), control2: pt(16.9, 16.9))

    let coralAccent = CGMutablePath()
    coralAccent.move(to: pt(21, 11))
    coralAccent.addCurve(to: pt(21, 21), control1: pt(24.4, 13.8), control2: pt(24.4, 18.2))

    // Drop shadow layer for dimensional relief
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -size * 0.018),
        blur: size * 0.032,
        color: color(20, 26, 40, 0.28)
    )
    let outlineW = 4.4 * s
    strokePath(tails, width: outlineW, strokeColor: color(28, 33, 47))
    strokePath(upperLoop, width: outlineW, strokeColor: color(28, 33, 47))
    strokePath(lowerLoop, width: outlineW, strokeColor: color(28, 33, 47))
    strokePath(centerCross, width: outlineW, strokeColor: color(28, 33, 47))
    ctx.restoreGState()

    // Core charcoal-navy braided strands
    let coreW = 3.15 * s
    strokePath(tails, width: coreW, strokeColor: color(59, 66, 85))
    strokePath(upperLoop, width: coreW, strokeColor: color(65, 74, 96))
    strokePath(lowerLoop, width: coreW, strokeColor: color(52, 60, 79))

    // Signature coral-red priority thread woven through right loop
    strokePath(coralAccent, width: 2.35 * s, strokeColor: color(223, 90, 73))
    strokePath(coralAccent, width: 0.9 * s, strokeColor: color(247, 156, 143, 0.78), dash: [1.5 * s, 2.0 * s])

    // Over-strand center cinch
    strokePath(centerCross, width: 3.3 * s, strokeColor: color(75, 85, 110))

    // Braided linen fiber glints
    strokePath(tails, width: 0.95 * s, strokeColor: color(166, 179, 206, 0.52), dash: [1.4 * s, 2.0 * s])
    strokePath(upperLoop, width: 1.0 * s, strokeColor: color(182, 194, 218, 0.56), dash: [1.5 * s, 2.1 * s])
    strokePath(centerCross, width: 1.0 * s, strokeColor: color(236, 241, 250, 0.62), dash: [1.3 * s, 1.8 * s])

    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

let specs: [(name: String, pixels: Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

for spec in specs {
    let data = renderIconPNG(pixels: spec.pixels)
    let fileURL = iconsetURL.appendingPathComponent(spec.name)
    try data.write(to: fileURL, options: .atomic)
}

try FileManager.default.createDirectory(
    at: outputURL.deletingLastPathComponent(),
    withIntermediateDirectories: true
)

let proc = Process()
proc.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
proc.arguments = ["-c", "icns", iconsetURL.path, "-o", outputURL.path]
try proc.run()
proc.waitUntilExit()

guard proc.terminationStatus == 0 else {
    fputs("iconutil failed with exit code \(proc.terminationStatus)\n", stderr)
    exit(proc.terminationStatus)
}

print("[icon] generated \(outputURL.path)")
