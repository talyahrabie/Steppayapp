import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Animated } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useApp } from '../context/AppContext';
import { todayKey } from '../../lib/config';

/**
 * Daily Azkar (2026-12-21 redesign, Ahmed's request): a rotating
 * set of azkar that renews every day, with intra-day progress
 * persisted so the user resumes where they left off. Completing
 * the full set marks today done (Home card shows it).
 */

import {
  azkarSetForDate, loadAzkarProgress, saveAzkarProgress,
  AZKAR_COMPLETED_KEY, type AzkarItem, type AzkarProgress,
} from '../../lib/azkar';

export { AZKAR_COMPLETED_KEY, loadAzkarProgress, type AzkarProgress };
export const DHIKR_COMPLETED_KEY = AZKAR_COMPLETED_KEY;

interface DhikrReminderProps {
  visible: boolean;
  onDismiss: () => void;
  onComplete: () => void;
}

const DhikrReminder: React.FC<DhikrReminderProps> = ({ visible, onDismiss, onComplete }) => {
  const { colors, t, language } = useApp();
  const isAr = language === 'ar';
  const [set, setSet] = useState<AzkarItem[]>(() => azkarSetForDate(todayKey()));
  const [progress, setProgress] = useState<AzkarProgress | null>(null);
  const scaleAnim = useState(new Animated.Value(1))[0];

  const refresh = useCallback(async () => {
    setSet(azkarSetForDate(todayKey()));
    setProgress(await loadAzkarProgress());
  }, []);

  useEffect(() => {
    if (visible) void refresh();
  }, [visible, refresh]);

  if (!visible || !progress) return null;

  const current = set[progress.index];
  const resumed = progress.index > 0 || progress.count > 0;

  const handleTap = () => {
    if (progress.completed) return;
    Animated.sequence([
      Animated.timing(scaleAnim, { toValue: 0.95, duration: 50, useNativeDriver: true }),
      Animated.spring(scaleAnim, { toValue: 1, friction: 3, useNativeDriver: true }),
    ]).start();

    const nextCount = progress.count + 1;
    if (nextCount < current.count) {
      const next = { ...progress, count: nextCount };
      setProgress(next);
      void saveAzkarProgress(next);
      return;
    }
    // Current azkar finished.
    if (progress.index < set.length - 1) {
      const next: AzkarProgress = {
        ...progress, index: progress.index + 1, count: 0, doneCount: progress.index + 1,
      };
      setProgress(next);
      void saveAzkarProgress(next);
      return;
    }
    const done: AzkarProgress = {
      ...progress, count: current.count, doneCount: set.length, completed: true,
    };
    setProgress(done);
    void saveAzkarProgress(done);
    void AsyncStorage.setItem(AZKAR_COMPLETED_KEY, todayKey()).catch(() => {});
    onComplete();
  };

  return (
    <View style={styles.overlay}>
      <View style={[styles.container, { backgroundColor: colors.card }]}>
        <TouchableOpacity
          style={[styles.closeButton, isAr ? { left: 16, right: undefined } : { right: 16 }]}
          onPress={onDismiss}
          accessibilityLabel={t('cancel')}
        >
          <Ionicons name="close" size={24} color={colors.subText} />
        </TouchableOpacity>

        <View style={[styles.header, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
          <Ionicons name="book" size={24} color={colors.icon} />
          <Text style={[styles.headerText, { color: colors.text }]}>{t('dhikr_title')}</Text>
        </View>

        <Text style={[styles.progressLabel, { color: colors.subText }]}>
          {progress.completed
            ? t('azkar_all_done')
            : t('azkar_progress')
                .replace('{n}', String(progress.index + 1))
                .replace('{total}', String(set.length))}
          {!progress.completed && resumed ? ` · ${t('azkar_resume')}` : ''}
        </Text>

        <View style={[styles.dotsRow, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
          {set.map((_, i) => (
            <View
              key={i}
              style={[
                styles.dot,
                {
                  backgroundColor:
                    progress.completed || i < progress.index
                      ? '#4CAF50'
                      : i === progress.index
                        ? colors.icon
                        : colors.border,
                },
              ]}
            />
          ))}
        </View>

        <TouchableOpacity activeOpacity={0.9} onPress={handleTap} disabled={progress.completed}>
          <Animated.View style={[styles.dhikrCard, { transform: [{ scale: scaleAnim }] }]}>
            <LinearGradient colors={['#4A90E2', '#357ABD']} style={styles.dhikrGradient}>
              <Text style={styles.arabicText}>{current.arabic}</Text>
              <Text style={styles.transliteration}>{current.transliteration}</Text>
              <Text style={styles.meaning}>{isAr ? current.meaningAr : current.meaning}</Text>
            </LinearGradient>
          </Animated.View>
        </TouchableOpacity>

        <View style={styles.counterContainer}>
          <Text style={[styles.counterText, { color: colors.icon }]}>
            {progress.count} / {current.count}
          </Text>
          <View style={[styles.progressBar, { backgroundColor: colors.border }]}>
            <View
              style={[
                styles.progressFill,
                { width: `${Math.min(100, (progress.count / current.count) * 100)}%` },
              ]}
            />
          </View>
        </View>

        <Text style={[styles.tapHint, { color: colors.subText }]}>
          {progress.completed ? t('dhikr_done') : t('dhikr_tap_hint')}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center',
    padding: 20, zIndex: 1000,
  },
  container: {
    width: '100%', maxWidth: 420, borderRadius: 24, padding: 24, alignItems: 'center',
  },
  closeButton: { position: 'absolute', top: 16, zIndex: 2 },
  header: { alignItems: 'center', gap: 8, marginBottom: 8 },
  headerText: { fontSize: 20, fontWeight: '700' },
  progressLabel: { fontSize: 13, marginBottom: 10, textAlign: 'center' },
  dotsRow: { gap: 8, marginBottom: 16 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dhikrCard: { width: '100%', borderRadius: 18, overflow: 'hidden' },
  dhikrGradient: { paddingVertical: 28, paddingHorizontal: 18, alignItems: 'center' },
  arabicText: { fontSize: 26, fontWeight: '700', color: '#FFF', textAlign: 'center' },
  transliteration: { fontSize: 14, color: 'rgba(255,255,255,0.85)', marginTop: 8 },
  meaning: { fontSize: 13, color: 'rgba(255,255,255,0.75)', marginTop: 4, textAlign: 'center' },
  counterContainer: { width: '100%', marginTop: 18, alignItems: 'center' },
  counterText: { fontSize: 22, fontWeight: '700' },
  progressBar: { width: '100%', height: 8, borderRadius: 4, marginTop: 8, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#4CAF50' },
  tapHint: { fontSize: 13, marginTop: 14 },
});

export default DhikrReminder;
