import fs from 'fs';
import os from 'os';
import path from 'path';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { requireConfiguredSupabaseClient, resolveSupabaseEnv } from './supabaseStore';

export type AiJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface AiGenerationRecord {
  id: string;
  userId: string;
  toolType: 'ai-image' | 'ai-image-edit' | 'bg-remove' | 'bg-replace' | 'ai-video' | 'ai-text' | 'ai-audio';
  modelName: string;
  provider: string;
  license: string;
  originalPrompt: string;
  enhancedPrompt?: string;
  status: AiJobStatus;
  progress: number;
  statusMessage: string;
  outputUrl?: string;
  mimeType?: string;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

interface PersistedAiHistory {
  generations: AiGenerationRecord[];
  dailyUsageCount: Record<string, number>;
  cloudflareNeuronsByDate?: Record<string, number>;
  cloudflareExhaustedDate?: string;
  cloudflareFairUseByDate?: Record<string, Record<string, number>>;
}

export interface CloudflareQuotaSummary {
  configured: boolean;
  dailyNeuronLimit: number;
  neuronsUsedToday: number;
  neuronsRemaining: number;
  percentUsed: number;
  exhausted: boolean;
  resetAtUtc: string;
  resetsInLabel: string;
  estimatedNeuronsPerImage: number;
  fairUsePerIpDailyLimit: number;
  fairUsePerAccountDailyLimit: number;
}

const CLOUDFLARE_DAILY_NEURON_LIMIT = 10000;
const CF_FAIR_USE_IP_DAILY_LIMIT = Math.max(2, Number(process.env.CF_FAIR_USE_IP_DAILY_LIMIT || 12));
const CF_FAIR_USE_ACCOUNT_DAILY_LIMIT = Math.max(
  3,
  Number(process.env.CF_FAIR_USE_ACCOUNT_DAILY_LIMIT || 20)
);

// Short-window in-memory deduplication & cooldown map to stop accidental double-clicks/bursts
const recentCfRequestLocks = new Map<string, number>();
const actorLastCfRequestAt = new Map<string, number>();

export const VIDOCLIP_STORAGE_BUCKET = 'vidoclip-outputs';

function resolveWritableDataDir(): string {
  const preferred = path.resolve(process.cwd(), 'data');
  try {
    if (!fs.existsSync(preferred)) fs.mkdirSync(preferred, { recursive: true });
    fs.accessSync(preferred, fs.constants.W_OK);
    return preferred;
  } catch {
    const fallback = path.join(os.tmpdir(), 'vidoclip-data');
    if (!fs.existsSync(fallback)) fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

const DATA_DIR = resolveWritableDataDir();
const AI_HISTORY_FILE = path.join(DATA_DIR, 'ai_generations.json');
const OUTPUTS_DIR = path.join(DATA_DIR, 'ai_outputs');

// In-memory store for active async video jobs & fast polling (buffers stored in temp/disk outputs safely)
const activeJobBuffers = new Map<string, { buffer: Buffer; mimeType: string; filename: string }>();

function getSupabase(): SupabaseClient | null {
  const env = resolveSupabaseEnv();
  if (!env) return null;
  try {
    return createClient(env.url, env.key, { auth: { persistSession: false } });
  } catch {
    return null;
  }
}

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(OUTPUTS_DIR)) fs.mkdirSync(OUTPUTS_DIR, { recursive: true });
}

function loadHistory(): PersistedAiHistory {
  try {
    ensureDirs();
    if (fs.existsSync(AI_HISTORY_FILE)) {
      const raw = fs.readFileSync(AI_HISTORY_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedAiHistory;
      if (parsed && Array.isArray(parsed.generations)) {
        return {
          generations: parsed.generations,
          dailyUsageCount: parsed.dailyUsageCount || {},
          cloudflareNeuronsByDate: parsed.cloudflareNeuronsByDate || {},
          cloudflareExhaustedDate: parsed.cloudflareExhaustedDate || undefined,
          cloudflareFairUseByDate: parsed.cloudflareFairUseByDate || {},
        };
      }
    }
  } catch {
    // ignore
  }
  return {
    generations: [],
    dailyUsageCount: {},
    cloudflareNeuronsByDate: {},
    cloudflareFairUseByDate: {},
  };
}

function saveHistory(data: PersistedAiHistory) {
  try {
    ensureDirs();
    fs.writeFileSync(AI_HISTORY_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Failed to persist AI generation history:', err);
  }
}

let historyCache: PersistedAiHistory = loadHistory();

function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getNextUtcMidnightReset(): { iso: string; label: string } {
  const now = new Date();
  const nextMidnight = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0)
  );
  const diffMs = Math.max(0, nextMidnight.getTime() - now.getTime());
  const totalMinutes = Math.ceil(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return {
    iso: nextMidnight.toISOString(),
    label: `00:00 UTC (in ${hours}h ${mins}m)`,
  };
}

export function estimateCloudflareImageNeurons(
  modelId: string,
  steps = 4,
  width = 1024,
  height = 1024,
  variations = 1
): number {
  const safeVars = Math.max(1, Math.min(2, Math.round(variations || 1)));
  if (modelId === '@cf/black-forest-labs/flux-1-schnell') {
    const safeSteps = Math.max(1, Math.min(8, Math.round(steps || 4)));
    const tiles = Math.max(1, Math.ceil((1024 * 1024) / (512 * 512))); // FLUX.1-schnell outputs 1024x1024 (4 tiles)
    const perImage = tiles * 4.8 + safeSteps * tiles * 9.6;
    return Math.ceil(perImage) * safeVars;
  }
  if (modelId === '@cf/black-forest-labs/flux-2-klein-4b') {
    const tiles = Math.max(1, Math.ceil((width * height) / (512 * 512)));
    const perImage = tiles * 4.8 + 4 * tiles * 10.5;
    return Math.ceil(perImage) * safeVars;
  }
  const tiles = Math.max(1, Math.ceil((width * height) / (512 * 512)));
  return Math.ceil(tiles * 4.8 + 20 * tiles * 9.6) * safeVars;
}

export function getCloudflareQuotaSummary(configured: boolean): CloudflareQuotaSummary {
  const today = getTodayKey();
  const used = Math.round(historyCache.cloudflareNeuronsByDate?.[today] || 0);
  const markedExhausted = historyCache.cloudflareExhaustedDate === today;
  const remaining = markedExhausted ? 0 : Math.max(0, CLOUDFLARE_DAILY_NEURON_LIMIT - used);
  const reset = getNextUtcMidnightReset();
  return {
    configured,
    dailyNeuronLimit: CLOUDFLARE_DAILY_NEURON_LIMIT,
    neuronsUsedToday: used,
    neuronsRemaining: remaining,
    percentUsed: Math.min(100, Math.round((used / CLOUDFLARE_DAILY_NEURON_LIMIT) * 100)),
    exhausted: markedExhausted || remaining < 173,
    resetAtUtc: reset.iso,
    resetsInLabel: reset.label,
    estimatedNeuronsPerImage: 173,
    fairUsePerIpDailyLimit: CF_FAIR_USE_IP_DAILY_LIMIT,
    fairUsePerAccountDailyLimit: CF_FAIR_USE_ACCOUNT_DAILY_LIMIT,
  };
}

export function checkCloudflareFairUseAndReserve(params: {
  ip: string;
  userId: string;
  fingerprint: string;
  estimatedNeurons: number;
  variations: number;
}): { ok: true; commit: (actualNeurons?: number) => void } | { ok: false; status: number; message: string } {
  const today = getTodayKey();
  const reset = getNextUtcMidnightReset();
  const now = Date.now();

  // Clean up stale short-window locks
  for (const [k, ts] of recentCfRequestLocks.entries()) {
    if (now - ts > 15000) recentCfRequestLocks.delete(k);
  }
  for (const [k, ts] of actorLastCfRequestAt.entries()) {
    if (now - ts > 60000) actorLastCfRequestAt.delete(k);
  }

  const actorKey = params.userId && params.userId !== 'anonymous' ? `acct:${params.userId}` : `ip:${params.ip}`;
  const dedupeKey = `${actorKey}|${params.fingerprint}`;
  const lastSame = recentCfRequestLocks.get(dedupeKey);
  if (lastSame && now - lastSame < 12000) {
    return {
      ok: false,
      status: 429,
      message: 'Duplicate request blocked to avoid accidental repeated generations. Please wait a few seconds before submitting the exact same prompt again.',
    };
  }

  const lastAny = actorLastCfRequestAt.get(actorKey);
  if (lastAny && now - lastAny < 4000) {
    return {
      ok: false,
      status: 429,
      message: 'Please wait a few seconds between image requests to preserve the shared daily AI allowance.',
    };
  }

  const usedNeurons = Math.round(historyCache.cloudflareNeuronsByDate?.[today] || 0);
  if (
    historyCache.cloudflareExhaustedDate === today ||
    usedNeurons + params.estimatedNeurons > CLOUDFLARE_DAILY_NEURON_LIMIT
  ) {
    return {
      ok: false,
      status: 429,
      message: `Shared website daily AI allowance (10,000 Neurons/day) is exhausted for today. Resets at ${reset.label}.`,
    };
  }

  const dayMap = historyCache.cloudflareFairUseByDate?.[today] || {};
  const ipKey = `ip:${params.ip || 'unknown'}`;
  const ipUsed = dayMap[ipKey] || 0;
  if (ipUsed + params.variations > CF_FAIR_USE_IP_DAILY_LIMIT) {
    return {
      ok: false,
      status: 429,
      message: `Fair-use limit reached for this network (${CF_FAIR_USE_IP_DAILY_LIMIT} Cloudflare images/day per IP) to keep the shared daily 10,000-Neuron pool available for all visitors. Resets at ${reset.label}.`,
    };
  }

  if (params.userId && params.userId !== 'anonymous') {
    const acctKey = `acct:${params.userId}`;
    const acctUsed = dayMap[acctKey] || 0;
    if (acctUsed + params.variations > CF_FAIR_USE_ACCOUNT_DAILY_LIMIT) {
      return {
        ok: false,
        status: 429,
        message: `Fair-use limit reached for your account (${CF_FAIR_USE_ACCOUNT_DAILY_LIMIT} Cloudflare images/day per account). Resets at ${reset.label}.`,
      };
    }
  }

  recentCfRequestLocks.set(dedupeKey, now);
  actorLastCfRequestAt.set(actorKey, now);

  const commit = (actualNeurons?: number) => {
    const neuronsToAdd = Math.max(0, Math.round(actualNeurons ?? params.estimatedNeurons));
    if (!historyCache.cloudflareNeuronsByDate) historyCache.cloudflareNeuronsByDate = {};
    if (!historyCache.cloudflareFairUseByDate) historyCache.cloudflareFairUseByDate = {};
    if (!historyCache.cloudflareFairUseByDate[today]) historyCache.cloudflareFairUseByDate[today] = {};

    // Prune older days (> 3 days) so JSON stays small
    for (const dateKey of Object.keys(historyCache.cloudflareNeuronsByDate)) {
      if (dateKey < today) delete historyCache.cloudflareNeuronsByDate[dateKey];
    }
    for (const dateKey of Object.keys(historyCache.cloudflareFairUseByDate)) {
      if (dateKey < today) delete historyCache.cloudflareFairUseByDate[dateKey];
    }

    historyCache.cloudflareNeuronsByDate[today] =
      (historyCache.cloudflareNeuronsByDate[today] || 0) + neuronsToAdd;
    historyCache.cloudflareFairUseByDate[today][ipKey] =
      (historyCache.cloudflareFairUseByDate[today][ipKey] || 0) + params.variations;
    if (params.userId && params.userId !== 'anonymous') {
      const acctKey = `acct:${params.userId}`;
      historyCache.cloudflareFairUseByDate[today][acctKey] =
        (historyCache.cloudflareFairUseByDate[today][acctKey] || 0) + params.variations;
    }
    saveHistory(historyCache);
  };

  return { ok: true, commit };
}

export function markCloudflareQuotaExhaustedToday() {
  const today = getTodayKey();
  historyCache.cloudflareExhaustedDate = today;
  if (!historyCache.cloudflareNeuronsByDate) historyCache.cloudflareNeuronsByDate = {};
  historyCache.cloudflareNeuronsByDate[today] = Math.max(
    historyCache.cloudflareNeuronsByDate[today] || 0,
    CLOUDFLARE_DAILY_NEURON_LIMIT
  );
  saveHistory(historyCache);
}

export function getDailyAiUsageSummary() {
  const today = getTodayKey();
  const usedToday = historyCache.dailyUsageCount[today] || 0;
  const maxDailyFreeGenerations = Number(process.env.AI_DAILY_LIMIT || 120);
  return {
    date: today,
    usedToday,
    limit: maxDailyFreeGenerations,
    remaining: Math.max(0, maxDailyFreeGenerations - usedToday),
  };
}

export function incrementDailyAiUsage(): number {
  const today = getTodayKey();
  historyCache.dailyUsageCount[today] = (historyCache.dailyUsageCount[today] || 0) + 1;
  saveHistory(historyCache);
  return historyCache.dailyUsageCount[today];
}

export function saveOutputFileToDisk(jobId: string, buffer: Buffer, ext: string): string {
  ensureDirs();
  const safeId = jobId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeExt = ext.replace(/[^a-zA-Z0-9.]/g, '');
  const filename = `${safeId}${safeExt}`;
  const fullPath = path.resolve(OUTPUTS_DIR, filename);
  if (!fullPath.startsWith(OUTPUTS_DIR + path.sep)) {
    throw new Error('Invalid output path');
  }
  fs.writeFileSync(fullPath, buffer);
  return `/api/ai/outputs/${filename}`;
}

export function resolveOutputDiskFile(filename: string): string | null {
  const cleanName = path.basename(filename).replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!cleanName) return null;
  const fullPath = path.resolve(OUTPUTS_DIR, cleanName);
  if (!fullPath.startsWith(OUTPUTS_DIR + path.sep)) return null;
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}

function inferMimeTypeFromExt(extOrFilename: string): string {
  const lower = extOrFilename.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.opus')) return 'audio/opus';
  if (lower.endsWith('.aac')) return 'audio/aac';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/png';
}

let storageBucketReadyPromise: Promise<boolean> | null = null;

async function ensureStorageBucket(supabase: SupabaseClient): Promise<boolean> {
  if (!storageBucketReadyPromise) {
    storageBucketReadyPromise = (async () => {
      try {
        const { data, error } = await supabase.storage.getBucket(VIDOCLIP_STORAGE_BUCKET);
        if (!error && data) return true;
        const { error: createErr } = await supabase.storage.createBucket(VIDOCLIP_STORAGE_BUCKET, {
          public: false,
          fileSizeLimit: 100 * 1024 * 1024,
        });
        if (createErr && !String(createErr.message || '').toLowerCase().includes('already exists')) {
          storageBucketReadyPromise = null;
          return false;
        }
        return true;
      } catch {
        storageBucketReadyPromise = null;
        return false;
      }
    })();
  }
  return storageBucketReadyPromise;
}

export async function saveOutputFileToDurableStorage(
  jobId: string,
  buffer: Buffer,
  ext: string,
  mimeType?: string
): Promise<string> {
  const outputUrl = saveOutputFileToDisk(jobId, buffer, ext);
  const filename = path.basename(outputUrl);
  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const bucketOk = await ensureStorageBucket(supabase);
    if (!bucketOk) {
      throw new Error(
        `Failed to prepare Supabase Storage bucket "${VIDOCLIP_STORAGE_BUCKET}" for durable file output.`
      );
    }
    const contentType = mimeType || inferMimeTypeFromExt(filename);
    const { error } = await supabase.storage
      .from(VIDOCLIP_STORAGE_BUCKET)
      .upload(`outputs/${filename}`, buffer, {
        contentType,
        upsert: true,
      });
    if (error) {
      console.error('[Storage] Supabase upload failed:', error.message);
      throw new Error(`Failed to save generated output to Supabase Storage: ${error.message}`);
    }
  }
  return outputUrl;
}

