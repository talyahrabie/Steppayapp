import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, SafeAreaView, StatusBar,
  TouchableOpacity, ActivityIndicator, Modal
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  configureAudioSession,
  createTrackPlayer,
  type TrackPlayer,
} from '../../lib/audioPlayback';
import CategoryTabs from '../components/CategoryTabs';
import ExerciseCard from '../components/ExerciseCard';
import MiniPlayer from '../components/MiniPlayer';
import { fetchExercises, type Exercise } from '../../lib/exercises';
import { getDaySteps } from '../../lib/stepHistory';
import { todayKey } from '../../lib/config';
import { useApp } from '../context/AppContext';
import { formatStepsDistance, unitLabel } from '../../lib/units';

// Real library tracks (same verified URLs as app/media.tsx, upgraded
// 2026-12-21 media-quality pass): Motivation = Born Of The Sky
// (320 kbps), Energy = Starfire (320 kbps), Calm Walk = In This
// Moment piano (320 kbps), Quran = Al-Fatiha Abdul Basit (192 kbps).
const STREAM_URLS: Record<string, string> = {
  motivation: 'https://www.scottbuckley.com.au/library/wp-content/uploads/2025/08/BornOfTheSky.mp3',
  energy: 'https://www.scottbuckley.com.au/library/wp-content/uploads/2026/01/Starfire.mp3',
  calm: 'https://www.scottbuckley.com.au/library/wp-content/uploads/2026/08/InThisMoment.mp3',
  quran: 'https://cdn.islamic.network/quran/audio-surah/128/ar.abdulbasitmurattal/1.mp3',
};

const DONE_KEY_PREFIX = 'exercise_done_';

