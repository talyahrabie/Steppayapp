import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  SafeAreaView,
  StatusBar,
  TouchableOpacity,
  Image,
  type ImageSourcePropType,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import {
  configureAudioSession,
  createTrackPlayer,
  type TrackPlayer,
} from '../lib/audioPlayback';
import { useApp } from './context/AppContext';
import { trackEvent } from '../lib/analytics';

interface Track {
  id: string;
  title: string;
  /** Arabic title, shown when the app language is Arabic (if provided). */
  titleAr?: string;
  artist: string;
  duration: string;
  category: string;
  /**
   * Stream URL for this track. Tracks without one report an honest
   * "audio not available" error state (see handlePlayTrack) instead of
   * pretending to play. All wired URLs are free-license sources —
   * see the credits on the About (info) page and
   * ~/workspace/steppay-review/media-sources-v1.md for licenses.
   */
  audioUrl?: string;
}

/**
 * Category artwork (adopted local assets, one per category) — replaces
 * the former remote CloudFront URLs. Tracks carry no image of their
 * own; every row and the Now Playing bar resolve artwork by category.
 */
const categoryImages: Record<string, ImageSourcePropType> = {
  running: require('../assets/img/media/cat-running.jpg'),
  workout: require('../assets/img/media/cat-workout.jpg'),
  relaxing: require('../assets/img/media/cat-relaxing.jpg'),
  quran: require('../assets/img/media/cat-quran.jpg'),
  azkar: require('../assets/img/media/cat-azkar.jpg'),
};

/**
 * Audio library v1 (owner-approved structure): 5 categories × 3 tracks.
 * 14 of 15 tracks are wired to verified free-license streams (CC0,
 * public domain, CC-BY — credits on the About page — or the explicitly
 * free Islamic Network CDN); sources and licenses are documented in
 * ~/workspace/steppay-review/media-sources-v1.md. Post-Prayer Azkar has
 * NO verified free source, so it intentionally keeps no audioUrl and
 * shows the honest "audio not available yet" state.
 */
