import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, SafeAreaView, TouchableOpacity, Dimensions, StatusBar } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { useApp } from './context/AppContext';
import { evaluateBadges, type BadgeState } from '../lib/achievements';
import { applyStreakShields, loadPerks, saveShields, saveShieldedDates } from '../lib/perks';
import { todayKey } from '../lib/config';
import { getMergedHistoryRange } from '../lib/stepHistory';
import { supabase } from '../lib/supabase';
import { LEVEL_THRESHOLDS } from '../lib/config';
import { convertKm, unitLabel, type DistanceUnit } from '../lib/units';

const { width } = Dimensions.get('window');
const MEDAL_SIZE = 84;
const RING_SIZE = 96;
const RING_R = (RING_SIZE - 8) / 2;
const RING_C = 2 * Math.PI * RING_R;

function unitKeyFor(badge: BadgeState): string {
  switch (badge.metric) {
    case 'steps': return 'badge_unit_steps';
    case 'distanceKm': return 'badge_unit_km';
    case 'points': return 'badge_unit_points';
    case 'streakDays': return 'badge_unit_days';
  }
}
// Distance badges honour the user's unit preference (2026-12-21
// audit): values convert km→mi and the label follows the setting.
function formatCurrent(badge: BadgeState, units: DistanceUnit): string {
  if (badge.metric === 'distanceKm') return convertKm(badge.current, units).toFixed(1);
  return String(Math.floor(badge.current));
}
function formatTarget(badge: BadgeState, units: DistanceUnit): string {
  if (badge.metric === 'distanceKm') {
    const v = convertKm(badge.target, units);
    return Number.isInteger(v) ? String(v) : v.toFixed(1);
  }
  return String(badge.target);
}

