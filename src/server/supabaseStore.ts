import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

function resolveWritableDataDir(): string {
  const preferred = path.resolve(process.cwd(), 'data');
  try {
    if (!fs.existsSync(preferred)) {
      fs.mkdirSync(preferred, { recursive: true });
    }
    fs.accessSync(preferred, fs.constants.W_OK);
    return preferred;
  } catch {
    const fallback = path.join(os.tmpdir(), 'vidoclip-data');
    if (!fs.existsSync(fallback)) {
      fs.mkdirSync(fallback, { recursive: true });
    }
    return fallback;
  }
}

export interface RegisteredUserRecord {
  id: string;
  fullName: string;
  email: string;
  plan: 'free' | 'pro';
  toolsUsedCount: number;
  createdAt: string;
  lastActiveAt: string;
}

interface StoredUserRecord extends RegisteredUserRecord {
  passwordHash?: string;
}

export interface ToolUsageEvent {
  id: string;
  toolId: string;
  toolName: string;
  action: 'opened' | 'completed';
  userEmail: string;
  userName: string;
  details?: string;
  createdAt: string;
}

export interface ToolUsageSummary {
  toolId: string;
  toolName: string;
  category: string;
  totalUses: number;
  openedCount: number;
  completedCount: number;
  uniqueUsersCount: number;
  percentageShare: number;
  lastUsedAt: string | null;
}

export interface PlatformAdSettings {
  nativeMode: 'TEST' | 'LIVE';
  nativeEnabled: boolean;
  bannerMode: 'TEST' | 'LIVE';
  bannerEnabled: boolean;
  overridden: boolean;
  updatedAt?: string | null;
}

interface PersistedAdminData {
  users: StoredUserRecord[];
  usageEvents: ToolUsageEvent[];
  toolCounters: Record<
    string,
    {
      openedCount: number;
      completedCount: number;
      uniqueEmails: string[];
      lastUsedAt: string | null;
    }
  >;
  schemaConnectedAt?: string | null;
  isDatabaseConnected?: boolean;
  adminUsername?: string;
  adminPasscode?: string;
  adminPasscodeHash?: string;
  isCustomAdminPasscode?: boolean;
  limits?: {
    freeMaxVideoUploadMB: number;
    premiumMaxVideoUploadMB: number;
  };
  adSettings?: PlatformAdSettings;
}

export const PLATFORM_TOOLS_CATALOG: Array<{
  toolId: string;
  toolName: string;
  category: string;
}> = [
  { toolId: 'video-downloader', toolName: 'Social Media Video Downloader', category: 'Downloader' },
  { toolId: 'ai-video-creator', toolName: 'AI Video Creator & Image Animator', category: 'AI Studio' },
  { toolId: 'ai-image-studio', toolName: 'AI Image Studio', category: 'AI Studio' },
  { toolId: 'ai-image-editor', toolName: 'AI Image Editor', category: 'AI Studio' },
  { toolId: 'bg-remover', toolName: 'AI Image Background Remover', category: 'AI Studio' },
  { toolId: 'ai-writer-audio', toolName: 'AI Writer, Chat & Voice Studio', category: 'AI Studio' },
  { toolId: 'social-resizer', toolName: 'Social Media Resizer', category: 'Social Format' },
  { toolId: 'image-compressor', toolName: 'Batch Image Compressor', category: 'Compression' },
  { toolId: 'video-compressor', toolName: 'Video Compressor', category: 'Compression' },
  { toolId: 'image-editor', toolName: 'Photo Editor', category: 'Image Editing' },
  { toolId: 'converter', toolName: 'Media Converter', category: 'Conversion' },
];

const DATA_DIR = resolveWritableDataDir();
const STORE_FILE = path.join(DATA_DIR, 'admin_store.json');

function cleanEnvSecretValue(raw?: string): string {
  let val = (raw || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  while (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function readEnvInsensitive(candidates: string[]): string {
  for (const name of candidates) {
    const direct = cleanEnvSecretValue(process.env[name]);
    if (direct) return direct;
  }
  const upperCandidates = new Set(candidates.map((c) => c.toUpperCase()));
  for (const [k, v] of Object.entries(process.env)) {
    if (upperCandidates.has(k.toUpperCase())) {
      const val = cleanEnvSecretValue(v);
      if (val) return val;
    }
  }
  return '';
}

function isPlaceholderSecret(val: string): boolean {
  return (
    !val ||
    val === 'https://your-project.supabase.co' ||
    val === 'your-supabase-anon-key' ||
    val === 'your-supabase-service-role-key'
  );
}

function normalizeSupabaseUrl(raw: string): { url: string; strippedPath: boolean } {
  if (!raw || isPlaceholderSecret(raw)) return { url: '', strippedPath: false };
  let candidate = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (!candidate) return { url: '', strippedPath: false };
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { url: '', strippedPath: false };
    }
    const strippedPath = parsed.pathname !== '/' && parsed.pathname !== '';
    return { url: parsed.origin, strippedPath };
  } catch {
    return { url: candidate.replace(/\/+$/, ''), strippedPath: false };
  }
}

let loggedUrlNormalization = false;

export function resolveSupabaseDetails(): {
  url: string;
  key: string;
  hasUrl: boolean;
  hasServiceRoleKey: boolean;
  hasAnonKey: boolean;
  usingServiceRole: boolean;
  projectHost: string | null;
} {
  const rawUrl = readEnvInsensitive([
    'SUPABASE_URL',
    'VITE_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
  ]);
  const rawService = readEnvInsensitive([
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_SERVICE_KEY',
  ]);
  const rawAnon = readEnvInsensitive([
    'SUPABASE_ANON_KEY',
    'VITE_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_KEY',
  ]);

  const normalizedUrl = normalizeSupabaseUrl(rawUrl);
  if (normalizedUrl.strippedPath && !loggedUrlNormalization) {
    loggedUrlNormalization = true;
    console.log('[Supabase] Normalized SUPABASE_URL to project origin (removed extra URL path).');
  }
  const url = normalizedUrl.url;
  const serviceKey = isPlaceholderSecret(rawService) ? '' : rawService;
  const anonKey = isPlaceholderSecret(rawAnon) ? '' : rawAnon;
  // Never fall back to anonKey on the backend: RLS revokes all table access from anon.
  const key = serviceKey;

  let projectHost: string | null = null;
  if (url) {
    try {
      projectHost = new URL(url).host;
    } catch {
      projectHost = url;
    }
  }

  return {
    url,
    key,
    hasUrl: Boolean(url),
    hasServiceRoleKey: Boolean(serviceKey),
    hasAnonKey: Boolean(anonKey),
    usingServiceRole: Boolean(url && serviceKey),
    projectHost,
  };
}

let loggedMissingServiceRole = false;

export function resolveSupabaseEnv(): { url: string; key: string } | null {
  const details = resolveSupabaseDetails();
  if (details.hasUrl && !details.hasServiceRoleKey) {
    if (!loggedMissingServiceRole) {
      loggedMissingServiceRole = true;
      console.error(
        '[Supabase Config Error] SUPABASE_URL is set but SUPABASE_SERVICE_ROLE_KEY is missing. Backend database access requires SUPABASE_SERVICE_ROLE_KEY.'
      );
    }
    return null;
  }
  if (!details.url || !details.key) return null;
  return { url: details.url, key: details.key };
}

export function getSupabaseStatusSummary() {
  const d = resolveSupabaseDetails();
  return {
    configured: Boolean(d.url && d.hasServiceRoleKey),
    hasUrl: d.hasUrl,
    hasServiceRoleKey: d.hasServiceRoleKey,
    hasAnonKey: d.hasAnonKey,
    usingServiceRole: d.usingServiceRole,
    projectHost: d.projectHost,
  };
}

export function requireConfiguredSupabaseClient(): SupabaseClient | null {
  const details = resolveSupabaseDetails();
  if (details.hasUrl && !details.hasServiceRoleKey) {
    throw new Error(
      'Database configuration error: SUPABASE_SERVICE_ROLE_KEY is required when SUPABASE_URL is configured.'
    );
  }
  if (!details.url && !details.hasServiceRoleKey) {
    return null;
  }
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Database configuration error: Invalid SUPABASE_URL or service key.');
  }
  return client;
}

function getSupabaseClient(): SupabaseClient | null {
  const env = resolveSupabaseEnv();
  if (!env) return null;

  try {
    return createClient(env.url, env.key, {
      auth: { persistSession: false },
    });
  } catch (err) {
    console.warn('Supabase client init warning:', err);
    return null;
  }
}

