import Foundation
#if canImport(AppKit)
import AppKit
#endif

/// Synthesizes and plays subtle tactile knot-tying foley audio purely in memory
/// (16-bit PCM WAV via `NSSound(data:)`), requiring zero bundled audio assets.
public final class SoundPlayer: @unchecked Sendable {
    public enum Kind: String, Sendable, CaseIterable {
        case tie
        case untie
        case dispatch
        case snip
    }

    public static let shared = SoundPlayer()

    private let lock = NSLock()
    private var cachedWAV: [Kind: Data] = [:]
    private var _isMutedForTesting: Bool

    public init(mutedForTesting: Bool = false) {
        let envMuted = ProcessInfo.processInfo.environment["KNOTTY_DISABLE_SOUND"] == "1"
        self._isMutedForTesting = mutedForTesting || envMuted
    }

    public var isMutedForTesting: Bool {
        get {
            lock.lock()
            defer { lock.unlock() }
            return _isMutedForTesting
        }
        set {
            lock.lock()
            _isMutedForTesting = newValue
            lock.unlock()
        }
    }

    public func play(_ kind: Kind, enabled: Bool) {
        guard enabled else { return }
        if isMutedForTesting { return }

        let wavData = wavData(for: kind)
        #if canImport(AppKit)
        DispatchQueue.main.async {
            guard let sound = NSSound(data: wavData) else { return }
            sound.volume = 0.72
            sound.play()
        }
        #else
        _ = wavData
        #endif
    }

    public func playTie(enabled: Bool) {
        play(.tie, enabled: enabled)
    }

    public func playUntie(enabled: Bool) {
        play(.untie, enabled: enabled)
    }

    public func playDispatch(enabled: Bool) {
        play(.dispatch, enabled: enabled)
    }

    public func playSnip(enabled: Bool) {
        play(.snip, enabled: enabled)
    }

    /// Returns cached 16-bit mono PCM WAV data for the requested tactile cue.
    public func wavData(for kind: Kind) -> Data {
        lock.lock()
        if let existing = cachedWAV[kind] {
            lock.unlock()
            return existing
        }
        lock.unlock()

        let generated = Self.synthesizeWAV(kind: kind)
        lock.lock()
        cachedWAV[kind] = generated
        lock.unlock()
        return generated
    }

    /// Pure deterministic PCM WAV generator (44.1 kHz, 16-bit signed mono).
    public static func synthesizeWAV(kind: Kind, sampleRate: Int = 44_100) -> Data {
        let durationSec: Double
        switch kind {
        case .tie: durationSec = 0.105
        case .untie: durationSec = 0.090
        case .dispatch: durationSec = 0.185
        case .snip: durationSec = 0.095
        }

        let frameCount = max(1, Int(Double(sampleRate) * durationSec))
        var samples = [Double](repeating: 0.0, count: frameCount)

        switch kind {
        case .tie:
            // Soft braided-fiber rustle + warm wooden settle thump
            addFilteredFiberBurst(
                into: &samples,
                sampleRate: sampleRate,
                startSec: 0.0,
                durationSec: 0.065,
                centerFreq: 1350,
                q: 2.6,
                gain: 0.14,
                seed: 0x4B4E_4F54_0001
            )
            addSweepOscillator(
                into: &samples,
                sampleRate: sampleRate,
                startSec: 0.015,
                durationSec: 0.080,
                startFreq: 340,
                endFreq: 175,
                gain: 0.22,
                triangle: true
            )

        case .untie:
            // Airy linen release + subtle upward lift
            addFilteredFiberBurst(
                into: &samples,
                sampleRate: sampleRate,
                startSec: 0.0,
                durationSec: 0.055,
                centerFreq: 1750,
                q: 2.6,
                gain: 0.11,
                seed: 0x4B4E_4F54_0002
            )
            addSweepOscillator(
                into: &samples,
                sampleRate: sampleRate,
                startSec: 0.0,
                durationSec: 0.080,
                startFreq: 240,
                endFreq: 390,
                gain: 0.16,
                triangle: false
            )

        case .dispatch:
            // Warm two-tone woven pulse (A4 -> D5)
            addSweepOscillator(
                into: &samples,
                sampleRate: sampleRate,
                startSec: 0.0,
                durationSec: 0.115,
                startFreq: 440.0,
                endFreq: 440.0,
                gain: 0.16,
                triangle: false
            )
            addSweepOscillator(
                into: &samples,
                sampleRate: sampleRate,
                startSec: 0.055,
                durationSec: 0.120,
                startFreq: 587.33,
                endFreq: 587.33,
                gain: 0.16,
                triangle: false
            )

        case .snip:
            // Crisp double scissors fiber snip
            addFilteredFiberBurst(
                into: &samples,
                sampleRate: sampleRate,
                startSec: 0.0,
                durationSec: 0.040,
                centerFreq: 3400,
                q: 2.8,
                gain: 0.22,
                seed: 0x4B4E_4F54_0003
            )
            addFilteredFiberBurst(
                into: &samples,
                sampleRate: sampleRate,
                startSec: 0.050,
                durationSec: 0.035,
                centerFreq: 2900,
                q: 2.8,
                gain: 0.17,
                seed: 0x4B4E_4F54_0004
            )
        }

        return encodePCM16MonoWAV(samples: samples, sampleRate: sampleRate)
    }

