import fs from 'fs';
import os from 'os';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';
import crypto from 'crypto';
import { execFile, spawn, ChildProcess } from 'child_process';
import { promisify } from 'util';
import type { Request, Response } from 'express';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getFfmpegPath, getFfprobePath } from './mediaBinaries';
import { resolveSupabaseEnv } from './supabaseStore';
import { VIDOCLIP_STORAGE_BUCKET } from './aiHistoryStore';

const execFileAsync = promisify(execFile);

const YOUTUBE_TMP_DIR = path.resolve(os.tmpdir(), 'vidoclip-youtube-module');
const SOURCE_TTL_MS = 30 * 60 * 1000; // 30 minutes for uploaded/prepared inputs
const JOB_TTL_MS = 20 * 60 * 1000; // 20 minutes for processed output temp files
const UPLOAD_SESSION_TTL_MS = 15 * 60 * 1000;
const FFMPEG_JOB_TIMEOUT_MS = 4 * 60 * 1000; // 4 minutes max per job
const MAX_UPLOAD_BYTES_CAP = 300 * 1024 * 1024; // Hard safety cap (300 MB)
const SUPABASE_TEMP_UPLOAD_LIMIT_BYTES = 95 * 1024 * 1024;
const CLEANUP_INTERVAL_MS = 60 * 1000;
const EXTERNAL_FETCH_TIMEOUT_MS = 12_000;

const BLOCKED_YOUTUBE_HOST_PATTERN =
  /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|googlevideo\.com|ytimg\.com)$/i;

export type YouTubeOutputFormat = 'mp4' | 'webm' | 'mp3';

export interface YouTubeResolutionOption {
  label: string;
  height: number;
  estimatedBytes: number;
  isOriginal: boolean;
}

export interface ProbedSourceInfo {
  sourceId: string;
  kind: 'video' | 'audio';
  origin: 'upload' | 'authorized-url';
  fileName: string;
  fileSizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  videoCodec: string | null;
  audioCodec: string | null;
  hasVideo: boolean;
  hasAudio: boolean;
  availableResolutions: YouTubeResolutionOption[];
  createdAt: number;
  expiresAt: number;
}

interface StoredSourceEntry extends ProbedSourceInfo {
  ownerSub: string;
  localPath: string;
}

interface UploadSessionEntry {
  uploadId: string;
  ownerSub: string;
  kind: 'video' | 'audio';
  fileName: string;
  totalBytes: number;
  receivedBytes: number;
  localPath: string;
  createdAt: number;
  expiresAt: number;
}

export interface YouTubeProcessJobStatus {
  jobId: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progress: number;
  stage: string;
  format: YouTubeOutputFormat;
  targetHeight: number;
  mergedAudio: boolean;
  outputFileName: string;
  outputMimeType: string;
  outputSizeBytes: number;
  durationSec: number;
  sourceTitle?: string;
  storageMode: 'temp-disk' | 'supabase-temp';
  createdAt: number;
  expiresAt: number;
  error?: string;
}

interface StoredProcessJobEntry extends YouTubeProcessJobStatus {
  ownerSub: string;
  localOutputPath: string | null;
  supabaseObjectPath: string | null;
  activeChild?: ChildProcess | null;
  cancelled?: boolean;
}

const uploadSessions = new Map<string, UploadSessionEntry>();
const preparedSources = new Map<string, StoredSourceEntry>();
const processJobs = new Map<string, StoredProcessJobEntry>();
const activeJobsByOwner = new Map<string, number>();

function ensureTempDir(): void {
  if (!fs.existsSync(YOUTUBE_TMP_DIR)) {
    fs.mkdirSync(YOUTUBE_TMP_DIR, { recursive: true });
  }
}

function resolveConfinedTempPath(filename: string): string {
  ensureTempDir();
  const safeBase = path.basename(filename).replace(/[^a-zA-Z0-9_.-]/g, '_');
  const resolved = path.resolve(YOUTUBE_TMP_DIR, safeBase);
  if (!resolved.startsWith(YOUTUBE_TMP_DIR + path.sep)) {
    throw new Error('Invalid temporary file path.');
  }
  return resolved;
}

function unlinkSafe(filePath?: string | null): void {
  if (!filePath) return;
  try {
    const resolved = path.resolve(filePath);
    if (!resolved.startsWith(YOUTUBE_TMP_DIR + path.sep)) return;
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // Ignore cleanup errors
  }
}

function getSupabaseAdmin(): SupabaseClient | null {
  const env = resolveSupabaseEnv();
  if (!env) return null;
  try {
    return createClient(env.url, env.key, { auth: { persistSession: false } });
  } catch {
    return null;
  }
}

