import AsyncStorage from '@react-native-async-storage/async-storage';
import { DAILY_STEP_GOAL } from './config';

/**
 * In-app perks (2026-12-21, Ahmed's rewards redesign): rewards that
 * need no external partner and are redeemable NOW, while brand
 * partners are still being negotiated. Three perks:
 *
 * - Streak Shield: covers one missed goal day so an ongoing streak
 *   survives it. Shields are consumed deterministically by
 *   applyStreakShields and the covered dates are persisted, so the
 *   streak math is stable across recomputations.
 * - Double Points (24h): while active, every step-earned point is
 *   matched by a bonus ledger entry (ref 'boost'); the day's bonus
 *   total is stored in the bonus map (lib/stepHistory) so cloud
 *   points_earned stays ledger-true.
 * - Profile Frame: a cosmetic golden ring on the avatar.
 *
 * Brand votes (partner-demand signal for Ahmed's negotiations) are
 * stored here too: one vote per category, changeable.
 */

export const SHIELDS_KEY = 'streak_shields_v1';
export const SHIELDED_DATES_KEY = 'streak_shielded_dates_v1';
export const BOOST_UNTIL_KEY = 'points_boost_until_v1';
export const FRAME_KEY = 'profile_frame_owned_v1';
export const BRAND_VOTES_KEY = 'brand_votes_v1';

export const BOOST_DURATION_MS = 24 * 60 * 60 * 1000;

/** Point costs of the redeemable in-app perks. */
export const PERK_COSTS = {
  shield: 300,
  boost: 250,
  frame: 150,
} as const;

export type PerkKind = keyof typeof PERK_COSTS;

export interface PerksState {
  shields: number;
  shieldedDates: string[];
  boostUntil: number;
  frameOwned: boolean;
  votes: Record<string, string>;
}

const DAY_MS = 86_400_000;

function keyToMs(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function msToKey(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export interface StreakResult {
  bestStreak: number;
  currentStreak: number;
  shieldedDates: string[];
  shieldsLeft: number;
  /** True when shieldedDates/shieldsLeft changed and must persist. */
  changed: boolean;
}

/**
 * Walk calendar days from the first recorded day to today, tracking
 * goal-day runs. A missed day inside an ongoing run consumes a
 * shield (when available) and counts as streak-continuing; today
 * itself never consumes a shield (the day is not over). Pure: the
 * caller persists shieldedDates/shieldsLeft when `changed`.
 */
export function applyStreakShields(
  history: Record<string, number>,
  shieldedDates: readonly string[],
  shieldsAvailable: number,
  today: string,
  goal: number = DAILY_STEP_GOAL
): StreakResult {
  const keys = Object.keys(history)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort();
  const shielded = new Set(shieldedDates);
  let shieldsLeft = Math.max(0, Math.floor(shieldsAvailable));
  let changed = false;
  if (keys.length === 0) {
    return { bestStreak: 0, currentStreak: 0, shieldedDates: [...shielded], shieldsLeft, changed };
  }
  const startMs = keyToMs(keys[0]);
  const todayMs = keyToMs(today);
  let run = 0;
  let best = 0;
  for (let ms = startMs; ms <= todayMs; ms += DAY_MS) {
    const key = msToKey(ms);
    const steps = history[key] ?? 0;
    if (steps >= goal) {
      run += 1;
    } else if (key !== today && run > 0 && (shielded.has(key) || shieldsLeft > 0)) {
      if (!shielded.has(key)) {
        shielded.add(key);
        shieldsLeft -= 1;
        changed = true;
      }
      run += 1; // shielded day keeps the run alive
    } else {
      run = 0;
    }
    if (run > best) best = run;
  }
  // Current streak: run ending today (today not yet at goal still
  // counts yesterday's run as current until the day ends).
  let current = 0;
  for (let ms = todayMs; ms >= startMs; ms -= DAY_MS) {
    const key = msToKey(ms);
    const steps = history[key] ?? 0;
    if (steps >= goal || shielded.has(key)) {
      current += 1;
    } else if (key === today) {
      continue; // today pending — look at yesterday
    } else {
      break;
    }
  }
  return {
    bestStreak: best,
    currentStreak: current,
    shieldedDates: [...shielded].sort(),
    shieldsLeft,
    changed,
  };
}

/** True while the double-points boost window is open. */
export function isBoostActive(boostUntil: number, now: number = Date.now()): boolean {
  return boostUntil > now;
}

// ── Storage ────────────────────────────────────────────────────────────────

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function loadPerks(): Promise<PerksState> {
  const [shieldsRaw, shieldedDates, boostRaw, frameRaw, votes] = await Promise.all([
    AsyncStorage.getItem(SHIELDS_KEY).catch(() => null),
    readJson<string[]>(SHIELDED_DATES_KEY, []),
    AsyncStorage.getItem(BOOST_UNTIL_KEY).catch(() => null),
    AsyncStorage.getItem(FRAME_KEY).catch(() => null),
    readJson<Record<string, string>>(BRAND_VOTES_KEY, {}),
  ]);
  const shields = Number(shieldsRaw);
  const boostUntil = Number(boostRaw);
  return {
    shields: Number.isFinite(shields) ? Math.max(0, Math.floor(shields)) : 0,
    shieldedDates: Array.isArray(shieldedDates) ? shieldedDates.filter((d) => typeof d === 'string') : [],
    boostUntil: Number.isFinite(boostUntil) ? boostUntil : 0,
    frameOwned: frameRaw === '1',
    votes: votes && typeof votes === 'object' ? votes : {},
  };
}

export async function saveShields(count: number): Promise<void> {
  await AsyncStorage.setItem(SHIELDS_KEY, String(Math.max(0, Math.floor(count)))).catch(() => {});
}

export async function saveShieldedDates(dates: string[]): Promise<void> {
  await AsyncStorage.setItem(SHIELDED_DATES_KEY, JSON.stringify(dates)).catch(() => {});
}

export async function saveBoostUntil(until: number): Promise<void> {
  await AsyncStorage.setItem(BOOST_UNTIL_KEY, String(until)).catch(() => {});
}

export async function saveFrameOwned(owned: boolean): Promise<void> {
  await AsyncStorage.setItem(FRAME_KEY, owned ? '1' : '0').catch(() => {});
}

export async function saveVotes(votes: Record<string, string>): Promise<void> {
  await AsyncStorage.setItem(BRAND_VOTES_KEY, JSON.stringify(votes)).catch(() => {});
}
