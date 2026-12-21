import { useState, useEffect, useRef, useCallback } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Accelerometer, Pedometer } from 'expo-sensors';
import { useApp } from '../context/AppContext';
import { supabase } from '../../lib/supabase';
import {
  stepsToCalories,
  stepsToDistanceKm,
  stepsToPoints,
  toDateKey,
  todayKey,
  DAILY_STEP_GOAL,
} from '../../lib/config';
import { isFirstGoalCrossingToday } from '../../lib/notificationLogic';
import {
  fireImmediateNotification,
  getNotificationPermission,
} from '../../lib/notifications';
import { trackEvent } from '../../lib/analytics';
import {
  endOfDayKey,
  isDayRollover,
  makeWatchAnchor,
  mergeDailyTotals,
  startOfDayKey,
  watchImpliedTotal,
  type WatchAnchor,
} from '../../lib/stepEngine';
import {
  fetchHealthStepsForDay,
  getHealthPermissionState,
  requestHealthPermission,
} from '../../lib/healthSync';
import {
  flushPendingDaySyncs,
  getDaySteps,
  recordDaySteps,
  syncDayToSupabase,
} from '../../lib/stepHistory';
import {
  accelImpliedTotal,
  createAccelDetector,
  feedAccelSample,
  type AccelDetectorState,
} from '../../lib/accelStepDetector';

interface PedometerData {
  /** Steps taken today. */
  steps: number;
  distance: number;
  calories: number;
  /** Points earned from today's steps (single global rate, lib/config). */
  points: number;
  isAvailable: boolean;
  isPedometerAvailable: boolean;
  /** Motion permission outcome: 'denied' must never read as "live". */
  permissionState: 'granted' | 'denied' | 'unknown';
  /** Epoch ms of the last sensor event / successful reconciliation. */
  lastEventAt: number;
  /** Bumps after each persisted history write (strip refresh signal). */
  historyVersion: number;
}

const SYNC_INTERVAL_MS = 60_000;

/**
 * While the app is foregrounded, reconcile against the authoritative OS
 * day total at least this often. iOS batches `watchStepCount` callbacks
 * with noticeable delay, so without this poll the on-screen counter can
 * lag behind the steps the OS has already recorded; the poll bounds the
 * visible lag to ~5s (watch events usually trigger a reconciliation
 * sooner). Reconciliation is idempotent (max-merge), so polling can
 * never double-count.
 */
const CATCHUP_POLL_MS = 5_000;

/** Minimum spacing between OS-total reads triggered by watch events. */
const OS_READ_MIN_MS = 2_000;

/** Accelerometer sampling interval for the liveness fallback (20Hz). */
const ACCEL_INTERVAL_MS = 50;

/**
 * Hard cap on one OS-total read. A hung native call must never block
 * the serialized task chain (and with it the counter) forever; on
 * timeout the read counts as unanswered and the watch-implied total
 * carries the counter until the next poll.
 */
const SENSOR_READ_TIMEOUT_MS = 5_000;

/**
 * If no watch event arrives for this long while foregrounded, the
 * subscription is presumed dead (Expo Go on iOS can stop delivering
 * after background cycles) and is re-created by the poll watchdog.
 */
const WATCH_STALE_MS = 60_000;

/**
 * AsyncStorage key for the day (`YYYY-MM-DD`) the goal-reached
 * congratulation last fired for. Persisted so the congratulation (and
 * its analytics event) fires exactly once per day even across app
 * restarts — see lib/notificationLogic.ts for the decision rule.
 */
const GOAL_FIRED_KEY = 'goal_congrats_fired_date_v1';

/**
 * AsyncStorage key for the last watch cumulative reading and its
 * anchor pair. Persisted so an app restart mid-day can seed the
 * watch-implied total; if the new subscription's counter restarted
 * (the normal case) the first reading falls below the anchor
 * cumulative and reconciliation re-anchors — either way no steps are
 * lost or double-counted, because every source is max-merged.
 */
const WATCH_STATE_KEY = 'pedometer_watch_state_v1';

interface WatchState {
  date: string;
  cumulative: number;
  /** Anchor pair persisted alongside the latest cumulative reading. */
  anchorAccounted?: number;
  anchorCumulative?: number;
}

async function loadWatchState(): Promise<WatchState | null> {
  try {
    const raw = await AsyncStorage.getItem(WATCH_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.date === 'string' && typeof parsed.cumulative === 'number') {
      return parsed as WatchState;
    }
    return null;
  } catch (e) {
    console.log('Error loading pedometer watch state:', e);
    return null;
  }
}

