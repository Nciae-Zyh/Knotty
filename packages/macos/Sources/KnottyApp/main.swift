import AppKit
import Foundation

// Parse optional `--verify-terminal` CLI flag for live SwiftTerm + tmux + Esc verification
let args = CommandLine.arguments
if args.contains("--verify-terminal") {
    do {
        try MainActor.assumeIsolated {
            try TerminalSelfTest.runLiveVerification()
        }
        exit(0)
    } catch {
        fputs("Terminal live verification failed: \(error.localizedDescription)\n", stderr)
        exit(1)
    }
}

// Parse optional `--snapshot-dir <path>` CLI flag for deterministic headless visual QA
if let idx = args.firstIndex(of: "--snapshot-dir") {
    let nextIdx = args.index(after: idx)
    guard nextIdx < args.endIndex else {
        fputs("Usage: Knotty --snapshot-dir <output-directory>\n", stderr)
        exit(2)
    }
    let outputDir = args[nextIdx]
    do {
        try MainActor.assumeIsolated {
            try SnapshotRenderer.renderAll(to: outputDir)
        }
        exit(0)
    } catch {
        fputs("Snapshot rendering failed: \(error.localizedDescription)\n", stderr)
        exit(1)
    }
}

// Launch native macOS accessory app (floating braided cord panel + menu bar status item)
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.setActivationPolicy(.accessory)
    app.run()
}