function hashSecret(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifySecretHash(plain: string, storedHash: string): boolean {
  if (!plain || !storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(plain, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function constantTimeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeUser(u: StoredUserRecord): RegisteredUserRecord {
  return {
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    plan: u.plan === 'pro' ? 'pro' : 'free',
    toolsUsedCount: Number(u.toolsUsedCount || 0),
    createdAt: u.createdAt,
    lastActiveAt: u.lastActiveAt,
  };
}

function createInitialStore(): PersistedAdminData {
  return {
    users: [],
    usageEvents: [],
    toolCounters: {},
    schemaConnectedAt: null,
    isDatabaseConnected: false,
    isCustomAdminPasscode: false,
    limits: {
      freeMaxVideoUploadMB: 300,
      premiumMaxVideoUploadMB: 2048,
    },
    adSettings: {
      nativeMode: 'TEST',
      nativeEnabled: false,
      bannerMode: 'TEST',
      bannerEnabled: false,
      overridden: false,
      updatedAt: null,
    },
  };
}

function loadLocalStore(): PersistedAdminData {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedAdminData;
      if (parsed && Array.isArray(parsed.users) && parsed.toolCounters) {
        let migrated = false;
        if (parsed.adminPasscode !== undefined) {
          delete parsed.adminPasscode;
          migrated = true;
        }
        if (!parsed.isCustomAdminPasscode && parsed.adminPasscodeHash) {
          delete parsed.adminPasscodeHash;
          migrated = true;
        }
        if (migrated) {
          saveLocalStore(parsed);
        }
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Failed to load local admin store, initializing fresh:', err);
  }
  const initial = createInitialStore();
  saveLocalStore(initial);
  return initial;
}

function saveLocalStore(data: PersistedAdminData): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const cleanCopy: PersistedAdminData = { ...data };
    delete cleanCopy.adminPasscode;
    fs.writeFileSync(STORE_FILE, JSON.stringify(cleanCopy, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Failed to save local admin store:', err);
  }
}

let storeCache: PersistedAdminData = loadLocalStore();

const LEGACY_DEMO_EMAILS = new Set([
  'daniel.adebayo@gmail.com',
  'chidinma.creates@gmail.com',
  'michael.mensah@outlook.com',
]);
const LEGACY_DEMO_DETAILS = new Set([
  '4K MP4 video stream downloaded',
  'Generated 9:16 AI video from prompt',
  'Resized video to 9:16 TikTok/Reels aspect ratio',
  'Compressed batch images to WebP',
]);

async function fetchAllRegisteredUsersFromSupabase(supabase: SupabaseClient): Promise<{
  rows: Array<Record<string, any>>;
  error: { message?: string } | null;
}> {
  const pageSize = 1000;
  const maxPages = 20;
  const allRows: Array<Record<string, any>> = [];
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from('registered_users')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) {
      return { rows: [], error };
    }
    if (!Array.isArray(data) || data.length === 0) {
      break;
    }
    allRows.push(...data);
    if (data.length < pageSize) {
      break;
    }
  }
  return { rows: allRows, error: null };
}

export async function syncPlatformSettingsToSupabase(options?: { strict?: boolean }): Promise<boolean> {
  const supabase = options?.strict ? requireConfiguredSupabaseClient() : getSupabaseClient();
  if (!supabase) return false;
  const limits = getPlatformLimits();
  const adSettings = getPlatformAdSettings();
  const basePayload = {
    id: 'default',
    admin_username: storeCache.adminUsername || null,
    admin_passcode_hash: storeCache.adminPasscodeHash || null,
    is_custom_admin_passcode: Boolean(storeCache.isCustomAdminPasscode),
    free_max_video_upload_mb: limits.freeMaxVideoUploadMB,
    premium_max_video_upload_mb: limits.premiumMaxVideoUploadMB,
    is_database_connected: Boolean(storeCache.isDatabaseConnected),
    schema_connected_at: storeCache.schemaConnectedAt || null,
    updated_at: new Date().toISOString(),
  };
  const fullPayload = {
    ...basePayload,
    ad_mode: adSettings.nativeMode === 'LIVE' || adSettings.bannerMode === 'LIVE' ? 'LIVE' : 'TEST',
    ad_native_mode: adSettings.nativeMode,
    ad_native_enabled: adSettings.nativeEnabled,
    ad_banner_mode: adSettings.bannerMode,
    ad_banner_enabled: adSettings.bannerEnabled,
    ad_settings_overridden: adSettings.overridden,
  };
  try {
    let { error } = await supabase
      .from('platform_settings')
      .upsert(fullPayload, { onConflict: 'id' });

    if (
      error &&
      /ad_native_mode|ad_banner_mode|schema cache/i.test(error.message || '')
    ) {
      const legacyAdPayload = {
        ...basePayload,
        ad_mode: adSettings.nativeMode === 'LIVE' || adSettings.bannerMode === 'LIVE' ? 'LIVE' : 'TEST',
        ad_native_enabled: adSettings.nativeEnabled,
        ad_banner_enabled: adSettings.bannerEnabled,
        ad_settings_overridden: adSettings.overridden,
      };
      const retryLegacy = await supabase
        .from('platform_settings')
        .upsert(legacyAdPayload, { onConflict: 'id' });
      error = retryLegacy.error;
    }

    if (
      error &&
      /ad_mode|ad_native_enabled|ad_banner_enabled|ad_settings_overridden|schema cache/i.test(
        error.message || ''
      )
    ) {
      const retry = await supabase
        .from('platform_settings')
        .upsert(basePayload, { onConflict: 'id' });
      error = retry.error;
    }

    if (error) {
      console.error('[Supabase] platform_settings upsert failed:', error.message);
      if (options?.strict) {
        throw new Error(`Failed to persist platform settings to Supabase: ${error.message}`);
      }
      return false;
    }
    return true;
  } catch (err) {
    if (options?.strict) throw err;
    return false;
  }
}

export async function hydrateFromSupabase(): Promise<boolean> {
  storeCache.users = storeCache.users.filter(
    (u) =>
      !LEGACY_DEMO_EMAILS.has(u.email.toLowerCase()) &&
      !['usr-1001', 'usr-1002', 'usr-1003', 'usr-1004'].includes(u.id)
  );
  storeCache.usageEvents = storeCache.usageEvents.filter(
    (e) =>
      !LEGACY_DEMO_EMAILS.has(e.userEmail.toLowerCase()) &&
      !(e.details && LEGACY_DEMO_DETAILS.has(e.details)) &&
      !['evt-1', 'evt-2', 'evt-3', 'evt-4'].includes(e.id)
  );

  const supabase = getSupabaseClient();
  if (!supabase) return false;

  let anySuccess = false;
  try {
    await supabase
      .from('registered_users')
      .delete()
      .in('email', Array.from(LEGACY_DEMO_EMAILS));
    await supabase
      .from('tool_usage_logs')
      .delete()
      .in('details', Array.from(LEGACY_DEMO_DETAILS));

    const { data: settingsRow, error: settingsErr } = await supabase
      .from('platform_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    if (!settingsErr && settingsRow) {
      anySuccess = true;
      if (settingsRow.admin_username && !storeCache.adminUsername) {
        storeCache.adminUsername = String(settingsRow.admin_username).trim();
      } else if (!settingsRow.admin_username && storeCache.adminUsername) {
        void syncPlatformSettingsToSupabase();
      }
      if (settingsRow.is_custom_admin_passcode && settingsRow.admin_passcode_hash) {
        if (!storeCache.isCustomAdminPasscode || !storeCache.adminPasscodeHash) {
          storeCache.adminPasscodeHash = String(settingsRow.admin_passcode_hash);
          storeCache.isCustomAdminPasscode = true;
        }
      } else if (storeCache.isCustomAdminPasscode && storeCache.adminPasscodeHash) {
        void syncPlatformSettingsToSupabase();
      }
      const remoteFree = Number(settingsRow.free_max_video_upload_mb);
      const remotePro = Number(settingsRow.premium_max_video_upload_mb);
      storeCache.limits = {
        freeMaxVideoUploadMB:
          Number.isFinite(remoteFree) && remoteFree >= 50 ? remoteFree : getPlatformLimits().freeMaxVideoUploadMB,
        premiumMaxVideoUploadMB:
          Number.isFinite(remotePro) && remotePro >= 1000 ? remotePro : getPlatformLimits().premiumMaxVideoUploadMB,
      };
      if (settingsRow.is_database_connected) {
        storeCache.isDatabaseConnected = true;
      }
      if (settingsRow.schema_connected_at && !storeCache.schemaConnectedAt) {
        storeCache.schemaConnectedAt = String(settingsRow.schema_connected_at);
      }
      if (
        settingsRow.ad_native_mode !== undefined ||
        settingsRow.ad_banner_mode !== undefined ||
        settingsRow.ad_mode !== undefined ||
        settingsRow.ad_native_enabled !== undefined ||
        settingsRow.ad_banner_enabled !== undefined ||
        settingsRow.ad_settings_overridden !== undefined
      ) {
        const legacyMode =
          String(settingsRow.ad_mode || '').trim().toUpperCase() === 'LIVE' ? 'LIVE' : 'TEST';
        const nativeMode =
          settingsRow.ad_native_mode !== undefined
            ? String(settingsRow.ad_native_mode || '').trim().toUpperCase() === 'LIVE'
              ? 'LIVE'
              : 'TEST'
            : legacyMode;
        const bannerMode =
          settingsRow.ad_banner_mode !== undefined
            ? String(settingsRow.ad_banner_mode || '').trim().toUpperCase() === 'LIVE'
              ? 'LIVE'
              : 'TEST'
            : legacyMode;
        storeCache.adSettings = {
          nativeMode,
          nativeEnabled:
            typeof settingsRow.ad_native_enabled === 'boolean'
              ? settingsRow.ad_native_enabled
              : false,
          bannerMode,
          bannerEnabled:
            typeof settingsRow.ad_banner_enabled === 'boolean'
              ? settingsRow.ad_banner_enabled
              : false,
          overridden: Boolean(settingsRow.ad_settings_overridden),
          updatedAt: settingsRow.updated_at ? String(settingsRow.updated_at) : null,
        };
      }
    } else if (!settingsErr && storeCache.isCustomAdminPasscode && storeCache.adminPasscodeHash) {
      void syncPlatformSettingsToSupabase();
    }

    const { rows: sbUsers, error: usersErr } = await fetchAllRegisteredUsersFromSupabase(supabase);

    if (!usersErr && Array.isArray(sbUsers)) {
      anySuccess = true;
      for (const row of sbUsers) {
        if (!row.email) continue;
        const emailLower = String(row.email).toLowerCase();
        if (LEGACY_DEMO_EMAILS.has(emailLower)) continue;
        const existingIdx = storeCache.users.findIndex((u) => u.email.toLowerCase() === emailLower);
        const mapped: StoredUserRecord = {
          id: String(row.id || `sb-${Date.now()}`),
          fullName: String(row.full_name || emailLower.split('@')[0]),
          email: emailLower,
          plan: row.plan === 'pro' ? 'pro' : 'free',
          toolsUsedCount: Number(row.tools_used_count || 0),
          createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
          lastActiveAt: row.last_active_at ? new Date(row.last_active_at).toISOString() : new Date().toISOString(),
          ...(row.password_hash ? { passwordHash: String(row.password_hash) } : {}),
        };
        if (existingIdx >= 0) {
          const existing = storeCache.users[existingIdx];
          storeCache.users[existingIdx] = {
            ...existing,
            ...mapped,
            passwordHash: existing.passwordHash || mapped.passwordHash,
            toolsUsedCount: Math.max(existing.toolsUsedCount, mapped.toolsUsedCount),
          };
        } else {
          storeCache.users.push(mapped);
        }
      }
    }

    const { data: sbLogs, error: logsErr } = await supabase
      .from('tool_usage_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (!logsErr && Array.isArray(sbLogs)) {
      anySuccess = true;
      const remoteToolStats: Record<
        string,
        { openedCount: number; completedCount: number; uniqueEmails: Set<string>; lastUsedAt: string | null }
      > = {};
      for (const log of sbLogs) {
        const norm = normalizeToolId(String(log.tool_id || log.tool_name || ''));
        if (!norm) continue;
        const logId = String(log.id || '');
        const action: 'opened' | 'completed' = log.action === 'completed' ? 'completed' : 'opened';
        const userEmail = String(log.user_email || 'user@vidoclip.com').toLowerCase();
        const createdAt = log.created_at ? new Date(log.created_at).toISOString() : new Date().toISOString();

        if (!remoteToolStats[norm.toolId]) {
          remoteToolStats[norm.toolId] = {
            openedCount: 0,
            completedCount: 0,
            uniqueEmails: new Set<string>(),
            lastUsedAt: null,
          };
        }
        const rs = remoteToolStats[norm.toolId];
        if (action === 'completed') rs.completedCount += 1;
        else rs.openedCount += 1;
        if (userEmail && userEmail !== 'user@vidoclip.com') rs.uniqueEmails.add(userEmail);
        if (!rs.lastUsedAt || new Date(createdAt).getTime() > new Date(rs.lastUsedAt).getTime()) {
          rs.lastUsedAt = createdAt;
        }

        if (!storeCache.usageEvents.some((e) => e.id === logId)) {
          storeCache.usageEvents.push({
            id: logId || crypto.randomUUID(),
            toolId: norm.toolId,
            toolName: norm.toolName,
            action,
            userEmail,
            userName: String(log.user_name || 'Registered User'),
            details: log.details ? String(log.details) : undefined,
            createdAt,
          });
        }
      }
      for (const [toolId, rs] of Object.entries(remoteToolStats)) {
        const local = storeCache.toolCounters[toolId];
        const remoteTotal = rs.openedCount + rs.completedCount;
        const localTotal = local ? local.openedCount + local.completedCount : 0;
        if (!local || remoteTotal > localTotal) {
          const mergedEmails = new Set<string>([...(local?.uniqueEmails || []), ...rs.uniqueEmails]);
          storeCache.toolCounters[toolId] = {
            openedCount: Math.max(local?.openedCount || 0, rs.openedCount),
            completedCount: Math.max(local?.completedCount || 0, rs.completedCount),
            uniqueEmails: Array.from(mergedEmails),
            lastUsedAt:
              rs.lastUsedAt && (!local?.lastUsedAt || new Date(rs.lastUsedAt) > new Date(local.lastUsedAt))
                ? rs.lastUsedAt
                : local?.lastUsedAt || rs.lastUsedAt,
          };
        }
      }
      storeCache.usageEvents.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      storeCache.usageEvents = storeCache.usageEvents.slice(0, 100);
    }

    if (anySuccess) {
      storeCache.isDatabaseConnected = true;
      if (!storeCache.schemaConnectedAt) {
        storeCache.schemaConnectedAt = new Date().toISOString();
      }
      saveLocalStore(storeCache);
    }
    return anySuccess;
  } catch (err) {
    console.warn('Supabase startup hydration skipped:', err);
    return false;
  }
}

export function normalizeToolId(rawToolId: string): { toolId: string; toolName: string } | null {
  const cleaned = rawToolId.trim().toLowerCase();
  const aliasMap: Record<string, string> = {
    'media-converter': 'converter',
    'video_download': 'video-downloader',
    'video-download': 'video-downloader',
    'ai-video': 'ai-video-creator',
    'social-resize': 'social-resizer',
    'video-compress': 'video-compressor',
    'image-compress': 'image-compressor',
  };

  const targetId = aliasMap[cleaned] || cleaned;
  const found = PLATFORM_TOOLS_CATALOG.find(
    (t) =>
      t.toolId === targetId ||
      rawToolId.toLowerCase().includes(t.toolName.toLowerCase()) ||
      rawToolId.toLowerCase().includes(t.toolId)
  );

  if (found) {
    return { toolId: found.toolId, toolName: found.toolName };
  }
  return null;
}

export async function registerOrUpdateUser(params: {
  fullName: string;
  email: string;
  plan?: 'free' | 'pro';
  password?: string;
  adminBypass?: boolean;
}): Promise<{ user: RegisteredUserRecord; syncedToSupabase: boolean; verifiedForSession: boolean }> {
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanName = params.fullName.trim() || cleanEmail.split('@')[0];
  const plan = params.plan === 'pro' ? 'pro' : 'free';
  const nowIso = new Date().toISOString();
  const rawPassword = typeof params.password === 'string' ? params.password : '';

  if (!params.adminBypass && (!rawPassword || rawPassword.length < 6)) {
    throw new Error('Password must be at least 6 characters long.');
  }

  const existingIdx = storeCache.users.findIndex((u) => u.email.toLowerCase() === cleanEmail);
  let record: StoredUserRecord;
  let verifiedForSession = false;

  if (existingIdx >= 0) {
    const existing = storeCache.users[existingIdx];
    if (!params.adminBypass) {
      throw new Error('An account with this email already exists. Please sign in with your password.');
    }

    record = {
      ...existing,
      fullName: params.fullName.trim() ? params.fullName.trim() : existing.fullName,
      plan,
      lastActiveAt: nowIso,
    };
    storeCache.users[existingIdx] = record;
    verifiedForSession = false;
  } else {
    record = {
      id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fullName: cleanName,
      email: cleanEmail,
      plan,
      toolsUsedCount: 0,
      createdAt: nowIso,
      lastActiveAt: nowIso,
      ...(rawPassword ? { passwordHash: hashSecret(rawPassword) } : {}),
    };
    storeCache.users.unshift(record);
    verifiedForSession = !params.adminBypass;
  }

  saveLocalStore(storeCache);

  const supabase = requireConfiguredSupabaseClient();
  let syncedToSupabase = false;
  if (supabase) {
    const { error } = await supabase.from('registered_users').upsert(
      {
        full_name: record.fullName,
        email: record.email,
        plan: record.plan,
        tools_used_count: record.toolsUsedCount,
        last_active_at: record.lastActiveAt,
        ...(record.passwordHash ? { password_hash: record.passwordHash } : {}),
      },
      { onConflict: 'email' }
    );
    if (error) {
      if (existingIdx < 0) {
        storeCache.users = storeCache.users.filter((u) => u.email.toLowerCase() !== cleanEmail);
        saveLocalStore(storeCache);
      }
      console.error('Supabase registered_users upsert failed:', error.message);
      throw new Error(`Failed to persist user account to database: ${error.message}`);
    }
    syncedToSupabase = true;
  }

  return { user: sanitizeUser(record), syncedToSupabase, verifiedForSession };
}

export function getRegisteredUserByEmail(email: string): RegisteredUserRecord | null {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return null;
  const found = storeCache.users.find((u) => u.email.toLowerCase() === cleanEmail);
  return found ? sanitizeUser(found) : null;
}

export async function resolveRegisteredUserByEmail(email: string): Promise<RegisteredUserRecord | null> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return null;
  const cached = storeCache.users.find((u) => u.email.toLowerCase() === cleanEmail);
  if (cached) return sanitizeUser(cached);

  const supabase = requireConfiguredSupabaseClient();
  if (!supabase) return null;

  const { data: row, error } = await supabase
    .from('registered_users')
    .select('*')
    .eq('email', cleanEmail)
    .maybeSingle();

  if (error) {
    console.error('[Supabase] resolveRegisteredUserByEmail query failed:', error.message);
    throw new Error(`Database lookup failed: ${error.message}`);
  }
  if (!row || !row.email) return null;

  const nowIso = new Date().toISOString();
  const hydrated: StoredUserRecord = {
    id: String(row.id || `sb-${Date.now()}`),
    fullName: String(row.full_name || cleanEmail.split('@')[0]),
    email: cleanEmail,
    plan: row.plan === 'pro' ? 'pro' : 'free',
    toolsUsedCount: Number(row.tools_used_count || 0),
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : nowIso,
    lastActiveAt: row.last_active_at ? new Date(row.last_active_at).toISOString() : nowIso,
    ...(row.password_hash ? { passwordHash: String(row.password_hash) } : {}),
  };
  storeCache.users.unshift(hydrated);
  saveLocalStore(storeCache);
  return sanitizeUser(hydrated);
}

export async function updateAuthenticatedUserProfile(
  email: string,
  fullName: string
): Promise<RegisteredUserRecord | null> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = fullName.trim();
  await resolveRegisteredUserByEmail(cleanEmail);
  const idx = storeCache.users.findIndex((u) => u.email.toLowerCase() === cleanEmail);
  if (idx < 0) return null;

  const previous = storeCache.users[idx];
  const nowIso = new Date().toISOString();
  const updated: StoredUserRecord = {
    ...previous,
    fullName: cleanName || previous.fullName,
    lastActiveAt: nowIso,
  };
  storeCache.users[idx] = updated;
  saveLocalStore(storeCache);

  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const { error } = await supabase
      .from('registered_users')
      .update({ full_name: updated.fullName, last_active_at: nowIso })
      .eq('email', cleanEmail);
    if (error) {
      storeCache.users[idx] = previous;
      saveLocalStore(storeCache);
      console.error('Supabase profile update failed:', error.message);
      throw new Error(`Failed to update profile in database: ${error.message}`);
    }
  }

  return sanitizeUser(updated);
}

