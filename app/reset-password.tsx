import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as Linking from 'expo-linking';
import { supabase } from '../lib/supabase';
import { useApp } from './context/AppContext';

// ─────────────────────────────────────────────────────────────────────────────
// Password reset landing screen (2026-12-21 audit, AU1).
//
// The reset email links to `steppay://reset-password` (or the Expo Go
// equivalent) with recovery tokens in the URL. This screen:
//   1. Parses the incoming URL (cold start via getInitialURL, warm via
//      the url event) — supports both the PKCE `code` parameter and
//      the implicit `access_token`/`refresh_token` fragment.
//   2. Establishes the recovery session with Supabase.
//   3. Lets the user set a new password via supabase.auth.updateUser.
// Without this screen the reset link dead-ended on an unmatched route
// and the password could never be changed.
// ─────────────────────────────────────────────────────────────────────────────

type Phase = 'verifying' | 'ready' | 'invalid' | 'done';

function parseRecoveryParams(url: string): {
  code?: string;
  accessToken?: string;
  refreshToken?: string;
} {
  const params: Record<string, string> = {};
  const collect = (chunk: string) => {
    for (const pair of chunk.split('&')) {
      const [k, v] = pair.split('=');
      if (k && v) params[decodeURIComponent(k)] = decodeURIComponent(v);
    }
  };
  const queryStart = url.indexOf('?');
  const fragmentStart = url.indexOf('#');
  if (queryStart >= 0) {
    collect(url.slice(queryStart + 1, fragmentStart >= 0 ? fragmentStart : undefined));
  }
  if (fragmentStart >= 0) {
    collect(url.slice(fragmentStart + 1));
  }
  return {
    code: params.code,
    accessToken: params.access_token,
    refreshToken: params.refresh_token,
  };
}

export default function ResetPasswordScreen() {
  const { colors, t } = useApp();
  const [phase, setPhase] = useState<Phase>('verifying');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const establishSession = async (url: string | null) => {
      if (!url) return false;
      const { code, accessToken, refreshToken } = parseRecoveryParams(url);
      try {
        if (code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          return !error;
        }
        if (accessToken && refreshToken) {
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          return !error;
        }
      } catch (e) {
        console.log('Recovery session setup failed:', e);
      }
      return false;
    };

    (async () => {
      // A recovery session may already exist (warm start, or the
      // PASSWORD_RECOVERY event fired before this screen mounted).
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      if (data.session) {
        setPhase('ready');
        return;
      }
      const initialUrl = await Linking.getInitialURL();
      if (cancelled) return;
      const ok = await establishSession(initialUrl);
      if (!cancelled) setPhase(ok ? 'ready' : 'invalid');
    })();

    const sub = Linking.addEventListener('url', async ({ url }) => {
      const ok = await establishSession(url);
      if (!cancelled && ok) setPhase('ready');
    });
    const { data: authListener } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY' && !cancelled) setPhase('ready');
    });
    return () => {
      cancelled = true;
      sub.remove();
      authListener.subscription.unsubscribe();
    };
  }, []);

  const handleSave = async () => {
    if (password.length < 6) {
      Alert.alert(t('reset_title'), t('auth_err_weak'));
      return;
    }
    if (password !== confirm) {
      Alert.alert(t('reset_title'), t('reset_mismatch'));
      return;
    }
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (error) {
      Alert.alert(t('reset_title'), t('auth_err_generic'));
      console.log('Password update failed:', error.message);
      return;
    }
    setPhase('done');
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={colors.text === '#FFFFFF' ? 'light-content' : 'dark-content'} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.keyboardView}
      >
        <View style={styles.content}>
          <Ionicons name="key-outline" size={56} color={colors.icon} />
          <Text style={[styles.title, { color: colors.text }]}>{t('reset_title')}</Text>

          {phase === 'verifying' && (
            <>
              <ActivityIndicator size="large" color={colors.icon} style={styles.spinner} />
              <Text style={[styles.body, { color: colors.subText }]}>{t('reset_verifying')}</Text>
            </>
          )}

          {phase === 'invalid' && (
            <>
              <Text style={[styles.body, { color: colors.subText }]}>{t('reset_invalid')}</Text>
              <TouchableOpacity
                style={styles.button}
                onPress={() => router.replace('/login')}
              >
                <LinearGradient colors={['#4CAF50', '#388E3C']} style={styles.buttonGradient}>
                  <Text style={styles.buttonText}>{t('login_signin')}</Text>
                </LinearGradient>
              </TouchableOpacity>
            </>
          )}

          {phase === 'ready' && (
            <>
              <Text style={[styles.body, { color: colors.subText }]}>{t('reset_body')}</Text>
              <View style={[styles.inputContainer, { backgroundColor: colors.card }]}>
                <Ionicons name="lock-closed-outline" size={20} color={colors.subText} />
                <TextInput
                  style={[styles.input, { color: colors.text }]}
                  placeholder={t('reset_new_password')}
                  placeholderTextColor={colors.subText}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoCapitalize="none"
                />
              </View>
              <View style={[styles.inputContainer, { backgroundColor: colors.card }]}>
                <Ionicons name="lock-closed-outline" size={20} color={colors.subText} />
                <TextInput
                  style={[styles.input, { color: colors.text }]}
                  placeholder={t('reset_confirm_password')}
                  placeholderTextColor={colors.subText}
                  value={confirm}
                  onChangeText={setConfirm}
                  secureTextEntry
                  autoCapitalize="none"
                />
              </View>
              <TouchableOpacity style={styles.button} onPress={handleSave} disabled={saving}>
                <LinearGradient colors={['#4CAF50', '#388E3C']} style={styles.buttonGradient}>
                  {saving ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.buttonText}>{t('reset_save')}</Text>
                  )}
                </LinearGradient>
              </TouchableOpacity>
            </>
          )}

          {phase === 'done' && (
            <>
              <Ionicons name="checkmark-circle" size={56} color="#4CAF50" />
              <Text style={[styles.body, { color: colors.subText }]}>{t('reset_done')}</Text>
              <TouchableOpacity
                style={styles.button}
                onPress={() => router.replace('/(tabs)/home')}
              >
                <LinearGradient colors={['#4CAF50', '#388E3C']} style={styles.buttonGradient}>
                  <Text style={styles.buttonText}>{t('reset_continue')}</Text>
                </LinearGradient>
              </TouchableOpacity>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  keyboardView: { flex: 1 },
  content: {
    flex: 1,
    paddingHorizontal: 30,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: { fontSize: 26, fontWeight: '700', marginTop: 16, marginBottom: 12, textAlign: 'center' },
  body: { fontSize: 15, lineHeight: 22, textAlign: 'center', marginBottom: 24 },
  spinner: { marginVertical: 20 },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
    gap: 10,
  },
  input: { flex: 1, fontSize: 16 },
  button: { width: '100%', borderRadius: 16, overflow: 'hidden', marginTop: 8 },
  buttonGradient: { paddingVertical: 16, alignItems: 'center' },
  buttonText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
});