const tracks: Track[] = [
  // Running
  {
    id: '1',
    title: 'New Start!',
    artist: 'PIKASONIC',
    duration: '4:12',
    category: 'running',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/0/08/New_Start%21_-_PIKASONIC-422729382.mp3',
  },
  {
    id: '2',
    title: 'Speed Energy',
    artist: 'WinnieTheMoog',
    duration: '1:45',
    category: 'running',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/2/2f/Speed_Energy_by_WinnieTheMoog.ogg',
  },
  {
    id: '3',
    title: 'Dance of the Electronic Fairies',
    artist: 'Monplaisir',
    duration: '2:21',
    category: 'running',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/b/b9/Monplaisir_-_03_-_Dance_of_the_electronic_fairies.ogg',
  },
  // Workout
  {
    id: '4',
    title: 'Miss You',
    artist: 'PIKASONIC',
    duration: '3:55',
    category: 'workout',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/1/17/Miss_You_-_PIKASONIC-440600472.mp3',
  },
  {
    id: '5',
    title: 'Clap Along With Me',
    artist: 'Sascha Ende',
    duration: '2:56',
    category: 'workout',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/8/8f/Clap_Along_With_Me_par_Sascha_Ende.mp3',
  },
  {
    id: '6',
    title: 'Game Mode',
    artist: 'WinnieTheMoog',
    duration: '0:40',
    category: 'workout',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/4/49/Game_Mode_by_WinnieTheMoog.ogg',
  },
  // Relaxing
  {
    id: '7',
    title: 'Forest Evening Ambience',
    titleAr: 'أجواء الغابة المسائية',
    artist: 'Nature Sounds',
    duration: '3:11',
    category: 'relaxing',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/6/65/Waidachswald_Oberschefflenz_Abend_20250616_2005.ogg',
  },
  {
    id: '8',
    title: 'Ocean Waves',
    titleAr: 'أمواج البحر',
    artist: 'Nature Sounds',
    duration: '2:00',
    category: 'relaxing',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/f/f1/Oceanwavescrushing.ogg',
  },
  {
    id: '9',
    title: 'Rain, Thunder & Birds',
    titleAr: 'مطر ورعد وطيور',
    artist: 'Nature Sounds',
    duration: '2:14',
    category: 'relaxing',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Rain_thunder_and_birds.ogg',
  },
  // Quran — Mishary Alafasy via the Islamic Network CDN (free for apps)
  {
    id: '10',
    title: 'Surah Al-Fatiha',
    titleAr: 'سورة الفاتحة',
    artist: 'Mishary Alafasy',
    duration: '1:29',
    category: 'quran',
    audioUrl: 'https://cdn.islamic.network/quran/audio-surah/128/ar.alafasy/1.mp3',
  },
  {
    id: '11',
    title: 'Surah Ar-Rahman',
    titleAr: 'سورة الرحمن',
    artist: 'Mishary Alafasy',
    duration: '11:56',
    category: 'quran',
    audioUrl: 'https://cdn.islamic.network/quran/audio-surah/128/ar.alafasy/55.mp3',
  },
  {
    id: '12',
    title: 'Surah Al-Mulk',
    titleAr: 'سورة الملك',
    artist: 'Mishary Alafasy',
    duration: '8:13',
    category: 'quran',
    audioUrl: 'https://cdn.islamic.network/quran/audio-surah/128/ar.alafasy/67.mp3',
  },
  // Azkar
  {
    id: '13',
    title: 'Morning Azkar',
    titleAr: 'أذكار الصباح',
    artist: 'Azkar',
    duration: '24:31',
    category: 'azkar',
    // Provisional source (Public Domain Mark, owner-approved) — the
    // archive.org file name is percent-encoded, so this URL is
    // intentionally double-encoded; do not "fix" the encoding.
    audioUrl: 'https://archive.org/download/abuhassan_hotmail_2/2%20-%20%25D8%25A3%25D8%25B0%25D9%2583%25D8%25A7%25D8%25B1%20%25D8%25A7%25D9%2584%25D8%25B5%25D8%25A8%25D8%25A7%25D8%25AD.mp3',
  },
  {
    id: '14',
    title: 'Evening Azkar',
    titleAr: 'أذكار المساء — الشيخ عمر عبد الكافي',
    artist: 'Sheikh Omar Abdel Kafi',
    duration: '11:44',
    category: 'azkar',
    audioUrl: 'https://archive.org/download/02._2024031402./02.%D8%A3%D8%B0%D9%83%D8%A7%D8%B1%20%D8%A7%D9%84%D9%85%D8%B3%D8%A7%D8%A1%20%D9%84%D8%AA%D8%AD%D8%B5%D9%8A%D9%86%20%D9%86%D9%81%D8%B3%D9%83%20%D9%84%D9%84%D8%B4%D9%8A%D8%AE%20%D8%B9%D9%85%D8%B1%20%D8%B9%D8%A8%D8%AF%20%D8%A7%D9%84%D9%83%D8%A7%D9%81%D9%8A.mp3',
  },
  {
    // No verified free-license recording of post-prayer azkar exists —
    // intentionally left without an audioUrl (honest unavailable state).
    id: '15',
    title: 'Post-Prayer Azkar',
    titleAr: 'أذكار بعد الصلاة',
    artist: 'Azkar',
    duration: '0:00',
    category: 'azkar',
  },
];

