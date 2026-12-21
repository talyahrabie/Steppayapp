import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, SafeAreaView, StatusBar,
  TouchableOpacity, Image, Alert, Modal,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useApp } from '../context/AppContext';
import { formatDate, formatNumber, pointsLabel } from '../../lib/format';
import { PERK_COSTS, isBoostActive, type PerkKind } from '../../lib/perks';
import {
  getRedemptions,
  type RedemptionRecord,
} from '../../lib/redemptions';
import { trackEvent } from '../../lib/analytics';

/**
 * Rewards (2026-12-21 redesign, Ahmed's brief): no real brand is
 * presented as an offered reward before a partner agreement exists.
 *
 * - "Redeem Now": in-app perks that need no partner and work today
 *   (Streak Shield, Double Points 24h, Golden Profile Frame).
 * - "Partners Coming Soon": category teaser cards with the brand
 *   artwork blurred behind a lock. Tapping opens a vote — users
 *   pick the brand they want first, giving Ahmed a demand signal
 *   for partner negotiations. Brand names appear ONLY as vote
 *   options (a wish list), never as redeemable offers.
 * - My Rewards: the user's real redemption history (unchanged).
 */

interface PartnerTeaser {
  id: string;
  categoryKey: 'shopping' | 'coffee' | 'food' | 'apps' | 'donations';
  image_url: string;
  brand_logo: string;
  voteOptions: string[];
}

const PARTNERS: PartnerTeaser[] = [
  {
    id: 'p-shopping', categoryKey: 'shopping',
    image_url: 'https://images.unsplash.com/photo-1523474253046-8cd2748b5fd2?w=800&q=80',
    brand_logo: 'https://upload.wikimedia.org/wikipedia/commons/d/de/Amazon_icon.png',
    voteOptions: ['Amazon.eg', 'Noon', 'Jumia', 'B.TECH'],
  },
  {
    id: 'p-coffee', categoryKey: 'coffee',
    image_url: 'https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=800&q=80',
    brand_logo: 'https://en.wikipedia.org/wiki/Special:FilePath/Starbucks_Corporation_Logo_2011.svg?width=200',
    voteOptions: ['Starbucks', 'Costa Coffee', 'Cilantro', "Beano's"],
  },
  {
    id: 'p-food', categoryKey: 'food',
    image_url: 'https://images.unsplash.com/photo-1571091718767-18b5b1457add?w=800&q=80',
    brand_logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/Burger_King_logo_(1999).svg?width=200',
    voteOptions: ["McDonald's", 'KFC', 'Burger King', 'Buffalo Burger'],
  },
  {
    id: 'p-apps', categoryKey: 'apps',
    image_url: 'https://images.unsplash.com/photo-1556656793-08538906a9f8?w=800&q=80',
    brand_logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/Apple_logo_black.svg?width=200',
    voteOptions: ['Apple', 'Google Play', 'Netflix', 'Spotify'],
  },
  {
    id: 'p-donations', categoryKey: 'donations',
    image_url: 'https://images.unsplash.com/photo-1488521787991-ed7bbaae773c?w=800&q=80',
    brand_logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/UNICEF_Logo.png?width=200',
    voteOptions: ['UNICEF', 'بنك الطعام المصري', 'مؤسسة رسالة', 'مصر الخير'],
  },
];

/** Blurred teaser logo: artwork present but unrecognizable pre-agreement. */
const BlurredLogo: React.FC<{ uri: string }> = ({ uri }) => {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <Ionicons name="lock-closed" size={22} color="#4A90E2" />;
  }
  return (
    <Image
      source={{ uri }}
      style={styles.brandLogo}
      resizeMode="contain"
      blurRadius={14}
      onError={() => setFailed(true)}
    />
  );
};

const RewardHero: React.FC<{ uri: string; category: string }> = ({ uri, category }) => {
  const [failed, setFailed] = useState(false);
  const [lastUri, setLastUri] = useState(uri);
  if (uri !== lastUri) {
    setLastUri(uri);
    setFailed(false);
  }
  if (failed) {
    const icon = category === 'donations' ? 'heart' : category === 'coffee' ? 'cafe' : 'gift';
    return (
      <View style={[styles.rewardImage, styles.heroFallback]}>
        <Ionicons name={icon as any} size={44} color="#4A90E2" />
      </View>
    );
  }
  return <Image source={{ uri }} style={styles.rewardImage} onError={() => setFailed(true)} />;
};