export async function authenticateOrFetchUser(params: {
  email: string;
  password?: string;
  fallbackName?: string;
}): Promise<{ user: RegisteredUserRecord; syncedToSupabase: boolean }> {
  const cleanEmail = params.email.trim().toLowerCase();
  const rawPassword = typeof params.password === 'string' ? params.password : '';
  const nowIso = new Date().toISOString();

  if (!rawPassword || rawPassword.length < 4) {
    throw new Error('Please enter a valid password.');
  }

  let existingIdx = storeCache.users.findIndex((u) => u.email.toLowerCase() === cleanEmail);
  let existingLocal = existingIdx >= 0 ? storeCache.users[existingIdx] : null;
  const supabase = getSupabaseClient();

  if ((!existingLocal || !existingLocal.passwordHash) && supabase) {
    try {
      const { data: sbRow, error: sbErr } = await supabase
        .from('registered_users')
        .select('*')
        .eq('email', cleanEmail)
        .maybeSingle();
      if (!sbErr && sbRow && sbRow.email) {
        const hydrated: StoredUserRecord = {
          id: String(sbRow.id || `sb-${Date.now()}`),
          fullName: String(sbRow.full_name || cleanEmail.split('@')[0]),
          email: cleanEmail,
          plan: sbRow.plan === 'pro' ? 'pro' : 'free',
          toolsUsedCount: Number(sbRow.tools_used_count || 0),
          createdAt: sbRow.created_at ? new Date(sbRow.created_at).toISOString() : nowIso,
          lastActiveAt: sbRow.last_active_at ? new Date(sbRow.last_active_at).toISOString() : nowIso,
          ...(sbRow.password_hash ? { passwordHash: String(sbRow.password_hash) } : {}),
        };
        if (existingIdx >= 0) {
          storeCache.users[existingIdx] = {
            ...existingLocal,
            ...hydrated,
            passwordHash: existingLocal?.passwordHash || hydrated.passwordHash,
          };
          existingLocal = storeCache.users[existingIdx];
        } else {
          storeCache.users.unshift(hydrated);
          existingIdx = 0;
          existingLocal = hydrated;
        }
      }
    } catch {
      // Ignore fallback fetch errors
    }
  }

  if (!existingLocal) {
    throw new Error('No account found for this email address. Please sign up first.');
  }

  if (!existingLocal.passwordHash || !verifySecretHash(rawPassword, existingLocal.passwordHash)) {
    throw new Error('Invalid email or password.');
  }

  const updated: StoredUserRecord = {
    ...existingLocal,
    lastActiveAt: nowIso,
  };
  storeCache.users[existingIdx] = updated;
  saveLocalStore(storeCache);

  let syncedToSupabase = false;
  if (supabase) {
    try {
      const { error } = await supabase
        .from('registered_users')
        .update({ last_active_at: nowIso })
        .eq('email', cleanEmail);
      if (!error) syncedToSupabase = true;
    } catch {
      // Ignore sync error on login
    }
  }

  return { user: sanitizeUser(updated), syncedToSupabase };
}

