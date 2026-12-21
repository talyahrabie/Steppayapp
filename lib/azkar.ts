import AsyncStorage from '@react-native-async-storage/async-storage';
import { todayKey } from './config';

/**
 * Daily Azkar logic (2026-12-21): rotating daily sets with
 * persisted intra-day progress. Pure rotation/progress rules live
 * here so they are unit-tested; the modal component renders them.
 */

export const AZKAR_PROGRESS_KEY = 'azkar_progress_v1';
export const AZKAR_COMPLETED_KEY = 'azkar_completed_date_v1';
// Back-compat export (older imports referenced the dhikr key name).
export const DHIKR_COMPLETED_KEY = AZKAR_COMPLETED_KEY;

export interface AzkarItem {
  arabic: string;
  transliteration: string;
  meaning: string;
  meaningAr: string;
  count: number;
}

const AZKAR_SETS: AzkarItem[][] = [
  [
    { arabic: 'سُبْحَانَ اللَّهِ', transliteration: 'SubhanAllah', meaning: 'Glory be to Allah', meaningAr: 'تنزيه الله عن كل نقص', count: 33 },
    { arabic: 'الْحَمْدُ لِلَّهِ', transliteration: 'Alhamdulillah', meaning: 'Praise be to Allah', meaningAr: 'الثناء على الله بنعمه', count: 33 },
    { arabic: 'اللَّهُ أَكْبَرُ', transliteration: 'Allahu Akbar', meaning: 'Allah is the Greatest', meaningAr: 'الله أعظم من كل شيء', count: 34 },
  ],
  [
    { arabic: 'أَسْتَغْفِرُ اللَّهَ الْعَظِيمَ', transliteration: 'Astaghfirullah al-Azim', meaning: 'I seek forgiveness from Allah the Most Great', meaningAr: 'أطلب مغفرة الله العظيم', count: 33 },
    { arabic: 'لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللَّهِ', transliteration: 'La hawla wa la quwwata illa billah', meaning: 'There is no power except with Allah', meaningAr: 'لا تحوّل ولا قوة إلا بالله', count: 33 },
    { arabic: 'اللَّهُمَّ صَلِّ وَسَلِّمْ عَلَى نَبِيِّنَا مُحَمَّدٍ', transliteration: 'Allahumma salli wa sallim ala nabiyyina Muhammad', meaning: 'O Allah, bless our Prophet Muhammad', meaningAr: 'الصلاة والسلام على النبي محمد', count: 10 },
  ],
  [
    { arabic: 'سُبْحَانَ اللَّهِ وَبِحَمْدِهِ', transliteration: 'SubhanAllahi wa bihamdihi', meaning: 'Glory and praise be to Allah', meaningAr: 'تنزيه الله وحمده', count: 100 },
    { arabic: 'لَا إِلَٰهَ إِلَّا اللَّهُ وَحْدَهُ لَا شَرِيكَ لَهُ', transliteration: 'La ilaha illallah wahdahu la sharika lah', meaning: 'None is worthy of worship except Allah, alone without partner', meaningAr: 'لا معبود بحق إلا الله وحده لا شريك له', count: 10 },
    { arabic: 'رَضِيتُ بِاللَّهِ رَبًّا وَبِالْإِسْلَامِ دِينًا وَبِمُحَمَّدٍ نَبِيًّا', transliteration: 'Raditu billahi Rabba, wa bil-Islami dina, wa bi-Muhammadin nabiyya', meaning: 'I am pleased with Allah as Lord, Islam as religion, and Muhammad as Prophet', meaningAr: 'رضيت بالله ربًا وبالإسلام دينًا وبمحمد نبيًا', count: 3 },
  ],
  [
    { arabic: 'سُبْحَانَ اللَّهِ وَبِحَمْدِهِ، سُبْحَانَ اللَّهِ الْعَظِيمِ', transliteration: 'SubhanAllahi wa bihamdihi, SubhanAllahil-Azim', meaning: 'Glory and praise be to Allah, Glory be to Allah the Most Great', meaningAr: 'كلمتان خفيفتان على اللسان ثقيلتان في الميزان', count: 33 },
    { arabic: 'لَا إِلَٰهَ إِلَّا اللَّهُ', transliteration: 'La ilaha illallah', meaning: 'There is no god but Allah', meaningAr: 'لا معبود بحق إلا الله', count: 33 },
    { arabic: 'اللَّهُمَّ إِنِّي أَسْأَلُكَ الْعَافِيَةَ', transliteration: "Allahumma inni as'alukal-afiyah", meaning: 'O Allah, I ask You for well-being', meaningAr: 'طلب العافية في الدنيا والآخرة', count: 10 },
  ],
];

/** Today's azkar set — rotates by calendar day, same all day. */
export function azkarSetForDate(dateKey: string): AzkarItem[] {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dayNumber = Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
  return AZKAR_SETS[Math.abs(dayNumber) % AZKAR_SETS.length];
}

export interface AzkarProgress {
  date: string;
  /** Index of the azkar currently being counted. */
  index: number;
  /** Taps counted on the current azkar. */
  count: number;
  /** Azkar fully completed today. */
  doneCount: number;
  total: number;
  completed: boolean;
}

export async function loadAzkarProgress(): Promise<AzkarProgress> {
  const today = todayKey();
  const set = azkarSetForDate(today);
  const fresh: AzkarProgress = {
    date: today, index: 0, count: 0, doneCount: 0, total: set.length, completed: false,
  };
  try {
    const raw = await AsyncStorage.getItem(AZKAR_PROGRESS_KEY);
    if (!raw) return fresh;
    const parsed = JSON.parse(raw) as Partial<AzkarProgress>;
    if (parsed.date !== today) return fresh; // new day renews the azkar
    const index = Math.min(Math.max(0, parsed.index ?? 0), set.length - 1);
    const completed = parsed.completed === true;
    return {
      date: today,
      index,
      count: Math.max(0, parsed.count ?? 0),
      doneCount: completed ? set.length : index,
      total: set.length,
      completed,
    };
  } catch {
    return fresh;
  }
}

export async function saveAzkarProgress(p: AzkarProgress): Promise<void> {
  await AsyncStorage.setItem(AZKAR_PROGRESS_KEY, JSON.stringify(p)).catch(() => {});
}

