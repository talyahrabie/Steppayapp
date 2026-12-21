import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, isSupabaseConfigured } from './supabase';
import {
  DAILY_STEP_GOAL,
  stepsToCalories,
  stepsToDistanceKm,
  stepsToPoints,
  toDateKey,
} from './config';
import {
  getUnsyncedStepFlags,
  markStepFlagsSynced,
} from './antiCheat';

// ─────────────────────────────────────────────────────────────────────────────
// Daily step history.
//
// Local source of truth: a `{ 'YYYY-MM-DD': steps }` map in AsyncStorage
// (key `step_history_v1`), written by the pedometer hook whenever the step
// count changes. When the user is signed in (and auto-sync is on), each day
// is also upserted to the Supabase `daily_steps` table so history survives
// reinstalls and is visible on other devices.
// ─────────────────────────────────────────────────────────────────────────────

const HISTORY_KEY = 'step_history_v1';

/**
 * Date keys whose cloud sync has been attempted and FAILED (offline,
 * server error, …). Persisted so a failed upsert is never silently
 * dropped: `flushPendingDaySyncs` retries them on the next app start,
 * sign-in or foreground until they succeed.
 */
const PENDING_SYNC_KEY = 'step_history_pending_sync_v1';

export interface DayRecord {
  /** Local date key, `YYYY-MM-DD`. */
  date: string;
  steps: number;
  distanceKm: number;
  calories: number;
  points: number;
  goalReached: boolean;
}

const toRecord = (
  date: string,
  steps: number,
  history: Record<string, number>,
  bonus: Record<string, number> = {}
): DayRecord => ({
  date,
  steps,
  distanceKm: stepsToDistanceKm(steps),
  calories: stepsToCalories(steps),
  points: pointsEarnedOnDay(history, date) + (bonus[date] ?? 0),
  goalReached: steps >= DAILY_STEP_GOAL,
});

/** Keep at most this many days of local history (streak-safe window). */
const HISTORY_RETENTION_DAYS = 400;

function sanitizeHistory(parsed: unknown): Record<string, number> | null {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(key) &&
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= 0
    ) {
      out[key] = Math.floor(value);
    }
  }
  return out;
}

/**
 * Read the full local history map (`{ date: steps }`).
 *
 * Fail-closed (2026-12-21 audit): a parse/shape failure returns
 * `null`, NOT `{}` — the old behaviour let the next recordDaySteps
 * persist a one-day map over the full history, silently destroying
 * History and streaks after one transient storage error. Callers
 * that write must abort on null; display callers may treat null as
 * empty for rendering only.
 */
export async function readHistoryStrict(): Promise<Record<string, number> | null> {
  try {
    const raw = await AsyncStorage.getItem(HISTORY_KEY);
    if (!raw) return {};
    const clean = sanitizeHistory(JSON.parse(raw));
    if (clean === null) {
      // Preserve the corrupt blob once for possible recovery.
      await AsyncStorage.setItem(`${HISTORY_KEY}.corrupt`, raw).catch(() => {});
      console.log('Step history corrupt; preserved backup, refusing to overwrite.');
      return null;
    }
    return clean;
  } catch (e) {
    console.log('Error reading step history:', e);
    return null;
  }
}

/** Display-oriented history read: corrupt data renders as empty. */
export async function getAllHistory(): Promise<Record<string, number>> {
  return (await readHistoryStrict()) ?? {};
}

/** Steps recorded locally for one day (0 when nothing recorded). */
export async function getDaySteps(dateKey: string): Promise<number> {
  const history = await getAllHistory();
  return history[dateKey] ?? 0;
}

/**
 * Serialized history writes (2026-12-21 audit): recordDaySteps is a
 * read-modify-write of the whole map; unserialized concurrent calls
 * (live updates racing a day close-out) could lose an update and
 * regress a day's stored total below the credited one, letting the
 * next init re-present the diff for a bounded double-earn. Writes
 * now chain, and a day's stored total never decreases.
 */
let historyWriteChain: Promise<void> = Promise.resolve();

