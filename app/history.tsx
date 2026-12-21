import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  SafeAreaView,
  StatusBar,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import WeeklyChart from './components/WeeklyChart';
import { supabase } from '../lib/supabase';
import { getMergedHistoryRange, DayRecord } from '../lib/stepHistory';
import { DAILY_STEP_GOAL } from '../lib/config';
import { useApp } from './context/AppContext';
import { formatDate, formatNumber } from '../lib/format';
import { formatDistanceKm, unitLabel } from '../lib/units';

type Period = 'week' | 'month' | 'year';

const PERIOD_DAYS: Record<Period, number> = { week: 7, month: 30, year: 365 };

interface ListRow {
  key: string;
  title: string;
  subtitle: string;
  steps: number;
  distanceKm: number;
  calories: number;
  points: number;
  goalReached: boolean;
}

/** Parse a local `YYYY-MM-DD` key without timezone surprises. */
const parseKey = (key: string): Date => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
};

const dayTitle = (
  record: DayRecord,
  indexFromEnd: number,
  t: (key: string) => string,
  language: 'en' | 'ar'
): string => {
  if (indexFromEnd === 0) return t('history_today');
  if (indexFromEnd === 1) return t('history_yesterday');
  return formatDate(parseKey(record.date), language, { weekday: 'long' });
};