export async function resolveOutputAssetBuffer(
  filename: string
): Promise<{ buffer: Buffer; mimeType: string; filename: string; source: 'disk' | 'supabase' } | null> {
  const cleanName = path.basename(filename).replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!cleanName) return null;

  const diskPath = resolveOutputDiskFile(cleanName);
  if (diskPath) {
    try {
      const buffer = await fs.promises.readFile(diskPath);
      return {
        buffer,
        mimeType: inferMimeTypeFromExt(cleanName),
        filename: cleanName,
        source: 'disk',
      };
    } catch {
      // Fall through to durable Supabase storage lookup
    }
  }

  const supabase = getSupabase();
  if (supabase) {
    try {
      const { data, error } = await supabase.storage
        .from(VIDOCLIP_STORAGE_BUCKET)
        .download(`outputs/${cleanName}`);
      if (!error && data) {
        const arrayBuf = await data.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);
        try {
          ensureDirs();
          const cachePath = path.resolve(OUTPUTS_DIR, cleanName);
          if (cachePath.startsWith(OUTPUTS_DIR + path.sep)) {
            await fs.promises.writeFile(cachePath, buffer);
          }
        } catch {
          // Ignore local cache warm failures on ephemeral/read-only disks
        }
        return {
          buffer,
          mimeType: data.type || inferMimeTypeFromExt(cleanName),
          filename: cleanName,
          source: 'supabase',
        };
      }
    } catch {
      // Ignore storage read error
    }
  }

  return null;
}

