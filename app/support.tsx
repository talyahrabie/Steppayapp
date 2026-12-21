import React, { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, SafeAreaView, StatusBar,
  TouchableOpacity, TextInput, Alert, Linking, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { useApp } from './context/AppContext';
import { SUPPORT_EMAIL } from '../lib/config';
import { formatDate } from '../lib/format';
import {
  createSupportRequest, refreshSupportRequests, type SupportRequest,
} from '../lib/supportRequests';
import { trackEvent } from '../lib/analytics';

/**
 * Support screen (2026-12-21): send a request in-app and see recent
 * requests with their status. Email stays as a fallback line.
 */
export default function SupportScreen() {
  const router = useRouter();
  const { colors, t, language } = useApp();
  const isAr = language === 'ar';
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [requests, setRequests] = useState<SupportRequest[]>([]);
  const [loading, setLoading] = useState(true);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      refreshSupportRequests()
        .then((list) => { if (!cancelled) setRequests(list); })
        .catch(() => {})
        .finally(() => { if (!cancelled) setLoading(false); });
      return () => { cancelled = true; };
    }, [])
  );

  const handleSend = async () => {
    if (!subject.trim() || !message.trim()) {
      Alert.alert(t('support_requests'), t('support_fill_fields'));
      return;
    }
    setSending(true);
    try {
      await createSupportRequest(subject, message);
      trackEvent('support_request_sent', {});
      setSubject('');
      setMessage('');
      setRequests(await refreshSupportRequests());
      Alert.alert(t('support_requests'), t('support_sent'));
    } finally {
      setSending(false);
    }
  };

  const statusLabel = (r: SupportRequest) =>
    r.status === 'answered' ? t('support_status_answered')
    : r.status === 'closed' ? t('support_status_closed')
    : t('support_status_open');

  const statusColor = (r: SupportRequest) =>
    r.status === 'answered' ? '#4CAF50' : r.status === 'closed' ? '#9E9E9E' : '#FF9800';

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={colors.text === '#FFFFFF' ? 'light-content' : 'dark-content'} />
      <View style={[styles.header, { borderBottomColor: colors.border, flexDirection: isAr ? 'row-reverse' : 'row' }]}>
        <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/settings'))}>
          <Ionicons name={isAr ? 'arrow-forward' : 'arrow-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text, marginHorizontal: 15 }]}>{t('support_requests')}</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={[styles.sectionTitle, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]}>{t('support_new_request')}</Text>
        <TextInput
          style={[styles.input, { backgroundColor: colors.card, color: colors.text, borderColor: colors.border, textAlign: isAr ? 'right' : 'left' }]}
          placeholder={t('support_subject')}
          placeholderTextColor={colors.subText}
          value={subject}
          onChangeText={setSubject}
          maxLength={120}
        />
        <TextInput
          style={[styles.input, styles.messageInput, { backgroundColor: colors.card, color: colors.text, borderColor: colors.border, textAlign: isAr ? 'right' : 'left' }]}
          placeholder={t('support_message')}
          placeholderTextColor={colors.subText}
          value={message}
          onChangeText={setMessage}
          multiline
          maxLength={2000}
        />
        <TouchableOpacity
          style={[styles.sendButton, sending && { opacity: 0.6 }]}
          onPress={handleSend}
          disabled={sending}
        >
          {sending
            ? <ActivityIndicator color="#FFF" />
            : <Text style={styles.sendText}>{t('support_send')}</Text>}
        </TouchableOpacity>

        <Text style={[styles.emailLine, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]}>
          {t('support_via_email')}{' '}
          <Text
            style={{ color: colors.icon, fontWeight: '600' }}
            onPress={() => Linking.openURL('mailto:' + SUPPORT_EMAIL).catch(() => {})}
          >
            {SUPPORT_EMAIL}
          </Text>
        </Text>

        <Text style={[styles.sectionTitle, { color: colors.text, textAlign: isAr ? 'right' : 'left', marginTop: 28 }]}>{t('support_my_requests')}</Text>
        {loading ? (
          <ActivityIndicator color={colors.icon} style={{ marginTop: 16 }} />
        ) : requests.length === 0 ? (
          <Text style={[styles.empty, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]}>{t('support_no_requests')}</Text>
        ) : (
          requests.map((r) => (
            <View key={r.id} style={[styles.requestCard, { backgroundColor: colors.card }]}>
              <View style={[styles.requestTop, { flexDirection: isAr ? 'row-reverse' : 'row' }]}>
                <Text style={[styles.requestSubject, { color: colors.text, textAlign: isAr ? 'right' : 'left' }]} numberOfLines={1}>{r.subject}</Text>
                <View style={[styles.statusChip, { backgroundColor: statusColor(r) }]}>
                  <Text style={styles.statusText}>{statusLabel(r)}</Text>
                </View>
              </View>
              <Text style={[styles.requestMessage, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]} numberOfLines={3}>{r.message}</Text>
              <Text style={[styles.requestDate, { color: colors.subText, textAlign: isAr ? 'right' : 'left' }]}>
                {formatDate(new Date(r.createdAt), language)}
              </Text>
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { alignItems: 'center', paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1 },
  headerTitle: { fontSize: 22, fontWeight: '700' },
  content: { padding: 20 },
  sectionTitle: { fontSize: 17, fontWeight: '700', marginBottom: 12 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, marginBottom: 12 },
  messageInput: { minHeight: 110, textAlignVertical: 'top' },
  sendButton: { backgroundColor: '#4A90E2', borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  sendText: { color: '#FFF', fontSize: 16, fontWeight: '700' },
  emailLine: { fontSize: 13, marginTop: 14 },
  empty: { fontSize: 14 },
  requestCard: { borderRadius: 14, padding: 16, marginBottom: 12 },
  requestTop: { alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  requestSubject: { fontSize: 15, fontWeight: '700', flex: 1 },
  statusChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  statusText: { color: '#FFF', fontSize: 11, fontWeight: '700' },
  requestMessage: { fontSize: 13, marginTop: 6 },
  requestDate: { fontSize: 12, marginTop: 8 },
});