async function ensureStorageBucket(supabase: SupabaseClient): Promise<boolean> {
  try {
    const { data, error } = await supabase.storage.getBucket(VIDOCLIP_STORAGE_BUCKET);
    if (!error && data) return true;
    const { error: createErr } = await supabase.storage.createBucket(VIDOCLIP_STORAGE_BUCKET, {
      public: false,
      fileSizeLimit: 100 * 1024 * 1024,
    });
    if (createErr && !String(createErr.message || '').toLowerCase().includes('already exists')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function deleteSupabaseTempObject(objectPath?: string | null): Promise<void> {
  if (!objectPath) return;
  const supabase = getSupabaseAdmin();
  if (!supabase) return;
  try {
    await supabase.storage.from(VIDOCLIP_STORAGE_BUCKET).remove([objectPath]);
  } catch {
    // Best-effort cleanup
  }
}

async function sweepExpiredResources(): Promise<void> {
  const now = Date.now();

  for (const [uploadId, entry] of uploadSessions.entries()) {
    if (entry.expiresAt <= now) {
      unlinkSafe(entry.localPath);
      uploadSessions.delete(uploadId);
    }
  }

  for (const [sourceId, entry] of preparedSources.entries()) {
    if (entry.expiresAt <= now) {
      unlinkSafe(entry.localPath);
      preparedSources.delete(sourceId);
    }
  }

  for (const [jobId, job] of processJobs.entries()) {
    if (job.expiresAt <= now && job.status !== 'processing' && job.status !== 'queued') {
      unlinkSafe(job.localOutputPath);
      if (job.supabaseObjectPath) {
        void deleteSupabaseTempObject(job.supabaseObjectPath);
      }
      processJobs.delete(jobId);
    }
  }
}

const cleanupTimer = setInterval(() => {
  void sweepExpiredResources();
}, CLEANUP_INTERVAL_MS);
cleanupTimer.unref();

export function stopYouTubeModuleTimers(): void {
  clearInterval(cleanupTimer);
  for (const entry of uploadSessions.values()) unlinkSafe(entry.localPath);
  uploadSessions.clear();
  for (const entry of preparedSources.values()) unlinkSafe(entry.localPath);
  preparedSources.clear();
  for (const job of processJobs.values()) {
    if (job.activeChild && !job.activeChild.killed) {
      try {
        job.activeChild.kill('SIGKILL');
      } catch {
        // Ignore kill failures
      }
    }
    unlinkSafe(job.localOutputPath);
  }
  processJobs.clear();
}

export function sanitizeDownloadBaseName(rawTitle: string): string {
  const cleaned = (rawTitle || 'vidoclip_media')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64);
  return cleaned || 'vidoclip_media';
}

// ============================================================================
// 1. STRICT YOUTUBE URL PARSING & AUTHORIZED METADATA FETCHING
// ============================================================================
export function parseYouTubeVideoId(rawUrl: string): {
  valid: boolean;
  videoId?: string;
  canonicalUrl?: string;
  error?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Please enter a YouTube video URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return { valid: false, error: 'Please enter a valid YouTube URL (e.g. https://www.youtube.com/watch?v=...).' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only http:// and https:// YouTube URLs are supported.' };
  }

  const host = parsed.hostname.toLowerCase();
  let candidateId = '';

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    candidateId = parsed.pathname.split('/').filter(Boolean)[0] || '';
  } else if (
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'www.youtube-nocookie.com'
  ) {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch' || parsed.searchParams.has('v')) {
      candidateId = parsed.searchParams.get('v') || '';
    } else if (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed' || parts[0] === 'v') {
      candidateId = parts[1] || '';
    }
  } else {
    return {
      valid: false,
      error: 'Please enter a valid youtube.com or youtu.be video link.',
    };
  }

  if (!/^[a-zA-Z0-9_-]{11}$/.test(candidateId)) {
    return {
      valid: false,
      error: 'Could not find a valid 11-character YouTube video ID in this URL.',
    };
  }

  return {
    valid: true,
    videoId: candidateId,
    canonicalUrl: `https://www.youtube.com/watch?v=${candidateId}`,
  };
}

function parseIsoDurationToFormatted(iso: string): { formatted: string; seconds: number } | null {
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return null;
  const h = Number(match[1] || 0);
  const m = Number(match[2] || 0);
  const s = Number(match[3] || 0);
  const totalSec = h * 3600 + m * 60 + s;
  if (totalSec <= 0) return null;
  if (h > 0) {
    return {
      formatted: `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
      seconds: totalSec,
    };
  }
  return {
    formatted: `${m}:${String(s).padStart(2, '0')}`,
    seconds: totalSec,
  };
}

export function formatSecondsClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

async function fetchAuthorizedYouTubeMetadata(videoId: string, canonicalUrl: string) {
  const apiKey = (process.env.YOUTUBE_API_KEY || '').trim();
  const fallbackThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  let title = '';
  let thumbnail = fallbackThumb;
  let channelName = '';
  let channelUrl = '';
  let duration: string | undefined;
  let durationSeconds: number | undefined;
  let license: string | undefined;
  let dataSource = 'YouTube Public oEmbed';

  if (apiKey) {
    try {
      const apiUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      apiUrl.searchParams.set('part', 'snippet,contentDetails,status');
      apiUrl.searchParams.set('id', videoId);
      apiUrl.searchParams.set('key', apiKey);

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), EXTERNAL_FETCH_TIMEOUT_MS);
      const apiRes = await fetch(apiUrl.toString(), { signal: ctrl.signal });
      clearTimeout(timer);

      if (apiRes.ok) {
        const json = (await apiRes.json()) as {
          items?: Array<{
            snippet?: {
              title?: string;
              channelTitle?: string;
              channelId?: string;
              thumbnails?: Record<string, { url?: string }>;
            };
            contentDetails?: { duration?: string };
            status?: { license?: string };
          }>;
        };
        const item = json.items?.[0];
        if (item?.snippet) {
          title = (item.snippet.title || '').trim();
          channelName = (item.snippet.channelTitle || '').trim();
          if (item.snippet.channelId) {
            channelUrl = `https://www.youtube.com/channel/${item.snippet.channelId}`;
          }
          const thumbs = item.snippet.thumbnails;
          thumbnail =
            thumbs?.maxres?.url ||
            thumbs?.standard?.url ||
            thumbs?.high?.url ||
            thumbs?.medium?.url ||
            fallbackThumb;
          if (item.contentDetails?.duration) {
            const parsedDur = parseIsoDurationToFormatted(item.contentDetails.duration);
            if (parsedDur) {
              duration = parsedDur.formatted;
              durationSeconds = parsedDur.seconds;
            }
          }
          license = item.status?.license;
          dataSource = 'YouTube Data API v3';
        }
      }
    } catch {
      // Fall through cleanly to official oEmbed endpoint
    }
  }

  if (!title || !channelName) {
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), EXTERNAL_FETCH_TIMEOUT_MS);
      const res = await fetch(oembedUrl, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as {
          title?: string;
          author_name?: string;
          author_url?: string;
          thumbnail_url?: string;
        };
        if (!title && data.title) title = data.title.trim();
        if (!channelName && data.author_name) channelName = data.author_name.trim();
        if (!channelUrl && data.author_url) channelUrl = data.author_url.trim();
        if (thumbnail === fallbackThumb && data.thumbnail_url) {
          thumbnail = data.thumbnail_url.trim();
        }
      }
    } catch {
      // Return best available authorized metadata without scraping HTML watch pages
    }
  }

  return {
    videoId,
    canonicalUrl,
    title: title || `YouTube Video (${videoId})`,
    channelName: channelName || 'YouTube Creator',
    channelUrl: channelUrl || undefined,
    thumbnail,
    duration: duration || undefined,
    durationSeconds: durationSeconds || undefined,
    license: license || undefined,
    dataSource,
  };
}

