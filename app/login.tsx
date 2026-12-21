import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  Image,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
// استيراد مكتبة supabase (العميل الموحّد للمشروع السحابي)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { useApp } from './context/AppContext';
import {
  signInWithSocialProvider,
  isSocialAuthEnabled,
  sendPasswordResetEmail,
} from '../lib/auth';

/**
 * Map Supabase auth errors to localized, user-meaningful messages
 * (2026-12-21 audit: raw English server messages leaked into the
 * Arabic UI).
 */
function authErrorKey(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'auth_err_invalid';
  if (m.includes('email not confirmed')) return 'auth_err_unconfirmed';
  if (m.includes('already registered') || m.includes('already exists') || m.includes('user already')) return 'auth_err_exists';
  if (m.includes('password should be') || m.includes('weak')) return 'auth_err_weak';
  if (m.includes('rate limit') || m.includes('too many')) return 'auth_err_rate';
  if (m.includes('network') || m.includes('fetch') || m.includes('timeout')) return 'auth_err_network';
  return 'auth_err_generic';
}

export default function LoginScreen() {
  const { colors, t, language, changeLanguage } = useApp();
  const isAr = language === 'ar';
  const googleEnabled = isSocialAuthEnabled('google');
  const appleEnabled = isSocialAuthEnabled('apple');
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [illustrationFailed, setIllustrationFailed] = useState(false);

  // تسجيل الدخول بواسطة جوجل — عبر Supabase OAuth.
  // يعمل فقط بعد تفعيل موفّر Google في لوحة Supabase وضبط
  // EXPO_PUBLIC_GOOGLE_AUTH_ENABLED=true في ملف .env — قبل ذلك يخبر
  // المستخدم بصراحة أن الدخول بجوجل غير مُعدّ بعد، بدلاً من "قريباً".
  const handleGoogleLogin = async () => {
    if (!isSocialAuthEnabled('google')) {
      Alert.alert(t('login_unavailable'));
      return;
    }
    setLoading(true);
    const result = await signInWithSocialProvider('google');
    setLoading(false);
    if (result.status === 'error') {
      Alert.alert(t('login_error_title'), t(authErrorKey(result.message)));
    }
    // عند النجاح، مستمع الجلسة في app/_layout.tsx ينقل المستخدم للتطبيق.
  };

  // تسجيل الدخول بواسطة أبل — iOS فقط، وعبر Supabase OAuth أيضاً.
  // ملحوظة للنشر: متجر آبل يتطلب تقديم Sign in with Apple عند وجود أي
  // دخول اجتماعي آخر؛ فعّل موفّر Apple في بوابة Apple Developer وSupabase
  // ثم اضبط EXPO_PUBLIC_APPLE_AUTH_ENABLED=true قبل الإطلاق.
  const handleAppleLogin = async () => {
    if (Platform.OS !== 'ios') {
      Alert.alert(t('login_error_title'), t('login_apple_ios_only'));
      return;
    }
    if (!isSocialAuthEnabled('apple')) {
      Alert.alert(t('login_unavailable'));
      return;
    }
    setLoading(true);
    const result = await signInWithSocialProvider('apple');
    setLoading(false);
    if (result.status === 'error') {
      Alert.alert(t('login_error_title'), t(authErrorKey(result.message)));
    }
  };

  // استعادة كلمة المرور — يرسل رابط إعادة تعيين إلى البريد المدخل
  const handleForgotPassword = async () => {
    if (!email) {
      Alert.alert(t('login_forgot'), t('login_forgot_enter_email'));
      return;
    }
    setLoading(true);
    const { error } = await sendPasswordResetEmail(email.trim());
    setLoading(false);
    if (error) {
      Alert.alert(t('login_error_title'), t(authErrorKey(error)));
    } else {
      Alert.alert(t('login_check_email_title'), t('login_reset_sent'));
    }
  };

  // --- هذا هو الجزء المهم الذي تم تعديله ---
  const handleEmailAuth = async () => {
    if (isSignUp && !consent) {
      Alert.alert(t('login_consent_required'));
      return;
    }
    if (!email || !password) {
      Alert.alert(t('login_error_title'), t('login_missing_fields'));
      return;
    }

    setLoading(true);

    try {
      if (isSignUp) {
        // 1. حالة إنشاء حساب جديد — الاسم والموافقة يُحفظان مع الحساب
        // (2026-12-21 audit: the name was collected and discarded,
        // and consent left no evidence trail).
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password: password,
          options: {
            data: {
              full_name: name.trim(),
              consent_at: new Date().toISOString(),
              consent_version: '2026-12-21',
            },
          },
        });

        if (error) {
          Alert.alert(t('login_error_title'), t(authErrorKey(error.message)));
        } else {
          if (name.trim()) {
            await AsyncStorage.setItem('user_name', name.trim()).catch(() => {});
          }
          if (data.session) {
            // Email confirmation is off: a session exists and the
            // auth gate routes home — no "check your email" detour.
            router.replace('/(tabs)/home');
          } else {
            Alert.alert(t('login_check_email_title'), t('login_signup_verify'));
            setIsSignUp(false); // العودة لشاشة الدخول
          }
        }

      } else {
        // 2. حالة تسجيل الدخول
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password: password,
        });

        if (error) {
          Alert.alert(t('login_error_title'), t(authErrorKey(error.message)));
        } else {
          // نجاح الدخول - الانتقال للشاشة الرئيسية
          router.replace('/(tabs)/home');
        }
      }
    } catch (err) {
      Alert.alert(t('login_error_title'), t('auth_err_generic'));
      console.log(err);
    } finally {
      setLoading(false);
    }
  };

  if (showEmailForm) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <StatusBar barStyle={colors.text === '#FFFFFF' ? 'light-content' : 'dark-content'} />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.keyboardView}
        >
          <View style={styles.emailFormContainer}>
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => setShowEmailForm(false)}
            >
              <Ionicons name={isAr ? "arrow-forward" : "arrow-back"} size={24} color={colors.text} />
            </TouchableOpacity>

            <Text style={[styles.formTitle, { color: colors.text }]}>
              {isSignUp ? t('login_create_account') : t('login_welcome')}
            </Text>
            <Text style={[styles.formSubtitle, { color: colors.subText }]}>
              {isSignUp ? t('login_subtitle_signup') : t('login_subtitle_signin')}
            </Text>

            {isSignUp && (
              <View style={[styles.inputContainer, { backgroundColor: colors.card }]}>
                <Ionicons name="person-outline" size={20} color={colors.subText} style={styles.inputIcon} />
                <TextInput
                  style={[styles.input, { color: colors.text }]}
                  placeholder={t('login_name')}
                  placeholderTextColor={colors.subText}
                  value={name}
                  onChangeText={setName}
                  autoCapitalize="words"
                />
              </View>
            )}

            <View style={[styles.inputContainer, { backgroundColor: colors.card }]}>
              <Ionicons name="mail-outline" size={20} color={colors.subText} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.text }]}
                placeholder={t('login_email')}
                placeholderTextColor={colors.subText}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
              />
            </View>

            <View style={[styles.inputContainer, { backgroundColor: colors.card }]}>
              <Ionicons name="lock-closed-outline" size={20} color={colors.subText} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.text }]}
                placeholder={t('login_password')}
                placeholderTextColor={colors.subText}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
              />
            </View>

            {!isSignUp && (
              <TouchableOpacity style={styles.forgotPassword} onPress={handleForgotPassword}>
                <Text style={styles.forgotPasswordText}>{t('login_forgot')}</Text>
              </TouchableOpacity>
            )}

            {isSignUp && (
              <View style={styles.consentBlock}>
                <TouchableOpacity
                  style={[styles.consentRow, { flexDirection: isAr ? 'row-reverse' : 'row' }]}
                  onPress={() => setConsent(!consent)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: consent }}
                >
                  <View style={[styles.checkbox, { borderColor: colors.border, backgroundColor: colors.card }]}>
                    {consent && <Ionicons name="checkmark" size={16} color={colors.icon} />}
                  </View>
                  <Text style={[styles.consentText, { color: colors.text }]}>{t('login_consent')}</Text>
                </TouchableOpacity>
                <View style={[styles.consentLinks, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
                  <TouchableOpacity onPress={() => router.push('/terms_of_service')}>
                    <Text style={styles.consentLink}>{t('terms')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => router.push('/privacy')}>
                    <Text style={styles.consentLink}>{t('privacy')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <TouchableOpacity
              style={styles.submitButton}
              onPress={handleEmailAuth} // تم تغيير الدالة هنا
              disabled={loading}
            >
              <LinearGradient
                colors={['#4CAF50', '#388E3C']}
                style={styles.submitGradient}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitText}>
                    {isSignUp ? t('login_signup') : t('login_signin')}
                  </Text>
                )}
              </LinearGradient>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.switchMode}
              onPress={() => setIsSignUp(!isSignUp)}
            >
              <Text style={[styles.switchModeText, { color: colors.subText }]}>
                {isSignUp ? t('login_have_account') + ' ' : t('login_no_account') + ' '}
                <Text style={styles.switchModeLink}>
                  {isSignUp ? t('login_signin') : t('login_signup')}
                </Text>
              </Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={colors.text === '#FFFFFF' ? 'light-content' : 'dark-content'} />

      <View style={styles.content}>
        <TouchableOpacity
          style={styles.langSwitch}
          onPress={() => changeLanguage(isAr ? 'en' : 'ar')}
          accessibilityLabel={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
        >
          <Ionicons name="language" size={18} color={colors.icon} />
          <Text style={[styles.langSwitchText, { color: colors.icon }]}>
            {isAr ? 'English' : 'العربية'}
          </Text>
        </TouchableOpacity>
        {/* Illustration */}
        <View style={styles.illustrationContainer}>
          {illustrationFailed ? (
            <LinearGradient colors={['#4A90E2', '#9B59B6']} style={styles.illustrationFallback}>
              <Ionicons name="footsteps" size={84} color="#FFFFFF" />
            </LinearGradient>
          ) : (
            <Image
              source={{ uri: 'https://d64gsuwffb70l.cloudfront.net/6976dfec0c0ce3dfa04b9565_1769398410824_62ea1151.png' }}
              style={styles.illustration}
              resizeMode="contain"
              onError={() => setIllustrationFailed(true)}
            />
          )}
        </View>

        {/* Logo */}
        <Text style={styles.logo}>
          <Text style={styles.logoSte}>Ste</Text>
          <Text style={styles.logoPP}>PP</Text>
          <Text style={styles.logoay}>ay</Text>
        </Text>
        <Text style={[styles.tagline, { color: colors.subText }]}>{t('login_tagline')}</Text>

        {/* Login Buttons */}
        <View style={styles.buttonsContainer}>
          {/* Google — hidden unless EXPO_PUBLIC_GOOGLE_AUTH_ENABLED is on (via isSocialAuthEnabled) */}
          {googleEnabled && (
          <TouchableOpacity
            style={styles.socialButton}
            onPress={handleGoogleLogin}
            disabled={loading}
          >
            <LinearGradient
              colors={['#4A90E2', '#357ABD']}
              style={styles.socialGradient}
            >
              <View style={styles.socialIconContainer}>
                <View style={styles.googleIcon}>
                  <Text style={styles.googleG}>G</Text>
                </View>
              </View>
              <Text style={styles.socialButtonText}>{t('login_google')}</Text>
            </LinearGradient>
          </TouchableOpacity>
          )}

          {/* Apple — hidden unless EXPO_PUBLIC_APPLE_AUTH_ENABLED is on */}
          {appleEnabled && (
          <TouchableOpacity
            style={styles.socialButton}
            onPress={handleAppleLogin}
            disabled={loading}
          >
            <View style={styles.appleButton}>
              <View style={styles.socialIconContainer}>
                <Ionicons name="logo-apple" size={22} color="#FFFFFF" />
              </View>
              <Text style={styles.appleButtonText}>{t('login_apple')}</Text>
            </View>
          </TouchableOpacity>
          )}

          {(googleEnabled || appleEnabled) && (
            <Text style={[styles.orText, { color: colors.subText }]}>{t('login_or')}</Text>
          )}

          {/* Email */}
          <TouchableOpacity
            style={styles.socialButton}
            onPress={() => setShowEmailForm(true)}
            disabled={loading}
          >
            <LinearGradient
              colors={['#4CAF50', '#388E3C']}
              style={styles.socialGradient}
            >
              <View style={styles.socialIconContainer}>
                <Ionicons name="mail" size={20} color="#FFFFFF" />
              </View>
              <Text style={styles.socialButtonText}>{t('login_continue_email')}</Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>

        {/* Sign Up Link */}
        <TouchableOpacity
          style={styles.signUpLink}
          onPress={() => {
            setIsSignUp(true);
            setShowEmailForm(true);
          }}
        >
          <Text style={[styles.signUpText, { color: colors.subText }]}>
            {t('login_no_account')} <Text style={[styles.signUpBold, { color: colors.text }]}>{t('login_signup')}</Text>
          </Text>
        </TouchableOpacity>

        {loading && (
          <View style={[styles.loadingOverlay, { backgroundColor: colors.background }]}>
            <ActivityIndicator size="large" color="#4A90E2" />
            <Text style={styles.loadingText}>{t('login_signing_in')}</Text>
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F0F4F8',
  },
  keyboardView: {
    flex: 1,
  },
  content: {
    flex: 1,
    paddingHorizontal: 30,
    justifyContent: 'center',
  },
  langSwitch: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  langSwitchText: { fontSize: 15, fontWeight: '600' },
  illustrationFallback: {
    width: 220,
    height: 220,
    borderRadius: 110,
    alignItems: 'center',
    justifyContent: 'center',
  },
  illustrationContainer: {
    alignItems: 'center',
    marginBottom: 20,
  },
  illustration: {
    width: 220,
    height: 180,
  },
  logo: {
    fontSize: 42,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 8,
  },
  logoSte: {
    color: '#4A90E2',
  },
  logoPP: {
    color: '#9B59B6',
  },
  logoay: {
    color: '#4CAF50',
  },
  tagline: {
    fontSize: 16,
    color: '#666666',
    textAlign: 'center',
    marginBottom: 40,
  },
  buttonsContainer: {
    gap: 12,
  },
  socialButton: {
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
  socialGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 20,
  },
  socialIconContainer: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  googleIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleG: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4285F4',
  },
  socialButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  appleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 20,
    backgroundColor: '#000000',
  },
  appleButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  signUpLink: {
    marginTop: 30,
    alignItems: 'center',
  },
  signUpText: {
    fontSize: 14,
    color: '#666666',
  },
  signUpBold: {
    fontWeight: '700',
    color: '#1A1A1A',
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    marginTop: 12,
    fontSize: 16,
    color: '#4A90E2',
    fontWeight: '500',
  },
  emailFormContainer: {
    flex: 1,
    paddingHorizontal: 30,
    justifyContent: 'center',
  },
  backButton: {
    position: 'absolute',
    top: 20,
    left: 20,
    padding: 8,
  },
  formTitle: {
    fontSize: 28,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 8,
  },
  formSubtitle: {
    fontSize: 16,
    color: '#666666',
    marginBottom: 30,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  inputIcon: {
    marginRight: 12,
  },
  input: {
    flex: 1,
    paddingVertical: 16,
    fontSize: 16,
    color: '#1A1A1A',
  },
  forgotPassword: {
    alignSelf: 'flex-end',
    marginBottom: 24,
  },
  forgotPasswordText: {
    fontSize: 14,
    color: '#4A90E2',
    fontWeight: '500',
  },
  submitButton: {
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: '#4CAF50',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 6,
  },
  submitGradient: {
    paddingVertical: 18,
    alignItems: 'center',
  },
  submitText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  switchMode: {
    marginTop: 24,
    alignItems: 'center',
  },
  switchModeText: {
    fontSize: 14,
    color: '#666666',
  },
  orText: { textAlign: 'center', fontSize: 13, fontWeight: '600', marginVertical: 2 },
  consentBlock: { marginBottom: 20 },
  consentRow: { alignItems: 'center', gap: 10 },
  checkbox: { width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  consentText: { flex: 1, fontSize: 13 },
  consentLinks: { gap: 16, marginTop: 8, paddingHorizontal: 34 },
  consentLink: { fontSize: 13, fontWeight: '700', color: '#4A90E2', textDecorationLine: 'underline' },
  switchModeLink: {
    fontWeight: '700',
    color: '#4A90E2',
  },
});