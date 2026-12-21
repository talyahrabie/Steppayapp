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
  ActivityIndicator,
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
  // Running — 2026-12-21 media-quality pass: 320 kbps Scott Buckley
  // (CC BY 4.0) replaces the 128 kbps PIKASONIC originals; every URL
  // range-verified 206 + ffprobe-measured (research file in repo notes).
  {
    id: '1',
    title: 'Born Of The Sky',
    titleAr: 'وُلد من السماء',
    artist: 'Scott Buckley',
    duration: '3:08',
    category: 'running',
    audioUrl: 'https://www.scottbuckley.com.au/library/wp-content/uploads/2025/08/BornOfTheSky.mp3',
  },
  {
    id: '2',
    title: 'Speed Energy',
    titleAr: 'طاقة السرعة',
    artist: 'WinnieTheMoog',
    duration: '1:45',
    category: 'running',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/2/2f/Speed_Energy_by_WinnieTheMoog.ogg/Speed_Energy_by_WinnieTheMoog.ogg.mp3',
  },
  {
    id: '3',
    title: 'Dance of the Electronic Fairies',
    titleAr: 'رقصة الجنيات الإلكترونية',
    artist: 'Monplaisir',
    duration: '2:21',
    category: 'running',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/b/b9/Monplaisir_-_03_-_Dance_of_the_electronic_fairies.ogg/Monplaisir_-_03_-_Dance_of_the_electronic_fairies.ogg.mp3',
  },
  // Workout
  {
    id: '4',
    title: 'Starfire',
    titleAr: 'نار النجوم',
    artist: 'Scott Buckley',
    duration: '5:41',
    category: 'workout',
    audioUrl: 'https://www.scottbuckley.com.au/library/wp-content/uploads/2026/01/Starfire.mp3',
  },
  {
    id: '16',
    title: 'Origami',
    titleAr: 'أوريغامي',
    artist: 'Scott Buckley',
    duration: '3:09',
    category: 'workout',
    audioUrl: 'https://www.scottbuckley.com.au/library/wp-content/uploads/2025/10/Origami.mp3',
  },
  {
    id: '5',
    title: 'Clap Along With Me',
    titleAr: 'صفّق معي',
    artist: 'Sascha Ende',
    duration: '2:56',
    category: 'workout',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/8/8f/Clap_Along_With_Me_par_Sascha_Ende.mp3',
  },
  {
    id: '6',
    title: 'Game Mode',
    titleAr: 'وضع اللعب',
    artist: 'WinnieTheMoog',
    duration: '0:40',
    category: 'workout',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/4/49/Game_Mode_by_WinnieTheMoog.ogg/Game_Mode_by_WinnieTheMoog.ogg.mp3',
  },
  // Relaxing
  {
    id: '7',
    title: 'Forest Evening Ambience',
    titleAr: 'أجواء الغابة المسائية',
    artist: 'Nature Sounds',
    duration: '3:11',
    category: 'relaxing',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/6/65/Waidachswald_Oberschefflenz_Abend_20250616_2005.ogg/Waidachswald_Oberschefflenz_Abend_20250616_2005.ogg.mp3',
  },
  {
    id: '8',
    title: 'Ocean Waves',
    titleAr: 'أمواج البحر',
    artist: 'Nature Sounds',
    duration: '2:00',
    category: 'relaxing',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f1/Oceanwavescrushing.ogg/Oceanwavescrushing.ogg.mp3',
  },
  {
    id: '9',
    title: 'Rainforest Rain',
    titleAr: 'مطر الغابة المطيرة',
    artist: 'Nature Sounds',
    duration: '22:41',
    category: 'relaxing',
    audioUrl: 'https://archive.org/download/relaxingrainsounds/Rainforest%20Part%201.mp3',
  },
  {
    id: '17',
    title: 'Rain in the Woods',
    titleAr: 'مطر في الغابة',
    artist: 'Nature Sounds',
    duration: '1:25',
    category: 'relaxing',
    audioUrl: 'https://upload.wikimedia.org/wikipedia/commons/d/dc/Bourne_woods_rain_2020-05-10_0800.mp3',
  },
  {
    id: '18',
    title: 'In This Moment',
    titleAr: 'في هذه اللحظة',
    artist: 'Scott Buckley',
    duration: '3:20',
    category: 'relaxing',
    audioUrl: 'https://www.scottbuckley.com.au/library/wp-content/uploads/2026/08/InThisMoment.mp3',
  },
  {
    id: '19',
    title: 'Penumbra',
    titleAr: 'شبه الظل',
    artist: 'Scott Buckley',
    duration: '7:30',
    category: 'relaxing',
    audioUrl: 'https://www.scottbuckley.com.au/library/wp-content/uploads/2025/07/Penumbra.mp3',
  },
  // Quran — Abdul Basit (Murattal) at 192 kbps via the Islamic
  // Network CDN (2026-12-21 quality pass), Alafasy kept as the
  // alternate voice.
  {
    id: '20',
    title: 'Surah Al-Fatiha — Abdul Basit',
    titleAr: 'سورة الفاتحة — عبد الباسط',
    artist: 'Abdul Basit',
    duration: '1:05',
    category: 'quran',
    audioUrl: 'https://cdn.islamic.network/quran/audio-surah/128/ar.abdulbasitmurattal/1.mp3',
  },
  {
    id: '21',
    title: 'Surah Ar-Rahman — Abdul Basit',
    titleAr: 'سورة الرحمن — عبد الباسط',
    artist: 'Abdul Basit',
    duration: '10:40',
    category: 'quran',
    audioUrl: 'https://cdn.islamic.network/quran/audio-surah/128/ar.abdulbasitmurattal/55.mp3',
  },
  {
    id: '22',
    title: 'Surah Al-Mulk — Abdul Basit',
    titleAr: 'سورة الملك — عبد الباسط',
    artist: 'Abdul Basit',
    duration: '8:30',
    category: 'quran',
    audioUrl: 'https://cdn.islamic.network/quran/audio-surah/128/ar.abdulbasitmurattal/67.mp3',
  },
  {
    id: '10',
    title: 'Surah Al-Fatiha — Alafasy',
    titleAr: 'سورة الفاتحة — العفاسي',
    artist: 'Mishary Alafasy',
    duration: '0:52',
    category: 'quran',
    audioUrl: 'https://cdn.islamic.network/quran/audio-surah/128/ar.alafasy/1.mp3',
  },
  {
    id: '11',
    title: 'Surah Ar-Rahman — Alafasy',
    titleAr: 'سورة الرحمن — العفاسي',
    artist: 'Mishary Alafasy',
    duration: '11:19',
    category: 'quran',
    audioUrl: 'https://cdn.islamic.network/quran/audio-surah/128/ar.alafasy/55.mp3',
  },
  {
    id: '12',
    title: 'Surah Al-Mulk — Alafasy',
    titleAr: 'سورة الملك — العفاسي',
    artist: 'Mishary Alafasy',
    duration: '7:35',
    category: 'quran',
    audioUrl: 'https://cdn.islamic.network/quran/audio-surah/128/ar.alafasy/67.mp3',
  },
  // Azkar — Fares Abbad matched pair at 128 kbps CBR (2026-12-21
  // quality pass; replaces the ~108 kbps VBR evening track).
  {
    id: '13',
    title: 'Morning Azkar — Fares Abbad',
    titleAr: 'أذكار الصباح — فارس عباد',
    artist: 'Fares Abbad',
    duration: '20:33',
    category: 'azkar',
    audioUrl: 'https://archive.org/download/azkar_alsabah_w_almsaa/fares_abad_sabah.mp3',
  },
  {
    id: '14',
    title: 'Evening Azkar — Fares Abbad',
    titleAr: 'أذكار المساء — فارس عباد',
    artist: 'Fares Abbad',
    duration: '15:07',
    category: 'azkar',
    audioUrl: 'https://archive.org/download/azkar_alsabah_w_almsaa/fares_abad_masaa.mp3',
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
  const [isBuffering, setIsBuffering] = useState(false);
  const [positionSec, setPositionSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const playerRef = useRef<TrackPlayer | null>(null);
  // Generation guard (2026-12-21 audit): rapid track switching used
  // to orphan players that kept playing unreferenced. Every play
  // request bumps the generation; stale async completions dispose
  // their player instead of adopting it.
  const playGenRef = useRef(0);
  const finishedRef = useRef(false);
  const playedEventRef = useRef<string | null>(null);
  const currentTrackRef = useRef<Track | null>(null);
  currentTrackRef.current = currentTrack;
  const progressWidthRef = useRef(1);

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

  const playNext = (from: Track, dir: 1 | -1) => {
    const playable = tracks.filter((tr) => tr.audioUrl);
    const idx = playable.findIndex((tr) => tr.id === from.id);
    if (idx < 0) return;
    const next = playable[(idx + dir + playable.length) % playable.length];
    void handlePlayTrack(next);
  };

  /** تشغيل/إيقاف فعلي عبر expo-audio — لا توجد محاكاة بعد الآن. */
  const handlePlayTrack = async (track: Track) => {
    // No audio source: honest message WITHOUT killing current
    // playback (2026-12-21 audit).
    if (!track.audioUrl) {
      setPlaybackError(t('media_audio_unavailable'));
      return;
    }
    setPlaybackError(null);
    const gen = ++playGenRef.current;

    // نفس المقطع: تبديل تشغيل/إيقاف مؤقت (وإعادة من البداية بعد الانتهاء)
    if (currentTrackRef.current?.id === track.id && playerRef.current) {
      try {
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
      } catch (e) {
        console.log('Error toggling playback:', e);
        setPlaybackError(t('media_play_error'));
      }
      return;
    }

    stopCurrentPlayer();
    setCurrentTrack(track);
    setIsPlaying(false);
    setIsBuffering(true);
    setPositionSec(0);
    setDurationSec(0);
    finishedRef.current = false;
    playedEventRef.current = null;

    try {
      const sessionReady = await configureAudioSession();
      if (gen !== playGenRef.current) return; // superseded while awaiting
      if (!sessionReady) {
        setPlaybackError(t('media_play_error'));
        setIsBuffering(false);
        return;
      }
      const player = createTrackPlayer(track.audioUrl, (status) => {
        if (gen !== playGenRef.current) return;
        if (status.error) {
          // Dispose the failed player so the next tap truly retries
          // (2026-12-21 audit: retry used to be a silent no-op).
          setPlaybackError(t('media_play_error'));
          setIsPlaying(false);
          setIsBuffering(false);
          stopCurrentPlayer();
          return;
        }
        if (status.isLoaded) {
          setIsBuffering(status.isBuffering);
          setPositionSec(status.currentTime);
          if (status.duration > 0) setDurationSec(status.duration);
          setIsPlaying(status.playing);
          if (status.playing && playedEventRef.current !== track.id) {
            playedEventRef.current = track.id;
            trackEvent('media_played', { category: track.category });
          }
          if (status.didJustFinish) {
            finishedRef.current = true;
            setIsPlaying(false);
            playNext(track, 1);
          }
        }
      });
      if (!player) {
        setPlaybackError(t('media_play_error'));
        setIsBuffering(false);
        return;
      }
      if (gen !== playGenRef.current) {
        player.dispose();
        return;
      }
      playerRef.current = player;
      player.setLockScreenMetadata(displayTitle(track), track.artist);
      player.play();
    } catch (e) {
      if (gen !== playGenRef.current) return;
      console.log('Error playing track:', e);
      setPlaybackError(t('media_play_error'));
      setIsBuffering(false);
      setIsPlaying(false);
    }
  };

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const sPart = Math.floor(sec % 60);
    return `${m}:${sPart.toString().padStart(2, '0')}`;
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
      <View style={[styles.header, { flexDirection: language === 'ar' ? 'row-reverse' : 'row' }]}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={styles.backButton}
        >
          <Ionicons name={language === 'ar' ? 'arrow-forward' : 'arrow-back'} size={24} color={colors.text} />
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
            <View style={[styles.categoryHeader, { flexDirection: language === 'ar' ? 'row-reverse' : 'row' }]}>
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
          <View style={styles.nowPlayingRow}>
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
              onPress={() => playNext(currentTrack, -1)}
              accessibilityLabel={t('media_prev')}
            >
              <Ionicons name={language === 'ar' ? 'play-forward' : 'play-back'} size={24} color="#FFFFFF" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.nowPlayingButton}
              onPress={() => handlePlayTrack(currentTrack)}
              accessibilityLabel={isPlaying ? t('media_pause') : t('media_play')}
            >
              {isBuffering ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Ionicons
                  name={isPlaying ? 'pause' : 'play'}
                  size={28}
                  color="#FFFFFF"
                />
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.nowPlayingButton}
              onPress={() => playNext(currentTrack, 1)}
              accessibilityLabel={t('media_next')}
            >
              <Ionicons name={language === 'ar' ? 'play-back' : 'play-forward'} size={24} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
          <View style={styles.progressRow}>
            <Text style={styles.progressTime}>{formatTime(positionSec)}</Text>
            <TouchableOpacity
              style={styles.progressTrack}
              activeOpacity={1}
              onLayout={(e) => {
                progressWidthRef.current = e.nativeEvent.layout.width;
              }}
              onPressIn={(e) => {
                if (durationSec <= 0 || !playerRef.current) return;
                const ratio = Math.min(
                  1,
                  Math.max(0, e.nativeEvent.locationX / (progressWidthRef.current || 1))
                );
                playerRef.current.seekTo(ratio * durationSec);
                setPositionSec(ratio * durationSec);
                finishedRef.current = false;
              }}
            >
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${
                      durationSec > 0
                        ? Math.min(100, (positionSec / durationSec) * 100)
                        : 0
                    }%`,
                  },
                ]}
              />
            </TouchableOpacity>
            <Text style={styles.progressTime}>
              {durationSec > 0 ? formatTime(durationSec) : currentTrack.duration}
            </Text>
          </View>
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
  nowPlayingRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  progressTime: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 11,
    fontWeight: '600',
    minWidth: 34,
    textAlign: 'center',
  },
  progressTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.3)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 3,
  },
  nowPlayingBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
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
