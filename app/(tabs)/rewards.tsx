import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, SafeAreaView, StatusBar,
  TouchableOpacity, Image, Alert, Dimensions
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import CategoryTabs from '../components/CategoryTabs';
import { supabase } from '../../lib/supabase';
import {
  createRedemptionRecord,
  getRedemptions,
  saveRedemptionLocal,
  syncRedemption,
  type RedemptionRecord,
} from '../../lib/redemptions';
import { trackEvent } from '../../lib/analytics';

const { width } = Dimensions.get('window');

/**
 * Brand logo with an honest fallback: if the remote logo fails to
 * load, the circle shows the brand's initial instead of a blank
 * white disc (four Wikimedia thumb URLs silently 400'd in the
 * 2026-12-21 phone test).
 */
const BrandLogo: React.FC<{ uri: string; title: string }> = ({ uri, title }) => {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <Text style={styles.brandLogoFallback}>
        {(title.trim().charAt(0) || '?').toUpperCase()}
      </Text>
    );
  }
  return (
    <Image
      source={{ uri }}
      style={styles.brandLogo}
      resizeMode="contain"
      onError={() => setFailed(true)}
    />
  );
};

interface RewardItem {
  id: string;
  title: string;
  subtitle: string;
  cost: number;
  category: string;
  image_url: string;
  brand_logo: string;
}