export async function deleteRegisteredUser(emailOrId: string): Promise<boolean> {
  const target = emailOrId.trim().toLowerCase();
  const targetUser = storeCache.users.find(
    (u) => u.id.toLowerCase() === target || u.email.toLowerCase() === target
  );

  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const query = targetUser
      ? supabase.from('registered_users').delete().eq('email', targetUser.email)
      : target.includes('@')
      ? supabase.from('registered_users').delete().eq('email', target)
      : supabase.from('registered_users').delete().eq('id', target);
    const { error } = await query;
    if (error) {
      console.error('Supabase user delete failed:', error.message);
      throw new Error(`Failed to delete user from database: ${error.message}`);
    }
  }

  const beforeLen = storeCache.users.length;
  storeCache.users = storeCache.users.filter(
    (u) => u.id.toLowerCase() !== target && u.email.toLowerCase() !== target
  );
  saveLocalStore(storeCache);

  return storeCache.users.length < beforeLen || Boolean(supabase);
}

export async function resetUserUsageCount(emailOrId: string): Promise<boolean> {
  const target = emailOrId.trim().toLowerCase();
  if (target.includes('@')) {
    await resolveRegisteredUserByEmail(target);
  }
  const idx = storeCache.users.findIndex(
    (u) => u.id.toLowerCase() === target || u.email.toLowerCase() === target
  );
  if (idx < 0) return false;

  const userRecord = storeCache.users[idx];
  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const { error } = await supabase
      .from('registered_users')
      .update({ tools_used_count: 0 })
      .eq('email', userRecord.email);
    if (error) {
      console.error('Supabase user usage reset failed:', error.message);
      throw new Error(`Failed to reset user usage in database: ${error.message}`);
    }
  }

  storeCache.users[idx] = {
    ...userRecord,
    toolsUsedCount: 0,
  };
  saveLocalStore(storeCache);

  return true;
}

export async function deleteAllRegisteredUsers(): Promise<void> {
  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const { error } = await supabase.from('registered_users').delete().not('email', 'is', null);
    if (error) {
      console.error('Supabase delete all users failed:', error.message);
      throw new Error(`Failed to clear registered users in database: ${error.message}`);
    }
  }

  storeCache.users = [];
  saveLocalStore(storeCache);
}

export async function resetToolUsageById(rawToolId: string): Promise<boolean> {
  const normalized = normalizeToolId(rawToolId);
  const targetToolId = normalized ? normalized.toolId : rawToolId.trim().toLowerCase();

  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const { error } = await supabase.from('tool_usage_logs').delete().eq('tool_id', targetToolId);
    if (error) {
      console.error('Supabase reset tool usage failed:', error.message);
      throw new Error(`Failed to reset tool usage in database: ${error.message}`);
    }
  }

  storeCache.toolCounters[targetToolId] = {
    openedCount: 0,
    completedCount: 0,
    uniqueEmails: [],
    lastUsedAt: null,
  };
  storeCache.usageEvents = storeCache.usageEvents.filter((e) => e.toolId !== targetToolId);
  saveLocalStore(storeCache);

  return true;
}

export async function resetAllToolUsage(): Promise<void> {
  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const { error } = await supabase.from('tool_usage_logs').delete().not('tool_id', 'is', null);
    if (error) {
      console.error('Supabase reset all tool usage failed:', error.message);
      throw new Error(`Failed to clear tool usage logs in database: ${error.message}`);
    }
  }

  storeCache.toolCounters = {};
  storeCache.usageEvents = [];
  saveLocalStore(storeCache);
}

export async function deleteUsageEventById(eventId: string): Promise<boolean> {
  const target = eventId.trim();
  const found = storeCache.usageEvents.find((e) => e.id === target);

  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const { error } = await supabase.from('tool_usage_logs').delete().eq('id', target);
    if (error) {
      console.error('Supabase delete usage event failed:', error.message);
      throw new Error(`Failed to delete usage event in database: ${error.message}`);
    }
  }

  const beforeLen = storeCache.usageEvents.length;
  storeCache.usageEvents = storeCache.usageEvents.filter((e) => e.id !== target);

  if (found && storeCache.toolCounters[found.toolId]) {
    const c = storeCache.toolCounters[found.toolId];
    if (found.action === 'completed' && c.completedCount > 0) {
      c.completedCount -= 1;
    } else if (found.action === 'opened' && c.openedCount > 0) {
      c.openedCount -= 1;
    }
  }
  saveLocalStore(storeCache);

  return storeCache.usageEvents.length < beforeLen || Boolean(supabase);
}

export async function clearAllUsageEvents(): Promise<void> {
  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const { error } = await supabase.from('tool_usage_logs').delete().not('tool_id', 'is', null);
    if (error) {
      console.error('Supabase clear usage events failed:', error.message);
      throw new Error(`Failed to clear usage events in database: ${error.message}`);
    }
  }

  storeCache.usageEvents = [];
  saveLocalStore(storeCache);
}

export async function resetAllAdminData(): Promise<void> {
  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const { error: logsErr } = await supabase
      .from('tool_usage_logs')
      .delete()
      .not('tool_id', 'is', null);
    if (logsErr) {
      console.error('Supabase full reset (logs) failed:', logsErr.message);
      throw new Error(`Failed to clear usage logs during full reset: ${logsErr.message}`);
    }
    const { error: usersErr } = await supabase
      .from('registered_users')
      .delete()
      .not('email', 'is', null);
    if (usersErr) {
      console.error('Supabase full reset (users) failed:', usersErr.message);
      throw new Error(`Failed to clear users during full reset: ${usersErr.message}`);
    }
  }

  const currentPassHash = storeCache.adminPasscodeHash;
  const currentUsername = storeCache.adminUsername;
  const currentCustomFlag = Boolean(storeCache.isCustomAdminPasscode);
  const currentLimits = storeCache.limits || {
    freeMaxVideoUploadMB: 300,
    premiumMaxVideoUploadMB: 2048,
  };
  const currentConnected = storeCache.isDatabaseConnected;
  const currentConnectedAt = storeCache.schemaConnectedAt;
  const currentAdSettings = getPlatformAdSettings();

  storeCache = {
    ...createInitialStore(),
    ...(currentUsername ? { adminUsername: currentUsername } : {}),
    ...(currentPassHash ? { adminPasscodeHash: currentPassHash } : {}),
    isCustomAdminPasscode: currentCustomFlag,
    limits: currentLimits,
    adSettings: currentAdSettings,
    isDatabaseConnected: currentConnected,
    schemaConnectedAt: currentConnectedAt,
  };
  saveLocalStore(storeCache);
}

const DISALLOWED_ADMIN_PASSCODES = new Set([
  'admin',
  'vidoclip2026',
  'vidoclip123',
  'password',
  '123456',
  '12345678',
]);

function resolveEnvAdminUsername(): string {
  return readEnvInsensitive(['ADMIN_USERNAME']);
}

