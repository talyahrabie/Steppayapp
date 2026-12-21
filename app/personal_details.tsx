import React, { useState, useEffect } from 'react';
import {
  StyleSheet, View, Text, TextInput, TouchableOpacity, ScrollView, Alert, SafeAreaView, KeyboardAvoidingView, Platform, StatusBar } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { pushLocalProfile } from '../lib/profileSync';
import { useApp } from './context/AppContext';

export default function PersonalDetailsScreen() {
  const router = useRouter();
  const { colors, t, language } = useApp();
  const isAr = language === 'ar';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [age, setAge] = useState('');

  useEffect(() => {
    const loadUserData = async () => {
      try {
        const savedName = await AsyncStorage.getItem('user_name');
        const savedEmail = await AsyncStorage.getItem('user_email');
        const savedPhone = await AsyncStorage.getItem('user_phone');
        const savedAge = await AsyncStorage.getItem('user_age');

        if (savedName) setName(savedName);
        if (savedPhone) setPhone(savedPhone);
        if (savedAge) setAge(savedAge);

        if (savedEmail) {
          setEmail(savedEmail);
        } else {
          const { data } = await supabase.auth.getSession();
          const user = data.session?.user;
          if (user?.email) {
            setEmail(user.email);
            await AsyncStorage.setItem('user_email', user.email).catch(() => {});
          }
          const metaName = (user?.user_metadata?.full_name || user?.user_metadata?.name) as string | undefined;
          if (!savedName && metaName) setName(metaName);
        }
      } catch (e) {
        console.error('فشل في تحميل البيانات', e);
      }
    };
    loadUserData();
  }, []);

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert(t('pd_err_name'));
      return;
    }
    // Age is optional (2026-12-21 audit: a name-only edit used to be
    // blocked); when provided it must be a whole number in range.
    if (age.trim()) {
      const ageNum = Number(age);
      if (!Number.isInteger(ageNum) || ageNum < 5 || ageNum > 120) {
        Alert.alert(t('pd_err_age'));
        return;
      }
    }
    if (phone.trim()) {
      const digits = phone.replace(/\D/g, '');
      if (!/^\+?[\d\s-]+$/.test(phone.trim()) || digits.length < 7 || digits.length > 15) {
        Alert.alert(t('pd_err_phone'));
        return;
      }
    }
    try {
      // Email is read-only (login email) — never overwrite user_email with an edited value.
      await AsyncStorage.setItem('user_name', name);
      await AsyncStorage.setItem('user_phone', phone);
      await AsyncStorage.setItem('user_age', age);

      // Fire-and-forget cloud push (fail-soft inside pushLocalProfile).
      (async () => {
        try {
          const { data } = await supabase.auth.getSession();
          const userId = data.session?.user?.id;
          if (userId) {
            const avatarUrl = await AsyncStorage.getItem('user_image');
            await pushLocalProfile(userId, {
              displayName: name,
              avatarUrl,
              phone: phone.trim() || null,
              age: age.trim() ? Number(age) : null,
            });
          }
        } catch { /* fail-soft */ }
      })();

      Alert.alert(t('pd_saved'), undefined, [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (e) {
      Alert.alert('Error', 'Could not save. Please try again.');
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
    <StatusBar barStyle={colors.text === '#FFFFFF' ? 'light-content' : 'dark-content'} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={[styles.header, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
            <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
              <Ionicons name={isAr ? 'arrow-forward' : 'arrow-back'} size={24} color={colors.text} />
            </TouchableOpacity>
            <Text style={[styles.headerTitle, { color: colors.text }]}>{t('pd_title')}</Text>
          </View>

          <View style={[styles.formContainer, { backgroundColor: colors.card }]}>
            <InputField label={t('pd_name')} icon="person-outline" value={name} onChangeText={setName} colors={colors} isAr={isAr} />
            <View style={styles.inputGroup}>
              <Text style={[styles.label, { color: colors.text }]}>{t('pd_email')}</Text>
              <View style={[styles.inputContainer, { backgroundColor: colors.background, borderColor: colors.border, opacity: 0.7 }]}>
                <Ionicons name="mail-outline" size={20} color={colors.subText} style={styles.icon} />
                <TextInput
                  style={[styles.input, { color: colors.subText }]}
                  value={email}
                  editable={false}
                  keyboardType="email-address"
                  placeholderTextColor={colors.subText}
                />
              </View>
              <Text style={[styles.hint, { color: colors.subText }]}>{t('pd_login_email_hint')}</Text>
            </View>
            <InputField label={t('pd_phone')} icon="call-outline" value={phone} onChangeText={setPhone} keyboardType="phone-pad" colors={colors} isAr={isAr} />
            <InputField label={t('pd_age')} icon="calendar-outline" value={age} onChangeText={setAge} keyboardType="numeric" colors={colors} isAr={isAr} />
          </View>

          <TouchableOpacity style={styles.saveButton} onPress={handleSave}>
            <Text style={styles.saveButtonText}>{t('save_changes')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const InputField = ({ label, icon, value, onChangeText, keyboardType, colors, isAr }: any) => (
  <View style={styles.inputGroup}>
    <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
    <View style={[styles.inputContainer, { backgroundColor: colors.background, borderColor: colors.border }]}>
      <Ionicons name={icon} size={20} color={colors.subText} style={styles.icon} />
      <TextInput
        style={[styles.input, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        placeholderTextColor={colors.subText}
      />
    </View>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { padding: 20 },
  header: { alignItems: 'center', marginBottom: 30, marginTop: 10 },
  backButton: { marginRight: 15, padding: 5 },
  headerTitle: { fontSize: 22, fontWeight: 'bold' },
  formContainer: { borderRadius: 20, padding: 20, marginBottom: 25 },
  inputGroup: { marginBottom: 20 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8, marginLeft: 5 },
  hint: { fontSize: 12, marginTop: 6, marginLeft: 5 },
  inputContainer: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, paddingHorizontal: 15, height: 50, borderWidth: 1 },
  icon: { marginRight: 10 },
  input: { flex: 1, fontSize: 16 },
  saveButton: { backgroundColor: '#4A90E2', paddingVertical: 16, borderRadius: 15, alignItems: 'center' },
  saveButtonText: { color: 'white', fontSize: 18, fontWeight: 'bold' },
});