export async function checkOutputAssetExists(filename: string): Promise<boolean> {
  const cleanName = path.basename(filename).replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!cleanName) return false;
  if (resolveOutputDiskFile(cleanName)) return true;

  const supabase = getSupabase();
  if (!supabase) return false;
  try {
    const { data, error } = await supabase.storage
      .from(VIDOCLIP_STORAGE_BUCKET)
      .list('outputs', { search: cleanName, limit: 5 });
    if (error || !Array.isArray(data)) return false;
    return data.some((item) => item.name === cleanName);
  } catch {
    return false;
  }
}

export function setActiveJobBuffer(
  jobId: string,
  buffer: Buffer,
  mimeType: string,
  filename: string
) {
  activeJobBuffers.set(jobId, { buffer, mimeType, filename });
  // Keep active cache bounded to last 20 items
  if (activeJobBuffers.size > 20) {
    const oldestKey = activeJobBuffers.keys().next().value;
    if (oldestKey) activeJobBuffers.delete(oldestKey);
  }
}

export function getActiveJobBuffer(jobId: string) {
  return activeJobBuffers.get(jobId) || null;
}

function mapSupabaseAiGenerationRow(row: Record<string, unknown>): AiGenerationRecord {
  const status = (row.status || 'completed') as AiJobStatus;
  return {
    id: String(row.id || ''),
    userId: String(row.user_id || 'anonymous'),
    toolType: (row.tool_type || 'ai-image') as AiGenerationRecord['toolType'],
    modelName: String(row.model_name || ''),
    provider: String(row.provider || ''),
    license: String(row.license || ''),
    originalPrompt: String(row.original_prompt || ''),
    enhancedPrompt: row.enhanced_prompt ? String(row.enhanced_prompt) : undefined,
    status,
    progress: status === 'failed' ? 0 : 100,
    statusMessage: status === 'failed' ? 'Failed' : 'Completed',
    outputUrl: row.output_url ? String(row.output_url) : undefined,
    mimeType: row.mime_type ? String(row.mime_type) : undefined,
    errorMessage: row.error_message ? String(row.error_message) : undefined,
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

export async function recordAiGeneration(
  record: Omit<AiGenerationRecord, 'createdAt' | 'updatedAt'> & {
    createdAt?: string;
    updatedAt?: string;
  }
): Promise<AiGenerationRecord> {
  const now = new Date().toISOString();
  const fullRecord: AiGenerationRecord = {
    ...record,
    createdAt: record.createdAt || now,
    updatedAt: record.updatedAt || now,
  };

  const existingIdx = historyCache.generations.findIndex((g) => g.id === fullRecord.id);
  if (existingIdx >= 0) {
    historyCache.generations[existingIdx] = fullRecord;
  } else {
    historyCache.generations.unshift(fullRecord);
    if (historyCache.generations.length > 150) {
      historyCache.generations = historyCache.generations.slice(0, 150);
    }
  }
  saveHistory(historyCache);

  const supabase = requireConfiguredSupabaseClient();
  if (supabase) {
    const { error } = await supabase.from('ai_generations').upsert(
      {
        id: fullRecord.id,
        user_id: fullRecord.userId,
        tool_type: fullRecord.toolType,
        model_name: fullRecord.modelName,
        provider: fullRecord.provider,
        license: fullRecord.license,
        original_prompt: fullRecord.originalPrompt,
        enhanced_prompt: fullRecord.enhancedPrompt || null,
        output_url: fullRecord.outputUrl || null,
        mime_type: fullRecord.mimeType || null,
        status: fullRecord.status,
        error_message: fullRecord.errorMessage || null,
        created_at: fullRecord.createdAt,
        updated_at: fullRecord.updatedAt,
      },
      { onConflict: 'id' }
    );
    if (error) {
      console.error('[Supabase] ai_generations upsert failed:', error.message);
      throw new Error(`Failed to persist AI generation record to database: ${error.message}`);
    }
  }

  return fullRecord;
}

export async function updateAiGenerationStatus(
  id: string,
  patch: Partial<AiGenerationRecord>
): Promise<AiGenerationRecord | null> {
  let idx = historyCache.generations.findIndex((g) => g.id === id);
  let baseRecord = idx >= 0 ? historyCache.generations[idx] : await resolveAiGenerationById(id);
  if (!baseRecord) return null;

  const nowIso = new Date().toISOString();
  const updated: AiGenerationRecord = {
    ...baseRecord,
    ...patch,
    updatedAt: nowIso,
  };
  if (idx >= 0) {
    historyCache.generations[idx] = updated;
  } else {
    historyCache.generations.unshift(updated);
    if (historyCache.generations.length > 150) {
      historyCache.generations = historyCache.generations.slice(0, 150);
    }
  }
  saveHistory(historyCache);

  const supabase = requireConfiguredSupabaseClient();
  if (supabase && (patch.status === 'completed' || patch.status === 'failed')) {
    const { error } = await supabase
      .from('ai_generations')
      .update({
        status: updated.status,
        output_url: updated.outputUrl || null,
        mime_type: updated.mimeType || null,
        error_message: updated.errorMessage || null,
        model_name: updated.modelName,
        provider: updated.provider,
        updated_at: nowIso,
      })
      .eq('id', id);
    if (error) {
      console.error('[Supabase] ai_generations status update failed:', error.message);
      throw new Error(`Failed to update AI generation status in database: ${error.message}`);
    }
  }

  return updated;
}

export async function hydrateAiHistoryFromSupabase(): Promise<boolean> {
  const supabase = getSupabase();
  if (!supabase) return false;
  try {
    const { data, error } = await supabase
      .from('ai_generations')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error || !Array.isArray(data)) return false;

    for (const row of data) {
      if (!row.id) continue;
      const idStr = String(row.id);
      if (historyCache.generations.some((g) => g.id === idStr)) continue;
      historyCache.generations.push(mapSupabaseAiGenerationRow(row as Record<string, unknown>));
    }
    historyCache.generations.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    historyCache.generations = historyCache.generations.slice(0, 150);
    saveHistory(historyCache);
    return true;
  } catch {
    return false;
  }
}

export async function syncAiGenerationsToSupabase(): Promise<number> {
  const supabase = getSupabase();
  if (!supabase || historyCache.generations.length === 0) return 0;
  try {
    const payload = historyCache.generations.slice(0, 50).map((g) => ({
      id: g.id,
      user_id: g.userId,
      tool_type: g.toolType,
      model_name: g.modelName,
      provider: g.provider,
      license: g.license,
      original_prompt: g.originalPrompt,
      enhanced_prompt: g.enhancedPrompt || null,
      output_url: g.outputUrl || null,
      mime_type: g.mimeType || null,
      status: g.status,
      error_message: g.errorMessage || null,
      created_at: g.createdAt,
      updated_at: g.updatedAt,
    }));
    const { error } = await supabase.from('ai_generations').upsert(payload, { onConflict: 'id' });
    return error ? 0 : payload.length;
  } catch {
    return 0;
  }
}

export function getAiGenerationById(id: string): AiGenerationRecord | null {
  return historyCache.generations.find((g) => g.id === id) || null;
}

export async function resolveAiGenerationById(id: string): Promise<AiGenerationRecord | null> {
  const cleanId = id.trim();
  if (!cleanId) return null;
  const cached = historyCache.generations.find((g) => g.id === cleanId);
  if (cached) return cached;

  const supabase = requireConfiguredSupabaseClient();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('ai_generations')
    .select('*')
    .eq('id', cleanId)
    .maybeSingle();

  if (error) {
    console.error('[Supabase] resolveAiGenerationById query failed:', error.message);
    throw new Error(`Failed to fetch AI generation record: ${error.message}`);
  }
  if (!data || !data.id) return null;

  return mapSupabaseAiGenerationRow(data as Record<string, unknown>);
}

export function listRecentAiGenerations(userId?: string, limit = 30): AiGenerationRecord[] {
  const filtered = userId
    ? historyCache.generations.filter((g) => g.userId === userId)
    : historyCache.generations;
  return filtered.slice(0, limit);
}

export async function listScopedAiGenerations(userId?: string, limit = 30): Promise<AiGenerationRecord[]> {
  const supabase = requireConfiguredSupabaseClient();
  if (!supabase) {
    return listRecentAiGenerations(userId, limit);
  }

  let query = supabase
    .from('ai_generations')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (userId) {
    query = query.eq('user_id', userId);
  }

  const { data, error } = await query;
  if (error) {
    console.error('[Supabase] listScopedAiGenerations query failed:', error.message);
    throw new Error(`Failed to fetch AI generation history: ${error.message}`);
  }

  const byId = new Map<string, AiGenerationRecord>();
  if (Array.isArray(data)) {
    for (const row of data) {
      if (!row?.id) continue;
      const mapped = mapSupabaseAiGenerationRow(row as Record<string, unknown>);
      byId.set(mapped.id, mapped);
    }
  }
  for (const local of historyCache.generations) {
    if (userId && local.userId !== userId) continue;
    if (!byId.has(local.id)) {
      byId.set(local.id, local);
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, limit);
}
