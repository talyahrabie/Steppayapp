/**
 * expo-audio wrapper (lib/audioPlayback) with the native module present
 * (mocked): session configuration, player creation, status mapping, and
 * release semantics. The missing-module case lives in
 * audioPlayback.unavailable.test.ts.
 */

jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(),
  setAudioModeAsync: jest.fn(),
}));

import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import {
  audioPlaybackAvailable,
  configureAudioSession,
  createTrackPlayer,
  type AudioPlaybackStatus,
} from '../audioPlayback';

const mockCreateAudioPlayer = createAudioPlayer as unknown as jest.Mock;
const mockSetAudioModeAsync = setAudioModeAsync as unknown as jest.Mock;

type StatusCallback = (status: Record<string, unknown>) => void;

function makeMockPlayer() {
  const listeners = new Map<string, StatusCallback>();
  const subscription = { remove: jest.fn() };
  const player = {
    play: jest.fn(),
    pause: jest.fn(),
    remove: jest.fn(),
    addListener: jest.fn((event: string, cb: StatusCallback) => {
      listeners.set(event, cb);
      return subscription;
    }),
  };
  const emitStatus = (status: Record<string, unknown>) =>
    listeners.get('playbackStatusUpdate')?.(status);
  return { player, subscription, emitStatus };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSetAudioModeAsync.mockResolvedValue(undefined);
});

describe('audioPlaybackAvailable', () => {
  it('is true when expo-audio loads', () => {
    expect(audioPlaybackAvailable()).toBe(true);
  });
});

describe('configureAudioSession', () => {
  it('plays in silent mode + background and never records (expo-av flag equivalents)', async () => {
    await expect(configureAudioSession()).resolves.toBe(true);
    expect(mockSetAudioModeAsync).toHaveBeenCalledWith({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      allowsRecording: false,
      interruptionMode: 'doNotMix',
    });
  });

  it('resolves false instead of throwing when the native call fails', async () => {
    mockSetAudioModeAsync.mockRejectedValue(new Error('no audio session'));
    await expect(configureAudioSession()).resolves.toBe(false);
  });
});

describe('createTrackPlayer', () => {
  it('creates a player for the track URI and delegates play/pause', () => {
    const { player } = makeMockPlayer();
    mockCreateAudioPlayer.mockReturnValue(player);

    const handle = createTrackPlayer('https://example.com/track.mp3');
    expect(handle).not.toBeNull();
    expect(mockCreateAudioPlayer).toHaveBeenCalledWith({
      uri: 'https://example.com/track.mp3',
    });

    handle!.play();
    handle!.pause();
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(player.pause).toHaveBeenCalledTimes(1);
  });

  it('maps native playback status updates to the normalised status', () => {
    const { player, emitStatus } = makeMockPlayer();
    mockCreateAudioPlayer.mockReturnValue(player);

    const seen: AudioPlaybackStatus[] = [];
    createTrackPlayer('https://example.com/track.mp3', (s) => seen.push(s));

    emitStatus({
      isLoaded: true,
      playing: true,
      isBuffering: false,
      didJustFinish: false,
      error: null,
      duration: 187,
      currentTime: 12,
    });
    emitStatus({
      isLoaded: true,
      playing: false,
      isBuffering: false,
      didJustFinish: true,
      error: null,
      duration: 187,
      currentTime: 187,
    });

    expect(seen).toEqual([
      { isLoaded: true, playing: true, isBuffering: false, didJustFinish: false, currentTime: 12, duration: 187, error: null },
      { isLoaded: true, playing: false, isBuffering: false, didJustFinish: true, currentTime: 187, duration: 187, error: null },
    ]);
  });

  it('dispose removes the subscription and releases the player exactly once', () => {
    const { player, subscription } = makeMockPlayer();
    mockCreateAudioPlayer.mockReturnValue(player);

    const handle = createTrackPlayer('https://example.com/track.mp3', () => {});
    handle!.dispose();
    handle!.dispose();

    expect(subscription.remove).toHaveBeenCalledTimes(1);
    expect(player.remove).toHaveBeenCalledTimes(1);
  });

  it('returns null instead of throwing when player creation fails', () => {
    mockCreateAudioPlayer.mockImplementation(() => {
      throw new Error("Cannot find native module 'ExpoAudio'");
    });
    expect(createTrackPlayer('https://example.com/track.mp3')).toBeNull();
  });
});
