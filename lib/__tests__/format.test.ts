import { formatNumber, pointsLabel, formatDate } from '../format';

describe('formatNumber', () => {
  it('groups thousands in both languages with Western digits', () => {
    expect(formatNumber(10000, 'en')).toBe('10,000');
    expect(formatNumber(10000, 'ar')).toBe('10,000');
    expect(formatNumber(1234567, 'en')).toBe('1,234,567');
  });
});

describe('pointsLabel', () => {
  it('pluralizes English', () => {
    expect(pointsLabel(1, 'en')).toBe('1 point');
    expect(pointsLabel(0, 'en')).toBe('0 points');
    expect(pointsLabel(250, 'en')).toBe('250 points');
  });

  it('follows Arabic plural rules', () => {
    expect(pointsLabel(1, 'ar')).toBe('نقطة واحدة');
    expect(pointsLabel(2, 'ar')).toBe('نقطتان');
    expect(pointsLabel(5, 'ar')).toBe('5 نقاط');
    expect(pointsLabel(10, 'ar')).toBe('10 نقاط');
    expect(pointsLabel(11, 'ar')).toBe('11 نقطة');
    expect(pointsLabel(100, 'ar')).toBe('100 نقطة');
    expect(pointsLabel(5000, 'ar')).toBe('5,000 نقطة');
  });
});

describe('formatDate', () => {
  it('formats in the app language', () => {
    const d = new Date(2026, 11, 21);
    expect(formatDate(d, 'en')).toContain('2026');
    expect(formatDate(d, 'ar')).toContain('2026');
    expect(formatDate(d, 'ar', { weekday: 'long' })).not.toBe(
      formatDate(d, 'en', { weekday: 'long' })
    );
  });
});