/** Store the absolute step total for a day (never decreases a day). */
export function recordDaySteps(dateKey: string, steps: number): Promise<void> {
  historyWriteChain = historyWriteChain.then(async () => {
    try {
      const history = await readHistoryStrict();
      if (history === null) return; // fail-closed: never overwrite corrupt data
      history[dateKey] = Math.max(history[dateKey] ?? 0, steps);
      const keys = Object.keys(history).sort();
      if (keys.length > HISTORY_RETENTION_DAYS) {
        for (const key of keys.slice(0, keys.length - HISTORY_RETENTION_DAYS)) {
          delete history[key];
        }
      }
      await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch (e) {
      console.log('Error saving step history:', e);
    }
  });
  return historyWriteChain;
}

/**
 * Points earned ON a day, consistent with the points ledger: the
 * ledger earns floor(lifetimeSteps / STEPS_PER_POINT), so a day's
 * earn is the difference of the cumulative floors around that day —
 * NOT floor(daySteps / 100), which undercounts across days
 * (150 + 150 steps earn 3 points, not 1 + 1). Pure; history keys
 * are ISO date keys, so lexicographic order is chronological.
 */
export function pointsEarnedOnDay(
  history: Record<string, number>,
  dateKey: string
): number {
  let before = 0;
  for (const key of Object.keys(history).sort()) {
    if (key < dateKey) before += history[key] ?? 0;
  }
  const daySteps = history[dateKey] ?? 0;
  return stepsToPoints(before + daySteps) - stepsToPoints(before);
}

// ── Double-points boost bonus (2026-12-21 perks) ─────────────────────────
// Bonus points are ledger earns (ref 'boost') matched to step earns
// while a boost window is open. They are not derivable from steps,
// so the per-day bonus total is stored alongside history and added
// wherever a day's earned points are reported (records + cloud
// points_earned), keeping every reported number ledger-true.

export const BONUS_POINTS_KEY = 'bonus_points_v1';

let bonusWriteChain: Promise<void> = Promise.resolve();

export async function getBonusPoints(): Promise<Record<string, number>> {
  try {
    const raw = await AsyncStorage.getItem(BONUS_POINTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(key) && typeof value === 'number' && value > 0) {
        out[key] = Math.floor(value);
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Add bonus points to a day (serialized; totals only grow). */
export function addBonusPoints(dateKey: string, points: number): Promise<void> {
  if (!points || points <= 0) return Promise.resolve();
  bonusWriteChain = bonusWriteChain.then(async () => {
    try {
      const bonus = await getBonusPoints();
      bonus[dateKey] = (bonus[dateKey] ?? 0) + Math.floor(points);
      await AsyncStorage.setItem(BONUS_POINTS_KEY, JSON.stringify(bonus));
    } catch (e) {
      console.log('Error saving bonus points:', e);
    }
  });
  return bonusWriteChain;
}

/** A day's total earned points: step points + boost bonus. */
export function pointsEarnedOnDayTotal(
  history: Record<string, number>,
  bonus: Record<string, number>,
  dateKey: string
): number {
  return pointsEarnedOnDay(history, dateKey) + (bonus[dateKey] ?? 0);
}

/**
 * Records for the last `days` days ending today, oldest first.
 * Days with no data are included as zero-step records so charts and
 * averages reflect reality.
 */
export async function getHistoryRange(days: number): Promise<DayRecord[]> {
  const history = await getAllHistory();
  const bonus = await getBonusPoints();
  const records: DayRecord[] = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = toDateKey(d);
    records.push(toRecord(key, history[key] ?? 0, history, bonus));
  }
  return records;
}

/** Date keys still waiting for a successful cloud sync. */
export async function getPendingSyncDates(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_SYNC_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((d) => typeof d === 'string') : [];
  } catch (e) {
    console.log('Error reading pending step syncs:', e);
    return [];
  }
}

let pendingWriteChain: Promise<void> = Promise.resolve();

function updatePendingSyncDates(
  mutate: (dates: string[]) => string[]
): Promise<void> {
  pendingWriteChain = pendingWriteChain.then(async () => {
    try {
      const pending = await getPendingSyncDates();
      await AsyncStorage.setItem(
        PENDING_SYNC_KEY,
        JSON.stringify(mutate(pending))
      );
    } catch (e) {
      console.log('Error saving pending step syncs:', e);
    }
  });
  return pendingWriteChain;
}

async function markDayPendingSync(dateKey: string): Promise<void> {
  await updatePendingSyncDates((pending) =>
    pending.includes(dateKey) ? pending : [...pending, dateKey]
  );
}

async function clearDayPendingSync(dateKey: string): Promise<void> {
  await updatePendingSyncDates((pending) =>
    pending.filter((d) => d !== dateKey)
  );
}

/**
 * Upsert one day into the Supabase `daily_steps` table.
 *
 * The upsert is keyed by (user_id, date), so retrying it is idempotent —
 * it can never create a duplicate row. Returns true on success. On
 * failure the day is added to the persisted pending-sync queue (see
 * `flushPendingDaySyncs`) instead of being silently dropped; failures are
 * still swallowed so step tracking never breaks because of the network.
 */
export async function syncDayToSupabase(
  userId: string,
  dateKey: string,
  steps: number
): Promise<boolean> {
  if (!isSupabaseConfigured) {
    await markDayPendingSync(dateKey);
    return false;
  }
  // Never write zero-step junk rows, and never regress a cloud total
  // (2026-12-21 audit): the upsert max-merges against the existing
  // remote row, and a higher remote value is written back locally so
  // devices converge instead of overwriting each other.
  if (steps <= 0) {
    await clearDayPendingSync(dateKey);
    return true;
  }
  try {
    let effectiveSteps = steps;
    const { data: existing } = await supabase
      .from('daily_steps')
      .select('steps')
      .eq('user_id', userId)
      .eq('date', dateKey)
      .maybeSingle();
    if (existing && typeof existing.steps === 'number' && existing.steps > steps) {
      effectiveSteps = existing.steps;
      await recordDaySteps(dateKey, effectiveSteps);
    }
    // Ledger-consistent day earn (cumulative-floor difference), so
    // server economy numbers match the points ledger (H1 fix).
    // Boost bonus points are ledger earns too, so they are included.
    const history = await getAllHistory();
    const bonus = await getBonusPoints();
    const pointsEarned = pointsEarnedOnDayTotal(
      { ...history, [dateKey]: Math.max(history[dateKey] ?? 0, effectiveSteps) },
      bonus,
      dateKey
    );
    const { error } = await supabase.from('daily_steps').upsert(
      {
        user_id: userId,
        date: dateKey,
        steps: effectiveSteps,
        distance_km: stepsToDistanceKm(effectiveSteps),
        calories: stepsToCalories(effectiveSteps),
        points_earned: pointsEarned,
        goal_reached: effectiveSteps >= DAILY_STEP_GOAL,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,date' }
    );
    if (error) {
      console.log('Error syncing daily steps:', error.message);
      await markDayPendingSync(dateKey);
      return false;
    }
    await clearDayPendingSync(dateKey);
    // Attach the day's anti-cheat flags for server review. Flag sync is
    // best-effort: it must never fail the day sync itself (the
    // `step_flags` table only exists once the owner has re-run
    // supabase/schema.sql), so its result is deliberately ignored here.
    await syncStepFlags(userId, dateKey).catch(() => 0);
    return true;
  } catch (e) {
    console.log('Error syncing daily steps:', e);
    await markDayPendingSync(dateKey);
    return false;
  }
}

/**
 * Retry every queued day sync with the day's current local total.
 * Called on app start, sign-in and foreground. Returns how many days
 * were successfully synced.
 */
/**
 * Backfill recent local history to the cloud (2026-12-21 audit):
 * days recorded while signed out (or with auto-sync off) never
 * entered the pending queue, so a week of pre-account walking never
 * reached the cloud. On sign-in/foreground, sync the last `days`
 * local days that have steps; upserts are idempotent and
 * max-merged, so repeating this is safe.
 */
export async function backfillRecentHistory(
  userId: string,
  days = 30
): Promise<number> {
  const history = await getAllHistory();
  const keys = Object.keys(history)
    .filter((k) => (history[k] ?? 0) > 0)
    .sort()
    .slice(-days);
  let synced = 0;
  for (const dateKey of keys) {
    if (await syncDayToSupabase(userId, dateKey, history[dateKey])) {
      synced += 1;
    }
  }
  return synced;
}

export async function flushPendingDaySyncs(userId: string): Promise<number> {
  const pending = await getPendingSyncDates();
  let synced = 0;
  for (const dateKey of pending) {
    const steps = await getDaySteps(dateKey);
    if (await syncDayToSupabase(userId, dateKey, steps)) synced += 1;
  }
  // Also retry any anti-cheat flags that never reached the server.
  await flushPendingStepFlags(userId).catch(() => 0);
  return synced;
}

/**
 * Upsert locally stored anti-cheat flags (lib/antiCheat.ts) into the
 * Supabase `step_flags` table for server review. The upsert is keyed by
 * (user_id, client_id) — client_id is the flag's own id — so retries
 * can never duplicate a row. Flags are marked synced only after the
 * server accepts them. Returns how many flags were synced.
 *
 * Failures are swallowed (offline, or the table does not exist yet
 * because the owner has not re-run schema.sql): the flags stay queued
 * locally and are retried by the next day sync / flush.
 */
export async function syncStepFlags(userId: string, dateKey?: string): Promise<number> {
  if (!isSupabaseConfigured) return 0;
  const flags = await getUnsyncedStepFlags(dateKey);
  if (flags.length === 0) return 0;
  let synced = 0;
  for (const flag of flags) {
    try {
      const { error } = await supabase.from('step_flags').upsert(
        {
          user_id: userId,
          date: flag.date,
          reason: flag.reason,
          reported_steps: flag.reportedSteps,
          credited_steps: flag.creditedSteps,
          flagged_steps: flag.flaggedSteps,
          client_id: flag.id,
          created_at: flag.createdAt,
        },
        { onConflict: 'user_id,client_id' }
      );
      if (error) {
        console.log('Error syncing step flag:', error.message);
        continue;
      }
      await markStepFlagsSynced([flag.id]);
      synced += 1;
    } catch (e) {
      console.log('Error syncing step flag:', e);
    }
  }
  return synced;
}

/** Retry every unsynced anti-cheat flag, across all dates. */
export async function flushPendingStepFlags(userId: string): Promise<number> {
  return syncStepFlags(userId);
}

/**
 * Fetch the last `days` days from Supabase for a signed-in user.
 * Returns an empty map when offline / not configured / on error.
 */
export async function fetchRemoteHistory(
  userId: string,
  days: number
): Promise<Record<string, number>> {
  if (!isSupabaseConfigured) return {};
  try {
    const since = new Date();
    since.setDate(since.getDate() - (days - 1));
    const { data, error } = await supabase
      .from('daily_steps')
      .select('date, steps')
      .eq('user_id', userId)
      .gte('date', toDateKey(since))
      .order('date', { ascending: true });
    if (error || !data) {
      if (error) console.log('Error fetching remote history:', error.message);
      return {};
    }
    const map: Record<string, number> = {};
    for (const row of data as { date: string; steps: number }[]) {
      map[row.date] = row.steps;
    }
    return map;
  } catch (e) {
    console.log('Error fetching remote history:', e);
    return {};
  }
}

/**
 * Merge local history with remote history for display: for each day the
 * higher step count wins (the sensor is authoritative on this device, the
 * server may hold days recorded on another device).
 */
export async function getMergedHistoryRange(
  days: number,
  userId?: string | null
): Promise<DayRecord[]> {
  const local = await getHistoryRange(days);
  if (!userId) return local;
  const remote = await fetchRemoteHistory(userId, days);
  if (Object.keys(remote).length === 0) return local;
  // Merge remote maxima into a cumulative context first so per-day
  // points stay ledger-consistent after the merge.
  const mergedHistory: Record<string, number> = {};
  for (const record of local) {
    mergedHistory[record.date] = Math.max(
      record.steps,
      remote[record.date] ?? 0
    );
  }
  return local.map((record) =>
    toRecord(record.date, mergedHistory[record.date], mergedHistory)
  );
}