export default function ActivityScreen() {
  const { colors, language, t, units } = useApp();
  const isAr = language === 'ar';

  const [activeCategory, setActiveCategory] = useState('exercises');
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogSource, setCatalogSource] = useState<'cloud' | 'local'>('local');
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
  const [todaySteps, setTodaySteps] = useState(0);

  // Session (START) state
  const [session, setSession] = useState<Exercise | null>(null);
  const [sessionLeft, setSessionLeft] = useState(0);
  const [sessionRunning, setSessionRunning] = useState(false);
  const sessionTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Mini player state
  const playerRef = useRef<TrackPlayer | null>(null);
  const playGenRef = useRef(0);
  const finishedRef = useRef(false);
  const autoplayRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  const [positionSec, setPositionSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [activeMedia, setActiveMedia] = useState('quran');

  const categories = [
    { id: 'exercises', label: isAr ? 'تمارين' : 'Exercises', icon: 'fitness' as const, color: '#4A90E2' },
    { id: 'relaxation', label: isAr ? 'استرخاء' : 'Relaxation', icon: 'leaf' as const, color: '#26A69A' },
    { id: 'nutrition', label: isAr ? 'تغذية' : 'Nutrition', icon: 'nutrition' as const, color: '#FFA726' },
    { id: 'remembrances', label: isAr ? 'أذكار' : 'Remembrances', icon: 'book' as const, color: '#9575CD' },
  ];

  const mediaSections = [
    { id: 'motivation', label: t('act_motivation'), icon: 'flash' as const, title: isAr ? 'بودكاست تحفيزي' : 'Motivation Podcast' },
    { id: 'energy', label: t('act_energy'), icon: 'speedometer' as const, title: isAr ? 'موسيقى حماسية' : 'Energy Boost' },
    { id: 'calm', label: t('act_calm_walk'), icon: 'sunny' as const, title: isAr ? 'مشي هادئ' : 'Calm Walk Melodies' },
    { id: 'quran', label: t('act_quran'), icon: 'book' as const, title: isAr ? 'القرآن الكريم' : 'Holy Quran' },
  ];

  // Catalog: Supabase first, bundled fallback (2026-12-21 audit).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const result = await fetchExercises(isAr);
      if (cancelled) return;
      setExercises(result.exercises);
      setCatalogSource(result.source);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [language]);

  // Today's distance + completed exercises refresh on focus.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const steps = await getDaySteps(todayKey());
        if (!cancelled) setTodaySteps(steps);
        const done = new Set<string>();
        for (const ex of exercises) {
          const v = await AsyncStorage.getItem(
            `${DONE_KEY_PREFIX}${todayKey()}_${ex.id}`
          ).catch(() => null);
          if (v === 'true') done.add(ex.id);
        }
        if (!cancelled) setCompletedIds(done);
      })();
      return () => {
        cancelled = true;
      };
    }, [exercises])
  );

  // Pause the mini player when leaving the tab (no overlap with the
  // Media screen's player).
  useFocusEffect(
    useCallback(() => {
      return () => {
        playerRef.current?.pause();
        setIsPlaying(false);
      };
    }, [])
  );

  useEffect(() => {
    void configureAudioSession();
    return () => {
      playGenRef.current += 1;
      playerRef.current?.dispose();
      playerRef.current = null;
    };
  }, []);

  const loadAudio = useCallback((mediaId: string) => {
    const gen = ++playGenRef.current;
    setIsBuffering(true);
    setPlaybackError(false);
    setPositionSec(0);
    setDurationSec(0);
    finishedRef.current = false;
    playerRef.current?.dispose();
    playerRef.current = null;
    const player = createTrackPlayer(STREAM_URLS[mediaId], (status) => {
      if (gen !== playGenRef.current) return;
      if (status.error) {
        // Surface the failure instead of buffering forever
        // (2026-12-21 audit); dispose so the next tap retries.
        setPlaybackError(true);
        setIsBuffering(false);
        setIsPlaying(false);
        playerRef.current?.dispose();
        playerRef.current = null;
        return;
      }
      if (status.isLoaded) {
        setIsPlaying(status.playing);
        setIsBuffering(status.isBuffering);
        setPositionSec(status.currentTime);
        if (status.duration > 0) setDurationSec(status.duration);
        if (status.didJustFinish) {
          finishedRef.current = true;
          setIsPlaying(false);
        }
      }
    });
    if (!player) {
      setIsBuffering(false);
      setPlaybackError(true);
      return;
    }
    playerRef.current = player;
    if (autoplayRef.current) {
      autoplayRef.current = false;
      player.play();
    }
  }, []);

  useEffect(() => {
    loadAudio(activeMedia);
  }, [activeMedia, loadAudio]);

  const handlePlayPause = () => {
    if (!playerRef.current) {
      autoplayRef.current = true;
      loadAudio(activeMedia);
      return;
    }
    if (isPlaying) {
      playerRef.current.pause();
      setIsPlaying(false);
    } else {
      if (finishedRef.current) {
        playerRef.current.seekTo(0);
        finishedRef.current = false;
      }
      playerRef.current.play();
      setIsPlaying(true);
    }
  };

  const selectMedia = (mediaId: string) => {
    if (mediaId === activeMedia) {
      handlePlayPause();
      return;
    }
    autoplayRef.current = true;
    setActiveMedia(mediaId);
  };

  const cycleMedia = (direction: 1 | -1) => {
    const index = mediaSections.findIndex((m) => m.id === activeMedia);
    const nextIndex = (index + direction + mediaSections.length) % mediaSections.length;
    autoplayRef.current = true;
    setActiveMedia(mediaSections[nextIndex].id);
  };

  // ── Exercise session timer ──────────────────────────────────────
  const stopSessionTimer = () => {
    if (sessionTimerRef.current) {
      clearInterval(sessionTimerRef.current);
      sessionTimerRef.current = null;
    }
    setSessionRunning(false);
  };

  const completeSession = async (exercise: Exercise) => {
    stopSessionTimer();
    setSessionLeft(0);
    await AsyncStorage.setItem(
      `${DONE_KEY_PREFIX}${todayKey()}_${exercise.id}`,
      'true'
    ).catch(() => {});
    setCompletedIds((prev) => new Set(prev).add(exercise.id));
  };

  const startSession = (exercise: Exercise) => {
    stopSessionTimer();
    setSession(exercise);
    setSessionLeft(exercise.duration_minutes * 60);
    setSessionRunning(false);
  };

  const toggleSessionTimer = () => {
    if (!session) return;
    if (sessionRunning) {
      stopSessionTimer();
      return;
    }
    if (sessionLeft <= 0) setSessionLeft(session.duration_minutes * 60);
    setSessionRunning(true);
    sessionTimerRef.current = setInterval(() => {
      setSessionLeft((prev) => {
        if (prev <= 1) {
          void completeSession(session);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const closeSession = () => {
    stopSessionTimer();
    setSession(null);
  };

  useEffect(() => stopSessionTimer, []);

  const formatClock = (sec: number) => {
    const m = Math.floor(sec / 60);
    const sPart = sec % 60;
    return `${m}:${sPart.toString().padStart(2, '0')}`;
  };

  const currentMedia = mediaSections.find((m) => m.id === activeMedia);
  const visibleExercises = exercises.filter(
    (ex) => ex.category.toLowerCase() === activeCategory
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={colors.text === '#FFFFFF' ? 'light-content' : 'dark-content'} />

      <View style={[styles.header, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
        <Text style={styles.headerTitle}>
          <Text style={styles.headerSte}>Ste</Text>
          <Text style={styles.headerPP}>PP</Text>
          <Text style={styles.headeray}>ay</Text>
        </Text>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        <CategoryTabs categories={categories} activeCategory={activeCategory} onCategoryChange={setActiveCategory} />

        <View style={styles.listSection}>
          {loading ? (
            <ActivityIndicator size="small" color={colors.icon} />
          ) : visibleExercises.length === 0 ? (
            <Text style={[styles.emptyText, { color: colors.subText }]}>
              {t('act_empty_category')}
            </Text>
          ) : (
            visibleExercises.map((ex) => (
              <ExerciseCard
                key={ex.id}
                title={ex.title}
                description={ex.description}
                duration={ex.duration_minutes}
                difficulty={ex.difficulty}
                imageUrl={ex.image_url}
                category={ex.category}
                completed={completedIds.has(ex.id)}
                onStart={() => startSession(ex)}
              />
            ))
          )}
          {!loading && catalogSource === 'local' && (
            <Text style={[styles.offlineNote, { color: colors.subText }]}>
              {t('act_offline_catalog')}
            </Text>
          )}
        </View>

        <View style={styles.mediaContainer}>
          <View style={[styles.mediaHeader, { alignItems: isAr ? 'flex-end' : 'flex-start' }]}>
            <Text style={[styles.mediaMainTitle, { color: colors.text }]}>🎧 {t('act_move_listen')}</Text>
            <Text style={[styles.mediaSubTitle, { color: colors.subText }]}>
              {isAr ? 'عزز خطواتك بالصوت' : 'Boost your steps with sound'} · {formatStepsDistance(todaySteps, units)} {unitLabel(units)} {t('act_today')}
            </Text>
          </View>

          <MiniPlayer
            title={currentMedia?.title ?? ''}
            artist={
              playbackError
                ? t('media_play_error')
                : isBuffering
                  ? isAr ? 'جاري التحميل...' : 'Buffering...'
                  : isPlaying
                    ? isAr ? 'استماع الآن' : 'Listening Now'
                    : isAr ? 'اضغط للتشغيل' : 'Tap to play'
            }
            isPlaying={isPlaying}
            progress={durationSec > 0 ? positionSec / durationSec : 0}
            onSeek={(ratio) => {
              if (durationSec > 0 && playerRef.current) {
                playerRef.current.seekTo(ratio * durationSec);
                setPositionSec(ratio * durationSec);
                finishedRef.current = false;
              }
            }}
            onPlayPause={handlePlayPause}
            onNext={() => cycleMedia(1)}
            onPrevious={() => cycleMedia(-1)}
          />

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.mediaTabsScroll}>
            <View style={[styles.mediaTabs, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
              {mediaSections.map((cat) => (
                <TouchableOpacity
                  key={cat.id}
                  style={[
                    styles.mediaTab,
                    { backgroundColor: colors.card },
                    activeMedia === cat.id && { borderColor: colors.icon, borderWidth: 2 },
                  ]}
                  onPress={() => selectMedia(cat.id)}
                >
                  <Ionicons name={cat.icon} size={18} color={activeMedia === cat.id ? colors.icon : colors.subText} />
                  <Text style={[styles.mediaTabLabel, { color: activeMedia === cat.id ? colors.icon : colors.subText }]}>
                    {cat.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
        </View>
        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Exercise session modal */}
      <Modal visible={session !== null} transparent animationType="slide" onRequestClose={closeSession}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <View style={[styles.modalHeader, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>{session?.title}</Text>
              <TouchableOpacity onPress={closeSession} accessibilityLabel={t('cancel')}>
                <Ionicons name="close" size={24} color={colors.subText} />
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.modalInstructions}>
              <Text style={[styles.modalBody, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>
                {session?.instructions}
              </Text>
            </ScrollView>
            <Text style={[styles.sessionClock, { color: colors.icon }]}>
              {formatClock(sessionLeft)}
            </Text>
            {session && completedIds.has(session.id) && sessionLeft === 0 ? (
              <Text style={[styles.sessionDone, { color: '#4CAF50' }]}>
                ✓ {t('act_session_done')}
              </Text>
            ) : null}
            <View style={[styles.sessionButtons, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
              <TouchableOpacity
                style={[styles.sessionButton, { backgroundColor: colors.icon }]}
                onPress={toggleSessionTimer}
              >
                <Text style={styles.sessionButtonText}>
                  {sessionRunning ? t('act_session_pause') : t('act_session_start')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.sessionButton, { backgroundColor: colors.border }]}
                onPress={() => session && void completeSession(session)}
              >
                <Text style={[styles.sessionButtonText, { color: colors.text }]}>
                  {t('act_session_finish')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 20, paddingVertical: 15, alignItems: 'center' },
  headerTitle: { fontSize: 28, fontWeight: '900', letterSpacing: 1 },
  headerSte: { color: '#4A90E2' },
  headerPP: { color: '#9B59B6' },
  headeray: { color: '#4CAF50' },
  scrollContent: { paddingHorizontal: 20 },
  listSection: { marginVertical: 10 },
  emptyText: { textAlign: 'center', fontSize: 14, paddingVertical: 24 },
  offlineNote: { textAlign: 'center', fontSize: 12, paddingVertical: 8 },
  mediaContainer: { marginTop: 25, paddingBottom: 20 },
  mediaHeader: { marginBottom: 15 },
  mediaMainTitle: { fontSize: 20, fontWeight: 'bold' },
  mediaSubTitle: { fontSize: 13, marginTop: 2 },
  mediaTabsScroll: { marginTop: 15 },
  mediaTabs: { gap: 10 },
  mediaTab: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 25, gap: 8, elevation: 2 },
  mediaTabLabel: { fontSize: 13, fontWeight: '600' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    maxHeight: '85%',
  },
  modalHeader: {
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  modalTitle: { fontSize: 20, fontWeight: '700', flex: 1 },
  modalInstructions: { maxHeight: 220 },
  modalBody: { fontSize: 15, lineHeight: 24 },
  sessionClock: {
    fontSize: 44,
    fontWeight: '800',
    textAlign: 'center',
    marginVertical: 16,
  },
  sessionDone: { textAlign: 'center', fontSize: 15, fontWeight: '700', marginBottom: 8 },
  sessionButtons: { gap: 12 },
  sessionButton: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  sessionButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});