export default function RewardsScreen() {
  const { colors, language, points, spendPoints, t } = useApp();
  const isAr = language === 'ar';

  // الرصيد الحقيقي القابل للصرف من AppContext (نقاط مكتسبة − مستبدَلة)
  // بمعدل التحويل الموحّد في lib/config.ts — لا توجد محاكاة بعد الآن.
  const currentBalance = points;

  const [activeCategory, setActiveCategory] = useState('all');
  const [myRedemptions, setMyRedemptions] = useState<RedemptionRecord[]>([]);
  const loadRedemptions = async () => { setMyRedemptions(await getRedemptions()); };
  useEffect(() => { loadRedemptions(); }, []);

  // In-flight lock: while one redemption is being confirmed/processed,
  // no second one can start — a double-tap can never double-charge.
  // (Second layer of defence: the ledger spend carries the redemption's
  // idempotency id, so even a repeated spend call deducts only once.)
  const redeemingRef = useRef(false);
  const processingRef = useRef(false);
  const [redeeming, setRedeeming] = useState(false);

  const categories = [
    { id: 'all', label: isAr ? 'الكل' : 'All', icon: 'apps' as const, color: '#4A90E2' },
    { id: 'giftcards', label: isAr ? 'كروت هدايا' : 'Gift Cards', icon: 'card' as const, color: '#F5A623' },
    { id: 'discounts', label: isAr ? 'خصومات' : 'Discounts', icon: 'pricetag' as const, color: '#FF5252' },
    { id: 'donations', label: isAr ? 'تبرعات' : 'Donations', icon: 'heart' as const, color: '#26A69A' },
  ];

  const rewards: RewardItem[] = [
    {
      id: 'r1', category: 'giftcards', cost: 5000,
      title: isAr ? 'بطاقة أمازون ١٠$' : '$10 Amazon Card',
      subtitle: isAr ? 'تسوق بحرية' : 'Shop anything',
      image_url: 'https://images.unsplash.com/photo-1523474253046-8cd2748b5fd2?w=800&q=80',
      brand_logo: 'https://upload.wikimedia.org/wikipedia/commons/d/de/Amazon_icon.png'
    },
    {
      id: 'r2', category: 'discounts', cost: 1500,
      title: isAr ? 'خصم ٢٠٪ ستاربكس' : '20% Off Starbucks',
      subtitle: isAr ? 'على أي مشروب' : 'Any handcrafted drink',
      image_url: 'https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=800&q=80',
      brand_logo: 'https://en.wikipedia.org/wiki/Special:FilePath/Starbucks_Corporation_Logo_2011.svg?width=200'
    },
    {
      id: 'r3', category: 'donations', cost: 3000,
      title: isAr ? 'إطعام مسكين' : 'Feed a Child',
      subtitle: isAr ? 'تبرع عبر اليونيسيف' : 'Donate via Unicef',
      image_url: 'https://images.unsplash.com/photo-1488521787991-ed7bbaae773c?w=800&q=80',
      brand_logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/UNICEF_Logo.png?width=200'
    },
    {
      id: 'r4', category: 'giftcards', cost: 10000,
      title: isAr ? 'بطاقة آبل ٢٥$' : '$25 Apple Card',
      subtitle: isAr ? 'للتطبيقات والألعاب' : 'Apps, Games & more',
      image_url: 'https://images.unsplash.com/photo-1556656793-08538906a9f8?w=800&q=80',
      brand_logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/Apple_logo_black.svg?width=200'
    },
    {
      id: 'r5', category: 'discounts', cost: 800,
      title: isAr ? 'وجبة مجانية' : 'Free Burger King Meal',
      subtitle: isAr ? 'عند شراء وجبة أخرى' : 'Buy one get one free',
      image_url: 'https://images.unsplash.com/photo-1571091718767-18b5b1457add?w=800&q=80',
      brand_logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/Burger_King_logo_(1999).svg?width=200'
    },
  ];

  const filteredRewards = activeCategory === 'all' ? rewards : rewards.filter(r => r.category === activeCategory);

  const handleRedeem = (item: RewardItem) => {
    // قفل فوري ضد النقر المزدوج — يُقفل قبل فتح نافذة التأكيد نفسها
    if (redeemingRef.current) return;
    if (currentBalance < item.cost) {
      Alert.alert(
        isAr ? 'رصيد غير كافٍ' : 'Insufficient balance',
        isAr ? 'تحتاج إلى نقاط أكثر لاستبدال هذه المكافأة.' : 'You need more points to redeem this reward.'
      );
      return;
    }

    redeemingRef.current = true;
    setRedeeming(true);
    const releaseLock = () => {
      // Never release while a confirmed redemption is still processing
      // (Alert onDismiss also fires after a button press on Android).
      if (processingRef.current) return;
      redeemingRef.current = false;
      setRedeeming(false);
    };

    Alert.alert(
      isAr ? 'تأكيد الاستبدال' : 'Confirm redemption',
      isAr
        ? `سيتم خصم ${item.cost} نقطة من رصيدك مقابل ${item.title}.`
        : `${item.cost} points will be deducted from your balance for ${item.title}.`,
      [
        { text: isAr ? 'إلغاء' : 'Cancel', style: 'cancel', onPress: releaseLock },
        {
          text: isAr ? 'استبدال' : 'Redeem',
          onPress: async () => {
            processingRef.current = true;
            try {
              // 1) إنشاء سجل الاستبدال أولًا بهوية عدم تكرار (idempotency id)
              const record = createRedemptionRecord({
                id: item.id,
                title: item.title,
                cost: item.cost,
              });
              // 2) خصم فعلي من سجل النقاط مرتبط بهوية السجل — يُفحص الرصيد
              //    لحظة التأكيد، ويستحيل خصمه مرتين لنفس الاستبدال
              const deducted = spendPoints(item.cost, record.id);
              if (!deducted) {
                Alert.alert(
                  isAr ? 'رصيد غير كافٍ' : 'Insufficient balance',
                  isAr ? 'تحتاج إلى نقاط أكثر لاستبدال هذه المكافأة.' : 'You need more points to redeem this reward.'
                );
                return;
              }
              // 3) حفظ محلي كـ "قيد المزامنة"، ثم محاولة مزامنة سحابية —
              //    لو فشلت (لا يوجد اتصال) يبقى الخصم محفوظًا وتُعاد
              //    المزامنة تلقائيًا لاحقًا بنفس الهوية دون تكرار
              await saveRedemptionLocal(record);
              const { data } = await supabase.auth.getSession();
              await syncRedemption(record, data.session?.user?.id ?? null);
              // Analytics: the redemption is real at this point (points
              // deducted + record saved) — report it (ids/costs only).
              trackEvent('reward_redeemed', {
                reward_id: item.id,
                points_spent: item.cost,
              });
              // 4) نجاح حقيقي بعد الخصم والحفظ فقط
              await loadRedemptions();
              Alert.alert(
                isAr ? 'مبروك!' : 'Congrats!',
                isAr ? `تم استبدال ${item.title} بنجاح` : `You redeemed ${item.title}`
              );
            } finally {
              processingRef.current = false;
              redeemingRef.current = false;
              setRedeeming(false);
            }
          },
        },
      ],
      { onDismiss: releaseLock }
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={colors.text === '#FFFFFF' ? "light-content" : "dark-content"} />
      
      <View style={[styles.header, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
        <Text style={styles.headerTitle}>
          <Text style={styles.headerSte}>Ste</Text><Text style={styles.headerPP}>PP</Text><Text style={styles.headeray}>ay</Text>
        </Text>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        
        <View style={[styles.balanceCard, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
            <View>
                <Text style={styles.balanceLabel}>{isAr ? 'رصيدك الحالي' : 'Your Balance'}</Text>
                <Text style={styles.balanceValue}>{currentBalance.toLocaleString()} <Text style={styles.ptsText}>Pts</Text></Text>
            </View>
            <View style={styles.coinIconBg}>
                <MaterialCommunityIcons name="hand-coin" size={40} color="#FFD700" />
            </View>
        </View>

        <View style={{ marginVertical: 20 }}>
            <CategoryTabs categories={categories} activeCategory={activeCategory} onCategoryChange={setActiveCategory} />
        </View>

        <View style={styles.grid}>
            {filteredRewards.map((item) => {
                const canAfford = currentBalance >= item.cost;
                const progress = Math.min(currentBalance / item.cost, 1);

                return (
                    <View key={item.id} style={[styles.rewardCard, { backgroundColor: colors.card }]}>
                        <View style={styles.imageContainer}>
                            <Image source={{ uri: item.image_url }} style={styles.rewardImage} />
                            <View style={styles.brandLogoBg}>
                                <BrandLogo uri={item.brand_logo} title={item.title} />
                            </View>
                            <View style={styles.costBadge}>
                                <Text style={styles.costText}>{item.cost}</Text>
                                <MaterialCommunityIcons name="star-four-points" size={12} color="#FFF" />
                            </View>
                        </View>
                        
                        <View style={styles.cardContent}>
                            <Text style={[styles.rewardTitle, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{item.title}</Text>
                            <Text style={[styles.rewardSubtitle, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]}>{item.subtitle}</Text>

                            <View style={styles.cardFooter}>
                                {canAfford ? (
                                    <TouchableOpacity
                                        style={[styles.redeemButton, redeeming && { opacity: 0.5 }]}
                                        onPress={() => handleRedeem(item)}
                                        disabled={redeeming}
                                    >
                                        <Text style={styles.redeemText}>{isAr ? 'استبدال' : 'Redeem'}</Text>
                                        <Ionicons name={isAr ? "arrow-back-circle" : "arrow-forward-circle"} size={20} color="#FFF" />
                                    </TouchableOpacity>
                                ) : (
                                    // هنا كان الخطأ سابقاً وتم تصحيحه
                                    <View style={styles.progressContainer}>
                                        <View style={[styles.progressBarBg, { backgroundColor: colors.border }]}>
                                            <View style={[styles.progressBarFill, { width: `${progress * 100}%` }]} />
                                        </View>
                                        <Text style={[styles.progressText, { color: colors.subText }]}>
                                            {currentBalance} / {item.cost} {isAr ? 'نقطة' : 'Pts'}
                                        </Text>
                                        <Text style={styles.needMoreText}>{isAr ? 'تحتاج المزيد' : 'Need more points'}</Text>
                                    </View>
                                )}
                            </View>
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
                  {r.pointsSpent} {t('rewards_points_suffix')} · {new Date(r.date).toLocaleDateString()}
                </Text>
              </View>
              <View style={[styles.statusChip, { borderColor: colors.border, backgroundColor: colors.background }]}>
                <Text style={[styles.statusChipText, { color: colors.subText }]}>
                  {r.syncStatus === 'synced' ? t('rewards_status_completed') : t('rewards_status_pending')}
                </Text>
              </View>
            </View>
          ))}
        </View>

        <View style={{ height: 80 }} />
      </ScrollView>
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
    shadowColor: "#4A90E2", shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.3, shadowRadius: 20, elevation: 10,
  },
  balanceLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 16, marginBottom: 5 },
  balanceValue: { color: '#FFF', fontSize: 36, fontWeight: 'bold' },
  ptsText: { fontSize: 20, fontWeight: '600' },
  coinIconBg: { width: 70, height: 70, borderRadius: 35, backgroundColor: 'rgba(255,255,255,0.2)', justifyContent: 'center', alignItems: 'center' },
  grid: { gap: 20 },
  rewardCard: { borderRadius: 20, overflow: 'hidden', elevation: 3, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 10, shadowOffset: { width: 0, height: 5 } },
  imageContainer: { height: 180, position: 'relative' },
  rewardImage: { width: '100%', height: '100%' },
  brandLogoBg: { position: 'absolute', top: 15, left: 15, width: 50, height: 50, borderRadius: 25, backgroundColor: '#FFF', justifyContent: 'center', alignItems: 'center', elevation: 5 },
  brandLogo: { width: 35, height: 35 },
  brandLogoFallback: { fontSize: 20, fontWeight: '700', color: '#4A90E2' },
  costBadge: { position: 'absolute', bottom: 15, right: 15, backgroundColor: 'rgba(0,0,0,0.7)', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 15, flexDirection: 'row', alignItems: 'center', gap: 5 },
  costText: { color: '#FFF', fontWeight: 'bold', fontSize: 14 },
  cardContent: { padding: 20 },
  rewardTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 5 },
  rewardSubtitle: { fontSize: 14, marginBottom: 20 },
  cardFooter: { marginTop: 'auto' },
  redeemButton: { backgroundColor: '#4A90E2', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingVertical: 12, borderRadius: 15, gap: 10 },
  redeemText: { color: '#FFF', fontWeight: 'bold', fontSize: 16 },
  progressContainer: { alignItems: 'center' },
  progressBarBg: { width: '100%', height: 8, borderRadius: 4, overflow: 'hidden' },
  progressBarFill: { height: '100%', backgroundColor: '#F5A623' },
  progressText: { fontSize: 12, marginTop: 8, fontWeight: '600' },
  needMoreText: { fontSize: 12, color: '#FF5252', marginTop: 2, fontWeight: '500' },
  myRewardsSection: { marginTop: 30, gap: 10 },
  myRewardsTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 4 },
  emptyText: { fontSize: 14 },
  redemptionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 16, borderWidth: 1 },
  redemptionTitle: { fontSize: 15, fontWeight: '700' },
  redemptionMeta: { fontSize: 12, marginTop: 4, fontWeight: '500' },
  statusChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, borderWidth: 1 },
  statusChipText: { fontSize: 11, fontWeight: '700' },
});