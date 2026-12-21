// ─────────────────────────────────────────────────────────────────────────────
// Distance units (owner decision 2026-11-29: Units in Settings becomes a
// REAL preference — kilometres or miles — reflected on every screen that
// shows a distance: Home, History, Activity).
//
// Distances are stored/computed in kilometres everywhere internally (the
// step engine and the cloud schema speak km); this module is the single
// place that converts for display.
// ─────────────────────────────────────────────────────────────────────────────

import { stepsToDistanceKm } from './config';

export type DistanceUnit = 'km' | 'miles';

/** Kilometres in one international mile. */
export const KM_PER_MILE = 1.609344;

export const kmToMiles = (km: number): number =>
  Math.max(0, km) / KM_PER_MILE;

export const milesToKm = (miles: number): number =>
  Math.max(0, miles) * KM_PER_MILE;

/** Convert a km value into the display unit (unrounded). */
export const convertKm = (km: number, unit: DistanceUnit): number =>
  unit === 'miles' ? kmToMiles(km) : Math.max(0, km);

/** Short label for the display unit ("km" / "mi"). */
export const unitLabel = (unit: DistanceUnit): string =>
  unit === 'miles' ? 'mi' : 'km';

/**
 * Format a kilometre distance for display in the chosen unit, with a
 * sensible precision: 2 decimals under 10, 1 decimal under 100, whole
 * numbers above. Returns just the number — pair it with `unitLabel`.
 */
export const formatDistanceKm = (km: number, unit: DistanceUnit): string => {
  const value = convertKm(km, unit);
  if (value >= 100) return Math.round(value).toString();
  if (value >= 10) return value.toFixed(1);
  return value.toFixed(2);
};

/** Format a step count's distance for display in the chosen unit. */
export const formatStepsDistance = (
  steps: number,
  unit: DistanceUnit
): string => formatDistanceKm(stepsToDistanceKm(steps), unit);
