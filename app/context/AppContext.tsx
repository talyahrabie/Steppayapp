import React, { createContext, useState, useContext, useEffect, useRef } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { stepsToPoints, levelForXp, toDateKey, todayKey, ONBOARDING_SEEN_KEY } from '../../lib/config';
import {
  flushAnalytics,
  setAnalyticsUserId,
  trackEvent,
} from '../../lib/analytics';
import {
  cancelDailyReminder,
  cancelDhikrReminders,
  getNotificationPermission,
  hasAskedNotificationPermission,
  registerExpoPushToken,
  requestNotificationPermission,
  scheduleDailyReminder,
  scheduleDhikrReminders,
  subscribeToPushTokenChanges,
} from '../../lib/notifications';
import {
  AntiCheatState,
  appendStepFlags,
  emptyAntiCheatState,
  loadAntiCheatState,
  persistAntiCheatState,
  validateStepCredit,
} from '../../lib/antiCheat';
import { healthPlatformAvailable, requestHealthPermission } from '../../lib/healthSync';
import type { DistanceUnit } from '../../lib/units';
import {
  LedgerEntry,
  appendEarnEntry,
  balanceFromLedger,
  buildMigrationLedger,
  loadLedger,
  makeLedgerId,
  persistLedger,
  tryAppendSpend,
  xpFromLedger,
} from '../../lib/pointsLedger';
import { supabase } from '../../lib/supabase';
import {
  getRedemptions,
  markRedemptionFailed,
  syncPendingRedemptions,
} from '../../lib/redemptions';
import { backfillRecentHistory, flushPendingDaySyncs, addBonusPoints } from '../../lib/stepHistory';
import {
  loadPerks, saveShields, saveBoostUntil, saveFrameOwned, saveVotes,
  isBoostActive, BOOST_DURATION_MS, PERK_COSTS,
  type PerksState, type PerkKind,
} from '../../lib/perks';

type AppContextType = {
  theme: 'light' | 'dark';
  language: 'en' | 'ar';
  stepTracking: boolean;
  autoSync: boolean;
  /** Use Apple Health / Health Connect totals as the primary step source. */
  healthSync: boolean;
  pushNotifications: boolean;
  dhikrReminders: boolean;
  soundEnabled: boolean;
  /** Distance display unit (Settings → Units, a real persisted preference). */
  units: DistanceUnit;
  setUnits: (unit: DistanceUnit) => void;
  /** Lifetime steps counted by the app. */
  steps: number;
  /** Spendable points balance (earned − redeemed). */
  points: number;
  /**
   * Points actually earned today per the ledger (earn entries dated
   * today, local time). Unlike stepsToPoints(todaySteps) this never
   * counts anti-cheat-withheld steps (2026-12-21 audit).
   */
  pointsEarnedToday: number;
  /** Lifetime points earned — drives the level. Never decreases. */
  xp: number;
  level: string;
  toggleTheme: () => void;
  toggleStepTracking: () => void;
  toggleAutoSync: () => void;
  toggleHealthSync: () => void;
  togglePushNotifications: () => void;
  toggleDhikrReminders: () => void;
  toggleSoundEnabled: () => void;
  /**
   * Erase all on-device app data AND reset the in-memory progress/
   * settings to defaults, so a deleted account's totals cannot
   * resurrect from live state after re-login (2026-12-21 audit).
   * The caller signs out afterwards; the cloud account deletion
   * itself remains an owner-request flow (see Privacy Policy).
   */
  resetLocalData: () => Promise<void>;
  /**
   * Credit newly walked steps (the single choke point between the step
   * engine and the points ledger). Every batch passes the anti-cheat
   * plausibility gate (lib/antiCheat.ts) first: only plausible steps
   * enter the lifetime total and earn points; implausible excess is
   * withheld and flagged for server review. `opts` lets day close-outs
   * attribute steps to the day they belong to.
   */
  addSteps: (count: number, opts?: { dateKey?: string; atMs?: number }) => void;
  /**
   * Deduct points for a redemption by appending a spend entry to the
   * ledger. Returns false when the balance is too low OR when a spend
   * with the same `ref` (redemption id) was already recorded — so one
   * redemption can never deduct twice.
   */
  spendPoints: (cost: number, ref?: string) => boolean;
  /** In-app perks state (streak shields, double-points boost, profile frame, brand votes). */
  perks: PerksState;
  /**
   * Redeem an in-app perk with points. Returns false when the
   * balance is too low or the perk is already owned (frame).
   */
  redeemPerk: (kind: PerkKind) => boolean;
  /** Record/change the user's brand vote for a partner category. */
  castBrandVote: (category: string, brand: string) => void;
  changeLanguage: (lang: 'en' | 'ar') => void;
  /** True once persisted settings/progress have been applied. */
  hydrated: boolean;
  t: (key: string) => string;
  colors: any;
};

const AppContext = createContext<AppContextType | undefined>(undefined);

const Themes = {
  // Light subText/icon darkened for WCAG AA on the light background
  // (2026-12-21 audit: #888888/#4A90E2 measured ~3.3:1).
  light: { background: '#F8FAFC', text: '#1A1A1A', card: '#FFFFFF', icon: '#2F6FBE', border: '#E0E0E0', subText: '#5F6B7A' },
  dark: { background: '#121212', text: '#FFFFFF', card: '#1E1E1E', icon: '#90CAF9', border: '#333333', subText: '#AAAAAA' }
};

