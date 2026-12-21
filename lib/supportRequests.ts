import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

/**
 * In-app support requests (2026-12-21, Ahmed's request): users send
 * a request from inside the app and see their recent requests with
 * status — instead of email-only support with no history.
 *
 * Local-first: every request is stored on-device immediately, then
 * synced to the `support_requests` table when signed in. Statuses
 * from the server (open/answered/closed) refresh the local copies
 * on load. The owner answers by email and flips the status in
 * Supabase; the app only reads status, never writes it.
 */

export const SUPPORT_REQUESTS_KEY = 'support_requests_v1';

export type SupportRequestStatus = 'open' | 'answered' | 'closed';

export interface SupportRequest {
  id: string;
  subject: string;
  message: string;
  status: SupportRequestStatus;
  /** ISO timestamp. */
  createdAt: string;
  /** True once the row exists server-side. */
  synced: boolean;
}

function makeId(): string {
  return `sr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function getSupportRequests(): Promise<SupportRequest[]> {
  try {
    const raw = await AsyncStorage.getItem(SUPPORT_REQUESTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (r): r is SupportRequest =>
          !!r && typeof r === 'object' &&
          typeof (r as SupportRequest).id === 'string' &&
          typeof (r as SupportRequest).subject === 'string'
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

async function saveAll(requests: SupportRequest[]): Promise<void> {
  await AsyncStorage.setItem(SUPPORT_REQUESTS_KEY, JSON.stringify(requests)).catch(() => {});
}

/** Create a request locally, then sync best-effort. Returns it. */
export async function createSupportRequest(
  subject: string,
  message: string
): Promise<SupportRequest> {
  const request: SupportRequest = {
    id: makeId(),
    subject: subject.trim(),
    message: message.trim(),
    status: 'open',
    createdAt: new Date().toISOString(),
    synced: false,
  };
  const all = [request, ...(await getSupportRequests())];
  await saveAll(all);
  void syncRequest(request);
  return request;
}

async function syncRequest(request: SupportRequest): Promise<void> {
  try {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return;
    const { error } = await supabase.from('support_requests').insert({
      id: request.id,
      user_id: userId,
      subject: request.subject,
      message: request.message,
      status: 'open',
      created_at: request.createdAt,
    });
    if (error) {
      console.log('Support request sync failed:', error.message);
      return;
    }
    const all = await getSupportRequests();
    await saveAll(all.map((r) => (r.id === request.id ? { ...r, synced: true } : r)));
  } catch (e) {
    console.log('Support request sync failed:', e);
  }
}

/**
 * Refresh statuses from the server and push any unsynced local
 * requests. Returns the merged, newest-first list.
 */
export async function refreshSupportRequests(): Promise<SupportRequest[]> {
  const local = await getSupportRequests();
  try {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return local;
    for (const r of local.filter((x) => !x.synced)) {
      await syncRequest(r);
    }
    const { data: rows, error } = await supabase
      .from('support_requests')
      .select('id, subject, message, status, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error || !rows) return getSupportRequests();
    const byId = new Map(local.map((r) => [r.id, r]));
    for (const row of rows as Array<Record<string, unknown>>) {
      const id = String(row.id);
      const status = (['open', 'answered', 'closed'].includes(String(row.status))
        ? String(row.status)
        : 'open') as SupportRequestStatus;
      const existing = byId.get(id);
      byId.set(id, {
        id,
        subject: String(row.subject ?? existing?.subject ?? ''),
        message: String(row.message ?? existing?.message ?? ''),
        status,
        createdAt: String(row.created_at ?? existing?.createdAt ?? new Date().toISOString()),
        synced: true,
      });
    }
    const merged = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    await saveAll(merged);
    return merged;
  } catch (e) {
    console.log('Support requests refresh failed:', e);
    return local;
  }
}