export async function handleYouTubeAnalyzeUrl(req: Request, res: Response) {
  try {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const parsed = parseYouTubeVideoId(rawUrl);
    if (!parsed.valid || !parsed.videoId || !parsed.canonicalUrl) {
      return res.status(400).json({ error: parsed.error || 'Invalid YouTube URL.' });
    }

    const metadata = await fetchAuthorizedYouTubeMetadata(parsed.videoId, parsed.canonicalUrl);

    return res.json({
      success: true,
      metadata,
      eligibility: {
        directYouTubeStreamExtraction: false,
        requiresAuthorizedSource: true,
        headline: 'Authorized Source Required for Video Processing',
        explanation:
          'YouTube access controls do not permit third-party web servers to scrape or bypass restricted YouTube streams directly. To process and download MP4, WebM, or MP3 files here: (1) if you own this video, download your original upload from YouTube Studio and supply the file below; or (2) supply a user-owned media file or a licensed third-party direct media URL.',
        youtubeStudioUrl: `https://studio.youtube.com/video/${parsed.videoId}/edit`,
        officialWatchUrl: parsed.canonicalUrl,
        supportedMethods: [
          'Your own YouTube Studio export or creator source video file (supports audio + video track merging)',
          'Authorized third-party direct media URLs (MP4, WebM, MOV, MP3, M4A) with verified download rights',
        ],
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to inspect YouTube URL.';
    return res.status(500).json({ error: message });
  }
}

// ============================================================================
// 2. SSRF-SAFE PUBLIC URL VALIDATION (BLOCKS PRIVATE IPS & YOUTUBE SCRAPING)
// ============================================================================
function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (
      lower === '::' ||
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80') ||
      lower.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function verifyAuthorizedThirdPartyUrl(rawUrl: string): Promise<{
  safe: boolean;
  parsedUrl?: URL;
  reason?: string;
}> {
  let parsed: URL;
  try {
    parsed = new URL((rawUrl || '').trim());
  } catch {
    return { safe: false, reason: 'Please enter a valid http:// or https:// media URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { safe: false, reason: 'Only http:// and https:// URLs are permitted.' };
  }
  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'URLs containing embedded credentials are not permitted.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return { safe: false, reason: 'Local or internal hostnames are blocked.' };
  }

  if (BLOCKED_YOUTUBE_HOST_PATTERN.test(hostname)) {
    return {
      safe: false,
      reason:
        'Direct scraping of YouTube stream URLs is not permitted. Download your own video from YouTube Studio and upload the file below, or use an authorized third-party media URL.',
    };
  }

  if (net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
    return { safe: false, reason: 'Private, loopback, and metadata IP addresses are blocked.' };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length || records.some((rec) => isPrivateOrReservedIp(rec.address))) {
      return { safe: false, reason: 'Destination resolves to a private or restricted network address.' };
    }
  } catch {
    return { safe: false, reason: 'Could not resolve the supplied media host.' };
  }

  return { safe: true, parsedUrl: parsed };
}

// ============================================================================
// 3. FILE MAGIC BYTE VALIDATION & FFPROBE SOURCE INSPECTION
// ============================================================================
async function validateMediaMagicBytes(filePath: string): Promise<boolean> {
  let fh: fs.promises.FileHandle | null = null;
  try {
    fh = await fs.promises.open(filePath, 'r');
    const buf = Buffer.alloc(32);
    const { bytesRead } = await fh.read(buf, 0, 32, 0);
    if (bytesRead < 4) return false;

    // Reject obvious HTML/text/executable disguised files
    const headAscii = buf.slice(0, Math.min(bytesRead, 24)).toString('utf8').trimStart().toLowerCase();
    if (
      headAscii.startsWith('<!doctype') ||
      headAscii.startsWith('<html') ||
      headAscii.startsWith('<?xml') ||
      headAscii.startsWith('{') ||
      (buf[0] === 0x4d && buf[1] === 0x5a) || // MZ PE executable
      (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) // ELF
    ) {
      return false;
    }

    const isFtyp = buf.slice(4, 8).toString('ascii') === 'ftyp'; // MP4/MOV/M4A/3GP
    const isWebmOrMkv = buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    const isRiff = buf.slice(0, 4).toString('ascii') === 'RIFF'; // AVI / WAV
    const isOgg = buf.slice(0, 4).toString('ascii') === 'OggS';
    const isFlac = buf.slice(0, 4).toString('ascii') === 'fLaC';
    const isId3 = buf.slice(0, 3).toString('ascii') === 'ID3';
    const isMp3Sync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
    const isTs = buf[0] === 0x47 && bytesRead >= 16;

    return isFtyp || isWebmOrMkv || isRiff || isOgg || isFlac || isId3 || isMp3Sync || isTs;
  } catch {
    return false;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

function buildAvailableResolutions(
  width: number,
  height: number,
  fileSizeBytes: number,
  durationSec: number
): YouTubeResolutionOption[] {
  const sourceHeight = Math.max(height, 0);
  if (sourceHeight <= 0) return [];

  const standardLadder = [
    { label: '2160p 4K UHD', height: 2160, bitrateBps: 14_000_000 },
    { label: '1440p QHD', height: 1440, bitrateBps: 8_500_000 },
    { label: '1080p Full HD', height: 1080, bitrateBps: 4_500_000 },
    { label: '720p HD', height: 720, bitrateBps: 2_500_000 },
    { label: '480p SD', height: 480, bitrateBps: 1_200_000 },
    { label: '360p', height: 360, bitrateBps: 700_000 },
  ];

  const options: YouTubeResolutionOption[] = [
    {
      label: `Original (${width}x${sourceHeight})`,
      height: sourceHeight,
      estimatedBytes: fileSizeBytes,
      isOriginal: true,
    },
  ];

  for (const tier of standardLadder) {
    if (tier.height < sourceHeight) {
      const ratio = (tier.height / sourceHeight) * (tier.height / sourceHeight);
      const roughDuration = Math.max(durationSec, 1);
      const estimatedByBitrate = Math.round(((tier.bitrateBps + 192_000) * roughDuration) / 8);
      const estimatedByScale = Math.round(fileSizeBytes * Math.max(0.18, Math.min(0.92, ratio * 1.15)));
      options.push({
        label: tier.label,
        height: tier.height,
        estimatedBytes: durationSec > 0 ? Math.min(fileSizeBytes, estimatedByBitrate) : estimatedByScale,
        isOriginal: false,
      });
    }
  }

  return options;
}

async function probeMediaWithFfprobe(filePath: string): Promise<{
  durationSec: number;
  width: number;
  height: number;
  videoCodec: string | null;
  audioCodec: string | null;
  hasVideo: boolean;
  hasAudio: boolean;
}> {
  const ffprobePath = getFfprobePath();
  if (!ffprobePath) {
    throw new Error('FFprobe media inspector is unavailable on this server.');
  }

  const { stdout } = await execFileAsync(
    ffprobePath,
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration:stream=codec_type,codec_name,width,height',
      '-of',
      'json',
      filePath,
    ],
    { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
  );

  const parsed = JSON.parse(stdout || '{}') as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
    }>;
  };

  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video' && (s.width || 0) > 0 && (s.height || 0) > 0);
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  const durationNum = Number(parsed.format?.duration || 0);

  return {
    durationSec: Number.isFinite(durationNum) && durationNum > 0 ? durationNum : 0,
    width: Number(videoStream?.width || 0),
    height: Number(videoStream?.height || 0),
    videoCodec: videoStream?.codec_name || null,
    audioCodec: audioStream?.codec_name || null,
    hasVideo: Boolean(videoStream),
    hasAudio: Boolean(audioStream),
  };
}

async function finalizePreparedSource(params: {
  ownerSub: string;
  kind: 'video' | 'audio';
  origin: 'upload' | 'authorized-url';
  fileName: string;
  localPath: string;
  fileSizeBytes: number;
}): Promise<ProbedSourceInfo> {
  const magicOk = await validateMediaMagicBytes(params.localPath);
  if (!magicOk) {
    unlinkSafe(params.localPath);
    throw new Error('The supplied file does not match a recognized video or audio container format.');
  }

  const probe = await probeMediaWithFfprobe(params.localPath);
  if (params.kind === 'video' && !probe.hasVideo) {
    unlinkSafe(params.localPath);
    throw new Error('The uploaded video file does not contain a valid video stream.');
  }
  if (params.kind === 'audio' && !probe.hasAudio) {
    unlinkSafe(params.localPath);
    throw new Error('The uploaded audio file does not contain a valid audio stream.');
  }
  if (!probe.hasVideo && !probe.hasAudio) {
    unlinkSafe(params.localPath);
    throw new Error('No playable video or audio streams were detected in the supplied file.');
  }

  const sourceId = `ysrc_${crypto.randomBytes(10).toString('hex')}`;
  const now = Date.now();
  const entry: StoredSourceEntry = {
    sourceId,
    ownerSub: params.ownerSub,
    kind: params.kind,
    origin: params.origin,
    fileName: sanitizeDownloadBaseName(params.fileName),
    localPath: params.localPath,
    fileSizeBytes: params.fileSizeBytes,
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    videoCodec: probe.videoCodec,
    audioCodec: probe.audioCodec,
    hasVideo: probe.hasVideo,
    hasAudio: probe.hasAudio,
    availableResolutions: buildAvailableResolutions(
      probe.width,
      probe.height,
      params.fileSizeBytes,
      probe.durationSec
    ),
    createdAt: now,
    expiresAt: now + SOURCE_TTL_MS,
  };

  preparedSources.set(sourceId, entry);
  const { ownerSub: _o, localPath: _l, ...publicInfo } = entry;
  return publicInfo;
}

// ============================================================================
// 4. CHUNKED AUTHENTICATED FILE UPLOAD ROUTES
// ============================================================================
export async function handleYouTubeUploadInit(
  req: Request,
  res: Response,
  ownerSub: string,
  allowedMaxMB: number
) {
  await sweepExpiredResources();
  const kind = req.body?.kind === 'audio' ? 'audio' : 'video';
  const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : 'media.mp4';
  const totalBytes = Number(req.body?.fileSize || 0);

  const effectiveLimitBytes = Math.min(Math.max(allowedMaxMB, 25) * 1024 * 1024, MAX_UPLOAD_BYTES_CAP);
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
    return res.status(400).json({ error: 'Invalid file size for upload.' });
  }
  if (totalBytes > effectiveLimitBytes) {
    const limitMB = Math.round(effectiveLimitBytes / (1024 * 1024));
    return res.status(413).json({
      error: `File exceeds the ${limitMB} MB authorized processing limit.`,
    });
  }

  const uploadId = `yup_${crypto.randomBytes(10).toString('hex')}`;
  const localPath = resolveConfinedTempPath(`${uploadId}.part`);
  await fs.promises.writeFile(localPath, Buffer.alloc(0));

  const now = Date.now();
  uploadSessions.set(uploadId, {
    uploadId,
    ownerSub,
    kind,
    fileName: sanitizeDownloadBaseName(fileName),
    totalBytes,
    receivedBytes: 0,
    localPath,
    createdAt: now,
    expiresAt: now + UPLOAD_SESSION_TTL_MS,
  });

  return res.json({
    success: true,
    uploadId,
    maxBytes: effectiveLimitBytes,
  });
}

export async function handleYouTubeUploadChunk(req: Request, res: Response, ownerSub: string, isAdmin: boolean) {
  const uploadId = String(req.params.uploadId || '').trim();
  const sessionEntry = uploadSessions.get(uploadId);
  if (!sessionEntry || sessionEntry.expiresAt <= Date.now()) {
    return res.status(404).json({ error: 'Upload session not found or expired. Please try uploading again.' });
  }
  if (!isAdmin && sessionEntry.ownerSub !== ownerSub) {
    return res.status(403).json({ error: 'Access denied for this upload session.' });
  }

  const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (chunk.length === 0) {
    return res.status(400).json({ error: 'Empty upload chunk received.' });
  }

  if (sessionEntry.receivedBytes + chunk.length > sessionEntry.totalBytes + 4096) {
    unlinkSafe(sessionEntry.localPath);
    uploadSessions.delete(uploadId);
    return res.status(413).json({ error: 'Uploaded data exceeded declared file size.' });
  }

  await fs.promises.appendFile(sessionEntry.localPath, chunk);
  sessionEntry.receivedBytes += chunk.length;
  sessionEntry.expiresAt = Date.now() + UPLOAD_SESSION_TTL_MS;

  return res.json({
    success: true,
    uploadId,
    receivedBytes: sessionEntry.receivedBytes,
    totalBytes: sessionEntry.totalBytes,
  });
}

export async function handleYouTubeUploadComplete(req: Request, res: Response, ownerSub: string, isAdmin: boolean) {
  const uploadId = String(req.params.uploadId || '').trim();
  const sessionEntry = uploadSessions.get(uploadId);
  if (!sessionEntry) {
    return res.status(404).json({ error: 'Upload session not found or expired.' });
  }
  if (!isAdmin && sessionEntry.ownerSub !== ownerSub) {
    return res.status(403).json({ error: 'Access denied for this upload session.' });
  }

  uploadSessions.delete(uploadId);

  try {
    const stat = await fs.promises.stat(sessionEntry.localPath);
    const source = await finalizePreparedSource({
      ownerSub: sessionEntry.ownerSub,
      kind: sessionEntry.kind,
      origin: 'upload',
      fileName: sessionEntry.fileName,
      localPath: sessionEntry.localPath,
      fileSizeBytes: stat.size,
    });
    return res.json({ success: true, source });
  } catch (err: unknown) {
    unlinkSafe(sessionEntry.localPath);
    const message = err instanceof Error ? err.message : 'Uploaded media inspection failed.';
    return res.status(400).json({ error: message });
  }
}

// ============================================================================
// 5. AUTHORIZED THIRD-PARTY DIRECT MEDIA URL PREPARATION
// ============================================================================
export async function handleYouTubePrepareAuthorizedUrl(
  req: Request,
  res: Response,
  ownerSub: string,
  allowedMaxMB: number
) {
  await sweepExpiredResources();

  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const kind = req.body?.kind === 'audio' ? 'audio' : 'video';
  const rightsConfirmed = req.body?.rightsConfirmed === true;

  if (!rightsConfirmed) {
    return res.status(400).json({
      error: 'Please confirm that you own or hold permission to process this third-party media file.',
    });
  }

  const safety = await verifyAuthorizedThirdPartyUrl(rawUrl);
  if (!safety.safe || !safety.parsedUrl) {
    return res.status(400).json({ error: safety.reason || 'Blocked or invalid third-party URL.' });
  }

  const effectiveLimitBytes = Math.min(Math.max(allowedMaxMB, 25) * 1024 * 1024, MAX_UPLOAD_BYTES_CAP);
  const localPath = resolveConfinedTempPath(`yurl_${crypto.randomBytes(10).toString('hex')}.bin`);
  let fh: fs.promises.FileHandle | null = null;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 90_000);

    let currentUrl = safety.parsedUrl.toString();
    let upstream: globalThis.Response | null = null;
    const maxRedirects = 5;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const hopSafety = await verifyAuthorizedThirdPartyUrl(currentUrl);
      if (!hopSafety.safe || !hopSafety.parsedUrl) {
        clearTimeout(timer);
        throw new Error(hopSafety.reason || 'Blocked or unsafe destination URL.');
      }

      const resp = await fetch(hopSafety.parsedUrl.toString(), {
        signal: ctrl.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'Vidoclip-MediaProcessor/1.0',
        },
      });

      if (resp.status >= 300 && resp.status < 400) {
        const locationHeader = resp.headers.get('location');
        resp.body?.cancel().catch(() => {});
        if (!locationHeader) {
          clearTimeout(timer);
          throw new Error('Remote server returned an invalid redirect response.');
        }
        currentUrl = new URL(locationHeader, hopSafety.parsedUrl).toString();
        continue;
      }

      upstream = resp;
      break;
    }

    clearTimeout(timer);

    if (!upstream) {
      throw new Error('Too many redirects from remote media URL.');
    }

    if (!upstream.ok || !upstream.body) {
      throw new Error(`Remote media URL responded with HTTP ${upstream.status}.`);
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json') || contentType.includes('application/xml')) {
      upstream.body.cancel().catch(() => {});
      throw new Error(
        'The supplied URL points to a webpage rather than an authorized direct media file (MP4, WebM, MOV, MP3, or M4A).'
      );
    }

    const lenHeader = Number(upstream.headers.get('content-length') || 0);
    if (lenHeader > effectiveLimitBytes) {
      upstream.body.cancel().catch(() => {});
      const limitMB = Math.round(effectiveLimitBytes / (1024 * 1024));
      return res.status(413).json({ error: `Remote file exceeds the ${limitMB} MB limit.` });
    }

    fh = await fs.promises.open(localPath, 'w');
    const reader = upstream.body.getReader();
    let totalReceived = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalReceived += value.byteLength;
        if (totalReceived > effectiveLimitBytes) {
          reader.cancel().catch(() => {});
          throw new Error('Remote media file exceeded the maximum allowed size limit.');
        }
        await fh.write(value, 0, value.byteLength);
      }
    }

    await fh.close();
    fh = null;

    const urlLeaf = path.basename(safety.parsedUrl.pathname || 'authorized_media') || 'authorized_media';
    const source = await finalizePreparedSource({
      ownerSub,
      kind,
      origin: 'authorized-url',
      fileName: urlLeaf,
      localPath,
      fileSizeBytes: totalReceived,
    });

    return res.json({ success: true, source });
  } catch (err: unknown) {
    if (fh) await fh.close().catch(() => {});
    unlinkSafe(localPath);
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Timed out while fetching the authorized media URL.'
          : err.message
        : 'Failed to prepare authorized third-party media URL.';
    return res.status(400).json({ error: message });
  }
}

