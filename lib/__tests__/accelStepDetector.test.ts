import {
  accelImpliedTotal,
  createAccelDetector,
  feedAccelSample,
  ACCEL_LEAD_CAP_STEPS,
  type AccelSample,
} from '../accelStepDetector';

/**
 * Synthetic walking signal: phone in hand, magnitude oscillates
 * 1g ± 0.35g at the given cadence, sampled every 50ms (20Hz).
 * Each oscillation cycle is one step.
 */
function walkingSamples(steps: number, cadenceHz = 1.8, startAt = 0): AccelSample[] {
  const samples: AccelSample[] = [];
  const durationMs = (steps / cadenceHz) * 1000;
  for (let t = 0; t <= durationMs; t += 50) {
    const phase = (t / 1000) * cadenceHz * Math.PI * 2;
    const magnitude = 1 + 0.35 * Math.sin(phase);
    samples.push({ x: 0, y: 0, z: magnitude, t: startAt + t });
  }
  return samples;
}

function stillSamples(durationMs: number, startAt = 0): AccelSample[] {
  const samples: AccelSample[] = [];
  for (let t = 0; t <= durationMs; t += 50) {
    samples.push({ x: 0.01, y: -0.01, z: 1, t: startAt + t });
  }
  return samples;
}

function run(samples: AccelSample[]): number {
  const state = createAccelDetector();
  for (const s of samples) feedAccelSample(state, s);
  return state.steps;
}

describe('accelStepDetector', () => {
  it('counts a sustained walking bout approximately', () => {
    const counted = run(walkingSamples(30));
    // Peak detection on a synthetic sine: allow ±20% for bout hold-back
    // at the edges, but it must be in the walking ballpark.
    expect(counted).toBeGreaterThanOrEqual(24);
    expect(counted).toBeLessThanOrEqual(33);
  });

  it('counts nothing while the phone is still', () => {
    expect(run(stillSamples(10_000))).toBe(0);
  });

  it('ignores isolated bumps (unproven bout)', () => {
    const samples = [
      ...stillSamples(2_000, 0),
      ...walkingSamples(2, 1.8, 2_050),
      ...stillSamples(3_000, 4_000),
    ];
    expect(run(samples)).toBe(0);
  });

  it('credits held bout steps once the bout proves itself', () => {
    const counted = run(walkingSamples(10));
    expect(counted).toBeGreaterThanOrEqual(8);
  });

  it('refractory period caps absurd cadence', () => {
    // 10Hz shaking for 5s = 50 oscillations; at most ~3.3/s can count.
    const counted = run(walkingSamples(50, 10));
    expect(counted).toBeLessThanOrEqual(20);
  });

  it('resumes counting after a pause (new bout)', () => {
    const first = walkingSamples(12, 1.8, 0);
    const pause = stillSamples(5_000, 7_000);
    const second = walkingSamples(12, 1.8, 12_050);
    const counted = run([...first, ...pause, ...second]);
    expect(counted).toBeGreaterThanOrEqual(18);
    expect(counted).toBeLessThanOrEqual(27);
  });

  it('ignores out-of-order samples', () => {
    const state = createAccelDetector();
    feedAccelSample(state, { x: 0, y: 0, z: 1.4, t: 1000 });
    const before = state.lastSampleAt;
    feedAccelSample(state, { x: 0, y: 0, z: 1.4, t: 500 });
    expect(state.lastSampleAt).toBe(before);
  });
});

describe('accelImpliedTotal', () => {
  it('returns null without an anchor', () => {
    expect(accelImpliedTotal(null, 10, 100)).toBeNull();
  });

  it('adds detected steps to the anchor', () => {
    expect(accelImpliedTotal(100, 25, 130)).toBe(125);
  });

  it('caps the lead over the authoritative total', () => {
    expect(accelImpliedTotal(100, 500, 120)).toBe(120 + ACCEL_LEAD_CAP_STEPS);
  });

  it('is uncapped when no authoritative source answered', () => {
    expect(accelImpliedTotal(100, 500, null)).toBe(600);
  });

  it('never goes below the anchor', () => {
    expect(accelImpliedTotal(100, 0, 90)).toBe(100);
  });
});