    // MARK: - DSP Helpers

    private static func addFilteredFiberBurst(
        into buffer: inout [Double],
        sampleRate: Int,
        startSec: Double,
        durationSec: Double,
        centerFreq: Double,
        q: Double,
        gain: Double,
        seed: UInt64
    ) {
        let startIdx = max(0, Int(startSec * Double(sampleRate)))
        let length = max(1, Int(durationSec * Double(sampleRate)))
        let endIdx = min(buffer.count, startIdx + length)
        guard startIdx < endIdx else { return }

        // Standard RBJ biquad bandpass coefficients
        let w0 = 2.0 * Double.pi * centerFreq / Double(sampleRate)
        let alpha = sin(w0) / (2.0 * q)
        let cosW0 = cos(w0)
        let a0 = 1.0 + alpha
        let b0 = alpha / a0
        let b1 = 0.0
        let b2 = -alpha / a0
        let a1 = (-2.0 * cosW0) / a0
        let a2 = (1.0 - alpha) / a0

        var x1 = 0.0, x2 = 0.0
        var y1 = 0.0, y2 = 0.0
        var rng = seed == 0 ? 1 : seed

        for i in 0..<(endIdx - startIdx) {
            rng ^= rng << 13
            rng ^= rng >> 7
            rng ^= rng << 17
            let white = (Double(rng & 0xFFFF_FFFF) / Double(0x7FFF_FFFF)) - 1.0
            let t = Double(i) / Double(length)
            let env = sin(t * Double.pi) * (t < 0.25 ? (t / 0.25) : pow(1.0 - (t - 0.25) / 0.75, 1.5))
            let x0 = white * env
            let y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
            x2 = x1
            x1 = x0
            y2 = y1
            y1 = y0
            buffer[startIdx + i] += y0 * gain
        }
    }

    private static func addSweepOscillator(
        into buffer: inout [Double],
        sampleRate: Int,
        startSec: Double,
        durationSec: Double,
        startFreq: Double,
        endFreq: Double,
        gain: Double,
        triangle: Bool
    ) {
        let startIdx = max(0, Int(startSec * Double(sampleRate)))
        let length = max(1, Int(durationSec * Double(sampleRate)))
        let endIdx = min(buffer.count, startIdx + length)
        guard startIdx < endIdx else { return }

        var phase = 0.0
        let ratio = endFreq / max(1.0, startFreq)

        for i in 0..<(endIdx - startIdx) {
            let t = Double(i) / Double(length)
            let freq = startFreq * pow(ratio, t)
            phase += (2.0 * Double.pi * freq) / Double(sampleRate)

            let wave: Double
            if triangle {
                let normalized = (phase / (2.0 * Double.pi)).truncatingRemainder(dividingBy: 1.0)
                wave = 2.0 * abs(2.0 * normalized - 1.0) - 1.0
            } else {
                wave = sin(phase)
            }

            let attack = min(1.0, t / 0.12)
            let decay = pow(max(0.0, 1.0 - t), 1.8)
            buffer[startIdx + i] += wave * attack * decay * gain
        }
    }

    private static func encodePCM16MonoWAV(samples: [Double], sampleRate: Int) -> Data {
        let numChannels: UInt16 = 1
        let bitsPerSample: UInt16 = 16
        let byteRate = UInt32(sampleRate) * UInt32(numChannels) * UInt32(bitsPerSample / 8)
        let blockAlign = numChannels * (bitsPerSample / 8)
        let dataByteCount = UInt32(samples.count * 2)
        let riffChunkSize = 36 + dataByteCount

        var data = Data(capacity: Int(44 + dataByteCount))
        data.append(contentsOf: [0x52, 0x49, 0x46, 0x46]) // "RIFF"
        data.appendLittleEndian(riffChunkSize)
        data.append(contentsOf: [0x57, 0x41, 0x56, 0x45]) // "WAVE"
        data.append(contentsOf: [0x66, 0x6D, 0x74, 0x20]) // "fmt "
        data.appendLittleEndian(UInt32(16))               // Subchunk1Size (PCM)
        data.appendLittleEndian(UInt16(1))                // AudioFormat = PCM
        data.appendLittleEndian(numChannels)
        data.appendLittleEndian(UInt32(sampleRate))
        data.appendLittleEndian(byteRate)
        data.appendLittleEndian(blockAlign)
        data.appendLittleEndian(bitsPerSample)
        data.append(contentsOf: [0x64, 0x61, 0x74, 0x61]) // "data"
        data.appendLittleEndian(dataByteCount)

        for sample in samples {
            let clamped = max(-1.0, min(1.0, sample))
            let intSample = Int16((clamped * 32_767.0).rounded())
            data.appendLittleEndian(intSample)
        }
        return data
    }
}

private extension Data {
    mutating func appendLittleEndian<T: FixedWidthInteger>(_ value: T) {
        var le = value.littleEndian
        Swift.withUnsafeBytes(of: &le) { ptr in
            append(contentsOf: ptr)
        }
    }
}