function resolveEnvAdminPasscode(): string {
  return readEnvInsensitive(['ADMIN_PASSCODE']);
}

export function isEnvAdminUsernameLocked(): boolean {
  return Boolean(resolveEnvAdminUsername());
}

export function isEnvAdminPasscodeLocked(): boolean {
  return Boolean(resolveEnvAdminPasscode());
}

function isValidAdminUsername(username: string): boolean {
  const clean = (username || '').trim();
  return clean.length >= 3 && clean.length <= 64 && /^[A-Za-z0-9._@-]+$/.test(clean);
}

export function getEffectiveAdminUsername(): string | null {
  const envUser = resolveEnvAdminUsername();
  if (envUser) return envUser;
  return storeCache.adminUsername ? storeCache.adminUsername.trim() : null;
}

export function isCustomAdminPasscodeSet(): boolean {
  if (resolveEnvAdminPasscode()) return true;
  return Boolean(storeCache.isCustomAdminPasscode && storeCache.adminPasscodeHash);
}

export function needsAdminSetup(): boolean {
  return !isCustomAdminPasscodeSet();
}

export function needsAdminUsernameSetup(): boolean {
  return isCustomAdminPasscodeSet() && !getEffectiveAdminUsername();
}

export function verifyAdminPasscode(inputPasscode: string): boolean {
  const cleaned = (inputPasscode || '').trim();
  if (!cleaned) return false;

  const envPass = resolveEnvAdminPasscode();
  if (envPass) {
    return constantTimeCompare(cleaned, envPass);
  }

  if (storeCache.isCustomAdminPasscode && storeCache.adminPasscodeHash) {
    return verifySecretHash(cleaned, storeCache.adminPasscodeHash);
  }

  return false;
}

export function verifyAdminCredentials(params: {
  username?: string;
  passcode?: string;
}): boolean {
  const cleanUser = (params.username || '').trim().toLowerCase();
  const cleanPass = (params.passcode || '').trim();
  const expectedUser = (getEffectiveAdminUsername() || '').trim().toLowerCase();
  if (!cleanUser || !cleanPass || !expectedUser) {
    return false;
  }
  const userMatch = constantTimeCompare(cleanUser, expectedUser);
  const passMatch = verifyAdminPasscode(cleanPass);
  return userMatch && passMatch;
}

export function setupInitialAdminPasscode(
  newPasscode: string,
  newUsername?: string
): { success: boolean; message: string; isCustomPasscode: boolean; username?: string } {
  const cleanUser = (newUsername || '').trim();
  const nextPass = (newPasscode || '').trim();

  if (needsAdminUsernameSetup()) {
    if (!isValidAdminUsername(cleanUser)) {
      return {
        success: false,
        message: 'Administrator username must be 3–64 characters (letters, numbers, ., _, @, or -).',
        isCustomPasscode: true,
      };
    }
    if (!nextPass || !verifyAdminPasscode(nextPass)) {
      return {
        success: false,
        message: 'Enter your existing administrator password to register your admin username.',
        isCustomPasscode: true,
      };
    }
    storeCache.adminUsername = cleanUser;
    saveLocalStore(storeCache);
    void syncPlatformSettingsToSupabase();
    return {
      success: true,
      message: 'Administrator username configured successfully.',
      isCustomPasscode: true,
      username: cleanUser,
    };
  }

  if (!needsAdminSetup()) {
    return {
      success: false,
      message: 'Administrator credentials are already configured. Please sign in.',
      isCustomPasscode: true,
    };
  }

  if (!resolveEnvAdminUsername() && !isValidAdminUsername(cleanUser)) {
    return {
      success: false,
      message: 'Administrator username must be 3–64 characters (letters, numbers, ., _, @, or -).',
      isCustomPasscode: false,
    };
  }

  if (!nextPass || nextPass.length < 6) {
    return {
      success: false,
      message: 'Administrator password must be at least 6 characters long.',
      isCustomPasscode: false,
    };
  }
  if (DISALLOWED_ADMIN_PASSCODES.has(nextPass.toLowerCase())) {
    return {
      success: false,
      message: 'Please choose a stronger administrator password.',
      isCustomPasscode: false,
    };
  }

  if (!resolveEnvAdminUsername() && cleanUser) {
    storeCache.adminUsername = cleanUser;
  }
  storeCache.adminPasscodeHash = hashSecret(nextPass);
  storeCache.isCustomAdminPasscode = true;
  delete storeCache.adminPasscode;
  saveLocalStore(storeCache);
  void syncPlatformSettingsToSupabase();

  return {
    success: true,
    message: 'Administrator username and password configured successfully.',
    isCustomPasscode: true,
    username: getEffectiveAdminUsername() || cleanUser,
  };
}

export function updateAdminPasscode(params: {
  currentPasscode?: string;
  newPasscode?: string;
  newUsername?: string;
}): { success: boolean; message: string; isCustomPasscode: boolean; username?: string | null } {
  if (needsAdminSetup()) {
    return {
      success: false,
      message: 'Complete initial administrator setup before changing credentials.',
      isCustomPasscode: false,
      username: getEffectiveAdminUsername(),
    };
  }

  const currentPass = typeof params.currentPasscode === 'string' ? params.currentPasscode.trim() : '';
  if (!currentPass || !verifyAdminPasscode(currentPass)) {
    return {
      success: false,
      message: 'Current admin password is incorrect.',
      isCustomPasscode: isCustomAdminPasscodeSet(),
      username: getEffectiveAdminUsername(),
    };
  }

  const envUser = resolveEnvAdminUsername();
  const envPass = resolveEnvAdminPasscode();
  const cleanNewUser = typeof params.newUsername === 'string' ? params.newUsername.trim() : '';
  const nextPass = typeof params.newPasscode === 'string' ? params.newPasscode.trim() : '';

  if (!cleanNewUser && !nextPass) {
    return {
      success: false,
      message: 'Provide a new username or new password to update.',
      isCustomPasscode: isCustomAdminPasscodeSet(),
      username: getEffectiveAdminUsername(),
    };
  }

  if (cleanNewUser) {
    if (envUser) {
      return {
        success: false,
        message: 'ADMIN_USERNAME is currently locked by a server secret. Update ADMIN_USERNAME in your backend environment variables.',
        isCustomPasscode: isCustomAdminPasscodeSet(),
        username: getEffectiveAdminUsername(),
      };
    }
    if (!isValidAdminUsername(cleanNewUser)) {
      return {
        success: false,
        message: 'Administrator username must be 3–64 characters (letters, numbers, ., _, @, or -).',
        isCustomPasscode: isCustomAdminPasscodeSet(),
        username: getEffectiveAdminUsername(),
      };
    }
  }

  if (nextPass) {
    if (envPass) {
      return {
        success: false,
        message: 'ADMIN_PASSCODE is currently locked by a server secret. Update ADMIN_PASSCODE in your backend environment variables.',
        isCustomPasscode: true,
        username: getEffectiveAdminUsername(),
      };
    }
    if (nextPass.length < 6) {
      return {
        success: false,
        message: 'New password must be at least 6 characters long.',
        isCustomPasscode: isCustomAdminPasscodeSet(),
        username: getEffectiveAdminUsername(),
      };
    }
    if (DISALLOWED_ADMIN_PASSCODES.has(nextPass.toLowerCase())) {
      return {
        success: false,
        message: 'Please choose a stronger password that is not a common default.',
        isCustomPasscode: isCustomAdminPasscodeSet(),
        username: getEffectiveAdminUsername(),
      };
    }
  }

  if (cleanNewUser && !envUser) {
    storeCache.adminUsername = cleanNewUser;
  }
  if (nextPass && !envPass) {
    storeCache.adminPasscodeHash = hashSecret(nextPass);
    storeCache.isCustomAdminPasscode = true;
    delete storeCache.adminPasscode;
  }
  saveLocalStore(storeCache);
  void syncPlatformSettingsToSupabase();

  return {
    success: true,
    message: 'Administrator credentials have been updated.',
    isCustomPasscode: isCustomAdminPasscodeSet(),
    username: getEffectiveAdminUsername(),
  };
}

export async function recordToolUsageEvent(params: {
  toolId: string;
  action?: 'opened' | 'completed';
  userEmail?: string;
  userName?: string;
  details?: string;
}): Promise<void> {
  const normalized = normalizeToolId(params.toolId);
  if (!normalized) return;

  const { toolId, toolName } = normalized;
  const action = params.action === 'completed' ? 'completed' : 'opened';
  const cleanEmail = (params.userEmail || '').trim().toLowerCase();
  const cleanName =
    (params.userName || '').trim() ||
    (cleanEmail ? cleanEmail.split('@')[0] : 'Registered User');
  const nowIso = new Date().toISOString();

  if (!storeCache.toolCounters[toolId]) {
    storeCache.toolCounters[toolId] = {
      openedCount: 0,
      completedCount: 0,
      uniqueEmails: [],
      lastUsedAt: null,
    };
  }

  const counter = storeCache.toolCounters[toolId];
  if (action === 'completed') {
    counter.completedCount += 1;
  } else {
    counter.openedCount += 1;
  }
  counter.lastUsedAt = nowIso;

  if (cleanEmail && !counter.uniqueEmails.includes(cleanEmail)) {
    counter.uniqueEmails.push(cleanEmail);
  }

  if (cleanEmail) {
    const userIdx = storeCache.users.findIndex((u) => u.email.toLowerCase() === cleanEmail);
    if (userIdx >= 0) {
      storeCache.users[userIdx].toolsUsedCount += 1;
      storeCache.users[userIdx].lastActiveAt = nowIso;
    }
  }

  const evt: ToolUsageEvent = {
    id: crypto.randomUUID(),
    toolId,
    toolName,
    action,
    userEmail: cleanEmail || 'user@vidoclip.com',
    userName: cleanName,
    details: params.details,
    createdAt: nowIso,
  };

  storeCache.usageEvents.unshift(evt);
  if (storeCache.usageEvents.length > 100) {
    storeCache.usageEvents = storeCache.usageEvents.slice(0, 100);
  }

  saveLocalStore(storeCache);

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('tool_usage_logs').insert({
        id: evt.id,
        tool_id: toolId,
        tool_name: toolName,
        action,
        user_email: cleanEmail || null,
        user_name: cleanName || null,
        details: params.details || null,
        created_at: nowIso,
      });

      if (cleanEmail) {
        const matchedUser = storeCache.users.find((u) => u.email.toLowerCase() === cleanEmail);
        if (matchedUser) {
          await supabase.from('registered_users').upsert(
            {
              full_name: matchedUser.fullName,
              email: matchedUser.email,
              plan: matchedUser.plan,
              tools_used_count: matchedUser.toolsUsedCount,
              last_active_at: nowIso,
              ...(matchedUser.passwordHash ? { password_hash: matchedUser.passwordHash } : {}),
            },
            { onConflict: 'email' }
          );
        }
      }
    } catch (err) {
      console.warn('Supabase tool usage insert warning:', err);
    }
  }
}