// Typed translation table (2026-12-21 audit): the Arabic table must
// carry every English key — a missing key is now a compile error
// instead of a raw key string rendered to users.
const enTranslations = {
    nav_home: "Home",
    nav_activity: "Activity",
    nav_rewards: "Rewards",
    nav_profile: "Profile",
    settings_title: "Settings",
    sec_general: "General",
    sec_notifications: "Notifications",
    sec_appearance: "Appearance",
    sec_other: "Other",
    step_tracking: "Step Tracking",
    step_tracking_desc_on: "Counting your steps in the background",
    step_tracking_desc_off: "Step counting is paused",
    auto_sync: "Auto Sync",
    sync_pending_count: "{n} day(s) waiting to sync",
    auto_sync_desc: "Sync your daily steps to your account automatically",
    health_sync: "Health App Sync",
    health_sync_desc_on: "Steps from Apple Health / Health Connect count even when the app is closed",
    health_sync_desc_off: "Only steps measured while the app runs are counted",
    push_notif: "Push Notifications",
    push_notif_desc: "Get notified about rewards and challenges",
    dhikr: "Daily Azkar Reminders",
    dhikr_desc: "Periodic remembrance reminders during the day",
    sound: "Sound Effects",
    sound_desc: "Play a sound with notifications",
    dark_mode: "Dark Mode",
    dark_mode_active: "Dark mode is on",
    dark_mode_inactive: "Dark mode is off",
    language: "Language",
    units: "Units",
    units_desc: "Kilometers (km) and kilocalories (kcal)",
    cancel: "Cancel",
    logout: "Log Out",
    logout_confirm: "Are you sure you want to log out?",
    privacy: "Privacy Policy",
    terms: "Terms of Service",
    about: "About StePPay",
    rate: "Rate App",
    delete_account: "Delete Account",
    delete_confirm: "This erases the app data stored on this device and signs you out. Your cloud account and synced history remain until you request full deletion — see the Privacy Policy.",
    badge_first_step: "First Step",
    badge_walker: "Brisk Walker",
    badge_warrior: "Distance Hero",
    badge_pro: "Pro Athlete",
    badge_desc: "Steps",
    current_level: "Current Level",
    media_cat_all: "All",
    media_cat_running: "Running",
    media_cat_workout: "Workout",
    media_prev: "Previous track",
    media_next: "Next track",
    media_play: "Play",
    media_pause: "Pause",
    media_cat_relaxing: "Relaxing",
    media_cat_quran: "Quran",
    media_cat_azkar: "Azkar",
    notif_reminder_title: "Don't break your streak! 🔥",
    notif_reminder_body: "Take an evening walk and reach today's 10,000-step goal.",
    notif_goal_title: "Goal reached! 🎉",
    notif_goal_body: "You hit today's 10,000-step goal. Great work — keep it up!",
    dhikr_morning_title: "Morning Azkar 🌅",
    dhikr_morning_body: "Start your day with the morning remembrances.",
    dhikr_evening_title: "Evening Azkar 🌙",
    dhikr_evening_body: "Close your day with the evening remembrances.",
    health_permission_title: "Health access is off",
    health_permission_body: "StePPay needs health-data permission to count steps from Apple Health / Health Connect. Enable it in system Settings, then turn this on again.",
    health_unavailable_title: "Available in the full app",
    health_unavailable_body: "Health sync works in the installed StePPay app, not in Expo Go. Your preference is saved; steps here come from the motion sensor.",
    notif_permission_title: "Notifications are off",
    notif_permission_body: "StePPay needs notification permission to send reminders. Enable it in system Settings, then turn this on again.",
    open_settings: "Open Settings",
    // ── Redesign batch 2026-11-29 ──
    save_changes: "Save Changes",
    points_label: "Points",
    login_unavailable: "Not available yet",
    home_rewards_desc: "Redeem your points now.",
    home_media_desc: "Listen while you walk.",
    home_dhikr_desc: "A moment of remembrance.",
    history_monthly_breakdown: "Monthly Breakdown",
    history_daily_breakdown: "Daily Breakdown",
    history_active_days: "active days",
    home_permission_needed: "Permission needed — tap to open Settings",
    home_sensor_waiting: "Waiting for sensor…",
    home_live_tracking: "Live Tracking",
    home_paused: "Tracking Paused",
    home_no_sensor: "Sensor Unavailable",
    home_points_earned: "Points Earned",
    home_health_metrics: "Health Metrics",
    home_rewards_store: "Rewards Store",
    home_media_library: "Media Library",
    home_daily_dhikr: "Daily Azkar",
    home_calories: "Calories",
    home_distance: "Distance",
    home_weekly_goal: "Weekly Goal",
    home_of_7_goal_days: "of 7 goal days",
    history_title: "Activity History",
    history_week: "Week",
    history_month: "Month",
    history_year: "Year",
    history_total_steps: "Total Steps",
    history_distance: "Distance",
    history_calories: "Calories",
    history_daily_avg: "Daily Average",
    history_empty: "No activity recorded yet. Start walking!",
    history_goal: "Goal",
    history_missed: "Missed",
    history_today: "Today",
    history_yesterday: "Yesterday",
    media_title: "Media Library",
    media_audio_unavailable: "Audio not available yet",
    media_now_playing: "Now Playing",
    media_play_error: "Could not play this track",
    activity_title: "Activity",
    act_move_listen: "Move & Listen",
    act_motivation: "Motivation",
    act_energy: "Energy",
    act_calm_walk: "Calm Walk",
    act_quran: "Quran",
    rewards_my_rewards: "My Rewards",
    rewards_no_redemptions: "You haven't redeemed any rewards yet.",
    rewards_status_failed: "Cancelled",
    rewards_status_pending: "Syncing…",
    rewards_status_completed: "Completed",
    rewards_points_suffix: "points",
    pd_title: "Personal Details",
    pd_name: "Full Name",
    pd_email: "Email",
    pd_phone: "Phone Number",
    pd_age: "Age",
    pd_login_email_hint: "Login email — cannot be changed here",
    pd_saved: "Saved successfully",
    pd_err_name: "Please enter your name",
    pd_err_age: "Enter a valid age (5–120)",
    pd_err_phone: "Enter a valid phone number",
    support: "Technical Support",
    support_desc: "Email us for help",
    share_app: "Share the App",
    share_app_desc: "Invite friends to walk and earn",
    disclaimer: "Disclaimer",
    rate_unavailable: "Rating isn't available yet — the app isn't on the store yet.",
    send_test_notif: "Send Test Notification",
    test_notif_title: "StePPay test",
    test_notif_body: "Notifications are working.",
    units_km: "Kilometers (km)",
    units_miles: "Miles (mi)",
    units_desc_km: "Distances shown in kilometers",
    units_desc_miles: "Distances shown in miles",
    disclaimer_title: "Disclaimer",
    disclaimer_body: "StePPay is a fitness-motivation app that counts your steps using your device's motion sensor and converts them into points, levels and achievements that can be exchanged for rewards offered in the app. StePPay is not a medical device and does not provide medical advice; step, distance and calorie figures are estimates.",
    badge_first_5km: "First 5 km",
    badge_50km: "50 km Explorer",
    badge_100_points: "First 100 Points",
    badge_streak_3: "3-Day Streak",
    badge_basis_lifetime: "Lifetime total",
    badge_unit_steps: "steps",
    badge_unit_km: "km",
    badge_unit_points: "points",
    badge_unit_days: "days",
    achievements_title: "Achievements",
    login_continue_email: "Continue with Email",
    login_consent: "I agree to the Terms of Service and Privacy Policy",
    login_consent_required: "Please accept the Terms and Privacy Policy to create your account.",
    login_welcome: "Welcome Back",
    login_create_account: "Create Account",
    login_signin: "Sign In",
    login_signup: "Sign Up",
    login_email: "Email",
    login_password: "Password",
    login_name: "Full Name",
    login_forgot: "Forgot Password?",
    login_no_account: "Don't have an account?",
    login_have_account: "Already have an account?",
    login_or: "or",
    splash_tagline: "Walk... Earn... and enjoy your health",
    splash_get_started: "Get Started",
    splash_agree_prefix: "By continuing, you agree to our",
    splash_and: "and",
    ob_skip: "Skip",
    ob_next: "Next",
    ob_start: "Get Started",
    ob1_title: "Track Your Steps",
    ob1_desc: "Monitor your daily activity with our accurate step counter. Set goals and watch your progress grow.",
    ob2_title: "Earn Rewards",
    ob2_desc: "Convert your steps into points and redeem them for exclusive offers from top brands.",
    ob3_title: "Stay Motivated",
    ob3_desc: "Listen to music, podcasts, and Quran while you walk. Stay inspired on your fitness journey.",
    ob4_title: "Islamic Reminders",
    ob4_desc: "Receive Dhikr notifications throughout the day. Combine physical and spiritual wellness.",
    exercise_start: "START",
    exercise_min: "min",
    steps_today: "Steps Today",
    view_details: "View Details",
    weekly_steps: "Weekly Steps",
    weekly_avg: "Daily Avg",
    weekly_best: "Best Day",
    weekly_total: "Weekly Total",
    weekly_activity: "Weekly Activity",
    goal_reached_label: "Goal reached",
    in_progress_label: "In progress",
    goal_suffix: "goal",
    dhikr_title: "Daily Azkar",
    dhikr_another: "Another",
    dhikr_done: "Done",
    dhikr_count: "Count",
    dhikr_tap_hint: "Tap to count",
    azkar_progress: "Azkar {n} of {total}",
    azkar_all_done: "Today's azkar complete. May Allah accept it.",
    azkar_next: "Next",
    azkar_resume: "Continue where you left off",
    home_azkar_progress: "{done} of {total} azkar done today",
    // Perks & partner teasers (2026-12-21 rewards redesign)
    perks_title: "Redeem Now",
    perk_shield: "Streak Shield",
    perk_shield_desc: "Protects your streak on one missed day",
    perk_shield_owned: "You have {n} shield(s)",
    perk_boost: "Double Points — 24h",
    perk_boost_desc: "Every point you earn is doubled for 24 hours",
    perk_boost_active: "Active until {time}",
    perk_frame: "Golden Profile Frame",
    perk_frame_desc: "A golden ring around your profile photo",
    perk_frame_owned: "Owned",
    perk_redeem: "Redeem",
    perk_redeem_confirm: "Redeem {name} for {cost} points?",
    perk_redeemed: "Done! Your perk is active.",
    partners_title: "Partners Coming Soon",
    partners_desc: "We're signing partners now. Vote for the brands you want first.",
    partner_soon: "Partner soon",
    partner_vote_cta: "Vote for your favorite",
    partner_vote_title: "Which brand do you want first?",
    partner_vote_done: "Vote saved — thanks!",
    partner_category_shopping: "Shopping gift card",
    partner_category_coffee: "Coffee discount",
    partner_category_food: "Restaurant meal",
    partner_category_apps: "Apps & games card",
    partner_category_donations: "Charity donation",
    // Support requests (2026-12-21)
    support_requests: "Support Requests",
    support_new_request: "New Request",
    support_subject: "Subject",
    support_message: "How can we help?",
    support_send: "Send Request",
    support_sent: "Request sent. We'll reply by email.",
    support_my_requests: "My Recent Requests",
    support_no_requests: "No requests yet.",
    support_status_open: "Open",
    support_status_answered: "Answered",
    support_status_closed: "Closed",
    support_via_email: "Prefer email? Write to us at",
    support_fill_fields: "Please write a subject and a message.",
    account_section: "Account",
    act_empty_category: "Nothing here yet.",
    act_offline_catalog: "Showing bundled content (catalog unreachable).",
    act_today: "today",
    act_session_start: "Start",
    act_session_pause: "Pause",
    act_session_finish: "Finish",
    act_session_done: "Done today",
    reset_title: "Reset Password",
    reset_verifying: "Verifying your reset link…",
    reset_invalid: "This reset link is invalid or expired. Request a new one from the sign-in screen.",
    reset_body: "Choose a new password for your account.",
    reset_new_password: "New password",
    reset_confirm_password: "Confirm new password",
    reset_save: "Save new password",
    reset_mismatch: "Passwords do not match.",
    reset_done: "Password updated.",
    reset_continue: "Continue to StePPay",
    auth_err_invalid: "Incorrect email or password. Please try again.",
    auth_err_unconfirmed: "Please confirm your email first — check your inbox for the confirmation link.",
    auth_err_exists: "An account with this email already exists. Try signing in instead.",
    auth_err_weak: "Password is too weak — use at least 6 characters.",
    auth_err_rate: "Too many attempts. Wait a few minutes and try again.",
    auth_err_network: "Network problem. Check your connection and try again.",
    auth_err_generic: "Something went wrong. Please try again.",
    login_subtitle_signup: "Create an account to start tracking your steps",
    login_subtitle_signin: "Sign in to continue your journey",
    login_tagline: "Fast, secure access to your activity",
    login_google: "Continue with Google",
    login_apple: "Continue with Apple",
    login_signing_in: "Signing in…",
    login_missing_fields: "Please enter your email and password.",
    login_forgot_enter_email: "Enter your email above first, then tap Forgot password again.",
    login_check_email_title: "Check your email",
    login_reset_sent: "We sent you a password reset link.",
    login_signup_verify: "Account created! Please check your email to confirm your account.",
    login_apple_ios_only: "Sign in with Apple is only available on iOS devices.",
    login_error_title: "Something went wrong"
};

