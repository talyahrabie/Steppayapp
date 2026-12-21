import {
  KM_PER_MILE,
  convertKm,
  formatDistanceKm,
  formatStepsDistance,
  kmToMiles,
  milesToKm,
  unitLabel,
} from '../units';

describe('units conversion', () => {
  it('converts km to miles and back', () => {
    expect(kmToMiles(KM_PER_MILE)).toBeCloseTo(1, 6);
    expect(milesToKm(1)).toBeCloseTo(KM_PER_MILE, 6);
    expect(kmToMiles(0)).toBe(0);
    expect(kmToMiles(10)).toBeCloseTo(6.2137, 3);
  });

  it('clamps negative input to zero', () => {
    expect(kmToMiles(-5)).toBe(0);
    expect(convertKm(-1, 'km')).toBe(0);
    expect(formatDistanceKm(-2, 'miles')).toBe('0.00');
  });

  it('convertKm respects the chosen unit', () => {
    expect(convertKm(5, 'km')).toBe(5);
    expect(convertKm(5, 'miles')).toBeCloseTo(3.1069, 3);
  });

  it('labels units', () => {
    expect(unitLabel('km')).toBe('km');
    expect(unitLabel('miles')).toBe('mi');
  });

  it('formats with sensible precision', () => {
    expect(formatDistanceKm(0.5, 'km')).toBe('0.50');
    expect(formatDistanceKm(5.29, 'km')).toBe('5.29');
    expect(formatDistanceKm(12.34, 'km')).toBe('12.3');
    expect(formatDistanceKm(123.6, 'km')).toBe('124');
    // 5.29 km ≈ 3.29 mi
    expect(formatDistanceKm(5.29, 'miles')).toBe('3.29');
  });

  it('formats step distances (0.762 m/step)', () => {
    // 6,942 steps → 5.29 km → "5.29"; in miles ≈ 3.29
    expect(formatStepsDistance(6942, 'km')).toBe('5.29');
    expect(formatStepsDistance(6942, 'miles')).toBe('3.29');
    expect(formatStepsDistance(0, 'km')).toBe('0.00');
  });
});
