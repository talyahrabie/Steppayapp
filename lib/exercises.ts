import { supabase, isSupabaseConfigured } from './supabase';

// ─────────────────────────────────────────────────────────────────────────────
// Activity exercises data path (2026-12-21 audit).
//
// The catalog is fetched from the Supabase `exercises` table so content
// can be updated without an app release. When the table is empty,
// unreachable, or Supabase is unconfigured, the bundled bilingual
// fallback below is used and the screen shows an honest "offline
// content" note. Seed SQL for the table lives in supabase/schema.sql
// (and a one-time copy in the goal files for the SQL editor).
// ─────────────────────────────────────────────────────────────────────────────

export interface Exercise {
  id: string;
  title: string;
  description: string;
  instructions: string;
  category: string;
  duration_minutes: number;
  difficulty: string;
  image_url: string;
}

interface ExerciseRow {
  id: string;
  category: string;
  title_en: string;
  title_ar: string;
  description_en: string;
  description_ar: string;
  instructions_en: string;
  instructions_ar: string;
  duration_minutes: number;
  difficulty_en: string;
  difficulty_ar: string;
  image_url: string;
}

export const FALLBACK_EXERCISES: ExerciseRow[] = [
  {
    id: 'ex1', category: 'exercises',
    title_en: 'Squats', title_ar: 'تمرين القرفصاء (Squats)',
    description_en: 'Strengthens legs and glutes', description_ar: 'لتقوية عضلات الأرجل والمؤخرة',
    instructions_en: '1. Stand with feet shoulder-width apart.\n2. Bend your knees as if sitting on a chair.\n3. Keep your back straight, then rise back up.',
    instructions_ar: '1. قف مباعداً بين قدميك.\n2. اثنِ ركبتيك وكأنك تجلس على كرسي.\n3. حافظ على استقامة ظهرك ثم اصعد.',
    duration_minutes: 10, difficulty_en: 'Beginner', difficulty_ar: 'مبتدئ',
    image_url: 'https://images.unsplash.com/photo-1574680096145-d05b474e2155?w=800&q=80',
  },
  {
    id: 'ex2', category: 'exercises',
    title_en: 'Push-ups', title_ar: 'تمرين الضغط (Push-ups)',
    description_en: 'Build upper body strength', description_ar: 'لتقوية عضلات الصدر والذراعين',
    instructions_en: '1. Lie face down.\n2. Place your palms level with your shoulders.\n3. Push your body up, then lower slowly.',
    instructions_ar: '1. استلقِ على وجهك.\n2. ضع كفيك بمحاذاة الكتفين.\n3. ادفع جسمك للأعلى ثم انزل ببطء.',
    duration_minutes: 10, difficulty_en: 'Intermediate', difficulty_ar: 'متوسط',
    image_url: 'https://images.unsplash.com/photo-1571019614242-c5c5dee9f50b?w=800&q=80',
  },
  {
    id: 'ex3', category: 'exercises',
    title_en: 'Plank', title_ar: 'تمرين البلانك (Plank)',
    description_en: 'Core strength & stability', description_ar: 'لشد عضلات البطن والجذع',
    instructions_en: '1. Rest on your forearms.\n2. Keep your body in a straight line.\n3. Hold as long as you can.',
    instructions_ar: '1. ارتكِز على ساعديك.\n2. حافظ على جسمك مستقيماً.\n3. اثبت لأطول فترة ممكنة.',
    duration_minutes: 5, difficulty_en: 'Intermediate', difficulty_ar: 'متوسط',
    image_url: 'https://images.unsplash.com/photo-1517836357463-d25dfeac3438?w=800&q=80',
  },
  {
    id: 'rel1', category: 'relaxation',
    title_en: 'Box Breathing', title_ar: 'تنفس الصندوق',
    description_en: 'Calm your nervous system', description_ar: 'تهدئة الأعصاب فوراً',
    instructions_en: 'Inhale 4s, hold 4s, exhale 4s, hold 4s. Repeat.',
    instructions_ar: 'شهيق 4 ثوان - حبس 4 ثوان - زفير 4 ثوان - حبس 4 ثوان. كرر.',
    duration_minutes: 5, difficulty_en: 'Easy', difficulty_ar: 'سهل',
    image_url: 'https://images.unsplash.com/photo-1506126613408-eca07ce68773?w=800&q=80',
  },
  {
    id: 'nut1', category: 'nutrition',
    title_en: 'Power Salad', title_ar: 'طبق السلطة المتكامل',
    description_en: 'Energy boosting meal', description_ar: 'وجبة خفيفة مليئة بالطاقة',
    instructions_en: 'Mix: spinach, tomatoes, cucumber, and olive oil.',
    instructions_ar: 'اخلط: سبانخ، طماطم، خيار، زيت زيتون.',
    duration_minutes: 10, difficulty_en: 'Easy', difficulty_ar: 'سهل',
    image_url: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=800&q=80',
  },
  {
    id: 'rem1', category: 'remembrances',
    title_en: 'Sayyid al-Istighfar', title_ar: 'سيد الاستغفار',
    description_en: 'Whoever says it with certainty enters Paradise', description_ar: 'من قالها موقناً بها دخل الجنة',
    instructions_en: 'Allahumma anta Rabbi la ilaha illa anta, khalaqtani wa ana abduka...\n\nاللهم أنت ربي لا إله إلا أنت، خلقتني وأنا عبدك وأنا على عهدك ووعدك ما استطعت، أعوذ بك من شر ما صنعت، أبوئ لك بنعمتك علي وأبوئ بذنبي، فاغفر لي فإنه لا يغفر الذنوب إلا أنت.',
    instructions_ar: 'اللهم أنت ربي لا إله إلا أنت، خلقتني وأنا عبدك وأنا على عهدك ووعدك ما استطعت، أعوذ بك من شر ما صنعت، أبوئ لك بنعمتك علي وأبوئ بذنبي، فاغفر لي فإنه لا يغفر الذنوب إلا أنت.',
    duration_minutes: 3, difficulty_en: 'Dhikr', difficulty_ar: 'ذكر',
    image_url: 'https://images.unsplash.com/photo-1564121211835-e88c852648ab?w=800&q=80',
  },
  {
    id: 'rem2', category: 'remembrances',
    title_en: 'The Enduring Righteous Words', title_ar: 'الباقيات الصالحات',
    description_en: 'The most beloved words to Allah', description_ar: 'أحب الكلام إلى الله',
    instructions_en: '- SubhanAllah\n- Alhamdulillah\n- La ilaha illallah\n- Allahu Akbar',
    instructions_ar: '- سبحان الله\n- والحمد لله\n- ولا إله إلا الله\n- والله أكبر',
    duration_minutes: 5, difficulty_en: 'Dhikr', difficulty_ar: 'ذكر',
    image_url: 'https://images.unsplash.com/photo-1519817650390-64a93db51149?w=800&q=80',
  },
  {
    id: 'rem3', category: 'remembrances',
    title_en: 'Sending Blessings on the Prophet', title_ar: 'الصلاة على النبي',
    description_en: 'Peace and blessings be upon him', description_ar: 'صلى الله عليه وسلم',
    instructions_en: 'Allahumma salli wa sallim wa barik ala Sayyidina Muhammad.\n\nاللهم صل وسلم وبارك على سيدنا محمد.',
    instructions_ar: 'اللهم صل وسلم وبارك على سيدنا محمد.',
    duration_minutes: 5, difficulty_en: 'Dhikr', difficulty_ar: 'ذكر',
    image_url: 'https://images.unsplash.com/photo-1584551246679-0daf3d275d0f?w=800&q=80',
  },
  {
    id: 'rem4', category: 'remembrances',
    title_en: 'Al-Hawqala', title_ar: 'الحوقلة',
    description_en: 'A treasure from the treasures of Paradise', description_ar: 'كنز من كنوز الجنة',
    instructions_en: 'La hawla wa la quwwata illa billah.\n\nلا حول ولا قوة إلا بالله',
    instructions_ar: 'لا حول ولا قوة إلا بالله',
    duration_minutes: 2, difficulty_en: 'Dhikr', difficulty_ar: 'ذكر',
    image_url: 'https://images.unsplash.com/photo-1512632578888-169bbbc64f33?w=800&q=80',
  },
];