type TranslationKey = keyof typeof enTranslations;

const arTranslations: Record<TranslationKey, string> = {
    nav_home: "الرئيسية",
    nav_activity: "نشاطي",
    nav_rewards: "مكافآت",
    nav_profile: "حسابي",
    settings_title: "الإعدادات",
    sec_general: "عام",
    sec_notifications: "الإشعارات",
    sec_appearance: "المظهر",
    sec_other: "أخرى",
    step_tracking: "تتبع الخطوات",
    step_tracking_desc_on: "يتم عدّ خطواتك في الخلفية",
    step_tracking_desc_off: "عدّ الخطوات متوقف مؤقتًا",
    auto_sync: "المزامنة التلقائية",
    sync_pending_count: "{n} يوم بانتظار المزامنة",
    auto_sync_desc: "مزامنة خطواتك اليومية مع حسابك تلقائيًا",
    health_sync: "مزامنة تطبيق الصحة",
    health_sync_desc_on: "خطوات Apple Health / Health Connect تُحتسب حتى والتطبيق مغلق",
    health_sync_desc_off: "تُحتسب فقط الخطوات المقاسة أثناء تشغيل التطبيق",
    push_notif: "الإشعارات الفورية",
    push_notif_desc: "تنبيهات بالمكافآت والتحديات الجديدة",
    dhikr: "تذكير الأذكار",
    dhikr_desc: "تذكيرات دورية بالأذكار خلال اليوم",
    sound: "المؤثرات الصوتية",
    sound_desc: "تشغيل صوت مع الإشعارات",
    dark_mode: "الوضع الليلي",
    dark_mode_active: "الوضع الليلي مفعّل",
    dark_mode_inactive: "الوضع الليلي متوقف",
    language: "اللغة",
    units: "الوحدات",
    units_desc: "كيلومتر (كم) وسعرات حرارية (kcal)",
    cancel: "إلغاء",
    logout: "تسجيل الخروج",
    logout_confirm: "هل أنت متأكد أنك تريد تسجيل الخروج؟",
    privacy: "سياسة الخصوصية",
    terms: "شروط الخدمة",
    about: "عن StePPay",
    rate: "قيم التطبيق",
    delete_account: "حذف الحساب",
    delete_confirm: "سيؤدي هذا إلى مسح بيانات التطبيق المخزنة على هذا الجهاز وتسجيل خروجك. يظل حسابك السحابي وسجلّك المتزامن موجودين حتى تطلب الحذف الكامل — راجع سياسة الخصوصية.",
    badge_first_step: "الخطوة الأولى",
    badge_walker: "المشي السريع",
    badge_warrior: "بطل المسافات",
    badge_pro: "الرياضي المحترف",
    badge_desc: "خطوة",
    current_level: "مستواك الحالي",
    media_cat_all: "الكل",
    media_cat_running: "الجري",
    media_cat_workout: "التمرين",
    media_prev: "المقطع السابق",
    media_next: "المقطع التالي",
    media_play: "تشغيل",
    media_pause: "إيقاف مؤقت",
    media_cat_relaxing: "الاسترخاء",
    media_cat_quran: "القرآن",
    media_cat_azkar: "الأذكار",
    notif_reminder_title: "حافظ على سلسلتك! 🔥",
    notif_reminder_body: "اخرج لمشية مسائية وحقّق هدف اليوم: 10,000 خطوة.",
    notif_goal_title: "حققت الهدف! 🎉",
    notif_goal_body: "وصلت لهدف اليوم: 10,000 خطوة. عمل رائع — واصل!",
    dhikr_morning_title: "أذكار الصباح 🌅",
    dhikr_morning_body: "ابدأ يومك بأذكار الصباح.",
    dhikr_evening_title: "أذكار المساء 🌙",
    dhikr_evening_body: "اختم يومك بأذكار المساء.",
    health_permission_title: "الوصول الصحي متوقف",
    health_permission_body: "يحتاج StePPay إذن البيانات الصحية لعدّ الخطوات من Apple Health / Health Connect. فعّله من إعدادات النظام ثم شغّل هذا الخيار مرة أخرى.",
    health_unavailable_title: "متاح في التطبيق الكامل",
    health_unavailable_body: "مزامنة الصحة تعمل في تطبيق StePPay المثبّت وليس في Expo Go. تفضيلك محفوظ؛ الخطوات هنا تأتي من حسّاس الحركة.",
    notif_permission_title: "التنبيهات متوقفة",
    notif_permission_body: "يحتاج StePPay إذن التنبيهات لإرسال التذكيرات. فعّله من إعدادات النظام ثم شغّل هذا الخيار مرة أخرى.",
    open_settings: "فتح الإعدادات",
    // ── Redesign batch 2026-11-29 ──
    save_changes: "حفظ التعديلات",
    points_label: "النقاط",
    login_unavailable: "غير متاح حاليًا",
    home_rewards_desc: "استبدل نقاطك دلوقتي.",
    home_media_desc: "استمع وأنت تمشي.",
    home_dhikr_desc: "لحظة ذكر وطمأنينة.",
    history_monthly_breakdown: "التفاصيل الشهرية",
    history_daily_breakdown: "التفاصيل اليومية",
    history_active_days: "أيام نشطة",
    home_permission_needed: "الإذن مطلوب — اضغط لفتح الإعدادات",
    home_sensor_waiting: "في انتظار المستشعر…",
    home_live_tracking: "التتبع المباشر",
    home_paused: "التتبع متوقف",
    home_no_sensor: "الحساس غير متاح",
    home_points_earned: "النقاط المكتسبة",
    home_health_metrics: "مؤشرات الصحة",
    home_rewards_store: "متجر المكافآت",
    home_media_library: "مكتبة الوسائط",
    home_daily_dhikr: "أذكار اليوم",
    home_calories: "سعرات",
    home_distance: "المسافة",
    home_weekly_goal: "هدف الأسبوع",
    home_of_7_goal_days: "من ٧ أيام الهدف",
    history_title: "سجل النشاط",
    history_week: "أسبوع",
    history_month: "شهر",
    history_year: "سنة",
    history_total_steps: "إجمالي الخطوات",
    history_distance: "المسافة",
    history_calories: "السعرات",
    history_daily_avg: "المتوسط اليومي",
    history_empty: "لا نشاط مسجلًا بعد. ابدأ المشي!",
    history_goal: "الهدف",
    history_missed: "لم يُحقَّق",
    history_today: "اليوم",
    history_yesterday: "أمس",
    media_title: "مكتبة الوسائط",
    media_audio_unavailable: "الصوت غير متاح بعد",
    media_now_playing: "قيد التشغيل",
    media_play_error: "تعذّر تشغيل هذا المقطع",
    activity_title: "النشاط",
    act_move_listen: "تحرّك واستمع",
    act_motivation: "تحفيز",
    act_energy: "طاقة",
    act_calm_walk: "مشي هادئ",
    act_quran: "قرآن",
    rewards_my_rewards: "مكافآتي",
    rewards_no_redemptions: "لم تستبدل أي مكافأة بعد.",
    rewards_status_failed: "ملغي",
    rewards_status_pending: "جارٍ المزامنة…",
    rewards_status_completed: "مكتملة",
    rewards_points_suffix: "نقطة",
    pd_title: "البيانات الشخصية",
    pd_name: "الاسم الكامل",
    pd_email: "البريد الإلكتروني",
    pd_phone: "رقم الهاتف",
    pd_age: "العمر",
    pd_login_email_hint: "بريد تسجيل الدخول — لا يمكن تغييره من هنا",
    pd_saved: "تم الحفظ بنجاح",
    pd_err_name: "من فضلك أدخل الاسم",
    pd_err_age: "أدخل عمرًا صحيحًا (٥–١٢٠)",
    pd_err_phone: "أدخل رقم هاتف صحيح",
    support: "الدعم الفني",
    support_desc: "راسلنا عبر البريد للمساعدة",
    share_app: "مشاركة التطبيق",
    share_app_desc: "ادعُ أصدقاءك للمشي والربح",
    disclaimer: "إخلاء المسؤولية",
    rate_unavailable: "التقييم غير متاح بعد — التطبيق لم يُنشر على المتجر بعد.",
    send_test_notif: "إرسال تنبيه تجريبي",
    test_notif_title: "تنبيه تجريبي من StePPay",
    test_notif_body: "الإشعارات تعمل بنجاح.",
    units_km: "كيلومتر (كم)",
    units_miles: "ميل (mi)",
    units_desc_km: "تُعرض المسافات بالكيلومتر",
    units_desc_miles: "تُعرض المسافات بالميل",
    disclaimer_title: "إخلاء المسؤولية",
    disclaimer_body: "تطبيق StePPay هو تطبيق للتحفيز الرياضي يعدّ خطواتك باستخدام حسّاس الحركة في جهازك ويحوّلها إلى نقاط ومستويات وإنجازات يمكن استبدالها بالمكافآت المعروضة داخل التطبيق. التطبيق ليس جهازًا طبيًا ولا يقدّم نصائح طبية؛ وأرقام الخطوات والمسافة والسعرات تقديرية.",
    badge_first_5km: "أول ٥ كم",
    badge_50km: "مستكشف ٥٠ كم",
    badge_100_points: "أول ١٠٠ نقطة",
    badge_streak_3: "٣ أيام متتالية",
    badge_basis_lifetime: "الإجمالي التراكمي",
    badge_unit_steps: "خطوة",
    badge_unit_km: "كم",
    badge_unit_points: "نقطة",
    badge_unit_days: "يوم",
    achievements_title: "الإنجازات",
    login_continue_email: "المتابعة بالبريد الإلكتروني",
    login_consent: "أوافق على شروط الخدمة وسياسة الخصوصية",
    login_consent_required: "من فضلك وافق على الشروط وسياسة الخصوصية لإنشاء حسابك.",
    act_empty_category: "لا يوجد شيء هنا بعد.",
    act_offline_catalog: "يتم عرض المحتوى المدمج (تعذّر الوصول للكتالوج).",
    act_today: "اليوم",
    act_session_start: "ابدأ",
    act_session_pause: "إيقاف مؤقت",
    act_session_finish: "إنهاء",
    act_session_done: "أُنجز اليوم",
    exercise_start: "ابدأ",
    exercise_min: "دقيقة",
    steps_today: "خطوات اليوم",
    view_details: "عرض التفاصيل",
    weekly_activity: "نشاط الأسبوع",
    goal_reached_label: "تم تحقيق الهدف",
    in_progress_label: "قيد التقدم",
    goal_suffix: "الهدف",
    dhikr_tap_hint: "اضغط للعدّ",
    azkar_progress: "الذكر {n} من {total}",
    azkar_all_done: "أتممت أذكار اليوم. تقبّل الله منك.",
    azkar_next: "التالي",
    azkar_resume: "أكمل من حيث توقفت",
    home_azkar_progress: "أتممت {done} من {total} أذكار اليوم",
    perks_title: "استبدل الآن",
    perk_shield: "درع السلسلة",
    perk_shield_desc: "يحمي سلسلتك في يوم واحد فائت",
    perk_shield_owned: "لديك {n} درع",
    perk_boost: "نقاط مضاعفة — ٢٤ ساعة",
    perk_boost_desc: "كل نقطة تكسبها تُضاعف لمدة ٢٤ ساعة",
    perk_boost_active: "مفعّل حتى {time}",
    perk_frame: "إطار الملف الذهبي",
    perk_frame_desc: "حلقة ذهبية حول صورة ملفك الشخصي",
    perk_frame_owned: "مفعّل",
    perk_redeem: "استبدال",
    perk_redeem_confirm: "استبدال {name} مقابل {cost} نقطة؟",
    perk_redeemed: "تم! الميزة مفعّلة الآن.",
    partners_title: "شركاء قريبًا",
    partners_desc: "نتعاقد مع الشركاء الآن. صوّت للبراندات التي تريدها أولًا.",
    partner_soon: "شريك قريبًا",
    partner_vote_cta: "صوّت لبراندك المفضل",
    partner_vote_title: "أي براند تريده أولًا؟",
    partner_vote_done: "تم حفظ صوتك — شكرًا!",
    partner_category_shopping: "بطاقة هدايا تسوق",
    partner_category_coffee: "خصم قهوة",
    partner_category_food: "وجبة مطعم",
    partner_category_apps: "بطاقة تطبيقات وألعاب",
    partner_category_donations: "تبرع خيري",
    support_requests: "طلبات الدعم",
    support_new_request: "طلب جديد",
    support_subject: "الموضوع",
    support_message: "كيف يمكننا مساعدتك؟",
    support_send: "إرسال الطلب",
    support_sent: "تم إرسال طلبك. سنرد عليك بالبريد.",
    support_my_requests: "طلباتي الأخيرة",
    support_no_requests: "لا توجد طلبات بعد.",
    support_status_open: "مفتوح",
    support_status_answered: "تم الرد",
    support_status_closed: "مغلق",
    support_via_email: "تفضّل البريد؟ راسلنا على",
    support_fill_fields: "اكتب الموضوع والرسالة من فضلك.",
    account_section: "الحساب",
    weekly_steps: "خطوات الأسبوع",
    weekly_avg: "المتوسط اليومي",
    weekly_best: "أفضل يوم",
    weekly_total: "مجموع الأسبوع",
    dhikr_title: "أذكار اليوم",
    dhikr_another: "ذكر آخر",
    dhikr_done: "تم",
    dhikr_count: "العدد",
    reset_title: "إعادة تعيين كلمة المرور",
    reset_verifying: "جارٍ التحقق من رابط إعادة التعيين…",
    reset_invalid: "رابط إعادة التعيين غير صالح أو منتهٍ. اطلب رابطًا جديدًا من شاشة تسجيل الدخول.",
    reset_body: "اختر كلمة مرور جديدة لحسابك.",
    reset_new_password: "كلمة المرور الجديدة",
    reset_confirm_password: "تأكيد كلمة المرور الجديدة",
    reset_save: "حفظ كلمة المرور الجديدة",
    reset_mismatch: "كلمتا المرور غير متطابقتين.",
    reset_done: "تم تحديث كلمة المرور.",
    reset_continue: "المتابعة إلى StePPay",
    auth_err_invalid: "البريد الإلكتروني أو كلمة المرور غير صحيحة. حاول مرة أخرى.",
    auth_err_unconfirmed: "من فضلك أكّد بريدك الإلكتروني أولًا — تحقق من صندوق الوارد لرابط التأكيد.",
    auth_err_exists: "يوجد حساب بهذا البريد بالفعل. جرّب تسجيل الدخول بدلًا من ذلك.",
    auth_err_weak: "كلمة المرور ضعيفة — استخدم 6 أحرف على الأقل.",
    auth_err_rate: "محاولات كثيرة. انتظر بضع دقائق ثم حاول مرة أخرى.",
    auth_err_network: "مشكلة في الشبكة. تحقق من اتصالك وحاول مرة أخرى.",
    auth_err_generic: "حدث خطأ ما. حاول مرة أخرى.",
    login_subtitle_signup: "أنشئ حسابًا لبدء تتبّع خطواتك",
    login_subtitle_signin: "سجّل الدخول لمتابعة رحلتك",
    login_tagline: "وصول سريع وآمن إلى نشاطك",
    login_google: "المتابعة بجوجل",
    login_apple: "المتابعة بأبل",
    login_signing_in: "جارٍ تسجيل الدخول…",
    login_missing_fields: "من فضلك أدخل البريد الإلكتروني وكلمة المرور.",
    login_forgot_enter_email: "أدخل بريدك الإلكتروني أعلاه أولًا، ثم اضغط «نسيت كلمة المرور؟» مرة أخرى.",
    login_check_email_title: "تحقق من بريدك",
    login_reset_sent: "أرسلنا لك رابطًا لإعادة تعيين كلمة المرور.",
    login_signup_verify: "تم إنشاء الحساب! من فضلك تحقق من بريدك لتأكيد حسابك.",
    login_apple_ios_only: "تسجيل الدخول بأبل متاح فقط على أجهزة iOS.",
    login_error_title: "حدث خطأ ما",
    login_welcome: "مرحبًا بعودتك",
    login_create_account: "إنشاء حساب",
    login_signin: "تسجيل الدخول",
    login_signup: "إنشاء حساب",
    login_email: "البريد الإلكتروني",
    login_password: "كلمة المرور",
    login_name: "الاسم الكامل",
    login_forgot: "نسيت كلمة المرور؟",
    login_no_account: "ليس لديك حساب؟",
    login_have_account: "لديك حساب بالفعل؟",
    login_or: "أو",
    splash_tagline: "امشِ... اربح... واستمتع بصحتك",
    splash_get_started: "ابدأ",
    splash_agree_prefix: "بالمتابعة، أنت توافق على",
    splash_and: "و",
    ob_skip: "تخطٍّ",
    ob_next: "التالي",
    ob_start: "ابدأ",
    ob1_title: "تتبّع خطواتك",
    ob1_desc: "راقب نشاطك اليومي بعدّاد خطوات دقيق. حدّد أهدافًا وشاهد تقدّمك ينمو.",
    ob2_title: "اكسب المكافآت",
    ob2_desc: "حوّل خطواتك إلى نقاط واستبدلها بعروض حصرية من أفضل العلامات.",
    ob3_title: "ابقَ متحفزًا",
    ob3_desc: "استمع إلى الموسيقى والبودكاست والقرآن أثناء المشي. ابقَ ملهمًا في رحلة لياقتك.",
    ob4_title: "تذكيرات إسلامية",
    ob4_desc: "تلقَّ إشعارات الأذكار طوال اليوم. اجمع بين العافية الجسدية والروحية."
};

