import React, { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  View, Text, StyleSheet, ScrollView, SafeAreaView, StatusBar,
  TouchableOpacity, Switch, Alert, Share, Linking
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as StoreReview from 'expo-store-review';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useApp } from './context/AppContext';
import { getPendingSyncDates } from '../lib/stepHistory';
import { supabase } from '../lib/supabase';
import { SUPPORT_EMAIL, SHARE_MESSAGE, BUILD_STAMP } from '../lib/config';
import {
  fireImmediateNotification,
  getNotificationPermission,
  requestNotificationPermission,
} from '../lib/notifications';
import {
  getPedometerDiagnostics,
  type PedometerDiagnostics,
} from './hooks/usePedometer';

interface SettingItem {
  id: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  type: 'toggle' | 'link' | 'select';
  value?: boolean;
  description?: string;
  onPress?: () => void;
  color?: string;
}

export default function SettingsScreen() {
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  useFocusEffect(
    useCallback(() => {
      getPendingSyncDates()
        .then((dates) => setPendingSyncCount(dates.length))
        .catch(() => {});
    }, [])
  );
  const router = useRouter();
  const {
    theme, language, stepTracking, autoSync, healthSync, pushNotifications, dhikrReminders, soundEnabled,
    toggleTheme, toggleStepTracking, toggleAutoSync, toggleHealthSync, togglePushNotifications,
    toggleDhikrReminders, toggleSoundEnabled, changeLanguage, resetLocalData, t, colors, units, setUnits
  } = useApp();
  const isDark = theme === 'dark';

  // Temporary counter diagnostics (2026-12-21 freeze hunt): live
  // values from the pedometer hook, refreshed every second. Remove
  // once on-device counter behaviour is proven.
  const [diag, setDiag] = useState<PedometerDiagnostics | null>(null);
  useEffect(() => {
    const tick = () => setDiag(getPedometerDiagnostics());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  const ago = (at: number) =>
    at === 0 ? '—' : `${Math.max(0, Math.round((Date.now() - at) / 1000))}s`;

  // تسجيل الخروج — إنهاء جلسة Supabase؛ بوابة الدخول في _layout تنقل
  // المستخدم تلقائيًا لشاشة تسجيل الدخول عند انتهاء الجلسة.
  const handleLogout = () => {
    Alert.alert(t('logout'), t('logout_confirm'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('logout'),
        style: 'destructive',
        onPress: async () => {
          await supabase.auth.signOut();
        },
      },
    ]);
  };

  // حذف الحساب — تأكيد صريح، ثم مسح بيانات التطبيق من الجهاز وتسجيل
  // الخروج. (حذف الحساب السحابي نهائيًا يتم عبر طلب للمالك — موضّح في
  // نص التأكيد وسياسة الخصوصية.)
  const handleDeleteAccount = () => {
    Alert.alert(t('delete_account'), t('delete_confirm'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('delete_account'),
        style: 'destructive',
        onPress: async () => {
          await resetLocalData();
          await supabase.auth.signOut();
        },
      },
    ]);
  };

  const handleUnitsChange = () => {
    Alert.alert(t('units'), "Choose / اختر", [
      { text: t('units_km'), onPress: () => setUnits('km') },
      { text: t('units_miles'), onPress: () => setUnits('miles') },
      { text: t('cancel'), style: 'cancel' }
    ]);
  };

  const handleRateApp = async () => {
    try {
      if (await StoreReview.hasAction()) {
        await StoreReview.requestReview();
      } else {
        Alert.alert(t('rate'), t('rate_unavailable'));
      }
    } catch {
      Alert.alert(t('rate'), t('rate_unavailable'));
    }
  };

  const handleShareApp = () => {
    Share.share({ message: SHARE_MESSAGE });
  };

  const handleTestNotification = async () => {
    // Permission-aware (2026-12-21 audit): firing without permission
    // silently showed nothing. Ask first; on denial explain and offer
    // the system Settings deep link.
    let granted = await getNotificationPermission();
    if (!granted) granted = await requestNotificationPermission();
    if (!granted) {
      Alert.alert(t('notif_permission_title'), t('notif_permission_body'), [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('open_settings'),
          onPress: () => {
            Linking.openSettings().catch((e) =>
              console.log('Opening system settings failed:', e)
            );
          },
        },
      ]);
      return;
    }
    await fireImmediateNotification({
      title: t('test_notif_title'),
      body: t('test_notif_body'),
      sound: soundEnabled,
      route: '/settings',
    });
  };

  // 1. عام (مترجم)
  const generalSettings: SettingItem[] = [
    {
      id: 'tracking',
      label: t('step_tracking'),
      icon: 'footsteps',
      type: 'toggle',
      value: stepTracking,
      onPress: toggleStepTracking,
      description: stepTracking ? t('step_tracking_desc_on') : t('step_tracking_desc_off'),
      color: '#4CAF50'
    },
    {
      id: 'sync',
      label: t('auto_sync'),
      icon: 'sync',
      type: 'toggle',
      value: autoSync,
      onPress: toggleAutoSync,
      description:
        pendingSyncCount > 0
          ? `${t('auto_sync_desc')} · ${t('sync_pending_count').replace('{n}', String(pendingSyncCount))}`
          : t('auto_sync_desc'),
      color: '#2196F3'
    },
    {
      id: 'health',
      label: t('health_sync'),
      icon: 'heart',
      type: 'toggle',
      value: healthSync,
      onPress: toggleHealthSync,
      description: healthSync ? t('health_sync_desc_on') : t('health_sync_desc_off'),
      color: '#E91E63'
    },
  ];

  // 2. الإشعارات (مترجم)
  const notificationSettings: SettingItem[] = [
    {
      id: 'notif',
      label: t('push_notif'),
      icon: 'notifications',
      type: 'toggle',
      value: pushNotifications,
      onPress: togglePushNotifications,
      description: t('push_notif_desc'),
      color: '#FF9800'
    },
    {
      id: 'dhikr',
      label: t('dhikr'),
      icon: 'book',
      type: 'toggle',
      value: dhikrReminders,
      onPress: toggleDhikrReminders,
      description: t('dhikr_desc'),
      color: '#009688'
    },
    {
      id: 'sound',
      label: t('sound'),
      icon: 'volume-high',
      type: 'toggle',
      value: soundEnabled,
      onPress: toggleSoundEnabled,
      description: t('sound_desc'),
      color: '#673AB7'
    },
    {
      id: 'test_notif',
      label: t('send_test_notif'),
      icon: 'paper-plane',
      type: 'link',
      onPress: handleTestNotification,
      color: '#7C4DFF'
    }
  ];

  // 3. المظهر (مترجم)
  const appearanceSettings: SettingItem[] = [
    {
      id: 'darkmode',
      label: t('dark_mode'),
      icon: 'moon',
      type: 'toggle',
      value: isDark,
      onPress: toggleTheme,
      description: isDark ? t('dark_mode_active') : t('dark_mode_inactive'),
      color: '#607D8B'
    },
    {
      id: 'lang',
      label: t('language'),
      icon: 'language',
      type: 'select',
      description: language === 'en' ? 'English' : 'العربية',
      onPress: () => {},
      color: '#3F51B5'
    },
    {
      id: 'units',
      label: t('units'),
      icon: 'speedometer',
      type: 'select',
      description: units === 'km' ? t('units_desc_km') : t('units_desc_miles'),
      onPress: handleUnitsChange,
      color: '#E91E63'
    }
  ];

  // 4. أخرى (مترجم)
  const otherSettings: SettingItem[] = [
    { id: 'privacy', label: t('privacy'), icon: 'shield-checkmark', type: 'link', onPress: () => router.push('/privacy'), color: '#2196F3' },
    { id: 'terms', label: t('terms'), icon: 'document-text', type: 'link', onPress: () => router.push('/terms_of_service'), color: '#607D8B' },
    { id: 'about', label: t('about'), icon: 'information-circle', type: 'link', onPress: () => router.push('/info-page'), color: '#9C27B0' },
    { id: 'share', label: t('share_app'), icon: 'share-social', type: 'link', description: t('share_app_desc'), onPress: handleShareApp, color: '#FF7043' },
    ...(SUPPORT_EMAIL.length > 0
      ? [{ id: 'support', label: t('support_requests'), icon: 'chatbubbles' as keyof typeof Ionicons.glyphMap, type: 'link' as const, description: t('support_my_requests'), onPress: () => router.push('/support'), color: '#00ACC1' }]
      : []),
    { id: 'disclaimer', label: t('disclaimer'), icon: 'alert-circle', type: 'link', onPress: () => router.push('/disclaimer'), color: '#FF9800' },
    { id: 'rate', label: t('rate'), icon: 'star', type: 'link', onPress: handleRateApp, color: '#FFC107' },
  ];

  const renderSettingItem = (item: SettingItem) => (
    <TouchableOpacity
      key={item.id}
      style={[styles.settingItem, { borderBottomColor: colors.border }]}
      onPress={() => {
        // Single-handler (2026-12-21): the Switch below is display
        // only (pointerEvents none) so a tap can never fire the
        // toggle twice (row + switch), and a throwing toggle can
        // never take the screen down. The language row's segmented
        // buttons handle their own taps.
        if (item.id === 'lang') return;
        try {
          item.onPress?.();
        } catch (e) {
          console.log('Setting action failed:', e);
        }
      }}
      activeOpacity={0.7}
    >
      <View style={styles.settingLeft}>
        <LinearGradient
          colors={[item.color || colors.icon, item.color || colors.icon]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.iconContainer}
        >
          <Ionicons name={item.icon} size={20} color="#FFF" />
        </LinearGradient>
        <View style={styles.settingText}>
          <Text style={[styles.settingLabel, { color: colors.text, textAlign: language === 'ar' ? 'right' : 'left' }]}>{item.label}</Text>
          {item.description && (
            <Text style={[styles.settingDescription, { color: colors.subText, textAlign: language === 'ar' ? 'right' : 'left' }]}>{item.description}</Text>
          )}
        </View>
      </View>
      
      {item.id === 'lang' ? (
        <View style={[styles.langSegment, { borderColor: colors.border, flexDirection: language === 'ar' ? 'row-reverse' : 'row' }]}>
          {(['ar', 'en'] as const).map((lng) => (
            <TouchableOpacity
              key={lng}
              style={[
                styles.langOption,
                language === lng && { backgroundColor: '#4A90E2' },
              ]}
              onPress={() => changeLanguage(lng)}
              accessibilityLabel={lng === 'ar' ? 'العربية' : 'English'}
            >
              <Text style={{ color: language === lng ? '#FFF' : colors.text, fontWeight: '700', fontSize: 13 }}>
                {lng === 'ar' ? 'العربية' : 'English'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : item.type === 'toggle' ? (
        <View pointerEvents="none">
          <Switch
            value={item.value}
            trackColor={{ false: '#E0E0E0', true: item.color || '#81C784' }}
          />
        </View>
      ) : (
        <View style={{flexDirection: language === 'ar' ? 'row-reverse' : 'row', alignItems: 'center'}}>
           <Text style={{color: colors.subText, marginHorizontal: 5, fontSize: 12}}>{item.description}</Text>
           <Ionicons name={language === 'ar' ? "chevron-back" : "chevron-forward"} size={20} color={colors.subText} />
        </View>
      )}
    </TouchableOpacity>
  );

  const renderSection = (title: string, items: SettingItem[]) => (
    <View style={styles.section} key={title}>
      <Text style={[styles.sectionTitle, { color: colors.subText, textAlign: language === 'ar' ? 'right' : 'left' }]}>{title}</Text>
      <View style={[styles.sectionContent, { backgroundColor: colors.card }]}>
        {items.map((item) => renderSettingItem(item))}
      </View>
    </View>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />
      
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border, flexDirection: language === 'ar' ? 'row-reverse' : 'row' }]}>
        {/* Settings is a stack screen (2026-12-21): as a hidden tab,
            opening it remounted the tab navigator at Home on device.
            Back returns to wherever the user came from. */}
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={{ padding: 4 }}
          accessibilityLabel={t('back')}
        >
          <Ionicons name={language === 'ar' ? 'arrow-forward' : 'arrow-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>{t('settings_title')}</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {renderSection(t('sec_general'), generalSettings)}
        {renderSection(t('sec_notifications'), notificationSettings)}
        {renderSection(t('sec_appearance'), appearanceSettings)}
        {renderSection(t('sec_other'), otherSettings)}

        {/* Account section (2026-12-21): logout + delete account as
            first-class rows, always visible — previously two pills
            buried under the diagnostics panel. */}
        <View style={styles.section} key="account">
          <Text style={[styles.sectionTitle, { color: colors.subText, textAlign: language === 'ar' ? 'right' : 'left' }]}>{t('account_section')}</Text>
          <View style={[styles.sectionContent, { backgroundColor: colors.card }]}>
            <TouchableOpacity
              style={[styles.settingItem, { borderBottomColor: colors.border }]}
              onPress={handleLogout}
              activeOpacity={0.7}
            >
              <View style={styles.settingLeft}>
                <LinearGradient colors={['#607D8B', '#607D8B']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.iconContainer}>
                  <Ionicons name="log-out-outline" size={20} color="#FFF" />
                </LinearGradient>
                <View style={styles.settingText}>
                  <Text style={[styles.settingLabel, { color: colors.text, textAlign: language === 'ar' ? 'right' : 'left' }]}>{t('logout')}</Text>
                </View>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.settingItem, { borderBottomColor: colors.border }]}
              onPress={handleDeleteAccount}
              activeOpacity={0.7}
            >
              <View style={styles.settingLeft}>
                <LinearGradient colors={['#E53935', '#E53935']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.iconContainer}>
                  <Ionicons name="trash-outline" size={20} color="#FFF" />
                </LinearGradient>
                <View style={styles.settingText}>
                  <Text style={[styles.settingLabel, { color: '#E53935', textAlign: language === 'ar' ? 'right' : 'left' }]}>{t('delete_account')}</Text>
                </View>
              </View>
            </TouchableOpacity>
          </View>
        </View>

        {diag && (
          <View style={styles.section} key="pedometer-diagnostics">
            <Text style={[styles.sectionTitle, { color: colors.subText, textAlign: language === 'ar' ? 'right' : 'left' }]}>
              {language === 'ar' ? 'تشخيص العدّاد (مؤقت)' : 'Pedometer diagnostics (temporary)'}
            </Text>
            <View style={[styles.sectionContent, { backgroundColor: colors.card, padding: 16 }]}>
              {[
                ['Accounted today', String(diag.accountedToday)],
                ['OS total (last read)', `${diag.lastOsTotal ?? '—'} · ${ago(diag.lastOsReadAt)} ago`],
                ['Watch cumulative', `${diag.lastCumulative ?? '—'} · event ${ago(diag.lastWatchEventAt)} ago`],
                ['Watch-implied total', String(diag.lastImpliedTotal ?? '—')],
                ['Health total', String(diag.lastHealthTotal ?? '—')],
                ['Accel detected', `${diag.accelDetected} · sample ${ago(diag.lastAccelSampleAt)} ago`],
                ['Accel-implied total', String(diag.lastAccelImpliedTotal ?? '—')],
                ['Last reconcile', `${ago(diag.lastReconcileAt)} ago · +${diag.lastNewSteps}`],
                ['Watch re-subscribes', String(diag.resubscribes)],
                ['Last error', diag.lastError ?? '—'],
              ].map(([label, value]) => (
                <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 }}>
                  <Text style={{ color: colors.subText, fontSize: 13 }}>{label}</Text>
                  <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>{value}</Text>
                </View>
              ))}
            </View>
          </View>
        )}
        
        <Text style={styles.versionText}>StePPay v1.0.0 · {BUILD_STAMP}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    alignItems: 'center', paddingHorizontal: 20, paddingVertical: 16,
    borderBottomWidth: 1, elevation: 2, shadowOpacity: 0.1
  },
  headerTitle: { fontSize: 24, fontWeight: '700' },
  scrollContent: { paddingVertical: 20 },
  section: { marginBottom: 25 },
  sectionTitle: {
    fontSize: 13, fontWeight: '700', textTransform: 'uppercase', marginBottom: 10, paddingHorizontal: 20, letterSpacing: 1
  },
  sectionContent: {
    marginHorizontal: 20, borderRadius: 16, overflow: 'hidden',
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 5, elevation: 2,
  },
  settingItem: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 16, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: '#f0f0f0'
  },
  settingLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  iconContainer: {
    width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginRight: 14,
  },
  settingText: { flex: 1 },
  settingLabel: { fontSize: 16, fontWeight: '500' },
  settingDescription: { fontSize: 12, marginTop: 3 },
  logoutButton: {
    alignItems: 'center', justifyContent: 'center', marginHorizontal: 20, paddingVertical: 16, backgroundColor: '#ECEFF1', borderRadius: 16, gap: 8, marginTop: 10,
  },
  logoutText: { fontSize: 16, fontWeight: '600', color: '#37474F' },
  deleteButton: {
    alignItems: 'center', justifyContent: 'center', marginHorizontal: 20, paddingVertical: 16, backgroundColor: '#FFEBEE', borderRadius: 16, gap: 8, marginTop: 10,
  },
  deleteText: { fontSize: 16, fontWeight: '600', color: '#D32F2F' },
  versionText: { textAlign: 'center', color: '#AAA', marginTop: 20, marginBottom: 30, fontSize: 12 },
  langSegment: { flexDirection: 'row', borderWidth: 1, borderRadius: 999, overflow: 'hidden' },
  langOption: { paddingHorizontal: 12, paddingVertical: 6 },
});