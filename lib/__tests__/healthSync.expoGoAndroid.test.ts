/**
 * lib/healthSync inside Expo Go (Android) — companion to
 * healthSync.expoGo.test.ts (see it for the full rationale).
 *
 * react-native-health-connect must likewise never be required when
 * Constants.executionEnvironment is StoreClient: the loaders return
 * null up front, every public function degrades honestly, and the
 * module-load counters stay at zero.
 */

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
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

describe('healthSync in Expo Go (Android, StoreClient)', () => {
  it('still recognises Android as a health platform', () => {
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
    await isHealthSyncSupported();
    await getHealthPermissionState();
    await requestHealthPermission();
    await fetchHealthStepsToday();
    expect(healthModuleLoads()).toBe(0);
  });
});
