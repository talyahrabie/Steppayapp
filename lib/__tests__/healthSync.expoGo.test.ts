/**
 * lib/healthSync inside Expo Go (iOS) — the "Failed to get
 * NitroModules" red-box scenario.
 *
 * @kingstinct/react-native-healthkit pulls in react-native-nitro-modules,
 * whose evaluation throws at import time when Nitro is not linked
 * (Expo Go). healthSync's try/catch caught that, but Metro reports
 * module-evaluation errors to the global handler anyway, producing a
 * full-screen "Uncaught Error" LogBox. The fix: when
 * Constants.executionEnvironment is StoreClient, the loaders must
 * return null WITHOUT ever calling require().
 *
 * These tests prove exactly that: both health-module factories record
 * every load on globalThis (factories cannot reference test-file
 * variables), and after exercising the whole public API the counters
 * must still be zero while every function degrades honestly.
 */

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
}));

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { executionEnvironment: 'storeClient' },
  ExecutionEnvironment: {
    Bare: 'bare',
    Standalone: 'standalone',
    StoreClient: 'storeClient',
  },
}));

jest.mock('react-native-health-connect', () => {
  const g = globalThis as unknown as { __healthConnectLoads?: number };
  g.__healthConnectLoads = (g.__healthConnectLoads ?? 0) + 1;
  return {};
});

jest.mock('@kingstinct/react-native-healthkit', () => {
  const g = globalThis as unknown as { __healthKitLoads?: number };
  g.__healthKitLoads = (g.__healthKitLoads ?? 0) + 1;
  return {};
});

import {
  fetchHealthStepsForDay,
  fetchHealthStepsToday,
  getHealthPermissionState,
  healthPlatformAvailable,
  isHealthSyncSupported,
  requestHealthPermission,
} from '../healthSync';
import { todayKey } from '../config';

function healthModuleLoads(): number {
  const g = globalThis as unknown as {
    __healthConnectLoads?: number;
    __healthKitLoads?: number;
  };
  return (g.__healthConnectLoads ?? 0) + (g.__healthKitLoads ?? 0);
}

describe('healthSync in Expo Go (iOS, StoreClient)', () => {
  it('still recognises iOS as a health platform', () => {
    expect(healthPlatformAvailable()).toBe(true);
  });

  it('isHealthSyncSupported resolves false', async () => {
    await expect(isHealthSyncSupported()).resolves.toBe(false);
  });

  it("getHealthPermissionState resolves 'unavailable'", async () => {
    await expect(getHealthPermissionState()).resolves.toBe('unavailable');
  });

  it('requestHealthPermission resolves false', async () => {
    await expect(requestHealthPermission()).resolves.toBe(false);
  });

  it('step fetches resolve null', async () => {
    await expect(fetchHealthStepsToday()).resolves.toBeNull();
    await expect(fetchHealthStepsForDay(todayKey())).resolves.toBeNull();
  });

  it('never required either health native module', async () => {
    // Exercise the API once more, then check the load counters: the
    // whole point of the Expo Go guard is that require() never happens.
    await isHealthSyncSupported();
    await getHealthPermissionState();
    await requestHealthPermission();
    await fetchHealthStepsToday();
    expect(healthModuleLoads()).toBe(0);
  });
});
