/**
 * Pure Web Audio API tactile foley synthesizer for braided-cord interactions.
 * Produces organic, unobtrusive linen-tension & wooden click sounds with zero
 * external audio files.
 */

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playFilteredFiberBurst(
  ctx: AudioContext,
  startTime: number,
  durationSec: number,
  centerFreq: number,
  gainPeak: number,
): void {
  const frameCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, frameCount, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < frameCount; i++) {
    const env = Math.sin((i / frameCount) * Math.PI);
    channel[i] = (Math.random() * 2 - 1) * env;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(centerFreq, startTime);
  filter.Q.setValueAtTime(2.6, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.exponentialRampToValueAtTime(gainPeak, startTime + durationSec * 0.25);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

  noise.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  noise.start(startTime);
  noise.stop(startTime + durationSec);
}

/** Tactile knot-cinch sound when completing or adding a knot. */
export function playTieSound(enabled: boolean): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  // Soft braided-fiber rustle
  playFilteredFiberBurst(ctx, now, 0.065, 1350, 0.055);

  // Subtle warm wooden settle thump
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(340, now + 0.015);
  osc.frequency.exponentialRampToValueAtTime(175, now + 0.085);

  gain.gain.setValueAtTime(0.0001, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.065, now + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now + 0.015);
  osc.stop(now + 0.1);
}

/** Airy release sound when untying a completed knot back to an open loop. */
export function playUntieSound(enabled: boolean): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  playFilteredFiberBurst(ctx, now, 0.055, 1750, 0.04);

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(240, now);
  osc.frequency.exponentialRampToValueAtTime(390, now + 0.075);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.045, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.085);
}

/** Warm two-tone woven pulse when dispatching an agent task. */
export function playDispatchSound(enabled: boolean): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = [440, 587.33];
  notes.forEach((freq, i) => {
    const start = now + i * 0.055;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.045, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.11);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.12);
  });
}

/** Delicate crisp snip when clearing completed knots with the scissors button. */
export function playSnipSound(enabled: boolean): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  playFilteredFiberBurst(ctx, now, 0.04, 3400, 0.075);
  playFilteredFiberBurst(ctx, now + 0.05, 0.035, 2900, 0.055);
}
