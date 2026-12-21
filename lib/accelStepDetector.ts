// ─────────────────────────────────────────────────────────────────────────────
// Pure accelerometer step detector (counter-liveness fallback, v3).
//
// WHY: on iOS both pedometer sources (watchStepCount stream and the
// getStepCountAsync day total) derive from CMPedometer, and Ahmed's
// 2026-12-21 phone test showed them stalling together in Expo Go —
// the counter moved for the first steps, then froze. The accelerometer
// is an independent sensor path (expo-sensors Accelerometer, available
// in Expo Go) that cannot stall with CMPedometer, so its detected
// steps act as a third lower bound for the day total (see
// lib/stepEngine.ts): the counter advances whenever ANY source
// advances. The hook caps how far the accelerometer-implied total may
// lead the authoritative totals, so detector overcounting (shaking,
// vehicle vibration) can never run away with the day total, and the
// authoritative totals re-anchor it whenever they advance.
//
// ALGORITHM (classic peak detection on gravity-removed magnitude):
//   1. magnitude = sqrt(x²+y²+z²) in g units.
//   2. gravity estimate = low-pass filter of magnitude (alpha 0.1);
//      dynamic = magnitude − gravity removes the static 1g component
//      regardless of phone orientation.
//   3. A step is a dynamic peak above an adaptive threshold
//      (max(0.12g, 0.6 × recent peak average)) followed by a fall
//      below half the threshold, with a 300ms refractory period —
//      human walking cadence is ~1–2.5 steps/s, so anything faster
//      than ~3.3 steps/s is not walking.
//   4. Sustained-cadence gate: isolated peaks (phone picked up, one
//      bump) do not count. Steps are credited in bouts: the first
//      MIN_BOUT_STEPS peaks of a bout are held, then credited
//      together once the bout proves itself, and later peaks credit
//      immediately while the bout continues (gap ≤ 2s between peaks).
//
// Everything here is pure and clock-injected (samples carry their own
// timestamps) so it is unit-testable without a device.
// ─────────────────────────────────────────────────────────────────────────────

export interface AccelSample {
  x: number;
  y: number;
  z: number;
  /** Epoch ms of the sample. */
  t: number;
}

export interface AccelDetectorState {
  /** Credited steps since the detector was created/reset. */
  steps: number;
  /** Low-pass gravity estimate (g). */
  gravity: number;
  /** Whether we are currently above the peak threshold. */
  aboveThreshold: boolean;
  /** Highest dynamic value seen in the current excursion. */
  excursionPeak: number;
  /** Epoch ms of the last credited/held peak. */
  lastPeakAt: number;
  /** Peaks held in the current unproven bout. */
  boutHeld: number;
  /** Whether the current bout has proven itself (≥ MIN_BOUT_STEPS). */
  boutProven: boolean;
  /** Rolling average of recent excursion peaks (adaptive threshold). */
  recentPeakAvg: number;
  /** Epoch ms of the last processed sample (diagnostics). */
  lastSampleAt: number;
}

/** Minimum dynamic acceleration (g) that can be a step peak. */
export const ACCEL_MIN_PEAK_G = 0.12;
/** Refractory period: peaks closer than this are one step at most. */
export const ACCEL_REFRACTORY_MS = 300;
/** Peaks needed before a bout's steps are credited. */
export const ACCEL_MIN_BOUT_STEPS = 4;
/** Max gap between peaks for them to belong to the same bout. */
export const ACCEL_BOUT_GAP_MS = 2_000;

export function createAccelDetector(): AccelDetectorState {
  return {
    steps: 0,
    gravity: 1,
    aboveThreshold: false,
    excursionPeak: 0,
    lastPeakAt: 0,
    boutHeld: 0,
    boutProven: false,
    recentPeakAvg: 0,
    lastSampleAt: 0,
  };
}

function adaptiveThreshold(state: AccelDetectorState): number {
  return Math.max(ACCEL_MIN_PEAK_G, 0.6 * state.recentPeakAvg);
}

/**
 * Feed one accelerometer sample. Mutates and returns the state;
 * `state.steps` is the credited step count so far. Samples must
 * arrive in timestamp order; out-of-order samples are ignored.
 */
export function feedAccelSample(
  state: AccelDetectorState,
  sample: AccelSample
): AccelDetectorState {
  if (sample.t < state.lastSampleAt) return state;
  state.lastSampleAt = sample.t;

  const magnitude = Math.sqrt(
    sample.x * sample.x + sample.y * sample.y + sample.z * sample.z
  );
  // Low-pass gravity estimate; alpha 0.1 at ~20Hz tracks orientation
  // changes within ~0.5s without eating the step signal (~2Hz).
  state.gravity += 0.1 * (magnitude - state.gravity);
  const dynamic = magnitude - state.gravity;
  const threshold = adaptiveThreshold(state);

  if (!state.aboveThreshold) {
    if (dynamic > threshold) {
      state.aboveThreshold = true;
      state.excursionPeak = dynamic;
    }
    return state;
  }

  // Above threshold: track the excursion peak until the signal falls
  // back below half the threshold — that completes one peak.
  if (dynamic > state.excursionPeak) state.excursionPeak = dynamic;
  if (dynamic >= threshold * 0.5) return state;

  state.aboveThreshold = false;
  const peak = state.excursionPeak;
  state.excursionPeak = 0;

  // Refractory: too soon after the previous peak → same step.
  if (sample.t - state.lastPeakAt < ACCEL_REFRACTORY_MS) return state;

  // Update the adaptive threshold from real peaks only.
  state.recentPeakAvg =
    state.recentPeakAvg === 0
      ? peak
      : 0.8 * state.recentPeakAvg + 0.2 * peak;

  // Bout logic: a long silence ends the bout (held peaks are dropped —
  // they were bumps, not walking).
  if (sample.t - state.lastPeakAt > ACCEL_BOUT_GAP_MS) {
    state.boutHeld = 0;
    state.boutProven = false;
  }
  state.lastPeakAt = sample.t;

  if (state.boutProven) {
    state.steps += 1;
    return state;
  }
  state.boutHeld += 1;
  if (state.boutHeld >= ACCEL_MIN_BOUT_STEPS) {
    state.steps += state.boutHeld;
    state.boutHeld = 0;
    state.boutProven = true;
  }
  return state;
}

/**
 * How far the accelerometer-implied total may lead the best
 * authoritative total. Walking with a frozen CMPedometer: the display
 * keeps moving for this many steps, by which time the OS historical
 * total has in practice caught up and re-anchored the detector. The
 * cap bounds worst-case detector overcount of the day total.
 */
export const ACCEL_LEAD_CAP_STEPS = 60;

/**
 * Accelerometer-implied day total, lead-capped against the best
 * authoritative total. `authoritativeBest` is null when no
 * authoritative source has answered yet — then the implied total is
 * trusted uncapped (it is the only source). Returns null when the
 * detector has no anchor yet.
 */
export function accelImpliedTotal(
  anchorAccounted: number | null,
  detectedSinceAnchor: number,
  authoritativeBest: number | null
): number | null {
  if (anchorAccounted === null) return null;
  const implied = anchorAccounted + Math.max(0, Math.floor(detectedSinceAnchor));
  if (authoritativeBest === null) return implied;
  return Math.min(implied, Math.max(0, Math.floor(authoritativeBest)) + ACCEL_LEAD_CAP_STEPS);
}
