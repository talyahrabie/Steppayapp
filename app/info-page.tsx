import React from 'react';
import { View, Text, StyleSheet, SafeAreaView, TouchableOpacity, Image, Share, Linking, Alert, StatusBar, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as StoreReview from 'expo-store-review';
import { useApp } from './context/AppContext';
import { SUPPORT_EMAIL, SHARE_MESSAGE } from '../lib/config';

/**
 * Attribution for the free-license audio used in the Media library.
 * The CC-BY lines are license conditions and must stay verbatim;
 * sources and licenses are documented in
 * ~/workspace/steppay-review/media-sources-v1.md.
 */
const MEDIA_CREDITS: string[] = [
  '"Born Of The Sky", "Starfire", "Origami", "In This Moment", "Penumbra" — Music by Scott Buckley (www.scottbuckley.com.au), licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0).',
  '"Speed Energy" by WinnieTheMoog, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0). Source: Wikimedia Commons.',
  '"Game Mode" by WinnieTheMoog, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0). Source: Wikimedia Commons.',
  '"Clap Along With Me" by Sascha Ende, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0). Source: Wikimedia Commons.',
  '"Oceanwavescrushing" by Luftrum (freesound.org/people/Luftrum/sounds/48412), licensed under CC BY 3.0 (creativecommons.org/licenses/by/3.0).',
  'Quran audio: Islamic Network / AlQuran Cloud',
  '"Dance of the Electronic Fairies" by Alexander Nakarada, CC0 (public domain). Source: Wikimedia Commons.',
  '"Forest Evening Ambience" — CC0 (public domain). Source: Wikimedia Commons.',
  '"Rainforest Rain" — CC0 (public domain). Source: archive.org (relaxingrainsounds).',
  '"Rain in the Woods" by Robert E. A. Harvey, licensed under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0). Source: Wikimedia Commons.',
  'Morning & Evening Azkar recitations — public domain recordings via archive.org.',
];

export default function InfoPage() {
  const router = useRouter();
  const { colors, t, language } = useApp();
  const isAr = language === 'ar';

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

  const handleSupport = () => {
    Linking.openURL('mailto:' + SUPPORT_EMAIL).catch(() => {
      Alert.alert(t('support'), SUPPORT_EMAIL);
    });
  };

  const renderLinkRow = (
    icon: keyof typeof Ionicons.glyphMap,
    label: string,
    onPress: () => void
  ) => (
    <TouchableOpacity
      key={label}
      style={[styles.linkRow, { backgroundColor: colors.card, flexDirection: isAr ? 'row-reverse' : 'row' }]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <Ionicons name={icon} size={20} color={colors.icon} />
      <Text style={[styles.linkLabel, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{label}</Text>
      <Ionicons name={isAr ? "chevron-back" : "chevron-forward"} size={18} color={colors.subText} />
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
    <StatusBar barStyle={colors.text === '#FFFFFF' ? 'light-content' : 'dark-content'} />
      <View style={[styles.header, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/settings'))}
        >
          <Ionicons name={isAr ? "arrow-forward" : "arrow-back"} size={24} color={colors.text} />
        </TouchableOpacity>
      </View>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
      <View style={styles.content}>
        <Text style={[styles.logoText, { color: '#4A90E2' }]}>StePPay</Text>
        <Text style={[styles.version, { color: colors.subText }]}>Version 1.0.0</Text>
        <Text style={[styles.description, { color: colors.text, textAlign: 'center' }]}>
          {isAr ? "تطبيقك الأول لتحويل خطواتك إلى مكافآت حقيقية." : "Your #1 app to turn your steps into real rewards."}
        </Text>
        <View style={styles.links}>
          {renderLinkRow('shield-checkmark', t('privacy'), () => router.push('/privacy'))}
          {renderLinkRow('document-text', t('terms'), () => router.push('/terms_of_service'))}
          {renderLinkRow('share-social', t('share_app'), handleShareApp)}
          {renderLinkRow('star', t('rate'), handleRateApp)}
          {SUPPORT_EMAIL.length > 0 && renderLinkRow('mail', t('support'), handleSupport)}
        </View>
        <View style={styles.links}>
          {renderLinkRow('alert-circle', t('disclaimer'), () => router.push('/disclaimer'))}
        </View>
        <View style={styles.credits}>
          <Text style={[styles.creditsTitle, { color: colors.subText }]}>
            {isAr ? "مصادر الصوتيات" : "Media Credits"}
          </Text>
          {MEDIA_CREDITS.map((line) => (
            <Text key={line} style={[styles.creditLine, { color: colors.subText }]}>
              {line}
            </Text>
          ))}
        </View>
      </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { padding: 20 },
  scrollContent: { flexGrow: 1 },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
  logoText: { fontSize: 48, fontWeight: '900', marginBottom: 10 },
  version: { fontSize: 16, marginBottom: 30 },
  description: { fontSize: 18, lineHeight: 28 },
  links: { marginTop: 30, width: '100%' },
  linkRow: {
    alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16,
    borderRadius: 14, marginBottom: 10, gap: 12,
  },
  linkLabel: { flex: 1, fontSize: 15, fontWeight: '600' },
  credits: { marginTop: 40, alignItems: 'center' },
  creditsTitle: { fontSize: 13, fontWeight: '700', marginBottom: 8 },
  creditLine: { fontSize: 11, lineHeight: 16, textAlign: 'center', marginBottom: 4 }
});