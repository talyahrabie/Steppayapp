// ─────────────────────────────────────────────────────────────────────────────
// Achievements — badge definitions and CUMULATIVE evaluation.
//
// Owner decisions (2026-11-29):
//  • Badges unlock on LIFETIME totals (steps / distance / points earned /
//    best goal-day streak), never on "today" — once earned, a badge is
//    earned forever, and each badge caption states that lifetime basis.
//  • The set is EXPANDED beyond the original four step badges with
//    distance (5 km, 50 km), points (first 100) and streak (3
//    consecutive goal days) badges, all in the same data structure.
//  • Presentation (medal medallions, progress ring, grey locked state)
//    lives in app/achievements.tsx; this module is the pure logic so it
//    can be unit-tested.
// ─────────────────────────────────────────────────────────────────────────────

import { DAILY_STEP_GOAL, stepsToDistanceKm } from './config';

export type BadgeMetric = 'steps' | 'distanceKm' | 'points' | 'streakDays';

export interface BadgeDef {
  id: string;
  /** Ionicons glyph name used by the medal presentation. */
  icon: string;
  /** Gradient pair for the unlocked medallion. */
  gradient: [string, string];
  metric: BadgeMetric;
  target: number;
  /** i18n key for the badge name. */
  titleKey: string;
}

export const BADGES: BadgeDef[] = [
  { id: 'first_step', icon: 'footsteps', gradient: ['#F59E0B', '#F97316'], metric: 'steps', target: 100, titleKey: 'badge_first_step' },
  { id: 'walker', icon: 'walk', gradient: ['#0EA5E9', '#6366F1'], metric: 'steps', target: 1000, titleKey: 'badge_walker' },
  { id: 'warrior', icon: 'fitness', gradient: ['#A855F7', '#6366F1'], metric: 'steps', target: 5000, titleKey: 'badge_warrior' },
  { id: 'pro', icon: 'trophy', gradient: ['#F43F5E', '#F59E0B'], metric: 'steps', target: 10000, titleKey: 'badge_pro' },
  { id: 'distance_5', icon: 'map', gradient: ['#10B981', '#14B8A6'], metric: 'distanceKm', target: 5, titleKey: 'badge_first_5km' },
  { id: 'distance_50', icon: 'compass', gradient: ['#14B8A6', '#0EA5E9'], metric: 'distanceKm', target: 50, titleKey: 'badge_50km' },
  { id: 'points_100', icon: 'star', gradient: ['#EAB308', '#F59E0B'], metric: 'points', target: 100, titleKey: 'badge_100_points' },
  { id: 'streak_3', icon: 'flame', gradient: ['#EF4444', '#F97316'], metric: 'streakDays', target: 3, titleKey: 'badge_streak_3' },
];

/** Lifetime totals the badges are evaluated against. */
export interface LifetimeTotals {
  /** Lifetime steps credited by the app. */
  steps: number;
  /** Lifetime points EARNED (XP — never decreases). */
  pointsEarned: number;
  /** Longest run of consecutive goal days ever achieved. */
  bestStreakDays: number;
}

export interface BadgeState extends BadgeDef {
  /** Current lifetime value for this badge's metric. */
  current: number;
  /** 0..1 progress toward the target (1 when unlocked). */
  progress: number;
  unlocked: boolean;
}

export const metricValue = (totals: LifetimeTotals, metric: BadgeMetric): number => {
  switch (metric) {
    case 'steps':
      return totals.steps;
    case 'distanceKm':
      return stepsToDistanceKm(totals.steps);
    case 'points':
      return totals.pointsEarned;
    case 'streakDays':
      return totals.bestStreakDays;
  }
};

/** Evaluate every badge against the lifetime totals. */
export const evaluateBadges = (totals: LifetimeTotals): BadgeState[] =>
  BADGES.map((def) => {
    const current = metricValue(totals, def.metric);
    const progress = def.target > 0 ? Math.min(1, Math.max(0, current / def.target)) : 1;
    return { ...def, current, progress, unlocked: current >= def.target };
  });

/**
 * Longest run of consecutive calendar days whose step count met the
 * daily goal. `history` maps local `YYYY-MM-DD` keys to step counts
 * (the shape of lib/stepHistory's getAllHistory). Days missing from the
 * map count as 0 and break a run. Month/year boundaries are handled by
 * real date arithmetic.
 */
export const longestGoalStreak = (
  history: Record<string, number>,
  goal: number = DAILY_STEP_GOAL
): number => {
  const keys = Object.keys(history)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort();
  let best = 0;
  let run = 0;
  let prevMs: number | null = null;
  for (const key of keys) {
    const [y, m, d] = key.split('-').map(Number);
    const ms = Date.UTC(y, m - 1, d);
    const consecutive = prevMs !== null && ms - prevMs === 86_400_000;
    if (history[key] >= goal) {
      run = consecutive ? run + 1 : 1;
      if (run > best) best = run;
    } else {
      run = 0;
    }
    prevMs = ms;
  }
  return best;
};
