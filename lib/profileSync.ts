// ─────────────────────────────────────────────────────────────────────────────
// Profile cloud sync (owner decision 2026-11-29: name + avatar sync to
// the cloud NOW, in this batch — not after launch).
//
// Backed by the `profiles` table + `avatars` Storage bucket added in
// supabase/schema.sql (section "profiles + avatars") and shipped as the
// standalone supabase/migration-2026-11-29-profiles.sql.
//
// ⚠️ OWNER STEP REQUIRED: until the owner runs that migration in the
// Supabase dashboard, the table/bucket do not exist and every call here
// fails — by design ALL failures are swallowed (null/false) and the app
// keeps using the local AsyncStorage cache (`user_name` / `user_image`)
// exactly as before. Nothing throws, nothing blocks the UI.
//
// Local cache remains the offline fallback: on sign-in the cloud values
// (when present) overwrite the local keys; on save the local keys are
// written first, then pushed up.
// ─────────────────────────────────────────────────────────────────────────────

import AsyncStorage from '@react-native-async-storage/async-storage';
import { isSupabaseConfigured, supabase } from './supabase';

export const PROFILE_NAME_KEY = 'user_name';
export const PROFILE_IMAGE_KEY = 'user_image';

export interface CloudProfile {
  displayName: string | null;
  avatarUrl: string | null;
}

/** Read the signed-in user's cloud profile. Null on any failure. */
export async function fetchCloudProfile(
  userId: string
): Promise<CloudProfile | null> {
  if (!isSupabaseConfigured || !userId) return null;
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('display_name, avatar_url')
      .eq('id', userId)
      .maybeSingle();
    if (error || !data) return null;
    return {
      displayName: data.display_name ?? null,
      avatarUrl: data.avatar_url ?? null,
    };
  } catch {
    return null;
  }
}

/** Upsert the signed-in user's cloud profile. False on any failure. */
export async function pushCloudProfile(
  userId: string,
  profile: CloudProfile
): Promise<boolean> {
  if (!isSupabaseConfigured || !userId) return false;
  try {
    const { error } = await supabase.from('profiles').upsert(
      {
        id: userId,
        display_name: profile.displayName,
        avatar_url: profile.avatarUrl,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    return !error;
  } catch {
    return false;
  }
}

/**
 * Upload a local avatar image (an image-picker file URI) to the
 * `avatars` bucket under the user's own folder and return its public
 * URL. Null on any failure (bucket missing, offline, …) — callers keep
 * the local URI in that case.
 */
export async function uploadAvatar(
  userId: string,
  localUri: string
): Promise<string | null> {
  if (!isSupabaseConfigured || !userId || !localUri) return null;
  if (/^https?:\/\//.test(localUri)) return localUri; // already remote
  try {
    const response = await fetch(localUri);
    if (!response.ok) return null;
    const blob = await response.blob();
    const path = `${userId}/avatar.jpg`;
    const { error } = await supabase.storage
      .from('avatars')
      .upload(path, blob, { upsert: true, contentType: 'image/jpeg' });
    if (error) return null;
    const { data } = supabase.storage.from('avatars').getPublicUrl(path);
    return data.publicUrl ?? null;
  } catch {
    return null;
  }
}

/**
 * Pull-on-login: if the cloud profile has values, write them into the
 * local cache keys the Profile / Personal Details screens already read.
 * Returns the effective profile (cloud values merged over local ones),
 * or null when signed out / cloud unreachable.
 */
export async function pullProfileToLocal(
  userId: string
): Promise<CloudProfile | null> {
  const cloud = await fetchCloudProfile(userId);
  if (!cloud) return null;
  try {
    const writes: [string, string][] = [];
    if (cloud.displayName) writes.push([PROFILE_NAME_KEY, cloud.displayName]);
    if (cloud.avatarUrl) writes.push([PROFILE_IMAGE_KEY, cloud.avatarUrl]);
    if (writes.length) await AsyncStorage.multiSet(writes);
  } catch {
    /* local cache write failure — cloud values still returned */
  }
  return cloud;
}

/**
 * Push-on-save: upload the avatar first when it is a local file, then
 * upsert name + avatar URL. The local keys must already hold the new
 * values (screens write them first); this only mirrors them upward.
 * Returns true when the cloud copy is up to date.
 */
export async function pushLocalProfile(
  userId: string,
  local: CloudProfile
): Promise<boolean> {
  let avatarUrl = local.avatarUrl;
  if (avatarUrl && !/^https?:\/\//.test(avatarUrl)) {
    avatarUrl = (await uploadAvatar(userId, avatarUrl)) ?? avatarUrl;
    // If the upload succeeded, prefer the remote URL locally too so the
    // same value is shown on every device.
    if (avatarUrl && /^https?:\/\//.test(avatarUrl)) {
      try {
        await AsyncStorage.setItem(PROFILE_IMAGE_KEY, avatarUrl);
      } catch {
        /* non-fatal */
      }
    }
  }
  return pushCloudProfile(userId, {
    displayName: local.displayName,
    avatarUrl,
  });
}
