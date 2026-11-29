/**
 * expo-audio wrapper (lib/audioPlayback) when the native module is
 * missing entirely — the Expo Go / unlinked-build scenario that crashed
 * the Media screen under expo-av. The wrapper must degrade to
 * null/false everywhere and never throw, so screens land in their
 * honest error state instead of taking down the app.
 */

jest.mock('expo-audio', () => {
  throw new Error("Cannot find native module 'ExpoAudio'");
});

import {
  audioPlaybackAvailable,
  configureAudioSession,
  createTrackPlayer,
} from '../audioPlayback';

describe('audioPlayback with expo-audio unavailable', () => {
  it('reports playback as unavailable instead of throwing', () => {
    expect(audioPlaybackAvailable()).toBe(false);
  });

  it('configureAudioSession resolves false', async () => {
    await expect(configureAudioSession()).resolves.toBe(false);
  });

  it('createTrackPlayer returns null', () => {
    expect(createTrackPlayer('https://example.com/track.mp3')).toBeNull();
  });
});
