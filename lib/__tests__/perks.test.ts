import { applyStreakShields, isBoostActive } from '../perks';

const GOAL = 10000;
// 2026-12-15 .. 2026-12-21 window
const hist = (entries: Record<string, number>) => entries;

describe('applyStreakShields', () => {
  it('no shields: a missed day breaks the run', () => {
    const r = applyStreakShields(
      hist({ '2026-12-18': GOAL, '2026-12-19': 100, '2026-12-20': GOAL }),
      [], 0, '2026-12-21'
    );
    expect(r.bestStreak).toBe(1);
    expect(r.shieldsLeft).toBe(0);
    expect(r.changed).toBe(false);
  });

  it('a shield covers one missed day inside a run', () => {
    const r = applyStreakShields(
      hist({ '2026-12-18': GOAL, '2026-12-19': 100, '2026-12-20': GOAL }),
      [], 1, '2026-12-21'
    );
    expect(r.bestStreak).toBe(3);
    expect(r.shieldedDates).toEqual(['2026-12-19']);
    expect(r.shieldsLeft).toBe(0);
    expect(r.changed).toBe(true);
  });

  it('already-shielded days do not consume another shield', () => {
    const r = applyStreakShields(
      hist({ '2026-12-18': GOAL, '2026-12-19': 100, '2026-12-20': GOAL }),
      ['2026-12-19'], 1, '2026-12-21'
    );
    expect(r.bestStreak).toBe(3);
    expect(r.shieldsLeft).toBe(1);
    expect(r.changed).toBe(false);
  });

  it('today never consumes a shield (day not over)', () => {
    const r = applyStreakShields(
      hist({ '2026-12-20': GOAL, '2026-12-21': 10 }),
      [], 1, '2026-12-21'
    );
    expect(r.shieldedDates).toEqual([]);
    expect(r.shieldsLeft).toBe(1);
    expect(r.currentStreak).toBe(1);
  });

  it('a gap day with no history entry counts as missed', () => {
    const r = applyStreakShields(
      hist({ '2026-12-18': GOAL, '2026-12-20': GOAL }),
      [], 1, '2026-12-21'
    );
    expect(r.shieldedDates).toEqual(['2026-12-19']);
    expect(r.bestStreak).toBe(3);
  });
});

describe('isBoostActive', () => {
  it('true inside the window, false after', () => {
    expect(isBoostActive(2000, 1000)).toBe(true);
    expect(isBoostActive(1000, 2000)).toBe(false);
    expect(isBoostActive(0, 1000)).toBe(false);
  });
});
