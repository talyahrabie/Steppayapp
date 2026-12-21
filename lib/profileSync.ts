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
/** Local timestamp of the last local profile edit/push (ISO). */
export const PROFILE_UPDATED_KEY = 'profile_local_updated_at';

export interface CloudProfile {
  displayName: string | null;
  avatarUrl: string | null;
  phone?: string | null;
  age?: number | null;
  updatedAt?: string | null;
}

/** Read the signed-in user's cloud profile. Null on any failure. */
export async function fetchCloudProfile(
  userId: string
): Promise<CloudProfile | null> {
  if (!isSupabaseConfigured || !userId) return null;
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('display_name, avatar_url, phone, age, updated_at')
      .eq('id', userId)
      .maybeSingle();
    if (error || !data) return null;
    return {
      displayName: data.display_name ?? null,
      avatarUrl: data.avatar_url ?? null,
      phone: data.phone ?? null,
      age: data.age ?? null,
      updatedAt: data.updated_at ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * Upsert the signed-in user's cloud profile. False on any failure.
 *
 * Cloud hygiene (2026-12-21 audit):
 *  - A device-local file:// avatar URI is NEVER written to the
 *    cloud — it would poison avatar_url for every other device.
 *    When no remote URL is available the existing cloud value is
 *    preserved (the column is omitted from the upsert payload by
 *    re-sending the current cloud value).
 *  - An empty/unknown display name never erases the cloud name.
 */
export async function pushCloudProfile(
  userId: string,
  profile: CloudProfile
): Promise<boolean> {
  if (!isSupabaseConfigured || !userId) return false;
  try {
    const existing = await fetchCloudProfile(userId);
    const displayName =
      profile.displayName && profile.displayName.trim().length > 0
        ? profile.displayName
        : existing?.displayName ?? null;
    const avatarUrl =
      profile.avatarUrl && /^https?:\/\//.test(profile.avatarUrl)
        ? profile.avatarUrl
        : existing?.avatarUrl ?? null;
    const { error } = await supabase.from('profiles').upsert(
      {
        id: userId,
        display_name: displayName,
        avatar_url: avatarUrl,
        phone: profile.phone ?? existing?.phone ?? null,
        age: profile.age ?? existing?.age ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    if (!error) {
      await AsyncStorage.setItem(
        PROFILE_UPDATED_KEY,
        new Date().toISOString()
      ).catch(() => {});
    }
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
    // A local edit newer than the cloud copy wins: the pull must not
    // revert an edit whose push has not landed yet (2026-12-21 audit).
    const localUpdatedAt = await AsyncStorage.getItem(PROFILE_UPDATED_KEY);
    const localIsNewer =
      localUpdatedAt !== null &&
      cloud.updatedAt != null &&
      localUpdatedAt > cloud.updatedAt;
    if (localIsNewer) {
      const [name, image] = await AsyncStorage.multiGet([
        PROFILE_NAME_KEY,
        PROFILE_IMAGE_KEY,
      ]);
      return {
        displayName: name[1] ?? cloud.displayName,
        avatarUrl: image[1] ?? cloud.avatarUrl,
        updatedAt: localUpdatedAt,
      };
    }
    const writes: [string, string][] = [];
    if (cloud.displayName) writes.push([PROFILE_NAME_KEY, cloud.displayName]);
    if (cloud.avatarUrl) writes.push([PROFILE_IMAGE_KEY, cloud.avatarUrl]);
    if (cloud.phone) writes.push(['user_phone', cloud.phone]);
    if (cloud.age != null) writes.push(['user_age', String(cloud.age)]);
    if (cloud.updatedAt) writes.push([PROFILE_UPDATED_KEY, cloud.updatedAt]);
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
  await AsyncStorage.setItem(
    PROFILE_UPDATED_KEY,
    new Date().toISOString()
  ).catch(() => {});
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
    phone: local.phone,
    age: local.age,
  });
}