function persistWatchState(
  date: string,
  cumulative: number,
  anchor: WatchAnchor | null
): void {
  AsyncStorage.setItem(
    WATCH_STATE_KEY,
    JSON.stringify({
      date,
      cumulative,
      anchorAccounted: anchor?.accountedAtAnchor,
      anchorCumulative: anchor?.cumulativeAtAnchor,
    })
  ).catch((e) => console.log('Error saving pedometer watch state:', e));
}

/**
 * AsyncStorage key recording that the health-platform permission prompt
 * has already been presented once from the pedometer flow. The prompt
 * is asked at most once here; afterwards the user controls health sync
 * from the Settings toggle (which re-requests on enable).
 */
const HEALTH_ASKED_KEY = 'health_permission_asked_v1';

async function loadHealthAsked(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(HEALTH_ASKED_KEY)) === 'true';
  } catch (e) {
    console.log('Error loading health permission flag:', e);
    return false;
  }
}

function markHealthAsked(): void {
  AsyncStorage.setItem(HEALTH_ASKED_KEY, 'true').catch((e) =>
    console.log('Error saving health permission flag:', e)
  );
}

/**
 * Live pedometer diagnostics (2026-12-21 counter-freeze hunt).
 * Module-level so Settings can render it without mounting a second
 * hook instance (a second instance would open its own watch
 * subscription). Updated by every reconciliation and watch event;
 * read via getPedometerDiagnostics(). Temporary tooling: remove once
 * the on-device counter behaviour is proven.
 */
export interface PedometerDiagnostics {
  accountedToday: number;
  lastOsTotal: number | null;
  lastOsReadAt: number;
  lastHealthTotal: number | null;
  lastImpliedTotal: number | null;
  lastCumulative: number | null;
  lastWatchEventAt: number;
  lastReconcileAt: number;
  lastNewSteps: number;
  lastError: string | null;
  resubscribes: number;
  /** Accelerometer fallback (v3): credited detected steps this session. */
  accelDetected: number;
  /** Accelerometer-implied day total at last reconcile (lead-capped). */
  lastAccelImpliedTotal: number | null;
  /** Epoch ms of the last accelerometer sample. */
  lastAccelSampleAt: number;
}

const diagnostics: PedometerDiagnostics = {
  accountedToday: 0,
  lastOsTotal: null,
  lastOsReadAt: 0,
  lastHealthTotal: null,
  lastImpliedTotal: null,
  lastCumulative: null,
  lastWatchEventAt: 0,
  lastReconcileAt: 0,
  lastNewSteps: 0,
  lastError: null,
  resubscribes: 0,
  accelDetected: 0,
  lastAccelImpliedTotal: null,
  lastAccelSampleAt: 0,
};

export function getPedometerDiagnostics(): PedometerDiagnostics {
  return { ...diagnostics };
}

/**
 * The single step-tracking engine for the app.
 *
 * SOURCE OF TRUTH (see lib/stepEngine.ts): the authoritative day
 * totals are authoritative — read at init, on every foreground, and at
 * day close-out, they set the accounted total. There are two such
 * sources, merged by max (never added): the pedometer provider
 * (`getStepCountAsync`) and, when the user granted it, the health
 * platform (Apple HealthKit / Health Connect via lib/healthSync.ts),
 * which keeps counting while the app is closed and includes companion
 * devices. The watch stream contributes a third lower bound — the
 * watch-implied total (see watchImpliedTotal in lib/stepEngine.ts) —
 * so the counter advances whenever ANY source advances: iOS batches
 * watch callbacks AND its day-total query can lag, but they rarely
 * stall together. A 15s foreground poll reconciles even when watch
 * callbacks are silent, and a watchdog re-subscribes a silent watch.
 * When
 * health access is denied
 * or the native module is absent (Expo Go), the hook silently falls
 * back to the pedometer-only behaviour.
 *
 * Every credited batch passes the anti-cheat plausibility gate inside
 * AppContext.addSteps; day close-outs pass the closed day's key and
 * end-of-day timestamp so their steps are judged against that day.
 *
 * Hardening properties:
 * - The watch-implied total derives from an anchor (accounted total +
 *   cumulative reading at the same moment). A cumulative counter that
 *   goes backwards (device reboot / sensor restart / re-subscription)
 *   invalidates the anchor and reconciliation re-anchors — never a
 *   negative or double-counted step.
 * - The last cumulative reading and anchor are persisted (same-day)
 *   so an app restart mid-day resumes implied counting without losing
 *   steps; reconciliation recovers anything walked while the app was
 *   dead. OS reads carry a hard timeout so a hung native call can
 *   never freeze the chain.
 * - Midnight rollover closes the old day with the OS-authoritative total
 *   for that day (feeding any unaccounted steps into the points engine),
 *   persists + syncs it, and starts the new day from the OS total.
 * - All sensor-event handling is serialized through one promise chain so
 *   watch events, catch-ups and rollovers can never interleave.
 * - Failed cloud syncs are queued by lib/stepHistory and retried via
 *   flushPendingDaySyncs — never silently dropped.
 * - Respects the Settings "Step Tracking" toggle. If the sensor is
 *   unavailable it reports 0 steps and an unavailable state — there is
 *   deliberately NO simulated/fake step fallback.
 */
