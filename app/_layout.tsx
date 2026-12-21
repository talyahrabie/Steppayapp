import React, { useEffect, useRef, useState } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import * as SplashScreen from 'expo-splash-screen';
import { AppProvider, useApp } from './context/AppContext';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { supabase } from '../lib/supabase';
import { ONBOARDING_SEEN_KEY } from '../lib/config';
import { initSentry, wrapWithSentry } from '../lib/sentry';
import {
  addNotificationTapListener,
  getColdStartNotificationRoute,
  initNotificationHandler,
} from '../lib/notifications';

// Crash reporting: a no-op unless EXPO_PUBLIC_SENTRY_DSN is set.
// Notification handler: how notifications present in the foreground.
initSentry();
initNotificationHandler();
// Hold the native splash until persisted settings (theme/language)
// are applied, so dark-mode users never see a light flash on cold
// start (2026-12-21 audit).
SplashScreen.preventAutoHideAsync().catch(() => {});

// Routes reachable without a session (after onboarding has been seen).
const PUBLIC_ROUTES = new Set(['login', 'onboarding', 'privacy', 'terms_of_service', 'info-page', 'disclaimer', 'reset-password']);

/**
 * Auth gate:
 *  - First run ever → onboarding (flag persisted in AsyncStorage).
 *  - No session → only the splash (index), login and legal pages are
 *    reachable; everything else redirects to /login.
 *  - Active session (persisted by the Supabase client via AsyncStorage) →
 *    the user is routed straight into the app and kept out of the
 *    login/onboarding/splash screens.
 */
function AuthGate() {
  const { hydrated, colors } = useApp();
  const router = useRouter();
  const segments = useSegments();
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [onboardingSeen, setOnboardingSeen] = useState(false);
  /** Route requested by a notification tap, waiting for the auth gate. */
  const pendingNotifRouteRef = useRef<string | null>(null);

  // Notification taps: warm taps navigate immediately; a tap that
  // cold-started the app is held until the gate lets the user in, then
  // honoured once (see the navigation effect below).
  useEffect(() => {
    const sub = addNotificationTapListener((route) => {
      pendingNotifRouteRef.current = route;
      router.navigate(route as any);
    });
    getColdStartNotificationRoute().then((route) => {
      if (route) pendingNotifRouteRef.current = route;
    });
    return () => sub.remove();
  }, [router]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [sessionRes, seen] = await Promise.all([
        supabase.auth.getSession(),
        AsyncStorage.getItem(ONBOARDING_SEEN_KEY),
      ]);
      if (!mounted) return;
      setSession(sessionRes.data.session);
      setOnboardingSeen(seen === 'true');
      setReady(true);
    })();
    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  // The onboarding screen sets the flag itself when finished/skipped.
  // The routing decision below reads the flag FRESH from storage on
  // every navigation change instead of trusting state set by a
  // parallel effect — the state-based version raced: finishing
  // onboarding navigated to /login before the re-read resolved, and
  // the gate bounced first-time users back to slide 1
  // (2026-12-21 audit).
  useEffect(() => {
    AsyncStorage.getItem(ONBOARDING_SEEN_KEY).then((value) => {
      setOnboardingSeen(value === 'true');
    });
  }, [segments]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    (async () => {
      const seen =
        (await AsyncStorage.getItem(ONBOARDING_SEEN_KEY).catch(() => null)) ===
        'true';
      if (cancelled) return;
      setOnboardingSeen(seen);
      const route = segments[0] as string | undefined; // undefined === index splash

      if (!seen) {
        if (route !== 'onboarding') router.replace('/onboarding');
        return;
      }

    if (!session) {
      if (route !== undefined && !PUBLIC_ROUTES.has(route)) {
        router.replace('/login');
      }
      return;
    }

    if (route === undefined || route === 'login' || route === 'onboarding') {
      router.replace('/(tabs)/home');
      return;
    }

      // Signed in and inside the app: honour a cold-start notification
      // route exactly once (warm taps navigate directly in the listener).
      const pendingRoute = pendingNotifRouteRef.current;
      if (pendingRoute && route !== undefined) {
        pendingNotifRouteRef.current = null;
        if (!segments.join('/').includes(pendingRoute.replace(/^\//, ''))) {
          router.navigate(pendingRoute as any);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, session, segments, router]);

  useEffect(() => {
    if (hydrated) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [hydrated]);

  if (!hydrated) return null;

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        // Themed scene background: no white flash on transitions or
        // overscroll in dark mode (2026-12-21 audit).
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="onboarding" />
      <Stack.Screen name="login" />
      <Stack.Screen name="reset-password" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="achievements" />
      <Stack.Screen name="history" />
      <Stack.Screen name="media" />
      <Stack.Screen name="personal_details" />
      <Stack.Screen name="privacy" />
      <Stack.Screen name="disclaimer" />
      <Stack.Screen name="terms_of_service" />
      <Stack.Screen name="info-page" />
      <Stack.Screen name="support" />
      <Stack.Screen name="settings" />
    </Stack>
  );
}

function RootLayout() {
  return (
    <AppProvider>
      <AppErrorBoundary>
        <AuthGate />
      </AppErrorBoundary>
    </AppProvider>
  );
}

// Wrapped with Sentry's error handling only when a DSN is configured;
// otherwise this is the plain component (lib/sentry.ts).
export default wrapWithSentry(RootLayout);
