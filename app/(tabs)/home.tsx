import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  SafeAreaView,
  StatusBar
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import StepCounter from '../components/StepCounter';
import PointsDisplay from '../components/PointsDisplay';
import FeatureCard from '../components/FeatureCard';
import DhikrReminder, { loadAzkarProgress, type AzkarProgress } from '../components/DhikrReminder';
import { usePedometer } from '../hooks/usePedometer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking } from 'react-native';
import { useApp } from '../context/AppContext';
import { todayKey } from '../../lib/config';
import { formatDate } from '../../lib/format';
import { DAILY_STEP_GOAL } from '../../lib/config';
import { supabase } from '../../lib/supabase';
import { getMergedHistoryRange, DayRecord } from '../../lib/stepHistory';
import { formatStepsDistance, unitLabel } from '../../lib/units';

export default function HomeScreen() {
  // The shared pedometer engine: it owns the sensor subscription, feeds
  // AppContext (points/XP), persists today's total and syncs to Supabase.
  // Home previously ran its own duplicate pedometer + 3-second polling and
  // never wrote anything to the shared state — that is all gone now.
  const {
    steps,
    calories,
    isAvailable,
    permissionState,
    lastEventAt,
    historyVersion,
  } = usePedometer();
  const { pointsEarnedToday } = useApp();
  const { stepTracking, colors, theme, t, units, toggleTheme, language } = useApp();
  const isAr = language === 'ar';
  const [showDhikr, setShowDhikr] = useState(false);
  const [azkar, setAzkar] = useState<AzkarProgress | null>(null);
  const [weekRecords, setWeekRecords] = useState<DayRecord[]>([]);
  const [, setNowTick] = useState(0);

  const dailyGoal = DAILY_STEP_GOAL;

  // Honest live indicator (2026-12-21 audit): a denied motion
  // permission or a silent sensor must never read as "Live".
  const sensorStale =
    lastEventAt > 0 && Date.now() - lastEventAt > 120_000;
  const trackingKind = !stepTracking
    ? 'paused'
    : permissionState === 'denied'
      ? 'denied'
      : !isAvailable
        ? 'none'
        : sensorStale
          ? 'stale'
          : 'live';

  const trackingStatus =
    trackingKind === 'paused'
      ? t('home_paused')
      : trackingKind === 'denied'
        ? t('home_permission_needed')
        : trackingKind === 'stale'
          ? t('home_sensor_waiting')
          : trackingKind === 'live'
            ? t('home_live_tracking')
            : t('home_no_sensor');

  const pillColor =
    trackingKind === 'live'
      ? '#4CAF50'
      : trackingKind === 'paused'
        ? '#FFA726'
        : trackingKind === 'denied' || trackingKind === 'stale'
          ? '#FF9800'
          : '#9E9E9E';

  // Re-render every 30s so the stale transition shows without input.
  useEffect(() => {
    const id = setInterval(() => setNowTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  // Weekly strip: last 7 days (merged local + cloud, same source as
  // History), counting the days that reached the daily goal.
  const loadWeek = useCallback(async () => {
    try {
      const { data } = await supabase.auth.getSession();
      const userId = data.session?.user?.id ?? null;
      const merged = await getMergedHistoryRange(7, userId);
      setWeekRecords(merged);
    } catch (e) {
      console.log('Error loading weekly history:', e);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadWeek();
    }, [loadWeek])
  );

  // Refresh the strip when today's goal is crossed and whenever a
  // history write lands (historyVersion) — the old fire-and-forget
  // read could miss today's dot until re-entry.
  const goalReachedToday = steps >= dailyGoal;
  useEffect(() => {
    loadWeek();
  }, [goalReachedToday, historyVersion, loadWeek]);

  useFocusEffect(
    useCallback(() => {
      loadAzkarProgress().then(setAzkar).catch(() => {});
    }, [])
  );

  // Notification deep link: dhikr reminders route here with
  // ?azkar=1 so the tap opens today's azkar directly.
  const searchParams = useLocalSearchParams<{ azkar?: string }>();
  useEffect(() => {
    if (searchParams.azkar === '1') setShowDhikr(true);
  }, [searchParams.azkar]);

  const goalDays = weekRecords.filter((r) => r.steps >= dailyGoal).length;

  const handleNotifications = () => {
    // Notifications now live inside Settings (the standalone
    // notifications screen has been removed). navigate, never push:
    // push to a tab route remounts the tab navigator at Home
    // (2026-12-21 device bug — Profile rows landed on Home).
    router.navigate('/(tabs)/settings');
  };

  const handleProfile = () => {
    router.navigate('/(tabs)/profile');
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} />
      <ScrollView style={styles.scrollView} showsVerticalScrollIndicator={false}>

        {/* Header: اللوجو عاد من جديد */}
        <View style={[styles.header, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
          <TouchableOpacity onPress={handleProfile} accessibilityLabel={t('nav_profile')}>
            <Ionicons name="person-circle-outline" size={32} color={colors.text} />
          </TouchableOpacity>

          <View style={[styles.logoContainer, { backgroundColor: colors.card }]}>
             <Ionicons name="footsteps" size={20} color="#4A90E2" style={{marginRight: 6}} />
             <Text style={styles.logoText}>
               <Text style={{color: '#4A90E2'}}>Ste</Text>
               <Text style={{color: '#9B59B6'}}>PP</Text>
               <Text style={{color: '#4CAF50'}}>ay</Text>
             </Text>
          </View>

          <View style={[styles.headerActions, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
            <TouchableOpacity onPress={toggleTheme} style={styles.headerAction} accessibilityLabel={t('dark_mode')}>
              <Ionicons name={theme === 'dark' ? 'sunny' : 'moon'} size={24} color={colors.text} />
            </TouchableOpacity>
            <TouchableOpacity onPress={handleNotifications} style={styles.headerAction} accessibilityLabel={t('sec_notifications')}>
              <Ionicons name="notifications-outline" size={26} color={colors.text} />
            </TouchableOpacity>
          </View>
        </View>

        {/* القسم الرئيسي: العداد */}
        <View style={styles.mainFocusContainer}>
          <StepCounter steps={steps} goal={dailyGoal} size={260} />

          <TouchableOpacity
            style={[styles.liveIndicator, { backgroundColor: `${pillColor}1A` }]}
            disabled={trackingKind !== 'denied'}
            onPress={() => Linking.openSettings().catch(() => {})}
            accessibilityLabel={trackingStatus}
          >
             <View style={[styles.dot, { backgroundColor: pillColor }]} />
             <Text style={[styles.liveText, { color: colors.text }]}>
               {trackingStatus}
             </Text>
          </TouchableOpacity>

          {/* Weekly goal strip */}
          <View style={[styles.weeklyStrip, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.weeklyHeader}>
              <Text style={[styles.weeklyLabel, { color: colors.text }]}>{t('home_weekly_goal')}</Text>
              <Text style={[styles.weeklyCount, { color: colors.subText }]}>
                {`${goalDays} ${t('home_of_7_goal_days')}`}
              </Text>
            </View>
            <View style={[styles.weeklyDots, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
              {Array.from({ length: 7 }, (_, i) => {
                const record = weekRecords[i];
                const reached = (record?.steps ?? 0) >= dailyGoal;
                const label = record
                  ? formatDate(new Date(`${record.date}T12:00:00`), language, {
                      weekday: 'narrow',
                    })
                  : '';
                return (
                  <View key={record?.date ?? `day-${i}`} style={styles.weekDay}>
                    <View
                      style={[
                        styles.weekDot,
                        { backgroundColor: reached ? '#4CAF50' : colors.border },
                      ]}
                    />
                    <Text style={[styles.weekDayLabel, { color: colors.subText }]}>
                      {label}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        </View>

        {/* قسم النقاط */}
        <View style={styles.pointsSection}>
           <PointsDisplay points={pointsEarnedToday} label={t('home_points_earned')} size="large" />
        </View>

        {/* الكروت */}
        <View style={styles.cardsContainer}>
          <FeatureCard
            title={t('home_health_metrics')}
            description={`${t('home_calories')}: ${calories} | ${t('home_distance')}: ${formatStepsDistance(steps, units)} ${unitLabel(units)}`}
            icon="heart"
            colors={['#FF5252', '#D32F2F']}
            showChart={false}
            onPress={() => router.push('/history')}
          />

           <FeatureCard
            title={t('home_rewards_store')}
            description={t('home_rewards_desc')}
            icon="gift"
            colors={['#4CAF50', '#388E3C']}
            rightIcon="chevron-forward"
            onPress={() => router.navigate('/(tabs)/rewards')}
          />

          <FeatureCard
            title={t('home_media_library')}
            description={t('home_media_desc')}
            icon="headset"
            colors={['#4A90E2', '#357ABD']}
            rightIcon="chevron-forward"
            onPress={() => router.push('/media')}
          />

          <FeatureCard
            title={t('home_daily_dhikr')}
            description={
              azkar?.completed
                ? t('dhikr_done')
                : azkar && azkar.doneCount > 0
                  ? t('home_azkar_progress')
                      .replace('{done}', String(azkar.doneCount))
                      .replace('{total}', String(azkar.total))
                  : t('home_dhikr_desc')
            }
            icon="book"
            colors={['#26A69A', '#00897B']}
            rightIcon="chevron-forward"
            onPress={() => setShowDhikr(true)}
          />
        </View>

        <View style={styles.bottomSpacing} />
      </ScrollView>

      <DhikrReminder
        visible={showDhikr}
        onDismiss={() => {
          setShowDhikr(false);
          loadAzkarProgress().then(setAzkar).catch(() => {});
        }}
        onComplete={() => {
          loadAzkarProgress().then(setAzkar).catch(() => {});
          setShowDhikr(false);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  scrollView: { flex: 1, padding: 20 },

  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  headerAction: {
    padding: 4
  },

  // --- ستايل اللوجو الجديد ---
  logoContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    // ظل خفيف للجمالية
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    elevation: 2
  },
  logoText: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 0.5
  },
  // -------------------------

  mainFocusContainer: {
    alignItems: 'center',
    marginVertical: 20
  },
  liveIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 15,
    backgroundColor: 'rgba(76, 175, 80, 0.1)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20
  },
  dot: { width: 6, height: 6, borderRadius: 3, marginRight: 6 },
  liveText: { fontSize: 12, color: '#4CAF50', fontWeight: '600' },

  weeklyStrip: {
    marginTop: 15,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignSelf: 'stretch'
  },
  weeklyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10
  },
  weeklyLabel: { fontSize: 13, fontWeight: '700' },
  weeklyCount: { fontSize: 12, fontWeight: '500' },
  weekDay: {
    alignItems: 'center',
    gap: 4,
  },
  weekDayLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  weeklyDots: {
    flexDirection: 'row',
    justifyContent: 'space-between'
  },
  weekDot: { width: 14, height: 14, borderRadius: 7 },

  pointsSection: {
    marginVertical: 10,
    alignItems: 'center'
  },

  cardsContainer: {
    marginTop: 10,
    gap: 15
  },
  bottomSpacing: { height: 40 },
});