export function getPlatformLimits(): {
  freeMaxVideoUploadMB: number;
  premiumMaxVideoUploadMB: number;
} {
  if (!storeCache.limits) {
    storeCache.limits = {
      freeMaxVideoUploadMB: 300,
      premiumMaxVideoUploadMB: 2048,
    };
  }
  return storeCache.limits;
}

export function updatePlatformLimits(params: {
  freeMaxVideoUploadMB?: number;
  premiumMaxVideoUploadMB?: number;
}): {
  freeMaxVideoUploadMB: number;
  premiumMaxVideoUploadMB: number;
} {
  const current = getPlatformLimits();
  const nextFree = Number(params.freeMaxVideoUploadMB);
  const nextPro = Number(params.premiumMaxVideoUploadMB);

  storeCache.limits = {
    freeMaxVideoUploadMB:
      Number.isFinite(nextFree) && nextFree >= 50 && nextFree <= 1000
        ? Math.round(nextFree)
        : current.freeMaxVideoUploadMB,
    premiumMaxVideoUploadMB:
      Number.isFinite(nextPro) && nextPro >= 1000 && nextPro <= 5000
        ? Math.round(nextPro)
        : current.premiumMaxVideoUploadMB,
  };
  saveLocalStore(storeCache);
  void syncPlatformSettingsToSupabase();
  return storeCache.limits;
}

function parseBackendAdMode(raw: unknown): 'TEST' | 'LIVE' {
  if (typeof raw === 'string' && raw.trim().toUpperCase() === 'LIVE') {
    return 'LIVE';
  }
  return 'TEST';
}

function parseBackendStrictBoolean(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return false;
  return raw.trim().toLowerCase() === 'true';
}

export interface BackendAdPublisherCodes {
  nativeBanner: {
    invokeSrc: string;
    containerId: string;
  } | null;
  standardBanner: {
    key: string;
    invokeSrc: string;
    width: number;
    height: number;
    format: string;
    params: Record<string, unknown>;
  } | null;
}

function isValidAdHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return trimmed.startsWith('https://') || trimmed.startsWith('//');
}

export function getBackendAdPublisherCodes(): {
  hasEnvVar: boolean;
  codes: BackendAdPublisherCodes | null;
} {
  const raw = readEnvInsensitive(['ADSTERRA_PUBLISHER_CODES']);
  if (!raw) {
    return { hasEnvVar: false, codes: null };
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      return { hasEnvVar: true, codes: { nativeBanner: null, standardBanner: null } };
    }
    const rawNative =
      parsed.nativeBanner && typeof parsed.nativeBanner === 'object'
        ? (parsed.nativeBanner as Record<string, unknown>)
        : null;
    const rawStd =
      parsed.standardBanner && typeof parsed.standardBanner === 'object'
        ? (parsed.standardBanner as Record<string, unknown>)
        : null;

    const nativeBanner =
      rawNative &&
      isValidAdHttpsUrl(rawNative.invokeSrc) &&
      typeof rawNative.containerId === 'string' &&
      rawNative.containerId.trim().length > 0
        ? {
            invokeSrc: rawNative.invokeSrc.trim(),
            containerId: rawNative.containerId.trim(),
          }
        : null;

    const stdWidth = rawStd && Number.isFinite(Number(rawStd.width)) ? Math.round(Number(rawStd.width)) : 300;
    const stdHeight = rawStd && Number.isFinite(Number(rawStd.height)) ? Math.round(Number(rawStd.height)) : 250;
    const standardBanner =
      rawStd &&
      typeof rawStd.key === 'string' &&
      rawStd.key.trim().length > 0 &&
      isValidAdHttpsUrl(rawStd.invokeSrc)
        ? {
            key: rawStd.key.trim(),
            invokeSrc: rawStd.invokeSrc.trim(),
            width: stdWidth > 0 ? stdWidth : 300,
            height: stdHeight > 0 ? stdHeight : 250,
            format: typeof rawStd.format === 'string' && rawStd.format.trim() ? rawStd.format.trim() : 'iframe',
            params:
              rawStd.params && typeof rawStd.params === 'object' && !Array.isArray(rawStd.params)
                ? (rawStd.params as Record<string, unknown>)
                : {},
          }
        : null;

    return {
      hasEnvVar: true,
      codes: {
        nativeBanner,
        standardBanner,
      },
    };
  } catch (err) {
    console.warn(
      '[Adsterra Config] Failed to parse ADSTERRA_PUBLISHER_CODES JSON:',
      err instanceof Error ? err.message : String(err)
    );
    return { hasEnvVar: true, codes: { nativeBanner: null, standardBanner: null } };
  }
}

export function getBackendAdEnvDefaults(): {
  nativeMode: 'TEST' | 'LIVE';
  nativeEnabled: boolean;
  bannerMode: 'TEST' | 'LIVE';
  bannerEnabled: boolean;
  hasAnyBackendAdEnv: boolean;
} {
  const rawNativeMode = readEnvInsensitive(['ADSTERRA_NATIVE_MODE']);
  const rawNativeEnabled = readEnvInsensitive(['ADSTERRA_NATIVE_ENABLED']);
  const rawBannerMode = readEnvInsensitive(['ADSTERRA_BANNER_MODE']);
  const rawBannerEnabled = readEnvInsensitive(['ADSTERRA_BANNER_ENABLED']);
  const pub = getBackendAdPublisherCodes();
  const hasAnyBackendAdEnv = Boolean(
    rawNativeMode || rawNativeEnabled || rawBannerMode || rawBannerEnabled || pub.hasEnvVar
  );

  // When ADSTERRA_PUBLISHER_CODES is set on Render without explicit TEST/false overrides, activate LIVE configured formats
  const defaultNativeLive = pub.hasEnvVar ? Boolean(pub.codes?.nativeBanner) : true;
  const defaultBannerLive = pub.hasEnvVar ? Boolean(pub.codes?.standardBanner) : true;

  return {
    nativeMode: rawNativeMode ? parseBackendAdMode(rawNativeMode) : defaultNativeLive ? 'LIVE' : 'TEST',
    nativeEnabled: rawNativeEnabled ? parseBackendStrictBoolean(rawNativeEnabled) : defaultNativeLive,
    bannerMode: rawBannerMode ? parseBackendAdMode(rawBannerMode) : defaultBannerLive ? 'LIVE' : 'TEST',
    bannerEnabled: rawBannerEnabled ? parseBackendStrictBoolean(rawBannerEnabled) : defaultBannerLive,
    hasAnyBackendAdEnv,
  };
}

export function getPlatformAdSettings(): PlatformAdSettings {
  const envDefaults = getBackendAdEnvDefaults();
  if (!storeCache.adSettings || !storeCache.adSettings.overridden) {
    return {
      nativeMode: envDefaults.nativeMode,
      nativeEnabled: envDefaults.nativeEnabled,
      bannerMode: envDefaults.bannerMode,
      bannerEnabled: envDefaults.bannerEnabled,
      overridden: false,
      updatedAt: storeCache.adSettings?.updatedAt || null,
    };
  }
  return {
    nativeMode: parseBackendAdMode(storeCache.adSettings.nativeMode),
    nativeEnabled: Boolean(storeCache.adSettings.nativeEnabled),
    bannerMode: parseBackendAdMode(storeCache.adSettings.bannerMode),
    bannerEnabled: Boolean(storeCache.adSettings.bannerEnabled),
    overridden: true,
    updatedAt: storeCache.adSettings.updatedAt || null,
  };
}

export function updatePlatformAdSettings(params: {
  mode?: 'TEST' | 'LIVE';
  nativeMode?: 'TEST' | 'LIVE';
  bannerMode?: 'TEST' | 'LIVE';
  nativeEnabled?: boolean;
  bannerEnabled?: boolean;
  resetToDefaults?: boolean;
}): PlatformAdSettings {
  if (params.resetToDefaults) {
    const envDefaults = getBackendAdEnvDefaults();
    storeCache.adSettings = {
      nativeMode: envDefaults.nativeMode,
      nativeEnabled: envDefaults.nativeEnabled,
      bannerMode: envDefaults.bannerMode,
      bannerEnabled: envDefaults.bannerEnabled,
      overridden: false,
      updatedAt: new Date().toISOString(),
    };
  } else {
    const current = getPlatformAdSettings();
    const nextNativeMode =
      params.nativeMode === 'LIVE' || params.nativeMode === 'TEST'
        ? params.nativeMode
        : params.mode === 'LIVE' || params.mode === 'TEST'
        ? params.mode
        : current.nativeMode;
    const nextBannerMode =
      params.bannerMode === 'LIVE' || params.bannerMode === 'TEST'
        ? params.bannerMode
        : params.mode === 'LIVE' || params.mode === 'TEST'
        ? params.mode
        : current.bannerMode;

    storeCache.adSettings = {
      nativeMode: nextNativeMode,
      nativeEnabled:
        typeof params.nativeEnabled === 'boolean' ? params.nativeEnabled : current.nativeEnabled,
      bannerMode: nextBannerMode,
      bannerEnabled:
        typeof params.bannerEnabled === 'boolean' ? params.bannerEnabled : current.bannerEnabled,
      overridden: true,
      updatedAt: new Date().toISOString(),
    };
  }
  saveLocalStore(storeCache);
  return getPlatformAdSettings();
}