// ============================================================================
// 6. BACKGROUND FFMPEG PROCESSING QUEUE (MP4 / WEBM / MP3 + A/V MERGING)
// ============================================================================
function toPublicJobStatus(job: StoredProcessJobEntry): YouTubeProcessJobStatus {
  const { ownerSub: _o, localOutputPath: _l, supabaseObjectPath: _s, activeChild: _c, cancelled: _x, ...pub } = job;
  return pub;
}

function runFfmpegJobProcess(
  job: StoredProcessJobEntry,
  args: string[],
  durationSec: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffmpegPath = getFfmpegPath();
    if (!ffmpegPath) {
      reject(new Error('FFmpeg processor binary is unavailable on this server.'));
      return;
    }

    const child = spawn(ffmpegPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    job.activeChild = child;

    let stderrTail = '';
    let stdoutBuf = '';
    let killedByTimeout = false;

    const timer = setTimeout(() => {
      killedByTimeout = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }, FFMPEG_JOB_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('out_time_us=') && durationSec > 0) {
          const us = Number(trimmed.slice('out_time_us='.length));
          if (Number.isFinite(us) && us >= 0) {
            const pct = Math.round((us / 1_000_000 / durationSec) * 86) + 8;
            job.progress = Math.max(job.progress, Math.min(94, pct));
          }
        } else if (trimmed === 'progress=end') {
          job.progress = Math.max(job.progress, 95);
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1200);
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      job.activeChild = null;
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      job.activeChild = null;
      if (job.cancelled) {
        reject(new Error('Processing cancelled by user.'));
        return;
      }
      if (killedByTimeout) {
        reject(new Error('Processing timed out. Try a lower resolution or shorter clip.'));
        return;
      }
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`FFmpeg exited with code ${code}${stderrTail ? `: ${stderrTail.slice(-240)}` : ''}`));
    });
  });
}

