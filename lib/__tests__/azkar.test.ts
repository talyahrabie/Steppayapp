import { azkarSetForDate } from '../azkar';

describe('azkarSetForDate', () => {
  it('rotates daily and is stable within a day', () => {
    const a = azkarSetForDate('2026-12-21');
    const b = azkarSetForDate('2026-12-21');
    const c = azkarSetForDate('2026-12-22');
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });

  it('every set has 3 azkar with positive counts', () => {
    for (let d = 1; d <= 8; d++) {
      const set = azkarSetForDate(`2026-12-0${d}`);
      expect(set.length).toBe(3);
      for (const item of set) expect(item.count).toBeGreaterThan(0);
    }
  });
});
