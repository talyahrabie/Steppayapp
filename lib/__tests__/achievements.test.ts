import {
  BADGES,
  evaluateBadges,
  longestGoalStreak,
  metricValue,
} from '../achievements';

describe('longestGoalStreak', () => {
  it('returns 0 for empty history', () => {
    expect(longestGoalStreak({})).toBe(0);
  });

  it('counts consecutive goal days', () => {
    const history = {
      '2026-11-01': 12000,
      '2026-11-02': 10000,
      '2026-11-03': 15000,
    };
    expect(longestGoalStreak(history)).toBe(3);
  });

  it('a below-goal day breaks the run', () => {
    const history = {
      '2026-11-01': 12000,
      '2026-11-02': 4000,
      '2026-11-03': 15000,
      '2026-11-04': 11000,
    };
    expect(longestGoalStreak(history)).toBe(2);
  });

  it('a missing day breaks the run', () => {
    const history = {
      '2026-11-01': 12000,
      '2026-11-03': 15000,
      '2026-11-04': 11000,
    };
    expect(longestGoalStreak(history)).toBe(2);
  });

  it('handles month boundaries with real date arithmetic', () => {
    const history = {
      '2026-01-30': 10000,
      '2026-01-31': 10000,
      '2026-02-01': 10000,
      '2026-02-02': 9000,
    };
    expect(longestGoalStreak(history)).toBe(3);
  });

  it('keeps the best run, not the last', () => {
    const history = {
      '2026-03-01': 10000,
      '2026-03-02': 10000,
      '2026-03-03': 10000,
      '2026-03-04': 10000,
      '2026-03-10': 10000,
    };
    expect(longestGoalStreak(history)).toBe(4);
  });

  it('ignores malformed keys', () => {
    const history = { 'not-a-date': 99999, '2026-11-01': 10000 };
    expect(longestGoalStreak(history)).toBe(1);
  });
});

describe('evaluateBadges (cumulative basis)', () => {
  it('a fresh user has nothing unlocked and zero progress', () => {
    const states = evaluateBadges({ steps: 0, pointsEarned: 0, bestStreakDays: 0 });
    expect(states).toHaveLength(BADGES.length);
    expect(states.every((s) => !s.unlocked && s.progress === 0)).toBe(true);
  });

  it('step badges unlock on lifetime steps, not today', () => {
    const states = evaluateBadges({ steps: 5000, pointsEarned: 50, bestStreakDays: 0 });
    const byId = Object.fromEntries(states.map((s) => [s.id, s]));
    expect(byId.first_step.unlocked).toBe(true);
    expect(byId.walker.unlocked).toBe(true);
    expect(byId.warrior.unlocked).toBe(true);
    expect(byId.pro.unlocked).toBe(false);
    expect(byId.pro.progress).toBeCloseTo(0.5, 6);
  });

  it('distance badges derive from lifetime steps (0.762 m/step)', () => {
    // 65,617 steps ≈ 50.0 km
    const states = evaluateBadges({ steps: 65617, pointsEarned: 656, bestStreakDays: 0 });
    const byId = Object.fromEntries(states.map((s) => [s.id, s]));
    expect(byId.distance_5.unlocked).toBe(true);
    expect(byId.distance_50.unlocked).toBe(true);
    // 6,561 steps ≈ 5.0 km but far from 50 km
    const early = evaluateBadges({ steps: 6561, pointsEarned: 65, bestStreakDays: 0 });
    const earlyById = Object.fromEntries(early.map((s) => [s.id, s]));
    expect(earlyById.distance_5.unlocked).toBe(true);
    expect(earlyById.distance_50.unlocked).toBe(false);
    expect(earlyById.distance_50.progress).toBeGreaterThan(0.09);
    expect(earlyById.distance_50.progress).toBeLessThan(0.11);
  });

  it('points badge uses lifetime points earned (XP)', () => {
    const states = evaluateBadges({ steps: 0, pointsEarned: 100, bestStreakDays: 0 });
    const byId = Object.fromEntries(states.map((s) => [s.id, s]));
    expect(byId.points_100.unlocked).toBe(true);
    expect(byId.points_100.current).toBe(100);
  });

  it('streak badge uses the best goal-day streak', () => {
    const states = evaluateBadges({ steps: 0, pointsEarned: 0, bestStreakDays: 3 });
    const byId = Object.fromEntries(states.map((s) => [s.id, s]));
    expect(byId.streak_3.unlocked).toBe(true);
    const two = evaluateBadges({ steps: 0, pointsEarned: 0, bestStreakDays: 2 });
    expect(two.find((s) => s.id === 'streak_3')!.progress).toBeCloseTo(2 / 3, 6);
  });

  it('progress is clamped to 1 when far past the target', () => {
    const states = evaluateBadges({ steps: 999999, pointsEarned: 9999, bestStreakDays: 30 });
    expect(states.every((s) => s.progress === 1 && s.unlocked)).toBe(true);
  });

  it('metricValue maps each metric to its lifetime source', () => {
    const totals = { steps: 13123, pointsEarned: 131, bestStreakDays: 2 };
    expect(metricValue(totals, 'steps')).toBe(13123);
    expect(metricValue(totals, 'distanceKm')).toBeCloseTo(10.0, 1);
    expect(metricValue(totals, 'points')).toBe(131);
    expect(metricValue(totals, 'streakDays')).toBe(2);
  });
});