export default function RewardsScreen() {
  const { colors, language, points, t, perks, redeemPerk, castBrandVote } = useApp();
  const isAr = language === 'ar';
  const currentBalance = points;

  const [myRedemptions, setMyRedemptions] = useState<RedemptionRecord[]>([]);
  const [voteFor, setVoteFor] = useState<PartnerTeaser | null>(null);

  const loadRedemptions = async () => { setMyRedemptions(await getRedemptions()); };
  useEffect(() => { void loadRedemptions(); }, []);
  useFocusEffect(React.useCallback(() => { void loadRedemptions(); }, []));

  const boostActive = isBoostActive(perks.boostUntil);
  const boostUntilLabel = boostActive
    ? new Date(perks.boostUntil).toLocaleTimeString(isAr ? 'ar-EG-u-nu-latn' : 'en-US', { hour: 'numeric', minute: '2-digit' })
    : '';

  const perkCards: Array<{
    kind: PerkKind;
    icon: keyof typeof Ionicons.glyphMap;
    color: string;
    name: string;
    desc: string;
    stateLabel: string | null;
    disabled: boolean;
  }> = [
    {
      kind: 'shield', icon: 'shield-checkmark', color: '#26A69A',
      name: t('perk_shield'), desc: t('perk_shield_desc'),
      stateLabel: perks.shields > 0 ? t('perk_shield_owned').replace('{n}', formatNumber(perks.shields, language)) : null,
      disabled: false,
    },
    {
      kind: 'boost', icon: 'flash', color: '#F5A623',
      name: t('perk_boost'), desc: t('perk_boost_desc'),
      stateLabel: boostActive ? t('perk_boost_active').replace('{time}', boostUntilLabel) : null,
      disabled: false,
    },
    {
      kind: 'frame', icon: 'person-circle', color: '#FFC107',
      name: t('perk_frame'), desc: t('perk_frame_desc'),
      stateLabel: perks.frameOwned ? t('perk_frame_owned') : null,
      disabled: perks.frameOwned,
    },
  ];

  const handleRedeemPerk = (kind: PerkKind, name: string) => {
    const cost = PERK_COSTS[kind];
    if (currentBalance < cost) {
      Alert.alert(
        isAr ? 'رصيد غير كافٍ' : 'Insufficient balance',
        isAr ? 'تحتاج إلى نقاط أكثر لاستبدال هذه المكافأة.' : 'You need more points to redeem this reward.'
      );
      return;
    }
    Alert.alert(
      isAr ? 'تأكيد الاستبدال' : 'Confirm redemption',
      t('perk_redeem_confirm').replace('{name}', name).replace('{cost}', formatNumber(cost, language)),
      [
        { text: isAr ? 'إلغاء' : 'Cancel', style: 'cancel' },
        {
          text: t('perk_redeem'),
          onPress: () => {
            const ok = redeemPerk(kind);
            if (ok) {
              trackEvent('perk_redeemed', { perk: kind, points_spent: cost });
              Alert.alert(isAr ? 'مبروك!' : 'Congrats!', t('perk_redeemed'));
            } else {
              Alert.alert(
                isAr ? 'رصيد غير كافٍ' : 'Insufficient balance',
                isAr ? 'تحتاج إلى نقاط أكثر لاستبدال هذه المكافأة.' : 'You need more points to redeem this reward.'
              );
            }
          },
        },
      ]
    );
  };

  const handleVote = (brand: string) => {
    if (!voteFor) return;
    castBrandVote(voteFor.categoryKey, brand);
    trackEvent('brand_vote', { category: voteFor.categoryKey, brand });
    setVoteFor(null);
    Alert.alert(t('partners_title'), t('partner_vote_done'));
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={colors.text === '#FFFFFF' ? 'light-content' : 'dark-content'} />

      <View style={[styles.header, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
        <Text style={styles.headerTitle}>
          <Text style={styles.headerSte}>Ste</Text><Text style={styles.headerPP}>PP</Text><Text style={styles.headeray}>ay</Text>
        </Text>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        <View style={[styles.balanceCard, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
          <View>
            <Text style={styles.balanceLabel}>{isAr ? 'رصيدك الحالي' : 'Your Balance'}</Text>
            <Text style={styles.balanceValue}>{pointsLabel(currentBalance, language)}</Text>
          </View>
          <View style={styles.coinIconBg}>
            <MaterialCommunityIcons name="hand-coin" size={40} color="#FFD700" />
          </View>
        </View>

        <Text style={[styles.sectionTitle, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{t('perks_title')}</Text>
        <View style={styles.grid}>
          {perkCards.map((perk) => {
            const cost = PERK_COSTS[perk.kind];
            const canAfford = currentBalance >= cost;
            return (
              <View key={perk.kind} style={[styles.perkCard, { backgroundColor: colors.card, flexDirection: isAr ? 'row-reverse' : 'row' }]}>
                <View style={[styles.perkIcon, { backgroundColor: perk.color }]}>
                  <Ionicons name={perk.icon} size={26} color="#FFF" />
                </View>
                <View style={styles.perkText}>
                  <Text style={[styles.rewardTitle, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{perk.name}</Text>
                  <Text style={[styles.rewardSubtitle, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]}>{perk.desc}</Text>
                  {perk.stateLabel && (
                    <Text style={[styles.perkState, { textAlign: isAr ? 'right' : 'left' }]}>{perk.stateLabel}</Text>
                  )}
                </View>
                <TouchableOpacity
                  style={[styles.perkButton, (!canAfford || perk.disabled) && { opacity: 0.45 }]}
                  onPress={() => handleRedeemPerk(perk.kind, perk.name)}
                  disabled={perk.disabled}
                >
                  <Text style={styles.perkButtonCost}>{formatNumber(cost, language)}</Text>
                  <Text style={styles.perkButtonText}>{t('perk_redeem')}</Text>
                </TouchableOpacity>
              </View>
            );
          })}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{t('partners_title')}</Text>
        <Text style={[styles.sectionDesc, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]}>{t('partners_desc')}</Text>
        <View style={styles.grid}>
          {PARTNERS.map((item) => {
            const voted = perks.votes[item.categoryKey];
            return (
              <View key={item.id} style={[styles.rewardCard, { backgroundColor: colors.card }]}>
                <View style={styles.imageContainer}>
                  <RewardHero uri={item.image_url} category={item.categoryKey} />
                  <View style={styles.brandLogoBg}>
                    <BlurredLogo uri={item.brand_logo} />
                    <View style={styles.lockBadge}>
                      <Ionicons name="lock-closed" size={12} color="#FFF" />
                    </View>
                  </View>
                  <View style={styles.costBadge}>
                    <Text style={styles.costText}>{t('partner_soon')}</Text>
                  </View>
                </View>
                <View style={styles.cardContent}>
                  <Text style={[styles.rewardTitle, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>
                    {t(`partner_category_${item.categoryKey}`)}
                  </Text>
                  <Text style={[styles.rewardSubtitle, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]}>
                    {voted ? `✓ ${voted}` : t('partners_desc')}
                  </Text>
                  <TouchableOpacity style={styles.voteButton} onPress={() => setVoteFor(item)}>
                    <Ionicons name="thumbs-up" size={18} color="#FFF" />
                    <Text style={styles.redeemText}>{t('partner_vote_cta')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}
        </View>

        <View style={styles.myRewardsSection}>
          <Text style={[styles.myRewardsTitle, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{t('rewards_my_rewards')}</Text>
          {myRedemptions.length === 0 ? (
            <Text style={[styles.emptyText, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]}>{t('rewards_no_redemptions')}</Text>
          ) : myRedemptions.map((r) => (
            <View key={r.id} style={[styles.redemptionRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.redemptionTitle, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{r.rewardTitle}</Text>
                <Text style={[styles.redemptionMeta, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]}>
                  {pointsLabel(r.pointsSpent, language)} · {formatDate(new Date(r.date), language)}
                </Text>
              </View>
              <View style={[styles.statusChip, { borderColor: colors.border, backgroundColor: colors.background }]}>
                <Text style={[styles.statusChipText, { color: colors.subText }]}>
                  {r.syncStatus === 'synced'
                    ? t('rewards_status_completed')
                    : r.syncStatus === 'failed'
                      ? t('rewards_status_failed')
                      : t('rewards_status_pending')}
                </Text>
              </View>
            </View>
          ))}
        </View>

        <View style={{ height: 80 }} />
      </ScrollView>

      <Modal visible={voteFor !== null} transparent animationType="slide" onRequestClose={() => setVoteFor(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{t('partner_vote_title')}</Text>
            {voteFor?.voteOptions.map((brand) => {
              const selected = perks.votes[voteFor.categoryKey] === brand;
              return (
                <TouchableOpacity
                  key={brand}
                  style={[styles.voteOption, { borderColor: colors.border, flexDirection: isAr ? 'row-reverse' : 'row' }, selected && { borderColor: '#4A90E2', backgroundColor: 'rgba(74,144,226,0.12)' }]}
                  onPress={() => handleVote(brand)}
                >
                  <Text style={[styles.voteOptionText, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{brand}</Text>
                  {selected && <Ionicons name="checkmark-circle" size={22} color="#4A90E2" />}
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity style={styles.modalClose} onPress={() => setVoteFor(null)}>
              <Text style={[styles.modalCloseText, { color: colors.subText }]}>{t('cancel')}</Text>
            </TouchableOpacity>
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
  headerSte: { color: '#4A90E2' }, headerPP: { color: '#9B59B6' }, headeray: { color: '#4CAF50' },
  scrollContent: { paddingHorizontal: 20 },
  balanceCard: {
    backgroundColor: '#4A90E2', borderRadius: 25, padding: 25,
    justifyContent: 'space-between', alignItems: 'center',
    shadowColor: '#4A90E2', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.3, shadowRadius: 20, elevation: 10,
  },
  balanceLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 16, marginBottom: 5 },
  balanceValue: { color: '#FFF', fontSize: 36, fontWeight: 'bold' },
  coinIconBg: { width: 70, height: 70, borderRadius: 35, backgroundColor: 'rgba(255,255,255,0.2)', justifyContent: 'center', alignItems: 'center' },
  sectionTitle: { fontSize: 20, fontWeight: 'bold', marginTop: 26, marginBottom: 6 },
  sectionDesc: { fontSize: 13, marginBottom: 14 },
  grid: { gap: 16 },
  perkCard: { borderRadius: 18, padding: 16, alignItems: 'center', gap: 14, elevation: 2, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  perkIcon: { width: 52, height: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  perkText: { flex: 1 },
  perkState: { fontSize: 12, fontWeight: '700', color: '#4CAF50', marginTop: 4 },
  perkButton: { backgroundColor: '#4A90E2', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center' },
  perkButtonCost: { color: '#FFF', fontWeight: '800', fontSize: 15 },
  perkButtonText: { color: 'rgba(255,255,255,0.9)', fontSize: 11, fontWeight: '600' },
  rewardCard: { borderRadius: 20, overflow: 'hidden', elevation: 3, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 10, shadowOffset: { width: 0, height: 5 } },
  imageContainer: { height: 150, position: 'relative' },
  heroFallback: { backgroundColor: 'rgba(74,144,226,0.15)', alignItems: 'center', justifyContent: 'center' },
  rewardImage: { width: '100%', height: '100%' },
  brandLogoBg: { position: 'absolute', top: 15, left: 15, width: 50, height: 50, borderRadius: 25, backgroundColor: '#FFF', justifyContent: 'center', alignItems: 'center', elevation: 5 },
  brandLogo: { width: 35, height: 35 },
  lockBadge: { position: 'absolute', bottom: -2, right: -2, width: 20, height: 20, borderRadius: 10, backgroundColor: '#4A90E2', alignItems: 'center', justifyContent: 'center' },
  costBadge: { position: 'absolute', bottom: 15, right: 15, backgroundColor: 'rgba(0,0,0,0.7)', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 15 },
  costText: { color: '#FFF', fontWeight: 'bold', fontSize: 13 },
  cardContent: { padding: 18 },
  rewardTitle: { fontSize: 17, fontWeight: 'bold', marginBottom: 4 },
  rewardSubtitle: { fontSize: 13, marginBottom: 14 },
  voteButton: { backgroundColor: '#4A90E2', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingVertical: 12, borderRadius: 15, gap: 8 },
  redeemText: { color: '#FFF', fontWeight: 'bold', fontSize: 15 },
  myRewardsSection: { marginTop: 30, gap: 10 },
  myRewardsTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 4 },
  emptyText: { fontSize: 14 },
  redemptionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 16, borderWidth: 1 },
  redemptionTitle: { fontSize: 15, fontWeight: '700' },
  redemptionMeta: { fontSize: 12, marginTop: 4, fontWeight: '500' },
  statusChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, borderWidth: 1 },
  statusChipText: { fontSize: 11, fontWeight: '700' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalCard: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 22, paddingBottom: 34 },
  modalTitle: { fontSize: 18, fontWeight: '800', marginBottom: 16 },
  voteOption: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14, marginBottom: 10, alignItems: 'center', justifyContent: 'space-between' },
  voteOptionText: { fontSize: 16, fontWeight: '600', flex: 1 },
  modalClose: { alignItems: 'center', paddingVertical: 12 },
  modalCloseText: { fontSize: 15, fontWeight: '600' },
});