export default function MediaScreen() {
  const { t, language, colors, theme } = useApp();
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const playerRef = useRef<TrackPlayer | null>(null);

  // The library is shown as one section per category, in this fixed
  // order. Section labels come from the app i18n dictionary (EN/AR).
  const categories = [
    { id: 'running', label: t('media_cat_running'), icon: 'walk' as const, gradient: ['#F97316', '#EF4444'] as [string, string] },
    { id: 'workout', label: t('media_cat_workout'), icon: 'barbell' as const, gradient: ['#A855F7', '#6366F1'] as [string, string] },
    { id: 'relaxing', label: t('media_cat_relaxing'), icon: 'leaf' as const, gradient: ['#10B981', '#14B8A6'] as [string, string] },
    { id: 'quran', label: t('media_cat_quran'), icon: 'book' as const, gradient: ['#22C55E', '#84CC16'] as [string, string] },
    { id: 'azkar', label: t('media_cat_azkar'), icon: 'moon' as const, gradient: ['#6366F1', '#A855F7'] as [string, string] },
  ];

  /** عنوان المقطع بلغة التطبيق الحالية عند توفر ترجمة عربية. */
  const displayTitle = (track: Track) =>
    language === 'ar' && track.titleAr ? track.titleAr : track.title;

  // إيقاف وتفريغ الصوت عند مغادرة الشاشة
  useEffect(() => {
    return () => {
      if (playerRef.current) {
        playerRef.current.dispose();
        playerRef.current = null;
      }
    };
  }, []);

  const stopCurrentPlayer = () => {
    if (playerRef.current) {
      playerRef.current.dispose();
      playerRef.current = null;
    }
  };

  /** تشغيل/إيقاف فعلي عبر expo-audio — لا توجد محاكاة بعد الآن. */
  const handlePlayTrack = async (track: Track) => {
    setPlaybackError(null);

    // نفس المقطع: تبديل تشغيل/إيقاف مؤقت
    if (currentTrack?.id === track.id && playerRef.current) {
      try {
        if (isPlaying) {
          playerRef.current.pause();
          setIsPlaying(false);
        } else {
          playerRef.current.play();
          setIsPlaying(true);
        }
      } catch (e) {
        console.log('Error toggling playback:', e);
        setPlaybackError(t('media_play_error'));
      }
      return;
    }

    stopCurrentPlayer();
    setCurrentTrack(track);
    setIsPlaying(false);

    // لا يوجد مصدر صوتي لهذا المقطع في البيانات الحالية → حالة خطأ صريحة
    if (!track.audioUrl) {
      setPlaybackError(t('media_audio_unavailable'));
      return;
    }

    try {
      const sessionReady = await configureAudioSession();
      if (!sessionReady) {
        setPlaybackError(t('media_play_error'));
        return;
      }
      const player = createTrackPlayer(track.audioUrl, (status) => {
        if (status.error) {
          setPlaybackError(t('media_play_error'));
          setIsPlaying(false);
          return;
        }
        if (status.isLoaded) {
          setIsPlaying(status.playing);
          if (status.didJustFinish) setIsPlaying(false);
        }
      });
      if (!player) {
        setPlaybackError(t('media_play_error'));
        setIsPlaying(false);
        return;
      }
      playerRef.current = player;
      player.play();
      setIsPlaying(true);
      // Analytics: a track actually started playing (category only).
      trackEvent('media_played', { category: track.category });
    } catch (e) {
      console.log('Error playing track:', e);
      setPlaybackError(t('media_play_error'));
      setIsPlaying(false);
    }
  };

  const renderTrack = (track: Track) => (
    <TouchableOpacity
      key={track.id}
      style={[
        styles.trackCard,
        { backgroundColor: colors.card, borderColor: colors.border },
        currentTrack?.id === track.id && [
          styles.trackCardActive,
          { borderColor: colors.icon },
        ],
      ]}
      onPress={() => handlePlayTrack(track)}
    >
      <Image source={categoryImages[track.category]} style={styles.trackImage} />
      <View style={styles.trackInfo}>
        <Text style={[styles.trackTitle, { color: colors.text }]}>
          {displayTitle(track)}
        </Text>
        <Text style={[styles.trackArtist, { color: colors.subText }]}>
          {track.artist}
        </Text>
      </View>
      <Text style={[styles.trackDuration, { color: colors.subText }]}>
        {track.duration}
      </Text>
      <TouchableOpacity
        style={[styles.trackPlayButton, { backgroundColor: colors.border }]}
        onPress={() => handlePlayTrack(track)}
      >
        <Ionicons
          name={currentTrack?.id === track.id && isPlaying ? 'pause' : 'play'}
          size={20}
          color={colors.icon}
        />
      </TouchableOpacity>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>
          {t('media_title')}
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Tracks grouped by category — one section per category */}
        {categories.map((cat) => (
          <View key={cat.id}>
            <View style={styles.categoryHeader}>
              <LinearGradient
                colors={cat.gradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.categoryHeaderIcon}
              >
                <Ionicons name={cat.icon} size={18} color="#FFFFFF" />
              </LinearGradient>
              <Text style={[styles.categoryHeaderLabel, { color: colors.text }]}>
                {cat.label}
              </Text>
            </View>
            {tracks
              .filter((track) => track.category === cat.id)
              .map((track) => renderTrack(track))}
          </View>
        ))}

        <View style={styles.bottomSpacing} />
      </ScrollView>

      {/* Playback error state */}
      {playbackError && (
        <View style={styles.errorBar}>
          <Ionicons name="alert-circle" size={18} color="#FFFFFF" />
          <Text style={styles.errorText}>{playbackError}</Text>
          <TouchableOpacity onPress={() => setPlaybackError(null)}>
            <Ionicons name="close" size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      )}

      {/* Now Playing Bar */}
      {currentTrack && (
        <View style={styles.nowPlayingBar}>
          <Image
            source={categoryImages[currentTrack.category]}
            style={styles.nowPlayingImage}
          />
          <View style={styles.nowPlayingInfo}>
            <Text style={styles.nowPlayingLabel} numberOfLines={1}>
              {t('media_now_playing')}
            </Text>
            <Text style={styles.nowPlayingTitle} numberOfLines={1}>
              {displayTitle(currentTrack)}
            </Text>
            <Text style={styles.nowPlayingArtist} numberOfLines={1}>
              {currentTrack.artist}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.nowPlayingButton}
            onPress={() => handlePlayTrack(currentTrack)}
          >
            <Ionicons
              name={isPlaying ? 'pause' : 'play'}
              size={28}
              color="#FFFFFF"
            />
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backButton: {
    padding: 8,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1A1A1A',
  },
  headerSpacer: {
    width: 40,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 100,
  },
  categoryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 20,
    marginTop: 24,
    marginBottom: 12,
    gap: 10,
  },
  categoryHeaderIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryHeaderLabel: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1A1A1A',
  },
  trackCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'transparent',
    marginHorizontal: 20,
    marginBottom: 12,
    padding: 12,
    borderRadius: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  trackCardActive: {
    borderWidth: 2,
    borderColor: '#4A90E2',
  },
  trackImage: {
    width: 56,
    height: 56,
    borderRadius: 12,
  },
  trackInfo: {
    flex: 1,
    marginLeft: 12,
    paddingRight: 8,
  },
  trackTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1A1A1A',
  },
  trackArtist: {
    fontSize: 13,
    color: '#888888',
    marginTop: 2,
  },
  trackDuration: {
    fontSize: 12,
    color: '#888888',
    marginRight: 12,
    flexShrink: 0,
  },
  trackPlayButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#E3F2FD',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomSpacing: {
    height: 30,
  },
  errorBar: {
    position: 'absolute',
    bottom: 96,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#C62828',
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  errorText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '500',
  },
  nowPlayingBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1A2A4A',
    padding: 12,
    paddingBottom: 24,
  },
  nowPlayingImage: {
    width: 48,
    height: 48,
    borderRadius: 8,
  },
  nowPlayingInfo: {
    flex: 1,
    marginLeft: 12,
  },
  nowPlayingLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: 'rgba(255,255,255,0.6)',
    marginBottom: 2,
  },
  nowPlayingTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  nowPlayingArtist: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.6)',
    marginTop: 2,
  },
  nowPlayingButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#4A90E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
