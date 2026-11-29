/**
 * Audio playback backed by expo-audio — the SDK 58 successor to expo-av.
 *
 * expo-av's native module ('ExponentAV') is no longer bundled in Expo Go
 * for SDK 58, so importing it crashed the Media screen on open. expo-audio
 * IS included in Expo Go for SDK 58 and is the supported replacement.
 *
 * Like lib/healthSync.ts, the module is loaded lazily: expo-audio resolves
 * its native side at import time and throws when that side is missing
 * (older runtimes, web, tests), so it must never be a static import in a
 * screen. Every entry point here degrades to null/false instead of
 * throwing, so a missing audio module lands the caller in its honest
 * error state rather than taking down the app.
 */

type ExpoAudioModule = typeof import('expo-audio');
type ExpoAudioPlayer = ReturnType<ExpoAudioModule['createAudioPlayer']>;

/** Normalised playback status the screens consume. */
export interface AudioPlaybackStatus {
  isLoaded: boolean;
  playing: boolean;
  isBuffering: boolean;
  didJustFinish: boolean;
  /** Playback error message reported by the player, or null. */
  error: string | null;
}

export type AudioStatusListener = (status: AudioPlaybackStatus) => void;

/** Handle to one loaded track's player. */
export interface TrackPlayer {
  play(): void;
  pause(): void;
  /** Stop playback and release the native player. Safe to call twice. */
  dispose(): void;
}

let expoAudioCache: ExpoAudioModule | null | undefined;

function loadExpoAudio(): ExpoAudioModule | null {
  if (expoAudioCache !== undefined) return expoAudioCache;
  try {
    // Lazy require: see the module header — this must not be a static
    // import, because the module throws at import time when its native
    // side is not linked.
    expoAudioCache = require('expo-audio') as ExpoAudioModule;
  } catch (e) {
    console.log('expo-audio module unavailable:', e);
    expoAudioCache = null;
  }
  return expoAudioCache;
}

/** True when audio playback can work at all in this build. */
export function audioPlaybackAvailable(): boolean {
  return loadExpoAudio() !== null;
}

/**
 * Configure the shared audio session — the expo-audio equivalent of the
 * old expo-av setAudioModeAsync flags the app used: play through the iOS
 * silent switch and keep playing in the background; the app never
 * records. Returns false when the module is unavailable or the call
 * fails, so callers can land in their error state.
 */
export async function configureAudioSession(): Promise<boolean> {
  const mod = loadExpoAudio();
  if (!mod) return false;
  try {
    await mod.setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      allowsRecording: false,
    });
    return true;
  } catch (e) {
    console.log('Audio session setup failed:', e);
    return false;
  }
}

/**
 * Create a player for one remote track. Returns null — never throws —
 * when the native module is unavailable or the player cannot be created,
 * so screens can show their honest "could not play" state. Load/playback
 * failures after creation surface through the status listener's `error`.
 */
export function createTrackPlayer(
  uri: string,
  onStatus?: AudioStatusListener,
): TrackPlayer | null {
  const mod = loadExpoAudio();
  if (!mod) return null;
  let player: ExpoAudioPlayer;
  try {
    player = mod.createAudioPlayer({ uri });
  } catch (e) {
    console.log('Audio player creation failed:', e);
    return null;
  }
  const subscription = onStatus
    ? player.addListener('playbackStatusUpdate', (status) => {
        onStatus({
          isLoaded: status.isLoaded,
          playing: status.playing,
          isBuffering: status.isBuffering,
          didJustFinish: status.didJustFinish,
          error: status.error,
        });
      })
    : null;
  let disposed = false;
  return {
    play() {
      try {
        player.play();
      } catch (e) {
        console.log('Audio play failed:', e);
      }
    },
    pause() {
      try {
        player.pause();
      } catch (e) {
        console.log('Audio pause failed:', e);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        subscription?.remove();
      } catch {
        // Subscription already gone — releasing the player is what matters.
      }
      try {
        player.remove();
      } catch (e) {
        console.log('Audio player release failed:', e);
      }
    },
  };
}