export async function connectDatabaseSchemaWithWebsite(activeFrontendUser?: {
  name?: string;
  fullName?: string;
  email?: string;
  plan?: 'free' | 'pro';
}): Promise<{
  connected: boolean;
  isDatabaseConnected: boolean;
  supabaseConfigured: boolean;
  tablesReady: boolean;
  projectHost: string | null;
  syncedUsersCount: number;
  schemaConnectedAt: string;
  message: string;
}> {
  const nowIso = new Date().toISOString();

  if (activeFrontendUser?.email && activeFrontendUser.email.trim()) {
    await registerOrUpdateUser({
      fullName: activeFrontendUser.fullName || activeFrontendUser.name || '',
      email: activeFrontendUser.email.trim(),
      plan: activeFrontendUser.plan === 'pro' ? 'pro' : 'free',
      adminBypass: true,
    });
  }

  const testResult = await testSupabaseConnection();
  if (!testResult.configured) {
    storeCache.isDatabaseConnected = true;
    storeCache.schemaConnectedAt = nowIso;
    saveLocalStore(storeCache);
    return {
      connected: true,
      isDatabaseConnected: true,
      supabaseConfigured: false,
      tablesReady: true,
      projectHost: null,
      syncedUsersCount: storeCache.users.length,
      schemaConnectedAt: nowIso,
      message:
        'Local storage is active. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in AI Studio Secrets to connect Supabase Postgres.',
    };
  }

  if (testResult.tablesReady) {
    storeCache.isDatabaseConnected = true;
    storeCache.schemaConnectedAt = nowIso;
    saveLocalStore(storeCache);
    await syncPlatformSettingsToSupabase();
    const syncRes = await syncAllLocalUsersToSupabase();
    return {
      connected: true,
      isDatabaseConnected: true,
      supabaseConfigured: true,
      tablesReady: true,
      projectHost: testResult.projectHost,
      syncedUsersCount: syncRes.syncedCount,
      schemaConnectedAt: nowIso,
      message: `Connected to Supabase (${testResult.projectHost}) and linked with Frontend, Backend, and Admin Dashboard. All tables are active and synchronized.`,
    };
  }

  storeCache.isDatabaseConnected = false;
  saveLocalStore(storeCache);
  return {
    connected: testResult.connected,
    isDatabaseConnected: false,
    supabaseConfigured: true,
    tablesReady: false,
    projectHost: testResult.projectHost,
    syncedUsersCount: storeCache.users.length,
    schemaConnectedAt: storeCache.schemaConnectedAt || nowIso,
    message: testResult.message,
  };
}

export async function testSupabaseConnection(): Promise<{
  configured: boolean;
  connected: boolean;
  tablesReady: boolean;
  projectHost: string | null;
  hasServiceRoleKey: boolean;
  hasAnonKey: boolean;
  usingServiceRole: boolean;
  missingTables: string[];
  usersRowCount: number;
  usageRowCount: number;
  message: string;
}> {
  const details = resolveSupabaseDetails();
  if (!details.url || !details.key) {
    return {
      configured: false,
      connected: false,
      tablesReady: false,
      projectHost: details.projectHost,
      hasServiceRoleKey: details.hasServiceRoleKey,
      hasAnonKey: details.hasAnonKey,
      usingServiceRole: details.usingServiceRole,
      missingTables: [],
      usersRowCount: 0,
      usageRowCount: 0,
      message:
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) are not set yet. Add them in your AI Studio Project Secrets.',
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      configured: true,
      connected: false,
      tablesReady: false,
      projectHost: details.projectHost,
      hasServiceRoleKey: details.hasServiceRoleKey,
      hasAnonKey: details.hasAnonKey,
      usingServiceRole: details.usingServiceRole,
      missingTables: [],
      usersRowCount: 0,
      usageRowCount: 0,
      message: 'Invalid SUPABASE_URL format. Ensure it starts with https://<project-ref>.supabase.co',
    };
  }

  try {
    const [
      { count: usersCount, error: usersErr },
      { error: pwColErr },
      { count: logsCount, error: logsErr },
      { error: genErr },
      { error: settingsErr },
    ] = await Promise.all([
      supabase.from('registered_users').select('id', { count: 'exact' }).limit(1),
      supabase.from('registered_users').select('password_hash').limit(1),
      supabase.from('tool_usage_logs').select('id', { count: 'exact' }).limit(1),
      supabase.from('ai_generations').select('id').limit(1),
      supabase.from('platform_settings').select('id').limit(1),
    ]);

    const fmtErr = (e: { message?: string; code?: string; hint?: string } | null) =>
      e ? [e.code, e.message, e.hint].filter(Boolean).join(' ') || 'Query rejected' : '';

    const primaryErr = usersErr || logsErr || genErr || settingsErr;
    if (primaryErr && /invalid api key|jwt/i.test(`${primaryErr.message || ''} ${primaryErr.hint || ''}`)) {
      let anonNote = '';
      if (details.hasServiceRoleKey && details.hasAnonKey) {
        const rawAnon = readEnvInsensitive([
          'SUPABASE_ANON_KEY',
          'VITE_SUPABASE_ANON_KEY',
          'NEXT_PUBLIC_SUPABASE_ANON_KEY',
          'SUPABASE_KEY',
        ]);
        if (rawAnon) {
          try {
            const anonClient = createClient(details.url, rawAnon, { auth: { persistSession: false } });
            const { error: anonProbeErr } = await anonClient.from('registered_users').select('id').limit(1);
            anonNote =
              anonProbeErr && /invalid api key|jwt/i.test(anonProbeErr.message || '')
                ? ' Both SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ANON_KEY were rejected.'
                : ' SUPABASE_ANON_KEY appears valid, while SUPABASE_SERVICE_ROLE_KEY was rejected.';
          } catch {
            // ignore
          }
        }
      }
      return {
        configured: true,
        connected: false,
        tablesReady: false,
        projectHost: details.projectHost,
        hasServiceRoleKey: details.hasServiceRoleKey,
        hasAnonKey: details.hasAnonKey,
        usingServiceRole: details.usingServiceRole,
        missingTables: [],
        usersRowCount: 0,
        usageRowCount: 0,
        message: `Supabase (${details.projectHost}) rejected the API key (${fmtErr(primaryErr)}).${anonNote} Please verify SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ANON_KEY in Supabase Dashboard > Project Settings > API.`,
      };
    }

    const missingTables: string[] = [];
    if (usersErr) missingTables.push(`registered_users (${fmtErr(usersErr)})`);
    else if (pwColErr) missingTables.push(`registered_users.password_hash (${fmtErr(pwColErr)})`);
    if (logsErr) missingTables.push(`tool_usage_logs (${fmtErr(logsErr)})`);
    if (genErr) missingTables.push(`ai_generations (${fmtErr(genErr)})`);
    if (settingsErr) missingTables.push(`platform_settings (${fmtErr(settingsErr)})`);

    if (missingTables.length > 0) {
      const hasPermissionError = missingTables.some((m) => /\b42501\b|permission denied/i.test(m));
      const message = hasPermissionError
        ? `Supabase (${details.projectHost}) authenticated and all tables exist, but service_role needs table GRANT privileges (error 42501). Run the GRANT SQL block in your Supabase SQL Editor, then click Test Connection & Connect Database Schema.`
        : `Connected to Supabase (${details.projectHost}), but schema setup is needed (${missingTables[0]}). Open "Open SQL Schema to Copy" and run the updated SQL in your Supabase SQL Editor.`;
      return {
        configured: true,
        connected: true,
        tablesReady: false,
        projectHost: details.projectHost,
        hasServiceRoleKey: details.hasServiceRoleKey,
        hasAnonKey: details.hasAnonKey,
        usingServiceRole: details.usingServiceRole,
        missingTables,
        usersRowCount: usersCount ?? 0,
        usageRowCount: logsCount ?? 0,
        message,
      };
    }

    storeCache.isDatabaseConnected = true;
    storeCache.schemaConnectedAt = new Date().toISOString();
    saveLocalStore(storeCache);
    await syncPlatformSettingsToSupabase();

    return {
      configured: true,
      connected: true,
      tablesReady: true,
      projectHost: details.projectHost,
      hasServiceRoleKey: details.hasServiceRoleKey,
      hasAnonKey: details.hasAnonKey,
      usingServiceRole: details.usingServiceRole,
      missingTables: [],
      usersRowCount: usersCount ?? 0,
      usageRowCount: logsCount ?? 0,
      message: `Successfully linked to Supabase (${details.projectHost}). All 4 tables (registered_users, tool_usage_logs, ai_generations, platform_settings) are active.`,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      tablesReady: false,
      projectHost: details.projectHost,
      hasServiceRoleKey: details.hasServiceRoleKey,
      hasAnonKey: details.hasAnonKey,
      usingServiceRole: details.usingServiceRole,
      missingTables: [],
      usersRowCount: 0,
      usageRowCount: 0,
      message: err instanceof Error ? err.message : 'Unable to reach Supabase project URL.',
    };
  }
}