async function executeBackgroundFfmpegJob(
  job: StoredProcessJobEntry,
  primarySource: StoredSourceEntry,
  audioMergeSource: StoredSourceEntry | null
): Promise<void> {
  const outputExt = job.format;
  const localOut = resolveConfinedTempPath(`${job.jobId}.${outputExt}`);
  job.localOutputPath = localOut;
  job.status = 'processing';
  job.progress = 6;
  job.stage = audioMergeSource ? 'Merging audio and video tracks' : `Encoding ${job.format.toUpperCase()}`;

  const decrementOwnerLoad = () => {
    const cur = activeJobsByOwner.get(job.ownerSub) || 0;
    if (cur <= 1) activeJobsByOwner.delete(job.ownerSub);
    else activeJobsByOwner.set(job.ownerSub, cur - 1);
  };

  try {
    const effectiveDuration = Math.max(
      primarySource.durationSec || 0,
      audioMergeSource?.durationSec || 0
    );

    const baseInputs: string[] = ['-y', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', '-i', primarySource.localPath];
    if (audioMergeSource) {
      baseInputs.push('-i', audioMergeSource.localPath);
    }

    const args: string[] = [...baseInputs];

    if (job.format === 'mp3') {
      if (audioMergeSource) {
        args.push('-map', '1:a:0', '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3', localOut);
      } else {
        args.push('-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3', localOut);
      }
    } else if (job.format === 'webm') {
      if (audioMergeSource) {
        args.push('-map', '0:v:0', '-map', '1:a:0', '-shortest');
      } else {
        args.push('-map', '0:v:0', '-map', '0:a:0?');
      }
      if (job.targetHeight > 0 && job.targetHeight < primarySource.height) {
        args.push(
          '-vf',
          `scale='if(gt(iw,ih),-2,${job.targetHeight})':'if(gt(iw,ih),${job.targetHeight},-2)':flags=bicubic`
        );
      }
      args.push(
        '-threads',
        '0',
        '-c:v',
        'libvpx',
        '-deadline',
        'realtime',
        '-cpu-used',
        '4',
        '-crf',
        '30',
        '-b:v',
        '1500k',
        '-c:a',
        'libvorbis',
        '-b:a',
        '128k',
        '-f',
        'webm',
        localOut
      );
    } else {
      // MP4
      const needsScale = job.targetHeight > 0 && job.targetHeight < primarySource.height;
      const canFastMux =
        !needsScale &&
        primarySource.videoCodec === 'h264' &&
        (audioMergeSource ? audioMergeSource.audioCodec === 'aac' : primarySource.audioCodec === 'aac' || !primarySource.hasAudio);

      if (audioMergeSource) {
        args.push('-map', '0:v:0', '-map', '1:a:0', '-shortest');
      } else {
        args.push('-map', '0:v:0', '-map', '0:a:0?');
      }

      if (canFastMux) {
        args.push('-c:v', 'copy', '-c:a', 'copy', '-movflags', '+faststart', '-f', 'mp4', localOut);
      } else {
        if (needsScale) {
          args.push(
            '-vf',
            `scale='if(gt(iw,ih),-2,${job.targetHeight})':'if(gt(iw,ih),${job.targetHeight},-2)':flags=bicubic`
          );
        }
        args.push(
          '-threads',
          '0',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '22',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-ar',
          '48000',
          '-movflags',
          '+faststart',
          '-f',
          'mp4',
          localOut
        );
      }
    }

    await runFfmpegJobProcess(job, args, effectiveDuration);

    if (job.cancelled) {
      unlinkSafe(localOut);
      decrementOwnerLoad();
      return;
    }

    const stat = await fs.promises.stat(localOut);
    if (stat.size <= 0) {
      throw new Error('FFmpeg produced an empty output file.');
    }

    job.outputSizeBytes = stat.size;
    job.progress = 96;
    job.stage = 'Finalizing temporary storage';

    // Mirror to Supabase Storage temporary folder when available & within bucket limits
    if (stat.size <= SUPABASE_TEMP_UPLOAD_LIMIT_BYTES) {
      const supabase = getSupabaseAdmin();
      if (supabase && (await ensureStorageBucket(supabase))) {
        try {
          const objectPath = `youtube-temp/${job.jobId}/${job.outputFileName}`;
          const fileBuffer = await fs.promises.readFile(localOut);
          const { error: upErr } = await supabase.storage
            .from(VIDOCLIP_STORAGE_BUCKET)
            .upload(objectPath, fileBuffer, {
              contentType: job.outputMimeType,
              upsert: true,
            });
          if (!upErr) {
            job.supabaseObjectPath = objectPath;
            job.storageMode = 'supabase-temp';
          }
        } catch {
          // Keep temp-disk mode cleanly if Supabase bucket upload fails
        }
      }
    }

    job.status = 'completed';
    job.progress = 100;
    job.stage = 'Ready to download';
    job.expiresAt = Date.now() + JOB_TTL_MS;
    decrementOwnerLoad();
  } catch (err: unknown) {
    unlinkSafe(localOut);
    job.localOutputPath = null;
    job.status = 'failed';
    job.progress = 0;
    job.stage = 'Failed';
    job.error = err instanceof Error ? err.message : 'Media processing failed.';
    job.expiresAt = Date.now() + 5 * 60 * 1000;
    decrementOwnerLoad();
  }
}

export async function handleYouTubeStartProcess(
  req: Request,
  res: Response,
  ownerSub: string,
  isAdmin: boolean
) {
  await sweepExpiredResources();

  const sourceId = typeof req.body?.sourceId === 'string' ? req.body.sourceId.trim() : '';
  const audioSourceId =
    typeof req.body?.audioSourceId === 'string' && req.body.audioSourceId.trim()
      ? req.body.audioSourceId.trim()
      : '';
  const formatRaw = typeof req.body?.format === 'string' ? req.body.format.toLowerCase() : 'mp4';
  const format: YouTubeOutputFormat =
    formatRaw === 'webm' ? 'webm' : formatRaw === 'mp3' ? 'mp3' : 'mp4';
  const targetHeightRaw = Number(req.body?.targetHeight || 0);
  const customTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';

  const primarySource = preparedSources.get(sourceId);
  if (!primarySource || primarySource.expiresAt <= Date.now()) {
    return res.status(404).json({
      error: 'Prepared source file not found or expired. Please upload or attach your media file again.',
    });
  }
  if (!isAdmin && primarySource.ownerSub !== ownerSub) {
    return res.status(403).json({ error: 'Access denied for this media source.' });
  }

  let audioMergeSource: StoredSourceEntry | null = null;
  if (audioSourceId) {
    const foundAudio = preparedSources.get(audioSourceId);
    if (!foundAudio || foundAudio.expiresAt <= Date.now()) {
      return res.status(404).json({
        error: 'Separate audio track expired. Please re-attach the audio track.',
      });
    }
    if (!isAdmin && foundAudio.ownerSub !== ownerSub) {
      return res.status(403).json({ error: 'Access denied for the selected audio track.' });
    }
    if (!foundAudio.hasAudio) {
      return res.status(400).json({ error: 'The selected merge audio file contains no audio stream.' });
    }
    audioMergeSource = foundAudio;
  }

  if (format === 'mp3' && !primarySource.hasAudio && !audioMergeSource?.hasAudio) {
    return res.status(400).json({
      error: 'Cannot extract MP3 audio because the supplied source file has no audio track.',
    });
  }

  if ((format === 'mp4' || format === 'webm') && !primarySource.hasVideo) {
    return res.status(400).json({
      error: `Cannot export ${format.toUpperCase()} video because the primary source does not have a video track.`,
    });
  }

  const validTargetHeight =
    format === 'mp3'
      ? 0
      : Number.isFinite(targetHeightRaw) && targetHeightRaw > 0
        ? Math.min(targetHeightRaw, primarySource.height || targetHeightRaw)
        : primarySource.height || 0;

  const ownerActive = activeJobsByOwner.get(ownerSub) || 0;
  if (ownerActive >= 2) {
    return res.status(429).json({
      error: 'You already have 2 processing jobs running. Please wait for one to finish.',
    });
  }

  activeJobsByOwner.set(ownerSub, ownerActive + 1);
  // Refresh source TTL so input remains valid until job reads it
  primarySource.expiresAt = Date.now() + SOURCE_TTL_MS;
  if (audioMergeSource) audioMergeSource.expiresAt = Date.now() + SOURCE_TTL_MS;

  const jobId = `ytjob_${crypto.randomBytes(10).toString('hex')}`;
  const baseName = sanitizeDownloadBaseName(customTitle || primarySource.fileName);
  const resTag = format === 'mp3' ? '192kbps' : `${validTargetHeight || primarySource.height || 'HD'}p`;
  const outputFileName = `${baseName}_${resTag}.${format}`;
  const outputMimeType =
    format === 'mp3' ? 'audio/mpeg' : format === 'webm' ? 'video/webm' : 'video/mp4';

  const now = Date.now();
  const job: StoredProcessJobEntry = {
    jobId,
    ownerSub,
    status: 'queued',
    progress: 2,
    stage: 'Queued for FFmpeg processing',
    format,
    targetHeight: validTargetHeight,
    mergedAudio: Boolean(audioMergeSource),
    outputFileName,
    outputMimeType,
    outputSizeBytes: 0,
    durationSec: Math.max(primarySource.durationSec, audioMergeSource?.durationSec || 0),
    sourceTitle: customTitle || primarySource.fileName,
    storageMode: 'temp-disk',
    createdAt: now,
    expiresAt: now + JOB_TTL_MS,
    localOutputPath: null,
    supabaseObjectPath: null,
  };

  processJobs.set(jobId, job);

  setImmediate(() => {
    void executeBackgroundFfmpegJob(job, primarySource, audioMergeSource);
  });

  return res.status(202).json({
    success: true,
    job: toPublicJobStatus(job),
  });
}

export async function handleYouTubeGetJobStatus(
  req: Request,
  res: Response,
  ownerSub: string,
  isAdmin: boolean
) {
  await sweepExpiredResources();
  const jobId = String(req.params.jobId || '').trim();
  const job = processJobs.get(jobId);
  if (!job) {
    return res.status(404).json({ error: 'Processing job not found or expired.' });
  }
  if (!isAdmin && job.ownerSub !== ownerSub) {
    return res.status(403).json({ error: 'Access denied for this processing job.' });
  }
  return res.json({ success: true, job: toPublicJobStatus(job) });
}

export async function handleYouTubeDownloadJob(
  req: Request,
  res: Response,
  ownerSub: string,
  isAdmin: boolean
) {
  await sweepExpiredResources();
  const jobId = String(req.params.jobId || '').trim();
  const job = processJobs.get(jobId);
  if (!job) {
    return res.status(404).json({ error: 'Processed file has expired. Please process the source again.' });
  }
  if (!isAdmin && job.ownerSub !== ownerSub) {
    return res.status(403).json({ error: 'Access denied for this processed file.' });
  }
  if (job.status !== 'completed') {
    return res.status(409).json({ error: 'Processed file is not ready for download yet.' });
  }

  const setHeaders = (contentLength: number) => {
    res.setHeader('Content-Type', job.outputMimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${job.outputFileName}"`);
    res.setHeader('Content-Length', String(contentLength));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Disposition');
  };

  if (job.localOutputPath) {
    const resolved = path.resolve(job.localOutputPath);
    if (resolved.startsWith(YOUTUBE_TMP_DIR + path.sep) && fs.existsSync(resolved)) {
      const stat = await fs.promises.stat(resolved);
      setHeaders(stat.size);
      const stream = fs.createReadStream(resolved);
      stream.pipe(res);
      return;
    }
  }

  if (job.supabaseObjectPath) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase.storage
        .from(VIDOCLIP_STORAGE_BUCKET)
        .download(job.supabaseObjectPath);
      if (!error && data) {
        const buffer = Buffer.from(await data.arrayBuffer());
        setHeaders(buffer.length);
        res.send(buffer);
        return;
      }
    }
  }

  return res.status(404).json({ error: 'Temporary file is no longer available. Please re-process.' });
}

export async function handleYouTubeDeleteJob(
  req: Request,
  res: Response,
  ownerSub: string,
  isAdmin: boolean
) {
  const jobId = String(req.params.jobId || '').trim();
  const job = processJobs.get(jobId);
  if (!job) {
    return res.json({ success: true });
  }
  if (!isAdmin && job.ownerSub !== ownerSub) {
    return res.status(403).json({ error: 'Access denied for this processing job.' });
  }

  job.cancelled = true;
  if (job.activeChild && !job.activeChild.killed) {
    try {
      job.activeChild.kill('SIGKILL');
    } catch {
      // Ignore
    }
  }
  unlinkSafe(job.localOutputPath);
  if (job.supabaseObjectPath) {
    await deleteSupabaseTempObject(job.supabaseObjectPath);
  }
  processJobs.delete(jobId);

  return res.json({ success: true });
}