export default function AchievementsScreen() {
  const router = useRouter();
  const { colors, steps, xp, level, t, language, units } = useApp();
  const isAr = language === 'ar';
  const [bestStreakDays, setBestStreakDays] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Streak from merged local+cloud history so days recorded on
      // another device count too (2026-12-21 audit).
      const { data: sessionData } = await supabase.auth.getSession();
      const merged = await getMergedHistoryRange(
        120,
        sessionData.session?.user?.id ?? null
      );
      const history: Record<string, number> = {};
      for (const r of merged) history[r.date] = r.steps;
      // Streak Shields (2026-12-21 perks): a shield covers one
      // missed day inside an ongoing run; consumption is persisted
      // so the streak stays stable across recomputations.
      const perksState = await loadPerks();
      const streak = applyStreakShields(
        history, perksState.shieldedDates, perksState.shields, todayKey()
      );
      if (streak.changed) {
        await saveShieldedDates(streak.shieldedDates);
        await saveShields(streak.shieldsLeft);
      }
      if (!cancelled) setBestStreakDays(streak.bestStreak);
    })();
    return () => { cancelled = true; };
  }, []);

  const badges = evaluateBadges({ steps, pointsEarned: xp, bestStreakDays });

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={colors.text === '#FFFFFF' ? 'light-content' : 'dark-content'} />
      <View style={[styles.header, { flexDirection: isAr ? 'row-reverse' : 'row', borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name={isAr ? 'arrow-forward' : 'arrow-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>{t('achievements_title')}</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={[styles.levelCard, { backgroundColor: colors.card }]}>
          <Text style={[styles.levelSub, { color: colors.subText }]}>{t('current_level')}</Text>
          <Text style={[styles.levelTitle, { color: colors.icon }]}>{level}</Text>
          {(() => {
            // Bar measures progress to the NEXT level, not always to
            // Gold (2026-12-21 audit).
            const nextThreshold =
              xp >= LEVEL_THRESHOLDS.gold
                ? LEVEL_THRESHOLDS.gold
                : xp >= LEVEL_THRESHOLDS.silver
                  ? LEVEL_THRESHOLDS.gold
                  : LEVEL_THRESHOLDS.silver;
            const prevThreshold =
              xp >= LEVEL_THRESHOLDS.gold
                ? LEVEL_THRESHOLDS.gold
                : xp >= LEVEL_THRESHOLDS.silver
                  ? LEVEL_THRESHOLDS.silver
                  : 0;
            const pct =
              xp >= LEVEL_THRESHOLDS.gold
                ? 100
                : Math.min(
                    ((xp - prevThreshold) / (nextThreshold - prevThreshold)) * 100,
                    100
                  );
            return (
              <>
                <View style={[styles.xpBarBackground, { backgroundColor: colors.border }]}>
                  <View style={[styles.xpBarFill, { width: `${pct}%` }]} />
                </View>
                <Text style={[styles.xpText, { color: colors.subText }]}>
                  {xp} / {nextThreshold} XP
                </Text>
              </>
            );
          })()}
        </View>

        <View style={[styles.grid, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
          {badges.map((badge) => {
            const unitLabelText =
              badge.metric === 'distanceKm' ? unitLabel(units) : t(unitKeyFor(badge));
            const targetText = formatTarget(badge, units);
            return (
              <View key={badge.id} style={styles.badgeWrapper}>
                <View style={[styles.badgeCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                  <View style={styles.medalWrap}>
                    <Svg width={RING_SIZE} height={RING_SIZE} style={styles.ringSvg}>
                      <Circle cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RING_R} stroke={colors.border} strokeWidth={4} fill="none" />
                      <Circle
                        cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RING_R}
                        stroke={badge.unlocked ? badge.gradient[0] : colors.subText}
                        strokeWidth={4} fill="none" strokeLinecap="round"
                        strokeDasharray={RING_C}
                        strokeDashoffset={RING_C * (1 - badge.progress)}
                        rotation="-90" origin={`${RING_SIZE / 2}, ${RING_SIZE / 2}`}
                      />
                    </Svg>
                    <LinearGradient
                      colors={badge.unlocked ? badge.gradient : ['#BDC3C7', '#9AA0A6']}
                      style={styles.medal}
                    >
                      <Ionicons
                        name={(badge.unlocked ? badge.icon : 'lock-closed') as any}
                        size={36}
                        color="#FFFFFF"
                      />
                    </LinearGradient>
                  </View>
                  <Text style={[styles.badgeTitle, { color: badge.unlocked ? colors.text : colors.subText }]}>
                    {t(badge.titleKey)}
                  </Text>
                  <Text style={[styles.targetText, { color: colors.subText }]}>
                    {`${formatCurrent(badge, units)} / ${targetText} ${unitLabelText}`}
                  </Text>
                  <Text style={[styles.basisText, { color: colors.subText }]}>{t('badge_basis_lifetime')}</Text>
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { padding: 20, alignItems: 'center', borderBottomWidth: 1 },
  backButton: { padding: 5 },
  headerTitle: { fontSize: 22, fontWeight: 'bold', flex: 1, textAlign: 'center', marginRight: 34 },
  scrollContent: { padding: 20 },
  levelCard: {
    padding: 25, borderRadius: 24, alignItems: 'center', marginBottom: 30,
    elevation: 4, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.1, shadowRadius: 12,
  },
  levelSub: { fontSize: 13, textTransform: 'uppercase', letterSpacing: 1, fontWeight: '600' },
  levelTitle: { fontSize: 36, fontWeight: '900', marginVertical: 8 },
  xpBarBackground: { height: 10, width: '100%', borderRadius: 5, marginTop: 10 },
  xpBarFill: { height: '100%', backgroundColor: '#4A90E2', borderRadius: 5 },
  xpText: { fontSize: 12, marginTop: 10, fontWeight: '500' },
  grid: { flexWrap: 'wrap', justifyContent: 'space-between' },
  badgeWrapper: { width: (width - 60) / 2, marginBottom: 20 },
  badgeCard: {
    padding: 16, borderRadius: 22, alignItems: 'center', borderWidth: 1,
    minHeight: 190, justifyContent: 'center', elevation: 2,
  },
  medalWrap: { width: RING_SIZE, height: RING_SIZE, alignItems: 'center', justifyContent: 'center' },
  ringSvg: { position: 'absolute' },
  medal: { width: MEDAL_SIZE, height: MEDAL_SIZE, borderRadius: MEDAL_SIZE / 2, alignItems: 'center', justifyContent: 'center' },
  badgeTitle: { fontSize: 15, fontWeight: 'bold', marginTop: 10, textAlign: 'center' },
  targetText: { fontSize: 12, marginTop: 6, fontWeight: '500', textAlign: 'center' },
  basisText: { fontSize: 11, marginTop: 4, textAlign: 'center' },
});