export function getPublicPlatformConfigSummary(): {
  limits: { freeMaxVideoUploadMB: number; premiumMaxVideoUploadMB: number };
  advertising?: {
    nativeMode: 'TEST' | 'LIVE';
    nativeEnabled: boolean;
    bannerMode: 'TEST' | 'LIVE';
    bannerEnabled: boolean;
    publisherCodes?: BackendAdPublisherCodes | null;
    publisherCodesSource?: 'backend_env' | 'default';
  };
  isDatabaseConnected: boolean;
  supabaseConnected: boolean;
  isCustomAdminPasscode: boolean;
} {
  const sb = getSupabaseStatusSummary();
  const isDb = Boolean(storeCache.isDatabaseConnected || storeCache.schemaConnectedAt || sb.configured);
  const envDefaults = getBackendAdEnvDefaults();
  const pub = getBackendAdPublisherCodes();
  const ad = getPlatformAdSettings();
  const shouldExposeBackendAdvertising = envDefaults.hasAnyBackendAdEnv || ad.overridden || pub.hasEnvVar;

  return {
    limits: getPlatformLimits(),
    ...(shouldExposeBackendAdvertising
      ? {
          advertising: {
            nativeMode: ad.nativeMode,
            nativeEnabled: ad.nativeEnabled,
            bannerMode: ad.bannerMode,
            bannerEnabled: ad.bannerEnabled,
            ...(pub.hasEnvVar
              ? {
                  publisherCodes: pub.codes,
                  publisherCodesSource: 'backend_env' as const,
                }
              : {}),
          },
        }
      : {}),
    isDatabaseConnected: isDb,
    supabaseConnected: Boolean(storeCache.isDatabaseConnected && sb.configured),
    isCustomAdminPasscode: isCustomAdminPasscodeSet(),
  };
}

export async function getAdminDashboardData(): Promise<{
  isDatabaseConnected: boolean;
  isCustomAdminPasscode: boolean;
  supabaseConnected: boolean;
  supabaseProjectHost: string | null;
  schemaConnectedAt: string | null;
  registeredUsers: RegisteredUserRecord[];
  toolUsageAnalysis: ToolUsageSummary[];
  recentUsageEvents: ToolUsageEvent[];
  limits: {
    freeMaxVideoUploadMB: number;
    premiumMaxVideoUploadMB: number;
  };
  totals: {
    totalRegisteredUsers: number;
    totalToolUses: number;
    totalCompletedToolJobs: number;
    mostPopularTool: string;
  };
}> {
  const supabase = getSupabaseClient();
  let supabaseConnected = false;
  let supabaseProjectHost: string | null = null;
  let authoritativeUserCount: number | null = null;

  const env = resolveSupabaseEnv();
  if (env) {
    try {
      supabaseProjectHost = new URL(env.url).host;
    } catch {
      supabaseProjectHost = null;
    }
  } else {
    const details = resolveSupabaseDetails();
    supabaseProjectHost = details.projectHost;
  }

  if (supabase) {
    try {
      const [{ rows: sbUsers, error: sbErr }, { count: exactCount }] = await Promise.all([
        fetchAllRegisteredUsersFromSupabase(supabase),
        supabase.from('registered_users').select('id', { count: 'exact', head: true }),
      ]);

      if (!sbErr && Array.isArray(sbUsers)) {
        supabaseConnected = true;
        storeCache.isDatabaseConnected = true;
        if (typeof exactCount === 'number') {
          authoritativeUserCount = exactCount;
        }
        for (const row of sbUsers) {
          if (!row.email) continue;
          const emailLower = String(row.email).toLowerCase();
          if (LEGACY_DEMO_EMAILS.has(emailLower)) continue;
          const existingIdx = storeCache.users.findIndex((u) => u.email.toLowerCase() === emailLower);
          const mapped: StoredUserRecord = {
            id: String(row.id || `sb-${Date.now()}`),
            fullName: String(row.full_name || emailLower.split('@')[0]),
            email: emailLower,
            plan: row.plan === 'pro' ? 'pro' : 'free',
            toolsUsedCount: Number(row.tools_used_count || 0),
            createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
            lastActiveAt: row.last_active_at ? new Date(row.last_active_at).toISOString() : new Date().toISOString(),
            ...(row.password_hash ? { passwordHash: String(row.password_hash) } : {}),
          };
          if (existingIdx >= 0) {
            storeCache.users[existingIdx] = {
              ...storeCache.users[existingIdx],
              ...mapped,
              passwordHash: storeCache.users[existingIdx].passwordHash || mapped.passwordHash,
              toolsUsedCount: Math.max(storeCache.users[existingIdx].toolsUsedCount, mapped.toolsUsedCount),
            };
          } else {
            storeCache.users.push(mapped);
          }
        }
      }

      const { data: sbLogs, error: logsErr } = await supabase
        .from('tool_usage_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);

      if (!logsErr && Array.isArray(sbLogs) && sbLogs.length > 0) {
        supabaseConnected = true;
        storeCache.isDatabaseConnected = true;
        for (const log of sbLogs) {
          if (log.details && LEGACY_DEMO_DETAILS.has(String(log.details))) continue;
          const norm = normalizeToolId(String(log.tool_id || log.tool_name || ''));
          if (!norm) continue;
          const logId = String(log.id || '');
          const alreadyInEvents = storeCache.usageEvents.some((e) => e.id === logId);
          if (!alreadyInEvents) {
            storeCache.usageEvents.push({
              id: logId || crypto.randomUUID(),
              toolId: norm.toolId,
              toolName: norm.toolName,
              action: log.action === 'completed' ? 'completed' : 'opened',
              userEmail: String(log.user_email || 'user@vidoclip.com'),
              userName: String(log.user_name || 'Registered User'),
              details: log.details ? String(log.details) : undefined,
              createdAt: log.created_at ? new Date(log.created_at).toISOString() : new Date().toISOString(),
            });
          }
        }
        storeCache.usageEvents.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        storeCache.usageEvents = storeCache.usageEvents.slice(0, 100);
      }

      saveLocalStore(storeCache);
    } catch (err) {
      console.warn('Supabase fetch warning:', err);
    }
  } else {
    saveLocalStore(storeCache);
  }

  let grandTotalUses = 0;
  let grandTotalCompleted = 0;

  const rawSummaries = PLATFORM_TOOLS_CATALOG.map((tool) => {
    const c = storeCache.toolCounters[tool.toolId] || {
      openedCount: 0,
      completedCount: 0,
      uniqueEmails: [],
      lastUsedAt: null,
    };
    const totalUses = c.openedCount + c.completedCount;
    grandTotalUses += totalUses;
    grandTotalCompleted += c.completedCount;

    return {
      toolId: tool.toolId,
      toolName: tool.toolName,
      category: tool.category,
      totalUses,
      openedCount: c.openedCount,
      completedCount: c.completedCount,
      uniqueUsersCount: c.uniqueEmails.length,
      percentageShare: 0,
      lastUsedAt: c.lastUsedAt,
    };
  });

  const toolUsageAnalysis: ToolUsageSummary[] = rawSummaries
    .map((item) => ({
      ...item,
      percentageShare:
        grandTotalUses > 0 ? Math.round((item.totalUses / grandTotalUses) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.totalUses - a.totalUses);

  const mostPopularTool =
    grandTotalUses > 0 && toolUsageAnalysis.length > 0
      ? toolUsageAnalysis[0].toolName
      : 'No tool usage yet';

  const currentLimits = getPlatformLimits();

  return {
    isDatabaseConnected: Boolean(
      storeCache.isDatabaseConnected || storeCache.schemaConnectedAt || supabaseConnected
    ),
    isCustomAdminPasscode: isCustomAdminPasscodeSet(),
    supabaseConnected,
    supabaseProjectHost,
    schemaConnectedAt: storeCache.schemaConnectedAt || null,
    registeredUsers: storeCache.users.map(sanitizeUser),
    toolUsageAnalysis,
    recentUsageEvents: storeCache.usageEvents.slice(0, 30),
    limits: currentLimits,
    totals: {
      totalRegisteredUsers:
        authoritativeUserCount !== null ? Math.max(authoritativeUserCount, storeCache.users.length) : storeCache.users.length,
      totalToolUses: grandTotalUses,
      totalCompletedToolJobs: grandTotalCompleted,
      mostPopularTool,
    },
  };
}

export async function syncAllLocalUsersToSupabase(): Promise<{
  syncedCount: number;
  syncedLogsCount: number;
  supabaseConfigured: boolean;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      syncedCount: 0,
      syncedLogsCount: 0,
      supabaseConfigured: false,
      error:
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) are not set in environment variables yet.',
    };
  }

  try {
    await syncPlatformSettingsToSupabase();

    const payload = storeCache.users.map((u) => ({
      full_name: u.fullName,
      email: u.email,
      plan: u.plan,
      tools_used_count: u.toolsUsedCount,
      created_at: u.createdAt,
      last_active_at: u.lastActiveAt,
      ...(u.passwordHash ? { password_hash: u.passwordHash } : {}),
    }));

    if (payload.length > 0) {
      const { error } = await supabase.from('registered_users').upsert(payload, {
        onConflict: 'email',
      });
      if (error) {
        return {
          syncedCount: 0,
          syncedLogsCount: 0,
          supabaseConfigured: true,
          error: error.message,
        };
      }
    }

    let syncedLogsCount = 0;
    const recentLogs = storeCache.usageEvents
      .slice(0, 100)
      .filter((evt) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(evt.id))
      .map((evt) => ({
        id: evt.id,
        tool_id: evt.toolId,
        tool_name: evt.toolName,
        action: evt.action,
        user_email: evt.userEmail,
        user_name: evt.userName,
        details: evt.details || null,
        created_at: evt.createdAt,
      }));

    if (recentLogs.length > 0) {
      const { error: logErr } = await supabase
        .from('tool_usage_logs')
        .upsert(recentLogs, { onConflict: 'id' });
      if (!logErr) {
        syncedLogsCount = recentLogs.length;
      }
    }

    return {
      syncedCount: payload.length,
      syncedLogsCount,
      supabaseConfigured: true,
    };
  } catch (err) {
    return {
      syncedCount: 0,
      syncedLogsCount: 0,
      supabaseConfigured: true,
      error: err instanceof Error ? err.message : 'Failed to sync with Supabase',
    };
  }
}