export default function HistoryScreen() {
  const { colors, t, theme, units, language } = useApp();
  const isAr = language === 'ar';
  const [selectedPeriod, setSelectedPeriod] = useState<Period>('week');
  const [records, setRecords] = useState<DayRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (period: Period) => {
    setLoading(true);
    try {
      const { data } = await supabase.auth.getSession();
      const userId = data.session?.user?.id ?? null;
      const days = PERIOD_DAYS[period];
      const merged = await getMergedHistoryRange(days, userId);
      setRecords(merged);
    } catch (e) {
      console.log('Error loading history:', e);
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load(selectedPeriod);
    }, [load, selectedPeriod])
  );

  // ── Derived data ──────────────────────────────────────────────────────────
  const totalSteps = records.reduce((sum, r) => sum + r.steps, 0);
  const totalDistance = records.reduce((sum, r) => sum + r.distanceKm, 0);
  const totalCalories = records.reduce((sum, r) => sum + r.calories, 0);
  const activeDays = records.filter((r) => r.steps > 0).length;
  const avgSteps = activeDays > 0 ? Math.round(totalSteps / activeDays) : 0;

  // Chart always shows the most recent 7 days.
  const chartData = records.slice(-7).map((r) => ({
    day: formatDate(parseKey(r.date), language, { weekday: 'short' }),
    steps: r.steps,
  }));

  // List rows: daily for week/month, monthly aggregates for year.
  const rows: ListRow[] = (() => {
    if (selectedPeriod === 'year') {
      const byMonth = new Map<string, DayRecord[]>();
      for (const r of records) {
        const monthKey = r.date.slice(0, 7);
        const arr = byMonth.get(monthKey) ?? [];
        arr.push(r);
        byMonth.set(monthKey, arr);
      }
      return [...byMonth.entries()]
        .reverse()
        .map(([monthKey, days]) => {
          const steps = days.reduce((s, d) => s + d.steps, 0);
          const date = parseKey(`${monthKey}-01`);
          return {
            key: monthKey,
            title: formatDate(date, language, { month: 'long', year: 'numeric' }),
            subtitle: `${days.filter((d) => d.steps > 0).length} ${t('history_active_days')}`,
            steps,
            distanceKm: days.reduce((s, d) => s + d.distanceKm, 0),
            calories: days.reduce((s, d) => s + d.calories, 0),
            points: days.reduce((s, d) => s + d.points, 0),
            goalReached: days.some((d) => d.goalReached),
          };
        });
    }
    return [...records].reverse().map((r, i) => ({
      key: r.date,
      title: dayTitle(r, i, t, language),
      subtitle: formatDate(parseKey(r.date), language),
      steps: r.steps,
      distanceKm: r.distanceKm,
      calories: r.calories,
      points: r.points,
      goalReached: r.goalReached,
    }));
  })();

  const hasAnyData = totalSteps > 0;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={styles.backButton}
        >
          <Ionicons name={isAr ? 'arrow-forward' : 'arrow-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>{t('history_title')}</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Period Selector */}
        <View style={[styles.periodSelector, { backgroundColor: colors.border }]}>
          {(
            [
              { period: 'week', label: t('history_week') },
              { period: 'month', label: t('history_month') },
              { period: 'year', label: t('history_year') },
            ] as const
          ).map(({ period, label }) => (
            <TouchableOpacity
              key={period}
              style={[
                styles.periodButton,
                selectedPeriod === period && styles.periodButtonActive,
                selectedPeriod === period && { backgroundColor: colors.card },
              ]}
              onPress={() => setSelectedPeriod(period)}
            >
              <Text
                style={[
                  styles.periodButtonText,
                  { color: colors.subText },
                  selectedPeriod === period && styles.periodButtonTextActive,
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {loading ? (
          <ActivityIndicator size="large" color="#4A90E2" style={{ marginTop: 40 }} />
        ) : (
          <>
            {/* Summary Stats */}
            <View style={[styles.summaryContainer, { backgroundColor: colors.card }]}>
              <View style={styles.summaryRow}>
                <View style={[styles.summaryItem, { backgroundColor: colors.background }]}>
                  <Ionicons name="footsteps" size={20} color="#4A90E2" />
                  <Text style={[styles.summaryValue, { color: colors.text }]}>{formatNumber(totalSteps, language)}</Text>
                  <Text style={[styles.summaryLabel, { color: colors.subText }]}>{t('history_total_steps')}</Text>
                </View>
                <View style={[styles.summaryItem, { backgroundColor: colors.background }]}>
                  <Ionicons name="map" size={20} color="#26A69A" />
                  <Text style={[styles.summaryValue, { color: colors.text }]}>{`${formatDistanceKm(totalDistance, units)} ${unitLabel(units)}`}</Text>
                  <Text style={[styles.summaryLabel, { color: colors.subText }]}>{t('history_distance')}</Text>
                </View>
              </View>
              <View style={styles.summaryRow}>
                <View style={[styles.summaryItem, { backgroundColor: colors.background }]}>
                  <Ionicons name="flame" size={20} color="#E53935" />
                  <Text style={[styles.summaryValue, { color: colors.text }]}>{formatNumber(totalCalories, language)}</Text>
                  <Text style={[styles.summaryLabel, { color: colors.subText }]}>{t('history_calories')}</Text>
                </View>
                <View style={[styles.summaryItem, { backgroundColor: colors.background }]}>
                  <Ionicons name="trending-up" size={20} color="#FFA726" />
                  <Text style={[styles.summaryValue, { color: colors.text }]}>{formatNumber(avgSteps, language)}</Text>
                  <Text style={[styles.summaryLabel, { color: colors.subText }]}>{t('history_daily_avg')}</Text>
                </View>
              </View>
            </View>

            {/* Weekly Chart */}
            <WeeklyChart data={chartData} goal={DAILY_STEP_GOAL} />

            {/* Breakdown */}
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              {selectedPeriod === 'year' ? t('history_monthly_breakdown') : t('history_daily_breakdown')}
            </Text>

            {!hasAnyData ? (
              <View style={[styles.emptyState, { backgroundColor: colors.card }]}>
                <Ionicons name="footsteps-outline" size={40} color={colors.subText} />
                <Text style={[styles.emptyText, { color: colors.subText }]}>{t('history_empty')}</Text>
              </View>
            ) : (
              rows.map((row) => (
                <View key={row.key} style={[styles.dayCard, { backgroundColor: colors.card }]}>
                  <View style={styles.dayHeader}>
                    <View>
                      <Text style={[styles.dayName, { color: colors.text }]}>{row.title}</Text>
                      <Text style={[styles.dayDate, { color: colors.subText }]}>{row.subtitle}</Text>
                    </View>
                    {row.goalReached ? (
                      <View style={styles.goalBadge}>
                        <Ionicons name="checkmark-circle" size={16} color="#4CAF50" />
                        <Text style={styles.goalBadgeText}>{t('history_goal')}</Text>
                      </View>
                    ) : (
                      <View style={[styles.goalBadge, styles.goalBadgeMissed]}>
                        <Ionicons name="close-circle" size={16} color="#E53935" />
                        <Text style={[styles.goalBadgeText, styles.goalBadgeTextMissed]}>
                          {t('history_missed')}
                        </Text>
                      </View>
                    )}
                  </View>
                  <View style={styles.dayStats}>
                    <View style={styles.dayStat}>
                      <Ionicons name="footsteps" size={16} color={colors.subText} />
                      <Text style={[styles.dayStatValue, { color: colors.subText }]}>{formatNumber(row.steps, language)}</Text>
                    </View>
                    <View style={styles.dayStat}>
                      <Ionicons name="map" size={16} color={colors.subText} />
                      <Text style={[styles.dayStatValue, { color: colors.subText }]}>{`${formatDistanceKm(row.distanceKm, units)} ${unitLabel(units)}`}</Text>
                    </View>
                    <View style={styles.dayStat}>
                      <Ionicons name="flame" size={16} color={colors.subText} />
                      <Text style={[styles.dayStatValue, { color: colors.subText }]}>{row.calories}</Text>
                    </View>
                    <View style={styles.dayStat}>
                      <Ionicons name="star" size={16} color={colors.subText} />
                      <Text style={[styles.dayStatValue, { color: colors.subText }]}>+{row.points}</Text>
                    </View>
                  </View>
                </View>
              ))
            )}
          </>
        )}

        <View style={styles.bottomSpacing} />
      </ScrollView>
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
    paddingHorizontal: 20,
  },
  periodSelector: {
    flexDirection: 'row',
    backgroundColor: '#F0F0F0',
    borderRadius: 12,
    padding: 4,
    marginBottom: 20,
  },
  periodButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  periodButtonActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  periodButtonText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#888888',
  },
  periodButtonTextActive: {
    color: '#4A90E2',
    fontWeight: '600',
  },
  summaryContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginBottom: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  summaryRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  summaryItem: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    alignItems: 'center',
  },
  summaryValue: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1A1A1A',
    marginTop: 8,
  },
  summaryLabel: {
    fontSize: 12,
    color: '#888888',
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1A1A1A',
    marginTop: 20,
    marginBottom: 12,
  },
  emptyState: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 30,
    alignItems: 'center',
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#4A5568',
    marginTop: 12,
  },
  emptyText: {
    fontSize: 13,
    color: '#888888',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  dayCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  dayHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  dayName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1A1A1A',
  },
  dayDate: {
    fontSize: 12,
    color: '#888888',
    marginTop: 2,
  },
  goalBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    gap: 4,
  },
  goalBadgeMissed: {
    backgroundColor: '#FFEBEE',
  },
  goalBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4CAF50',
  },
  goalBadgeTextMissed: {
    color: '#E53935',
  },
  dayStats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  dayStat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dayStatValue: {
    fontSize: 13,
    fontWeight: '500',
    color: '#4A5568',
  },
  bottomSpacing: {
    height: 30,
  },
});