function mapRow(row: Record<string, unknown>, isAr: boolean): Exercise | null {
  const pick = (ar: unknown, en: unknown, fallback = ''): string => {
    const v = isAr ? ar ?? en : en ?? ar;
    return typeof v === 'string' && v.length > 0 ? v : fallback;
  };
  const id = typeof row.id === 'string' ? row.id : null;
  const category = typeof row.category === 'string' ? row.category : null;
  if (!id || !category) return null;
  const duration =
    typeof row.duration_minutes === 'number'
      ? row.duration_minutes
      : typeof row.duration === 'number'
        ? (row.duration as number)
        : 5;
  return {
    id,
    category,
    title: pick(row.title_ar, row.title_en ?? row.title),
    description: pick(row.description_ar, row.description_en ?? row.description),
    instructions: pick(row.instructions_ar, row.instructions_en ?? row.instructions),
    duration_minutes: duration,
    difficulty: pick(row.difficulty_ar, row.difficulty_en ?? row.difficulty),
    image_url: typeof row.image_url === 'string' ? row.image_url : '',
  };
}

export interface ExercisesResult {
  exercises: Exercise[];
  /** 'cloud' when the Supabase catalog answered; 'local' for the bundled fallback. */
  source: 'cloud' | 'local';
}

/** Fetch the exercise catalog; never throws, falls back to bundled data. */
export async function fetchExercises(isAr: boolean): Promise<ExercisesResult> {
  const fallback = (): ExercisesResult => ({
    exercises: FALLBACK_EXERCISES.map((r) => mapRow(r as unknown as Record<string, unknown>, isAr)).filter(
      (e): e is Exercise => e !== null
    ),
    source: 'local',
  });
  if (!isSupabaseConfigured) return fallback();
  try {
    const { data, error } = await supabase
      .from('exercises')
      .select('*')
      .order('category', { ascending: true });
    if (error || !data || data.length === 0) return fallback();
    const mapped = (data as Record<string, unknown>[])
      .map((r) => mapRow(r, isAr))
      .filter((e): e is Exercise => e !== null);
    return mapped.length > 0 ? { exercises: mapped, source: 'cloud' } : fallback();
  } catch (e) {
    console.log('Exercises fetch failed, using bundled catalog:', e);
    return fallback();
  }
}