const translations: Record<'en' | 'ar', Record<TranslationKey, string>> = {
  en: enTranslations,
  ar: arTranslations,
};

const KEYS = {
  theme: 'setting_darkmode',
  language: 'setting_lang',
  stepTracking: 'setting_step_tracking',
  autoSync: 'setting_auto_sync',
  healthSync: 'setting_health_sync',
  pushNotifications: 'setting_push_notifications',
  dhikrReminders: 'setting_dhikr_reminders',
  soundEnabled: 'setting_sound_enabled',
  units: 'setting_units',
  totalSteps: 'user_total_steps',
  points: 'user_points_balance',
  xp: 'user_xp',
};

export const AppProvider = ({ children }: { children: React.ReactNode }) => {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  // First-run language follows the device locale (2026-12-21 audit:
  // the app always started in English). Intl is available in Hermes;
  // a saved preference in loadSettings overrides this default.
  const [language, setLang] = useState<'en' | 'ar'>(() => {
    try {
      const locale = Intl.DateTimeFormat().resolvedOptions().locale ?? '';
      return locale.toLowerCase().startsWith('ar') ? 'ar' : 'en';
    } catch {
      return 'en';
    }
  });
  const [stepTracking, setStepTracking] = useState(true);
  const [autoSync, setAutoSync] = useState(true);
  const [healthSyncEnabled, setHealthSyncEnabled] = useState(true);
  const [pushNotifications, setPushNotifications] = useState(true);
  const [dhikrReminders, setDhikrReminders] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [units, setUnitsState] = useState<DistanceUnit>('km');
  const [steps, setSteps] = useState(0);
  const [points, setPoints] = useState(0);
  const [pointsEarnedToday, setPointsEarnedToday] = useState(0);
  // In-app perks (2026-12-21): shields/boost/frame/votes. Loaded
  // during hydration; boostRef mirrors boostUntil for the credit
  // choke point, which must not depend on render state.
  const [perks, setPerks] = useState<PerksState>({
    shields: 0, shieldedDates: [], boostUntil: 0, frameOwned: false, votes: {},
  });
  const boostRef = useRef(0);
  const applyPerks = (next: PerksState) => {
    boostRef.current = next.boostUntil;
    setPerks(next);
  };
  const [xp, setXp] = useState(0);
  const [level, setLevel] = useState('Bronze');
  /** True once loadSettings has applied the persisted settings. */
  const [hydrated, setHydrated] = useState(false);
  /** Signed-in user id (null when signed out) — drives analytics + push. */
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  /**
   * Account scoping (2026-12-21 audit): progress/history/redemptions
   * are device-global keys, so without scoping a second account
   * signing in on this device would inherit the first account's
   * balance and sync it under the new uid. The owner uid is
   * persisted; when a DIFFERENT uid signs in, user-owned local data
   * resets (settings/theme/language are kept). The previous
   * account's cloud data is untouched server-side.
   */
  const OWNER_KEY = 'data_owner_user_id';
  const ownerCheckedRef = useRef(false);
  const resetUserDataForNewOwner = async (newUserId: string) => {
    await AsyncStorage.multiRemove([
      KEYS.totalSteps,
      KEYS.points,
      KEYS.xp,
      'points_ledger_v1',
      'anti_cheat_state_v1',
      'step_flags_v1',
      'step_history_v1',
      'step_history_pending_sync_v1',
      'user_redemptions',
      'user_name',
      'user_image',
      'user_email',
      'user_phone',
      'user_age',
      'pedometer_watch_state_v1',
      'goal_congrats_fired_date_v1',
      'streak_shields_v1',
      'streak_shielded_dates_v1',
      'points_boost_until_v1',
      'profile_frame_owned_v1',
      'brand_votes_v1',
      'bonus_points_v1',
      'azkar_progress_v1',
      'azkar_completed_date_v1',
      'support_requests_v1',
    ]).catch((e) => console.log('Resetting user data failed:', e));
    progressRef.current = { steps: 0, ledger: [] };
    antiCheatStateRef.current = emptyAntiCheatState();
    pendingCreditsRef.current = [];
    applyPerks({ shields: 0, shieldedDates: [], boostUntil: 0, frameOwned: false, votes: {} });
    setSteps(0);
    setPoints(0);
    setPointsEarnedToday(0);
    setXp(0);
    await AsyncStorage.setItem(OWNER_KEY, newUserId).catch(() => {});
  };
  const checkDataOwner = async (userId: string | null) => {
    if (!userId || ownerCheckedRef.current) return;
    ownerCheckedRef.current = true;
    try {
      const owner = await AsyncStorage.getItem(OWNER_KEY);
      if (owner && owner !== userId) {
        await resetUserDataForNewOwner(userId);
      } else if (!owner) {
        await AsyncStorage.setItem(OWNER_KEY, userId).catch(() => {});
      }
    } catch (e) {
      console.log('Data owner check failed:', e);
    }
  };
  /** User id for which `session_start` was already reported. */
  const sessionStartForRef = useRef<string | null>(null);

  // Mirror of the progress state so addSteps/spendPoints always compute
  // from the latest values (the previous implementation read stale state
  // and could lose updates when called in quick succession). Points and
  // XP are DERIVED from the append-only ledger held here — the balance
  // can never drift from the recorded earn/spend entries.
  /**
   * Credits arriving before loadSettings finishes hydrating progress
   * (the pedometer's init catch-up can credit within the first
   * seconds). Buffering them prevents loadSettings' unconditional
   * progressRef assignment from silently discarding real steps —
   * and prevents a pre-hydration persistProgress from overwriting
   * the stored lifetime totals with near-zero values
   * (2026-12-21 audit).
   */
  const hydratedRef = useRef(false);
  const pendingCreditsRef = useRef<
    { count: number; opts?: { dateKey?: string; atMs?: number } }[]
  >([]);
  const progressRef = useRef<{ steps: number; ledger: LedgerEntry[] }>({
    steps: 0,
    ledger: [],
  });

  // Anti-cheat validator state (steps already credited per day). Held in
  // a ref so addSteps can gate synchronously; hydrated in loadSettings
  // and persisted after every validation that changes it.
  const antiCheatStateRef = useRef<AntiCheatState>(emptyAntiCheatState());

  useEffect(() => {
    loadSettings();
  }, []);

  // Analytics: one app_open per process start (anonymous until sign-in).
  useEffect(() => {
    trackEvent('app_open');
  }, []);

  // Retry queued cloud syncs (pending redemptions, failed daily-steps
  // upserts) whenever a signed-in session is available: at app start, on
  // sign-in, and whenever the app returns to the foreground. Retries are
  // idempotent on both sides, so running this often is safe.
  useEffect(() => {
    const retryPendingSyncs = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const userId = data.session?.user?.id;
        if (!userId) return;
        await checkDataOwner(userId);
        // Auto-sync OFF must also stop queued retries (2026-12-21
        // audit): the toggle promises no cloud uploads while off.
        const autoSyncOn = (await AsyncStorage.getItem(KEYS.autoSync)) !== 'false';
        if (!autoSyncOn) return;
        await syncPendingRedemptions(userId);
        await flushPendingDaySyncs(userId);
        await backfillRecentHistory(userId);
      } catch (e) {
        console.log('Pending sync retry failed:', e);
      }
    };
    retryPendingSyncs();
    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      const userId = session?.user?.id ?? null;
      setSessionUserId(userId);
      setAnalyticsUserId(userId);
      if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && userId) {
        retryPendingSyncs();
        // One session_start per signed-in user per process — restored
        // sessions count too (2026-12-21 audit).
        if (sessionStartForRef.current !== userId) {
          sessionStartForRef.current = userId;
          trackEvent('session_start');
        }
      }
      if (event === 'SIGNED_OUT') {
        sessionStartForRef.current = null;
        ownerCheckedRef.current = false;
      }
    });
    // Restore the user id for a persisted session (no SIGNED_IN event
    // fires for the initial restore on every client version).
    supabase.auth.getSession().then(({ data }) => {
      const userId = data.session?.user?.id ?? null;
      setSessionUserId(userId);
      setAnalyticsUserId(userId);
      if (userId) void checkDataOwner(userId);
    }).catch(() => {});
    const appStateSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        retryPendingSyncs();
        void flushAnalytics();
      } else if (next === 'background') {
        // Flush the analytics batch before the process is suspended.
        void flushAnalytics();
      }
    });
    return () => {
      authListener.subscription.unsubscribe();
      appStateSub.remove();
    };
  }, []);

  // Notifications setup (Phase 1 Batch B): keep the daily reminder and
  // the push-token registration in step with the user's setting, the OS
  // permission and the app language. Runs after settings hydrate; the
  // automatic permission prompt is shown at most once, and only after
  // onboarding has been seen (a natural moment — the Settings toggle
  // asks immediately because it is an explicit user gesture).
  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    (async () => {
      const wantsNotifications = pushNotifications || dhikrReminders;
      if (!wantsNotifications) {
        await cancelDailyReminder();
        await cancelDhikrReminders();
        return;
      }
      let granted = await getNotificationPermission();
      if (!granted && !cancelled) {
        const asked = await hasAskedNotificationPermission();
        const seen = await AsyncStorage.getItem(ONBOARDING_SEEN_KEY);
        if (!asked && seen === 'true') {
          granted = await requestNotificationPermission();
        }
      }
      if (cancelled || !granted) return;
      const strings = translations[language];
      if (pushNotifications) {
        await scheduleDailyReminder({
          title: strings.notif_reminder_title,
          body: strings.notif_reminder_body,
          sound: soundEnabled,
        });
        if (sessionUserId) await registerExpoPushToken(sessionUserId);
      } else {
        await cancelDailyReminder();
      }
      if (dhikrReminders) {
        await scheduleDhikrReminders({
          morning: {
            title: strings.dhikr_morning_title,
            body: strings.dhikr_morning_body,
          },
          evening: {
            title: strings.dhikr_evening_title,
            body: strings.dhikr_evening_body,
          },
          sound: soundEnabled,
        });
      } else {
        await cancelDhikrReminders();
      }
    })().catch((e) => console.log('Notification setup failed:', e));
    return () => {
      cancelled = true;
    };
  }, [hydrated, pushNotifications, dhikrReminders, soundEnabled, language, sessionUserId]);

  // Re-register the Expo push token whenever Expo rotates it.
  useEffect(() => {
    if (!sessionUserId || !pushNotifications) return;
    const sub = subscribeToPushTokenChanges(() => {
      void registerExpoPushToken(sessionUserId);
    });
    return () => sub.remove();
  }, [sessionUserId, pushNotifications]);

  useEffect(() => {
    setLevel(levelForXp(xp));
  }, [xp]);

  const loadSettings = async () => {
    try {
      const entries = await AsyncStorage.multiGet([
        KEYS.theme, KEYS.language, KEYS.stepTracking, KEYS.autoSync, KEYS.healthSync,
        KEYS.pushNotifications, KEYS.dhikrReminders, KEYS.soundEnabled, KEYS.units,
        KEYS.totalSteps, KEYS.points, KEYS.xp,
      ]);
      const saved = Object.fromEntries(entries);

      if (saved[KEYS.theme] === 'true') setTheme('dark');
      if (saved[KEYS.language]) setLang(saved[KEYS.language] as 'en' | 'ar');
      if (saved[KEYS.stepTracking] !== null) setStepTracking(saved[KEYS.stepTracking] === 'true');
      if (saved[KEYS.autoSync] !== null) setAutoSync(saved[KEYS.autoSync] === 'true');
      if (saved[KEYS.healthSync] !== null) setHealthSyncEnabled(saved[KEYS.healthSync] === 'true');
      if (saved[KEYS.pushNotifications] !== null) setPushNotifications(saved[KEYS.pushNotifications] === 'true');
      if (saved[KEYS.dhikrReminders] !== null) setDhikrReminders(saved[KEYS.dhikrReminders] === 'true');
      if (saved[KEYS.soundEnabled] !== null) setSoundEnabled(saved[KEYS.soundEnabled] === 'true');
      if (saved[KEYS.units] === 'miles' || saved[KEYS.units] === 'km') setUnitsState(saved[KEYS.units] as DistanceUnit);

      const savedSteps = parseInt(saved[KEYS.totalSteps] ?? '0', 10) || 0;
      const savedXp = parseInt(saved[KEYS.xp] ?? '0', 10) || 0;
      // Older builds stored no separate balance: derive it from lifetime
      // points earned so existing users keep their balance.
      const savedPoints = saved[KEYS.points] !== null
        ? (parseInt(saved[KEYS.points] as string, 10) || 0)
        : stepsToPoints(savedSteps);

      // Points ledger: load it, or migrate the legacy balance/XP numbers
      // into it exactly once. From now on the balance is derived from the
      // ledger entries, never stored as a mutable number.
      let ledger = await loadLedger();
      if (ledger === null) {
        ledger = buildMigrationLedger(savedXp, savedPoints);
        await persistLedger(ledger);
      }

      progressRef.current = { steps: savedSteps, ledger };
      setSteps(savedSteps);
      publishLedger();

      // Anti-cheat state: how many steps each recent day has already
      // credited, so the plausibility ceilings survive app restarts.
      antiCheatStateRef.current = await loadAntiCheatState();

      // Perks (shields/boost/frame/votes) — loaded before buffered
      // credits replay so a live boost window applies to them.
      applyPerks(await loadPerks());
    } catch (e) { console.log(e); }
    hydratedRef.current = true;
    setHydrated(true);
    // Apply any credits buffered during hydration, in arrival order.
    const buffered = pendingCreditsRef.current;
    pendingCreditsRef.current = [];
    for (const credit of buffered) {
      creditSteps(credit.count, credit.opts);
    }
    // Redemption reconciliation (2026-12-21 audit): a crash between
    // saving a redemption record and persisting its ledger spend
    // used to leave the two sides inconsistent. Records are now
    // saved BEFORE the spend; any pending record whose spend is
    // missing from the ledger gets its spend applied here (balance
    // rechecked), or is marked failed when the balance no longer
    // covers it — never silently deducted, never silently lost.
    void (async () => {
      try {
        const records = await getRedemptions();
        for (const record of records) {
          if (record.syncStatus === 'failed') continue;
          const hasSpend = progressRef.current.ledger.some(
            (e) => e.type === 'spend' && e.ref === record.id
          );
          if (hasSpend) continue;
          const next = tryAppendSpend(
            progressRef.current.ledger,
            record.pointsSpent,
            record.id
          );
          if (next === null) {
            await markRedemptionFailed(record.id);
            console.log(
              `Redemption ${record.id} marked failed: balance no longer covers it.`
            );
          } else {
            progressRef.current = { ...progressRef.current, ledger: next };
            publishLedger();
            persistProgress();
          }
        }
      } catch (e) {
        console.log('Redemption reconciliation failed:', e);
      }
    })();
  };

  // Serialized progress persistence (2026-12-21 audit): the ledger
  // write completes BEFORE the legacy mirror keys, and overlapping
  // persist calls chain instead of racing — a kill mid-write can no
  // longer leave lifetime steps behind the ledger (which would let
  // already-earned steps earn again after restart).
  const persistChainRef = useRef<Promise<void>>(Promise.resolve());
  const persistProgress = () => {
    persistChainRef.current = persistChainRef.current.then(async () => {
      const { steps, ledger } = progressRef.current;
      await persistLedger(ledger);
      try {
        // Legacy keys are kept in sync as a mirror for older builds.
        await AsyncStorage.multiSet([
          [KEYS.totalSteps, steps.toString()],
          [KEYS.points, balanceFromLedger(ledger).toString()],
          [KEYS.xp, xpFromLedger(ledger).toString()],
        ]);
      } catch (e) { console.log(e); }
    });
  };

  /** Push the derived counters from the ledger into React state. */
  const publishLedger = () => {
    setPoints(balanceFromLedger(progressRef.current.ledger));
    setXp(xpFromLedger(progressRef.current.ledger));
    const today = todayKey();
    setPointsEarnedToday(
      progressRef.current.ledger
        .filter(
          (e) => e.type === 'earn' && toDateKey(new Date(e.date)) === today
        )
        .reduce((sum, e) => sum + e.points, 0)
    );
  };

  /**
   * Add newly walked steps — THE single choke point between the step
   * engine and the points ledger. Every batch first passes the
   * anti-cheat plausibility gate (lib/antiCheat.ts):
   *
   * - Plausible steps enter the lifetime total and earn points at the
   *   single global rate (lib/config.ts): every STEPS_PER_POINT
   *   lifetime steps earns 1 point, appended to the ledger as ONE earn
   *   entry per batch, never per step.
   * - Implausible excess (above the daily cap or faster than a human
   *   can step) is withheld: it never reaches the lifetime total, so it
   *   can never earn points, and it is recorded as a StepFlag that
   *   syncs to Supabase for server review.
   *
   * `opts.dateKey`/`opts.atMs` attribute the batch to the day it
   * belongs to — day close-outs pass the closed day and its end-of-day
   * timestamp so yesterday's honestly-walked remainder is judged
   * against yesterday's full-day allowance.
   */
  const creditSteps = (count: number, opts?: { dateKey?: string; atMs?: number }) => {
    if (!count || count <= 0) return;
    const validation = validateStepCredit(antiCheatStateRef.current, {
      delta: count,
      dateKey: opts?.dateKey ?? todayKey(),
      atMs: opts?.atMs ?? Date.now(),
    });
    antiCheatStateRef.current = validation.state;
    void persistAntiCheatState(validation.state);
    if (validation.flag) {
      // Persist the flag locally; lib/stepHistory syncs it to the
      // `step_flags` table with the day's next cloud sync.
      void appendStepFlags([validation.flag]);
      console.log(
        `Anti-cheat: withheld ${validation.flaggedSteps} implausible steps (${validation.flag.reason})`
      );
    }
    const credited = validation.creditedSteps;
    if (credited <= 0) return;
    const prev = progressRef.current;
    const newSteps = prev.steps + credited;
    const earnedDelta = stepsToPoints(newSteps) - stepsToPoints(prev.steps);
    let ledger = earnedDelta > 0
      ? appendEarnEntry(prev.ledger, earnedDelta, 'steps')
      : prev.ledger;
    // Double-points boost (2026-12-21 perks): while the window is
    // open, step earns are matched by a bonus earn entry, and the
    // day's bonus total is recorded so history/cloud reporting of
    // the day's points stays ledger-true.
    const atMs = opts?.atMs ?? Date.now();
    if (earnedDelta > 0 && isBoostActive(boostRef.current, atMs)) {
      ledger = appendEarnEntry(ledger, earnedDelta, 'boost');
      void addBonusPoints(opts?.dateKey ?? todayKey(), earnedDelta);
    }
    progressRef.current = {
      steps: newSteps,
      ledger,
    };
    setSteps(progressRef.current.steps);
    publishLedger();
    persistProgress();
  };

  const addSteps = (count: number, opts?: { dateKey?: string; atMs?: number }) => {
    if (!count || count <= 0) return;
    if (!hydratedRef.current) {
      pendingCreditsRef.current.push({ count, opts });
      return;
    }
    creditSteps(count, opts);
  };

  /**
   * Deduct points for a redemption by appending a ledger spend entry.
   * `ref` should be the redemption's idempotency id: a second call with
   * the same ref is rejected, so a redemption deducts exactly once.
   * Returns false when the balance (checked against the ledger at call
   * time) is too low.
   */
  const spendPoints = (cost: number, ref?: string): boolean => {
    const next = tryAppendSpend(
      progressRef.current.ledger,
      cost,
      ref ?? makeLedgerId('spend')
    );
    if (next === null) return false;
    progressRef.current = { ...progressRef.current, ledger: next };
    publishLedger();
    persistProgress();
    return true;
  };

  /**
   * Redeem an in-app perk (2026-12-21): spends points through the
   * ledger first; the perk applies only when the spend lands, so a
   * perk can never be granted without payment or paid twice.
   */
  const redeemPerk = (kind: PerkKind): boolean => {
    if (kind === 'frame' && perks.frameOwned) return false;
    const cost = PERK_COSTS[kind];
    const ok = spendPoints(cost, `perk:${kind}:${Date.now()}`);
    if (!ok) return false;
    if (kind === 'shield') {
      const shields = perks.shields + 1;
      applyPerks({ ...perks, shields });
      void saveShields(shields);
    } else if (kind === 'boost') {
      const boostUntil = Math.max(Date.now(), perks.boostUntil) + BOOST_DURATION_MS;
      applyPerks({ ...perks, boostUntil });
      void saveBoostUntil(boostUntil);
    } else {
      applyPerks({ ...perks, frameOwned: true });
      void saveFrameOwned(true);
    }
    return true;
  };

  /**
   * Brand vote for a partner category (2026-12-21): stored locally
   * at once and synced best-effort to brand_votes when signed in —
   * Ahmed's demand signal for partner negotiations.
   */
  const castBrandVote = (category: string, brand: string) => {
    const votes = { ...perks.votes, [category]: brand };
    applyPerks({ ...perks, votes });
    void saveVotes(votes);
    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const userId = data.session?.user?.id;
        if (!userId) return;
        await supabase.from('brand_votes').upsert(
          { user_id: userId, category, brand, updated_at: new Date().toISOString() },
          { onConflict: 'user_id,category' }
        );
      } catch (e) {
        console.log('Brand vote sync failed:', e);
      }
    })();
  };

  const makeToggle = (
    value: boolean,
    setter: React.Dispatch<React.SetStateAction<boolean>>,
    key: string
  ) => async () => {
    const newValue = !value;
    setter(newValue);
    await AsyncStorage.setItem(key, newValue ? 'true' : 'false');
  };

  const toggleTheme = async () => {
    const newTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(newTheme);
    await AsyncStorage.setItem(KEYS.theme, newTheme === 'dark' ? 'true' : 'false');
  };

  const toggleStepTracking = makeToggle(stepTracking, setStepTracking, KEYS.stepTracking);
  const toggleAutoSync = async () => {
    const newValue = !autoSync;
    setAutoSync(newValue);
    await AsyncStorage.setItem(KEYS.autoSync, newValue ? 'true' : 'false');
    if (newValue) {
      // Turning auto-sync on flushes the queued backlog right away
      // instead of waiting for the next foreground (2026-12-21 audit).
      const { data } = await supabase.auth.getSession();
      const userId = data.session?.user?.id;
      if (userId) {
        await syncPendingRedemptions(userId).catch(() => {});
        await flushPendingDaySyncs(userId).catch(() => {});
      }
    }
  };

  /**
   * Health-sync toggle. Turning it ON also presents the platform
   * permission prompt (Apple Health / Health Connect) — the clear
   * in-app entry point for the grant; the pedometer flow re-checks the
   * state afterwards and starts merging health totals when granted.
   * Turning it OFF stops health reads immediately (pedometer-only).
   */
  const toggleHealthSync = async () => {
    const newValue = !healthSyncEnabled;
    setHealthSyncEnabled(newValue);
    await AsyncStorage.setItem(KEYS.healthSync, newValue ? 'true' : 'false');
    if (!newValue) return;
    // Honest feedback (2026-12-21 audit): in Expo Go the health
    // modules are not linked, so the toggle can never take effect
    // here — keep the saved preference for the installed app and
    // say so, instead of implying it works now.
    if (!healthPlatformAvailable()) {
      Alert.alert(t('health_unavailable_title'), t('health_unavailable_body'));
      return;
    }
    const granted = await requestHealthPermission().catch((e) => {
      console.log('Health permission request from Settings failed:', e);
      return false;
    });
    // Mark asked on the Settings path too, so the pedometer flow
    // does not re-prompt seconds after a denial here.
    await AsyncStorage.setItem('health_permission_asked_v1', 'true').catch(() => {});
    if (!granted) {
      setHealthSyncEnabled(false);
      await AsyncStorage.setItem(KEYS.healthSync, 'false');
      Alert.alert(t('health_permission_title'), t('health_permission_body'), [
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
    trackEvent('health_sync_enabled');
  };
  /**
   * Honest feedback when a notifications toggle is turned ON but the
   * OS permission is denied (iOS will not re-prompt after a denial):
   * explain and offer the system Settings deep link instead of
   * silently scheduling nothing (2026-12-21 audit).
   */
  const alertNotificationPermissionDenied = () => {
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
  };

  /**
   * Push-notifications toggle. Turning it ON is an explicit user
   * gesture, so it asks for the OS permission immediately and, when
   * granted, (re)schedules the daily reminder and registers the push
   * token. Turning it OFF cancels the daily reminder.
   */
  const togglePushNotifications = async () => {
    const newValue = !pushNotifications;
    setPushNotifications(newValue);
    await AsyncStorage.setItem(KEYS.pushNotifications, newValue ? 'true' : 'false');
    if (!newValue) {
      await cancelDailyReminder();
      return;
    }
    const granted = await requestNotificationPermission();
    if (!granted) {
      setPushNotifications(false);
      await AsyncStorage.setItem(KEYS.pushNotifications, 'false');
      alertNotificationPermissionDenied();
      return;
    }
    await scheduleDailyReminder({
      title: t('notif_reminder_title'),
      body: t('notif_reminder_body'),
      sound: soundEnabled,
    });
    const { data } = await supabase.auth.getSession();
    await registerExpoPushToken(data.session?.user?.id ?? null);
  };
  /**
   * Dhikr-reminders toggle: schedules the morning (07:00) and evening
   * (20:00) azkar reminders; same permission honesty as the push
   * toggle (2026-12-21 audit — previously this toggle scheduled
   * nothing at all).
   */
  const toggleDhikrReminders = async () => {
    const newValue = !dhikrReminders;
    setDhikrReminders(newValue);
    await AsyncStorage.setItem(KEYS.dhikrReminders, newValue ? 'true' : 'false');
    if (!newValue) {
      await cancelDhikrReminders();
      return;
    }
    const granted = await requestNotificationPermission();
    if (!granted) {
      setDhikrReminders(false);
      await AsyncStorage.setItem(KEYS.dhikrReminders, 'false');
      alertNotificationPermissionDenied();
      return;
    }
    await scheduleDhikrReminders({
      morning: { title: t('dhikr_morning_title'), body: t('dhikr_morning_body') },
      evening: { title: t('dhikr_evening_title'), body: t('dhikr_evening_body') },
      sound: soundEnabled,
    });
  };
  const toggleSoundEnabled = makeToggle(soundEnabled, setSoundEnabled, KEYS.soundEnabled);

  const setUnits = async (unit: DistanceUnit) => {
    setUnitsState(unit);
    await AsyncStorage.setItem(KEYS.units, unit);
  };

  const changeLanguage = async (lang: 'en' | 'ar') => {
    setLang(lang);
    await AsyncStorage.setItem(KEYS.language, lang);
  };

  const t = (key: string) =>
    translations[language]?.[key as TranslationKey] ||
    translations.en[key as TranslationKey] ||
    key;

  const resetLocalData = async () => {
    await cancelDailyReminder().catch(() => {});
    await cancelDhikrReminders().catch(() => {});
    await AsyncStorage.clear().catch((e) =>
      console.log('Clearing local data failed:', e)
    );
    progressRef.current = { steps: 0, ledger: [] };
    antiCheatStateRef.current = emptyAntiCheatState();
    pendingCreditsRef.current = [];
    setSteps(0);
    setPoints(0);
    setPointsEarnedToday(0);
    setXp(0);
    setTheme('light');
    setLang('en');
    setStepTracking(true);
    setAutoSync(true);
    setHealthSyncEnabled(true);
    setPushNotifications(true);
    setDhikrReminders(true);
    setSoundEnabled(true);
    setUnitsState('km');
    applyPerks({ shields: 0, shieldedDates: [], boostUntil: 0, frameOwned: false, votes: {} });
  };

  return (
    <AppContext.Provider value={{
      theme, language, stepTracking, autoSync, healthSync: healthSyncEnabled, pushNotifications, dhikrReminders, soundEnabled,
      units, setUnits,
      steps, points, pointsEarnedToday, xp, level,
      toggleTheme, toggleStepTracking, toggleAutoSync, toggleHealthSync, togglePushNotifications,
      toggleDhikrReminders, toggleSoundEnabled, addSteps, spendPoints,
      perks, redeemPerk, castBrandVote,
      changeLanguage, resetLocalData, hydrated, t, colors: Themes[theme]
    }}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
};