export const usePedometer = () => {
  const {
    addSteps,
    stepTracking,
    autoSync,
    healthSync: healthSyncEnabled,
    pushNotifications,
    soundEnabled,
    t,
  } = useApp();

  const [data, setData] = useState<PedometerData>({
    steps: 0,
    distance: 0,
    calories: 0,
    points: 0,
    isAvailable: false,
    isPedometerAvailable: false,
    permissionState: 'unknown',
    lastEventAt: 0,
    historyVersion: 0,
  });

  const subscriptionRef = useRef<{ remove: () => void } | null>(null);
  /**
   * True after an effect run with step tracking OFF. On re-enable,
   * the current OS total is absorbed as the new baseline WITHOUT
   * crediting steps walked while paused — "paused" must mean paused
   * (2026-12-21 audit).
   */
  const wasTrackingOffRef = useRef(false);
  /** Accelerometer liveness fallback (v3): detector + its anchor. */
  const accelSubRef = useRef<{ remove: () => void } | null>(null);
  const accelDetectorRef = useRef<AccelDetectorState>(createAccelDetector());
  const accelAnchorRef = useRef<{ accounted: number; detectedAtAnchor: number } | null>(null);
  /** Latest watch cumulative reading this session (null until first event). */
  const latestCumulativeRef = useRef<number | null>(null);
  /**
   * Anchor pairing an accounted total with the watch cumulative at
   * the same moment; the watch-implied total derives from it (see
   * watchImpliedTotal in lib/stepEngine.ts).
   */
  const watchAnchorRef = useRef<WatchAnchor | null>(null);
  /** Wall-clock ms of the last watch event (watchdog). */
  const lastWatchEventAtRef = useRef(0);
  /** Wall-clock ms of the last OS-total read (throttle). */
  const lastOsReadRef = useRef(0);
  /** Latest AppState, so the poll only runs while foregrounded. */
  const appStateRef = useRef<string>('active');
  const todayStepsRef = useRef(0);
  const currentDateRef = useRef(todayKey());
  const lastSyncRef = useRef(0);
  const userIdRef = useRef<string | null>(null);
  const autoSyncRef = useRef(autoSync);
  autoSyncRef.current = autoSync;
  const healthSyncRef = useRef(healthSyncEnabled);
  healthSyncRef.current = healthSyncEnabled;
  /** True once health-platform read access is in effect this session. */
  const healthGrantedRef = useRef(false);
  const addStepsRef = useRef(addSteps);
  addStepsRef.current = addSteps;
  const pushEnabledRef = useRef(pushNotifications);
  pushEnabledRef.current = pushNotifications;
  const stepTrackingRef = useRef(stepTracking);
  stepTrackingRef.current = stepTracking;
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const tRef = useRef(t);
  tRef.current = t;
  /** Day key the goal congratulation already fired for (this session). */
  const goalFiredMemRef = useRef<string | null>(null);
  // Serializes every async sensor operation (watch events, catch-ups,
  // rollovers) so they can never interleave and double-count.
  const chainRef = useRef<Promise<void>>(Promise.resolve());

  const enqueue = useCallback((task: () => Promise<void>) => {
    chainRef.current = chainRef.current.then(task).catch((e) => {
      console.log('Pedometer task failed:', e);
    });
    return chainRef.current;
  }, []);

  /**
   * Goal-reached celebration, driven from the crediting path: every
   * credited update of today's total flows through applyTodaySteps, so
   * the first time the total reaches DAILY_STEP_GOAL we (a) record the
   * `steps_goal_reached` analytics event and (b) fire ONE local
   * congratulation notification when the user has notifications on.
   * The fired day is persisted (plus an in-memory guard), so this can
   * never spam — at most once per day, however often steps update.
   */
  const maybeCelebrateGoal = useCallback(async (todaySteps: number) => {
    const today = currentDateRef.current;
    if (goalFiredMemRef.current === today) return;
    try {
      const stored = await AsyncStorage.getItem(GOAL_FIRED_KEY);
      const crossing = isFirstGoalCrossingToday({
        todaySteps,
        goal: DAILY_STEP_GOAL,
        lastFiredDateKey: stored ?? goalFiredMemRef.current,
        today,
      });
      if (!crossing) return;
      // Claim the day synchronously before any further awaits.
      goalFiredMemRef.current = today;
      await AsyncStorage.setItem(GOAL_FIRED_KEY, today).catch(() => {});
      trackEvent('steps_goal_reached', { steps: todaySteps });
      if (pushEnabledRef.current && (await getNotificationPermission())) {
        await fireImmediateNotification({
          title: tRef.current('notif_goal_title'),
          body: tRef.current('notif_goal_body'),
          sound: soundEnabledRef.current,
          route: '/achievements',
        });
      }
    } catch (e) {
      console.log('Goal celebration failed:', e);
    }
  }, []);

  const applyTodaySteps = useCallback((todaySteps: number) => {
    todayStepsRef.current = todaySteps;
    setData((prev) => ({
      ...prev,
      steps: todaySteps,
      distance: stepsToDistanceKm(todaySteps),
      calories: stepsToCalories(todaySteps),
      points: stepsToPoints(todaySteps),
    }));
    void recordDaySteps(currentDateRef.current, todaySteps).then(() => {
      setData((prev) => ({ ...prev, historyVersion: prev.historyVersion + 1 }));
    });
    void maybeCelebrateGoal(todaySteps);
  }, [maybeCelebrateGoal]);

  const syncNow = useCallback(async (force = false) => {
    const userId = userIdRef.current;
    if (!userId || !autoSyncRef.current) return;
    const now = Date.now();
    if (!force && now - lastSyncRef.current < SYNC_INTERVAL_MS) return;
    lastSyncRef.current = now;
    await syncDayToSupabase(userId, currentDateRef.current, todayStepsRef.current);
    if (force) {
      // Also retry any earlier days whose sync previously failed.
      await flushPendingDaySyncs(userId);
    }
  }, []);

  /**
   * Health-platform total for a day, or null when health sync is off,
   * not granted, or the platform cannot answer. Health is the primary
   * source when granted: it counts while the app is closed and includes
   * companion devices, so it can exceed the pedometer provider's total.
   */
  const fetchHealthTotal = useCallback(async (dateKey: string): Promise<number | null> => {
    if (!healthSyncRef.current || !healthGrantedRef.current) return null;
    // Same hard timeout as the OS read: a hung health query must never
    // block the serialized chain (and with it the counter).
    return Promise.race([
      fetchHealthStepsForDay(dateKey),
      new Promise<null>((resolve) =>
        setTimeout(() => resolve(null), SENSOR_READ_TIMEOUT_MS)
      ),
    ]);
  }, []);

  /**
   * Resolve health-platform access for this session: already granted →
   * true; never asked → present the platform prompt ONCE (part of the
   * pedometer permission flow) and remember that we asked; denied or
   * unavailable → false, and the engine silently stays pedometer-only.
   */
  const ensureHealthPermission = useCallback(async (): Promise<boolean> => {
    if (!healthSyncRef.current) return false;
    const state = await getHealthPermissionState();
    if (state === 'granted') return true;
    if (state === 'unavailable') return false;
    if (await loadHealthAsked()) return false;
    const granted = await requestHealthPermission();
    markHealthAsked();
    return granted;
  }, []);

  /**
   * Close out a finished day: reconcile its total with the authoritative
   * counts for that exact day — the pedometer provider AND the health
   * platform (this recovers steps walked while the app was dead, on
   * either source) — feed any unaccounted steps into the points engine
   * attributed to the closed day, persist the final total, and sync it.
   * Days with no recorded and no sensed steps are left untouched (no
   * junk zero rows).
   */
  const closeOutDay = useCallback(async (dateKey: string, accounted: number) => {
    let sensorTotal: number | null = null;
    try {
      const result = await Pedometer.getStepCountAsync(
        startOfDayKey(dateKey),
        endOfDayKey(dateKey)
      );
      if (result) sensorTotal = result.steps;
    } catch (e) {
      // Some providers cannot answer historical ranges — the health
      // total (or the locally accounted total) still closes the day.
      console.log('Step close-out sensor read failed:', e);
    }
    const healthTotal = await fetchHealthTotal(dateKey);
    const { todayTotal, newSteps } = mergeDailyTotals(accounted, [sensorTotal, healthTotal]);
    if (newSteps > 0) {
      addStepsRef.current(newSteps, {
        dateKey,
        atMs: endOfDayKey(dateKey).getTime(),
      });
    }
    const finalSteps = todayTotal;
    if (finalSteps <= 0 && accounted <= 0) return;
    await recordDaySteps(dateKey, finalSteps);
    if (userIdRef.current && autoSyncRef.current) {
      await syncDayToSupabase(userIdRef.current, dateKey, finalSteps);
    }
  }, [fetchHealthTotal]);

  /**
   * Handle midnight rollover: close out the old day, reset the watch
   * baseline (the next watch reading becomes the new baseline, so the
   * delta spanning midnight is never double-attributed — the old day was
   * closed with the OS total and the new day is seeded by catch-up),
   * and start the new day at 0. Returns true when a rollover happened.
   */
  const ensureCurrentDay = useCallback(async (): Promise<boolean> => {
    const today = todayKey();
    if (!isDayRollover(currentDateRef.current, today)) return false;
    const oldDate = currentDateRef.current;
    const oldSteps = todayStepsRef.current;
    currentDateRef.current = today;
    latestCumulativeRef.current = null;
    watchAnchorRef.current = null;
    accelDetectorRef.current = createAccelDetector();
    accelAnchorRef.current = null;
    applyTodaySteps(0);
    await closeOutDay(oldDate, oldSteps);
    return true;
  }, [applyTodaySteps, closeOutDay]);

  /**
   * Read the OS day total with a hard timeout, so a hung native call
   * can never block the serialized chain (and the counter) forever.
   * Returns null on timeout/error — the watch-implied total then
   * carries the reconciliation alone.
   */
  const readOsTotal = useCallback(async (): Promise<number | null> => {
    lastOsReadRef.current = Date.now();
    try {
      const end = new Date();
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const result = await Promise.race([
        Pedometer.getStepCountAsync(start, end),
        new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), SENSOR_READ_TIMEOUT_MS)
        ),
      ]);
      return result ? result.steps : null;
    } catch (error) {
      diagnostics.lastError =
        error instanceof Error ? error.message : String(error);
      console.log('Error reading step count:', error);
      return null;
    }
  }, []);

  /**
   * Reconcile today's accounted total against every lower-bound
   * source: OS day total, health total, and the watch-implied total.
   * Max-merge credits only the not-yet-accounted difference, so the
   * counter advances whenever ANY source advances and can never
   * double-count (see lib/stepEngine.ts). With `readOs` false (watch
   * events inside the OS-read throttle) the implied total alone
   * reconciles — cheap and instant.
   */
  const reconcile = useCallback(
    async (readOs: boolean) => {
      // Paused means paused: no credits while step tracking is OFF,
      // whichever path (watch, poll, foreground, manual refresh)
      // asked for the reconciliation.
      if (!stepTrackingRef.current) return;
      try {
        await ensureCurrentDay();
        const osTotal = readOs ? await readOsTotal() : null;
        const healthTotal = readOs
          ? await fetchHealthTotal(currentDateRef.current)
          : null;
        const cumulative = latestCumulativeRef.current;
        let implied =
          cumulative !== null
            ? watchImpliedTotal(watchAnchorRef.current, cumulative)
            : null;
        if (cumulative !== null && implied === null) {
          // No anchor yet, or the cumulative counter reset: anchor at
          // the current accounted total; the OS/health totals (read
          // above, or the next poll) cover any gap.
          watchAnchorRef.current = makeWatchAnchor(
            todayStepsRef.current,
            cumulative
          );
          implied = todayStepsRef.current;
        }
        // Accelerometer liveness fallback (v3): an independent sensor
        // path that cannot stall with CMPedometer. Its implied total
        // is lead-capped against the best authoritative total, so it
        // keeps the display moving during an authoritative stall
        // without ever running away with the day total.
        const authoritativeCandidates = [osTotal, healthTotal].filter(
          (v): v is number => v !== null
        );
        const authoritativeBest =
          authoritativeCandidates.length > 0
            ? Math.max(...authoritativeCandidates)
            : null;
        const accelAnchor = accelAnchorRef.current;
        const accelImplied = accelImpliedTotal(
          accelAnchor ? accelAnchor.accounted : null,
          accelAnchor
            ? accelDetectorRef.current.steps - accelAnchor.detectedAtAnchor
            : 0,
          authoritativeBest
        );
        const { todayTotal, newSteps } = mergeDailyTotals(
          todayStepsRef.current,
          [osTotal, healthTotal, implied, accelImplied]
        );
        diagnostics.accountedToday = todayTotal;
        diagnostics.lastReconcileAt = Date.now();
        diagnostics.lastNewSteps = newSteps;
        diagnostics.lastImpliedTotal = implied;
        diagnostics.lastCumulative = cumulative;
        diagnostics.accelDetected = accelDetectorRef.current.steps;
        diagnostics.lastAccelImpliedTotal = accelImplied;
        if (readOs) {
          diagnostics.lastOsTotal = osTotal;
          diagnostics.lastOsReadAt = Date.now();
          diagnostics.lastHealthTotal = healthTotal;
        }
        if (newSteps > 0) {
          addStepsRef.current(newSteps);
          applyTodaySteps(todayTotal);
          syncNow();
        }
        // An authoritative total at or beyond the implied total is
        // the freshest truth: re-anchor so the implied total restarts
        // from it (absorbs steps walked while the app was dead).
        if (
          cumulative !== null &&
          authoritativeBest !== null &&
          authoritativeBest >= (implied ?? -1)
        ) {
          watchAnchorRef.current = makeWatchAnchor(todayTotal, cumulative);
        }
        // Same for the accelerometer fallback: once an authoritative
        // total catches up to (or past) the accel-implied total, the
        // detector restarts from the freshest truth.
        if (
          authoritativeBest !== null &&
          authoritativeBest >= (accelImplied ?? -1)
        ) {
          accelAnchorRef.current = {
            accounted: todayTotal,
            detectedAtAnchor: accelDetectorRef.current.steps,
          };
        }
        if (cumulative !== null) {
          persistWatchState(
            currentDateRef.current,
            cumulative,
            watchAnchorRef.current
          );
        }
      } catch (error) {
        diagnostics.lastError =
          error instanceof Error ? error.message : String(error);
        console.log('Error reconciling step counts:', error);
      }
    },
    [applyTodaySteps, ensureCurrentDay, fetchHealthTotal, readOsTotal, syncNow]
  );

  /** Back-compat name: full reconciliation including an OS read. */
  const catchUpFromSensor = useCallback(
    () => reconcile(true),
    [reconcile]
  );

  /** Handle one watchStepCount reading (always run inside the chain). */
  const handleWatchReading = useCallback(
    async (cumulative: number) => {
      lastWatchEventAtRef.current = Date.now();
      latestCumulativeRef.current = cumulative;
      diagnostics.lastWatchEventAt = Date.now();
      diagnostics.lastCumulative = cumulative;
      const rolled = await ensureCurrentDay();
      if (rolled) {
        // Seed the new day from the OS total before reconciling.
        await reconcile(true);
        return;
      }
      if (!watchAnchorRef.current) {
        watchAnchorRef.current = makeWatchAnchor(
          todayStepsRef.current,
          cumulative
        );
      }
      // Read the OS total at most every OS_READ_MIN_MS; between reads
      // the watch-implied total reconciles on its own, so the display
      // moves with the stream even while the OS query lags.
      const readOs = Date.now() - lastOsReadRef.current >= OS_READ_MIN_MS;
      await reconcile(readOs);
    },
    [ensureCurrentDay, reconcile]
  );

  useEffect(() => {
    // Track the signed-in user for cloud sync.
    supabase.auth.getSession().then(({ data: sessionData }) => {
      userIdRef.current = sessionData.session?.user?.id ?? null;
    });
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      userIdRef.current = session?.user?.id ?? null;
      if (session?.user) syncNow(true);
    });

    let cancelled = false;

    const init = async () => {
      // Resolve the session first so close-outs and syncs below can
      // reach the cloud when the user is signed in.
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        userIdRef.current = sessionData.session?.user?.id ?? null;
      } catch (e) {
        console.log('Session read failed:', e);
      }
      if (cancelled) return;

      // Resolve health-platform access BEFORE any close-out or catch-up
      // so yesterday's close-out and today's first reconciliation can
      // already use health totals (steps walked while the app was
      // dead). This is the one place the health prompt is presented
      // from the tracking flow; Settings can re-request at any time.
      // Skipped entirely when step tracking itself is off.
      healthGrantedRef.current = stepTracking ? await ensureHealthPermission() : false;
      if (cancelled) return;

      // Show whatever was already recorded today (works with tracking off
      // and on sensor-less devices too — display only, never fabricated).
      const storedToday = await getDaySteps(currentDateRef.current);
      if (cancelled) return;
      if (storedToday > 0) applyTodaySteps(storedToday);

      // Retry any day syncs that failed in a previous session (syncing
      // already-recorded data is not counting; it stays allowed while
      // paused, still gated by the auto-sync setting).
      if (userIdRef.current && autoSyncRef.current) {
        await flushPendingDaySyncs(userIdRef.current);
      }
      if (cancelled) return;

      // Paused means paused (2026-12-21 audit): with tracking OFF, no
      // close-out or catch-up credits run — opening the app must not
      // earn points for steps walked while counting was paused.
      if (!stepTracking) {
        wasTrackingOffRef.current = true;
        return;
      }

      // Recover past days the app was dead for (2026-12-21 audit):
      // close out up to the last 7 days, oldest first, so a multi-day
      // absence no longer leaves permanent grey zeros in the weekly
      // strip — the OS/health totals can still answer for those days.
      for (let back = 7; back >= 1; back--) {
        if (cancelled) return;
        const dayDate = new Date();
        dayDate.setDate(dayDate.getDate() - back);
        const dayKey = toDateKey(dayDate);
        if (dayKey === currentDateRef.current) continue;
        const stored = await getDaySteps(dayKey);
        await closeOutDay(dayKey, stored);
      }
      if (cancelled) return;

      // Seed the watch anchor from the persisted state (same day
      // only). If the subscription counter restarted, the first new
      // reading falls below the anchor cumulative and reconciliation
      // re-anchors — seeding can never double-count.
      const watchState = await loadWatchState();
      if (cancelled) return;
      if (watchState && watchState.date === currentDateRef.current) {
        latestCumulativeRef.current = watchState.cumulative;
        watchAnchorRef.current =
          typeof watchState.anchorAccounted === 'number' &&
          typeof watchState.anchorCumulative === 'number'
            ? makeWatchAnchor(
                watchState.anchorAccounted,
                watchState.anchorCumulative
              )
            : makeWatchAnchor(storedToday, watchState.cumulative);
      }

      let available = false;
      try {
        available = await Pedometer.isAvailableAsync();
      } catch (e) {
        console.log('Pedometer availability check failed:', e);
      }
      if (cancelled) return;
      setData((prev) => ({
        ...prev,
        // Health totals alone can drive the counter (e.g. a watch-only
        // user), so "available" is true when either source works.
        isAvailable: available || healthGrantedRef.current,
        isPedometerAvailable: available,
      }));

      let pedometerGranted = false;
      if (available) {
        try {
          const permission = await Pedometer.requestPermissionsAsync();
          if (permission && permission.granted === false) {
            console.log('Pedometer permission not granted');
            setData((prev) => ({ ...prev, permissionState: 'denied' as const }));
          } else {
            pedometerGranted = true;
            setData((prev) => ({ ...prev, permissionState: 'granted' as const }));
          }
        } catch (e) {
          // Older platforms have no runtime permission — continue.
          console.log('Pedometer permission request skipped:', e);
          pedometerGranted = true;
          setData((prev) => ({ ...prev, permissionState: 'granted' as const }));
        }
      }
      if (cancelled) return;

      if (wasTrackingOffRef.current) {
        // Re-enabled after a paused period: absorb the current OS
        // total as the baseline (display + history) WITHOUT crediting
        // steps walked while paused; only steps from now on earn.
        wasTrackingOffRef.current = false;
        const osTotal = await readOsTotal();
        if (cancelled) return;
        if (osTotal !== null && osTotal > todayStepsRef.current) {
          applyTodaySteps(osTotal);
        }
        watchAnchorRef.current = null;
        latestCumulativeRef.current = null;
      }

      await catchUpFromSensor();
      if (cancelled) return;

      // Without a usable pedometer provider there is no live watch;
      // health-only mode still reconciles on every foreground via the
      // AppState listener below.
      if (!available || !pedometerGranted) return;

      subscribeWatch();
      subscribeAccel();
    };

    const subscribeWatch = () => {
      if (subscriptionRef.current) {
        subscriptionRef.current.remove();
        subscriptionRef.current = null;
      }
      lastWatchEventAtRef.current = Date.now();
      subscriptionRef.current = Pedometer.watchStepCount((result) => {
        setData((prev) => ({ ...prev, lastEventAt: Date.now() }));
        // watchStepCount reports steps CUMULATIVE since subscription.
        // Readings are serialized through the chain so a rollover or
        // reconciliation can never interleave with a watch reading.
        enqueue(() => handleWatchReading(result.steps));
      });
    };

    // Accelerometer liveness fallback (v3): foreground-only sampling
    // feeding the pure detector; every credited detected step triggers
    // a cheap implied-only reconciliation so the display moves with
    // the walk even if both CMPedometer sources stall.
    const subscribeAccel = () => {
      if (accelSubRef.current) return;
      try {
        Accelerometer.setUpdateInterval(ACCEL_INTERVAL_MS);
        accelSubRef.current = Accelerometer.addListener((sample) => {
          const detector = accelDetectorRef.current;
          const before = detector.steps;
          feedAccelSample(detector, {
            x: sample.x,
            y: sample.y,
            z: sample.z,
            t: Date.now(),
          });
          diagnostics.lastAccelSampleAt = Date.now();
          if (!accelAnchorRef.current) {
            accelAnchorRef.current = {
              accounted: todayStepsRef.current,
              detectedAtAnchor: detector.steps,
            };
          }
          if (detector.steps !== before) {
            diagnostics.accelDetected = detector.steps;
            enqueue(async () => { await reconcile(false); });
          }
        });
      } catch (e) {
        console.log('Accelerometer unavailable:', e);
      }
    };

    const stopAccel = () => {
      if (accelSubRef.current) {
        accelSubRef.current.remove();
        accelSubRef.current = null;
      }
    };

    init();

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      appStateRef.current = nextState;
      if (nextState === 'active' && stepTracking) {
        // Foreground: explicit rollover check + OS reconciliation,
        // serialized with any in-flight watch readings.
        enqueue(async () => { await catchUpFromSensor(); });
        subscribeAccel();
      } else if (nextState !== 'active') {
        // Background: stop accelerometer sampling (battery); the OS
        // keeps counting and the foreground catch-up reconciles.
        stopAccel();
      }
    });

    // Foreground reconciliation poll: bounds the visible counter lag
    // when the OS delays watch callbacks (iOS batching). Skipped while
    // backgrounded — the foreground catch-up above reconciles on
    // return, and the OS keeps counting meanwhile.
    const pollTimer = stepTracking
      ? setInterval(() => {
          if (appStateRef.current !== 'active') return;
          enqueue(async () => { await catchUpFromSensor(); });
          // Watchdog: a subscription silent for WATCH_STALE_MS while
          // foregrounded is presumed dead (Expo Go/iOS can stop
          // delivering after background cycles). Re-subscribe; the
          // fresh counter re-anchors on its first reading and the OS
          // total covers any gap.
          if (
            subscriptionRef.current &&
            Date.now() - lastWatchEventAtRef.current > WATCH_STALE_MS
          ) {
            diagnostics.resubscribes += 1;
            watchAnchorRef.current = null;
            latestCumulativeRef.current = null;
            subscribeWatch();
          }
        }, CATCHUP_POLL_MS)
      : null;

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
      authListener.subscription.unsubscribe();
      appStateSub.remove();
      if (subscriptionRef.current) {
        subscriptionRef.current.remove();
        subscriptionRef.current = null;
      }
      stopAccel();
      syncNow(true);
    };
    // Re-run when the Settings toggles flip so tracking truly
    // starts/stops and health sync re-resolves its permission.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepTracking, healthSyncEnabled]);

  const manualSync = useCallback(async () => {
    await syncNow(true);
  }, [syncNow]);

  const refresh = useCallback(
    () => enqueue(async () => { await catchUpFromSensor(); }),
    [enqueue, catchUpFromSensor]
  );

  return {
    ...data,
    manualSync,
    refresh,
  };
};

export default usePedometer;
