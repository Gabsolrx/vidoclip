import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { Readable } from 'stream';
import type { Request, Response } from 'express';
import { getFfmpegPath, getFfprobePath } from './mediaBinaries';

export type SafeUrlCheck = { safe: boolean; reason?: string; parsedUrl?: URL };

export interface StreamOption {
  quality: string;
  format: string;
  size: string;
  sizeBytes?: number;
  extension: string;
  mimeType: string;
  url: string;
  requiresAuth?: boolean;
}

export interface YouTubePlaylistItem {
  videoId: string;
  title: string;
  author?: string;
  duration?: string;
  thumbnail: string;
  url: string;
}

export interface VerifiedSessionContext {
  role: 'admin' | 'user';
  sub: string;
  exp: number;
}

export interface DownloadTicket {
  id: string;
  mode:
    | 'direct'
    | 'ffmpeg-mux'
    | 'ffmpeg-mp3'
    | 'ffmpeg-m4a'
    | 'ffmpeg-scale'
    | 'ffmpeg-remux-mp4'
    | 'ffmpeg-hls-mp4'
    | 'local-file-mp4'
    | 'local-file-mp3';
  videoUrl?: string;
  audioUrl?: string;
  localFilePath?: string;
  targetHeight?: number; // 2160 | 1440 | 1080 | 720
  filename: string;
  mimeType: string;
  estimatedSize?: number;
  headers?: Record<string, string>;
  ownerSub?: string;
  requiresAuth?: boolean;
  authorizationType?: 'owned-upload' | 'documented-permission' | 'direct-permitted';
  createdAt: number;
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TICKET_TTL_MS = 20 * 60 * 1000; // 20 minutes
const MAX_TEMP_MEDIA_BYTES = 250 * 1024 * 1024; // 250 MB hard media limit
const MAX_AUTHORISED_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB direct creator upload limit
const ticketStore = new Map<string, DownloadTicket>();

const COBALT_ROUTER_URL = 'https://dwnld.nichind.dev/';

// Cache Cobalt resolutions briefly to avoid duplicate upstream requests
interface CobaltCacheEntry {
  url: string;
  filename?: string;
  isWebm: boolean;
  createdAt: number;
}
const cobaltCache = new Map<string, CobaltCacheEntry>();
const COBALT_CACHE_TTL_MS = 8 * 60 * 1000;

/**
 * Checks whether YOUTUBE_COOKIES is configured in server environment secrets.
 * Its value is NEVER logged, serialized, returned in responses, or sent to third-party APIs.
 */
export function hasYouTubeCookiesConfigured(): boolean {
  for (const [k, v] of Object.entries(process.env)) {
    const upper = k.toUpperCase();
    if ((upper === 'YOUTUBE_COOKIES' || upper === 'YOUTUBE_COOKIE') && (v || '').trim().length > 0) {
      return true;
    }
  }
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;

  if (clean.startsWith('::ffff:')) {
    const mapped = clean.slice(7);
    if (net.isIPv4(mapped)) {
      return isPrivateOrReservedIp(mapped);
    }
    return true;
  }

  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0 && parts[2] === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if (a >= 224) return true; // multicast/reserved
    return false;
  }

  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab][0-9a-f]/i.test(clean)) return true; // link-local fe80::/10
    if (clean.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

function isSafeUpstreamUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    if (parsed.username || parsed.password) return false;
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!hostname) return false;
    if (/^\d+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname) || /^0[0-7]+\./.test(hostname)) {
      return false;
    }
    if (net.isIP(hostname)) {
      return !isPrivateOrReservedIp(hostname);
    }
    const blocked = [
      /^localhost$/,
      /\.localhost$/,
      /\.local$/,
      /\.internal$/,
      /^metadata\.google\.internal$/,
      /^metadata$/,
    ];
    return !blocked.some((re) => re.test(hostname));
  } catch {
    return false;
  }
}

async function verifySafePublicUrlWithDns(rawUrl: string): Promise<SafeUrlCheck> {
  if (!isSafeUpstreamUrl(rawUrl)) {
    return { safe: false, reason: 'Invalid, local, or private network URLs are not permitted.' };
  }
  const parsed = new URL(rawUrl);
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      return { safe: false, reason: 'Private or reserved IP addresses are not permitted.' };
    }
    return { safe: true, parsedUrl: parsed };
  }

  try {
    const records = await Promise.race([
      dns.lookup(hostname, { all: true }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('DNS lookup timed out.')), 4000)
      ),
    ]);
    if (!records || records.length === 0) {
      return { safe: false, reason: 'Unable to resolve remote media host.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { safe: false, reason: 'Resolved remote IP is on a restricted private network.' };
      }
    }
    return { safe: true, parsedUrl: parsed };
  } catch {
    return {
      safe: false,
      reason: 'Unable to connect to the remote host. Please verify the URL is reachable online.',
    };
  }
}

function isYouTubeDomain(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    h === 'youtube.com' ||
    h === 'www.youtube.com' ||
    h === 'm.youtube.com' ||
    h === 'music.youtube.com' ||
    h === 'youtu.be' ||
    h === 'www.youtu.be' ||
    h === 'youtube-nocookie.com' ||
    h === 'www.youtube-nocookie.com' ||
    h.endsWith('.googlevideo.com')
  );
}

function sanitizeImageUrl(url?: string): string {
  if (!url || typeof url !== 'string') return '';
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return '';
  } catch {
    return '';
  }
}

function cleanupExpiredTickets() {
  const now = Date.now();
  const referencedLocalFiles = new Set<string>();

  for (const [key, ticket] of ticketStore.entries()) {
    if (now - ticket.createdAt > TICKET_TTL_MS) {
      ticketStore.delete(key);
    } else if (ticket.localFilePath) {
      referencedLocalFiles.add(ticket.localFilePath);
    }
  }

  // Delete any expired uploaded temp files no longer referenced by active tickets
  for (const [key, ticket] of ticketStore.entries()) {
    if (!ticket.localFilePath) continue;
    if (now - ticket.createdAt > TICKET_TTL_MS) {
      ticketStore.delete(key);
    }
  }

  // Sweep orphaned vidoclip_upload_* files older than TICKET_TTL_MS in os.tmpdir()
  try {
    const tmpBase = path.resolve(os.tmpdir());
    const entries = fs.readdirSync(tmpBase);
    for (const entry of entries) {
      if (!entry.startsWith('vidoclip_')) continue;
      const candidate = path.resolve(tmpBase, entry);
      if (!candidate.startsWith(tmpBase + path.sep)) continue;
      if (referencedLocalFiles.has(candidate)) continue;
      try {
        const st = fs.statSync(candidate);
        if (now - st.mtimeMs > TICKET_TTL_MS) {
          fs.unlinkSync(candidate);
        }
      } catch {
        // Ignore transient cleanup race
      }
    }
  } catch {
    // Ignore directory read error
  }

  for (const [key, entry] of cobaltCache.entries()) {
    if (now - entry.createdAt > COBALT_CACHE_TTL_MS) {
      cobaltCache.delete(key);
    }
  }
}

const ticketSweepTimer = setInterval(cleanupExpiredTickets, 60_000);
if (typeof ticketSweepTimer.unref === 'function') {
  ticketSweepTimer.unref();
}

function registerTicket(ticket: Omit<DownloadTicket, 'id' | 'createdAt'>): string {
  cleanupExpiredTickets();
  const id = crypto.randomUUID();
  ticketStore.set(id, { ...ticket, id, createdAt: Date.now() });
  return `/api/media/download/${id}`;
}

export function sanitizeFilename(raw: string, ext: string): string {
  const clean = raw
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 76);
  const safeExt = ext.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'mp4';
  return `${clean || 'vidoclip_video'}.${safeExt}`;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'Stream';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function formatDurationSeconds(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '00:00';
  const total = Math.floor(sec);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseIso8601Duration(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const match = iso.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (!match) return 0;
  const days = Number(match[1] || 0);
  const hours = Number(match[2] || 0);
  const mins = Number(match[3] || 0);
  const secs = Math.floor(Number(match[4] || 0));
  return days * 86400 + hours * 3600 + mins * 60 + secs;
}

interface ParsedYouTubeTarget {
  urlType: 'standard' | 'shorts' | 'playlist';
  videoId?: string;
  playlistId?: string;
  isShort: boolean;
  isPlaylist: boolean;
  canonicalWatchUrl: string;
}

function parseYouTubeUrlTarget(parsed: URL): ParsedYouTubeTarget {
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  if (!isYouTubeDomain(host) || host.endsWith('.googlevideo.com')) {
    throw new Error('Please enter a valid YouTube video, YouTube Shorts, or YouTube playlist URL.');
  }

  let videoId: string | undefined;
  let isShort = false;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const seg = pathname.slice(1).split('/')[0]?.trim();
    if (seg) videoId = seg;
  } else if (pathname.startsWith('/shorts/')) {
    isShort = true;
    const seg = pathname.split('/shorts/')[1]?.split(/[/?#]/)[0]?.trim();
    if (seg) videoId = seg;
  } else if (pathname.startsWith('/embed/')) {
    const seg = pathname.split('/embed/')[1]?.split(/[/?#]/)[0]?.trim();
    if (seg) videoId = seg;
  } else if (pathname.startsWith('/live/')) {
    const seg = pathname.split('/live/')[1]?.split(/[/?#]/)[0]?.trim();
    if (seg) videoId = seg;
  } else if (parsed.searchParams.has('v')) {
    videoId = parsed.searchParams.get('v')?.trim() || undefined;
  }

  if (videoId && !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    throw new Error('Invalid YouTube video ID. Standard YouTube video and Shorts IDs must be 11 characters.');
  }

  const rawList = parsed.searchParams.get('list')?.trim();
  let playlistId: string | undefined;
  if (rawList) {
    if (!/^[a-zA-Z0-9_-]{10,80}$/.test(rawList)) {
      throw new Error('Invalid YouTube playlist ID format.');
    }
    playlistId = rawList;
  }

  if (pathname.startsWith('/playlist') && !playlistId) {
    throw new Error('Invalid YouTube playlist URL. Missing a valid ?list= playlist identifier.');
  }

  if (!videoId && !playlistId) {
    throw new Error(
      'Unable to detect a YouTube video, Shorts, or playlist ID. Please paste a full YouTube watch, Shorts, or playlist URL.'
    );
  }

  const isPlaylist = Boolean(playlistId && (!videoId || pathname.startsWith('/playlist') || parsed.searchParams.has('list')));
  const urlType: ParsedYouTubeTarget['urlType'] = isShort
    ? 'shorts'
    : !videoId && playlistId
    ? 'playlist'
    : 'standard';

  const canonicalWatchUrl =
    urlType === 'playlist' && playlistId
      ? `https://www.youtube.com/playlist?list=${playlistId}`
      : isShort && videoId
      ? `https://www.youtube.com/shorts/${videoId}`
      : `https://www.youtube.com/watch?v=${videoId}${playlistId ? `&list=${playlistId}` : ''}`;

  return {
    urlType,
    videoId,
    playlistId,
    isShort,
    isPlaylist,
    canonicalWatchUrl,
  };
}

async function fetchYouTubeOEmbed(
  targetUrl: string,
  fallbackVideoId?: string
): Promise<{ title?: string; author?: string; channelUrl?: string; thumbnail?: string }> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`,
      { signal: ctrl.signal, headers: { 'User-Agent': DEFAULT_UA } }
    );
    clearTimeout(timer);
    if (!res.ok) {
      return fallbackVideoId
        ? { thumbnail: `https://i.ytimg.com/vi/${fallbackVideoId}/hqdefault.jpg` }
        : {};
    }
    const data: any = await res.json();
    return {
      title: typeof data.title === 'string' ? data.title : undefined,
      author: typeof data.author_name === 'string' ? data.author_name : undefined,
      channelUrl: sanitizeImageUrl(data.author_url) || undefined,
      thumbnail:
        sanitizeImageUrl(data.thumbnail_url) ||
        (fallbackVideoId ? `https://i.ytimg.com/vi/${fallbackVideoId}/hqdefault.jpg` : ''),
    };
  } catch {
    return fallbackVideoId
      ? { thumbnail: `https://i.ytimg.com/vi/${fallbackVideoId}/hqdefault.jpg` }
      : {};
  }
}

// =========================================================================
// Open-Source Cobalt Multi-Instance Router Client (https://dwnld.nichind.dev/)
// =========================================================================
interface CobaltResolveResult {
  url: string;
  filename?: string;
  isWebm: boolean;
  pickerVideos?: Array<{ url: string; thumb?: string }>;
}

async function queryCobalt(
  targetUrl: string,
  options: {
    videoQuality?: '2160' | '1440' | '1080' | '720' | '480' | '360' | 'max';
    youtubeVideoCodec?: 'h264' | 'vp9' | 'av1';
    downloadMode?: 'auto' | 'audio' | 'mute';
    audioFormat?: 'best' | 'mp3' | 'ogg' | 'wav' | 'opus';
    audioBitrate?: string;
  } = {},
  timeoutMs = 15000
): Promise<CobaltResolveResult | null> {
  const cacheKey = JSON.stringify({ targetUrl, ...options });
  const cached = cobaltCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < COBALT_CACHE_TTL_MS) {
    return { url: cached.url, filename: cached.filename, isWebm: cached.isWebm };
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const body: Record<string, any> = {
      url: targetUrl,
      ...options,
    };

    const res = await fetch(COBALT_ROUTER_URL, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': DEFAULT_UA,
      },
      body: JSON.stringify(body),
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const data: any = await res.json();

    if ((data.status === 'tunnel' || data.status === 'redirect') && typeof data.url === 'string') {
      if (!isSafeUpstreamUrl(data.url)) return null;
      const fname = typeof data.filename === 'string' ? data.filename : undefined;
      const isWebm = Boolean(fname && /\.(webm|mkv)$/i.test(fname));
      cobaltCache.set(cacheKey, { url: data.url, filename: fname, isWebm, createdAt: Date.now() });
      return { url: data.url, filename: fname, isWebm };
    }

    if (data.status === 'picker' && Array.isArray(data.picker)) {
      const pickerVideos = data.picker
        .filter((p: any) => (p.type === 'video' || !p.type) && typeof p.url === 'string' && isSafeUpstreamUrl(p.url))
        .map((p: any) => ({ url: p.url as string, thumb: sanitizeImageUrl(p.thumb) || undefined }));
      if (pickerVideos.length > 0) {
        const first = pickerVideos[0].url;
        cobaltCache.set(cacheKey, { url: first, isWebm: false, createdAt: Date.now() });
        return { url: first, isWebm: false, pickerVideos };
      }
    }

    return null;
  } catch {
    return null;
  }
}

// =========================================================================
// Clipto Multi-Platform Metadata & Social Media Extractor
// =========================================================================
interface CliptoMedia {
  url: string;
  itag?: number;
  type?: string;
  mimeType?: string;
  quality?: string;
  height?: number;
  width?: number;
  bitrate?: number;
  contentLength?: number;
  extension?: string;
  videoAvailable?: boolean;
  audioAvailable?: boolean;
}

interface CliptoResponse {
  success?: boolean;
  source?: string;
  title?: string;
  author?: string;
  durationSec?: number;
  thumbnail?: string;
  medias: CliptoMedia[];
}

async function fetchCliptoExtract(targetUrl: string, timeoutMs = 14000): Promise<CliptoResponse> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch('https://www.clipto.com/api/youtube', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': DEFAULT_UA,
      },
      body: JSON.stringify({ url: targetUrl }),
    });
    clearTimeout(timer);
    if (!res.ok) return { medias: [] };
    const data: any = await res.json();
    let durationSec = 0;
    if (typeof data.duration === 'number') {
      durationSec = data.duration;
    } else if (typeof data.duration === 'string' && data.duration.includes(':')) {
      const parts = data.duration.split(':').map((p: string) => Number(p) || 0);
      if (parts.length === 2) durationSec = parts[0] * 60 + parts[1];
      else if (parts.length === 3) durationSec = parts[0] * 3600 + parts[1] * 60 + parts[2];
    } else if (Number(data.duration) > 0) {
      durationSec = Number(data.duration);
    }
    const rawMedias: any[] = Array.isArray(data.medias) ? data.medias : [];
    const medias: CliptoMedia[] = rawMedias
      .filter((m) => typeof m?.url === 'string' && isSafeUpstreamUrl(m.url))
      .map((m) => {
        const mime = typeof m.mimeType === 'string' ? m.mimeType : undefined;
        const rawExt = String(m.extension || m.ext || '').toLowerCase();
        // Fix mislabeled itag 18 progressive MP4 when Clipto sets ext='m4a' on video/mp4
        const fixedExt =
          Number(m.itag) === 18 || mime?.includes('video/mp4')
            ? 'mp4'
            : mime?.includes('video/webm')
            ? 'webm'
            : mime?.includes('audio/mp4')
            ? 'm4a'
            : rawExt || undefined;
        const hMatch = String(m.quality || m.qualityLabel || '').match(/(\d{3,4})p/i);
        return {
          url: m.url,
          itag: Number(m.itag) || Number(m.formatId) || undefined,
          type: m.type ? String(m.type).toLowerCase() : undefined,
          mimeType: mime,
          quality: m.qualityLabel || m.quality ? String(m.qualityLabel || m.quality) : undefined,
          height: Number(m.height) || (hMatch ? Number(hMatch[1]) : undefined),
          width: Number(m.width) || undefined,
          bitrate: Number(m.bitrate) || Number(m.averageBitrate) || undefined,
          contentLength: Number(m.contentLength) > 0 ? Number(m.contentLength) : undefined,
          extension: fixedExt,
          videoAvailable: m.videoAvailable,
          audioAvailable: m.audioAvailable,
        };
      });
    return {
      success: Boolean(data.success),
      source: data.source,
      title: data.title || undefined,
      author: data.author || undefined,
      durationSec: durationSec || undefined,
      thumbnail: sanitizeImageUrl(data.thumbnail) || undefined,
      medias,
    };
  } catch {
    return { medias: [] };
  }
}

// =========================================================================
// Open-Source yt-dlp Binary Fallback (for non-blocked social platforms)
// =========================================================================
interface YtDlpResult {
  title?: string;
  author?: string;
  durationSec?: number;
  thumbnail?: string;
  streams: Array<{ url: string; quality: string; height?: number; ext: string; filesize?: number; isAudio?: boolean }>;
}

async function runYtDlpExtract(targetUrl: string): Promise<YtDlpResult | null> {
  const binPath = path.resolve(process.cwd(), 'node_modules', 'yt-dlp-exec', 'bin', 'yt-dlp');
  if (!fs.existsSync(binPath)) return null;
  if (!isSafeUpstreamUrl(targetUrl)) return null;

  return new Promise((resolve) => {
    const args = ['--dump-single-json', '--no-warnings', '--no-playlist', '--socket-timeout', '10', targetUrl];
    const proc = spawn(binPath, args, { shell: false });
    let stdout = '';
    const timer = setTimeout(() => {
      if (!proc.killed) proc.kill('SIGKILL');
      resolve(null);
    }, 14000);

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (stdout.length > 5 * 1024 * 1024) {
        if (!proc.killed) proc.kill('SIGKILL');
      }
    });

    proc.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !stdout.trim()) return resolve(null);
      try {
        const j: any = JSON.parse(stdout);
        const formats: any[] = Array.isArray(j.formats) ? j.formats : [];
        const streams: YtDlpResult['streams'] = [];
        const seen = new Set<string>();

        // Prefer progressive MP4 formats with both video and audio
        const progressive = formats
          .filter(
            (f) =>
              typeof f.url === 'string' &&
              isSafeUpstreamUrl(f.url) &&
              f.ext === 'mp4' &&
              f.vcodec !== 'none' &&
              f.acodec !== 'none' &&
              !String(f.protocol || '').includes('m3u8')
          )
          .sort((a, b) => (b.height || 0) - (a.height || 0));

        for (const f of progressive) {
          const label = f.height ? `${f.height}p MP4` : f.format_note || 'HD MP4';
          if (seen.has(label)) continue;
          seen.add(label);
          streams.push({
            url: f.url,
            quality: label,
            height: f.height || undefined,
            ext: 'mp4',
            filesize: Number(f.filesize || f.filesize_approx) || undefined,
          });
        }

        if (streams.length === 0 && typeof j.url === 'string' && isSafeUpstreamUrl(j.url)) {
          streams.push({
            url: j.url,
            quality: j.height ? `${j.height}p Original` : 'Original MP4',
            height: j.height || undefined,
            ext: j.ext || 'mp4',
            filesize: Number(j.filesize || j.filesize_approx) || undefined,
          });
        }

        if (streams.length === 0) return resolve(null);
        resolve({
          title: j.title || undefined,
          author: j.uploader || j.channel || undefined,
          durationSec: Number(j.duration) || undefined,
          thumbnail: sanitizeImageUrl(j.thumbnail) || undefined,
          streams,
        });
      } catch {
        resolve(null);
      }
    });
  });
}

// End of public social extractor helpers

async function probeUrlAlive(url: string, headers?: Record<string, string>, signal?: AbortSignal): Promise<boolean> {
  if (!isSafeUpstreamUrl(url)) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const res = await fetch(url, {
      method: 'GET',
      signal: ctrl.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': DEFAULT_UA,
        Range: 'bytes=0-1023',
        ...(headers || {}),
      },
    });
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    // Cancel body immediately so we don't buffer
    res.body?.cancel().catch(() => {});
    return res.ok || res.status === 206;
  } catch {
    return false;
  }
}

// =========================================================================
// Official YouTube Data API v3 & Unauthenticated Public Metadata Fetchers
// (Strictly NEVER sends YOUTUBE_COOKIES or bypasses YouTube restrictions)
// =========================================================================
function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function formatCompactCount(raw?: string | number): string | undefined {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(num);
}

interface YouTubeVideoMeta {
  title?: string;
  author?: string;
  channelUrl?: string;
  durationSec?: number;
  thumbnail?: string;
  views?: string;
  publishedAt?: string;
  license?: string;
  category?: string;
  dataSource: string;
}

async function fetchYouTubeDataApiVideo(videoId: string, apiKey: string): Promise<YouTubeVideoMeta | null> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const endpoint = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics,status&id=${encodeURIComponent(
      videoId
    )}&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data: any = await res.json();
    const item = Array.isArray(data?.items) ? data.items[0] : null;
    if (!item) return null;

    const snippet = item.snippet || {};
    const thumbs = snippet.thumbnails || {};
    const thumbUrl =
      thumbs.maxres?.url || thumbs.standard?.url || thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url;
    const durationSec = parseIso8601Duration(item.contentDetails?.duration);
    const licenseRaw = String(item.status?.license || '').toLowerCase();

    return {
      title: snippet.title || undefined,
      author: snippet.channelTitle || undefined,
      channelUrl: snippet.channelId ? `https://www.youtube.com/channel/${snippet.channelId}` : undefined,
      durationSec: durationSec || undefined,
      thumbnail: sanitizeImageUrl(thumbUrl) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      views: formatCompactCount(item.statistics?.viewCount),
      publishedAt: typeof snippet.publishedAt === 'string' ? snippet.publishedAt.slice(0, 10) : undefined,
      license:
        licenseRaw === 'creativecommons' || licenseRaw === 'creativecommon'
          ? 'Creative Commons'
          : 'Standard YouTube License',
      dataSource: 'YouTube Data API v3',
    };
  } catch {
    return null;
  }
}

async function fetchPublicYouTubeVideoMetadata(videoId: string, watchUrl: string): Promise<YouTubeVideoMeta> {
  const oembed = await fetchYouTubeOEmbed(watchUrl, videoId);
  let title = oembed.title;
  let author = oembed.author;
  let channelUrl = oembed.channelUrl;
  const thumbnail = oembed.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  let durationSec = 0;
  let views: string | undefined;
  let publishedAt: string | undefined;
  let category: string | undefined;
  let license = 'Standard YouTube License';

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    // Strict public metadata fetch — NEVER attach YOUTUBE_COOKIES or user session credentials
    const res = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': DEFAULT_UA,
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    clearTimeout(timer);
    if (res.ok) {
      const html = await res.text();
      const isoDur = html.match(/itemprop=["']duration["'][^>]+content=["'](PT[^"']+)["']/i)?.[1];
      if (isoDur) durationSec = parseIso8601Duration(isoDur);

      if (!durationSec) {
        const lenMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
        if (lenMatch?.[1]) durationSec = Number(lenMatch[1]) || 0;
      }

      const viewMatch =
        html.match(/itemprop=["']interactionCount["'][^>]+content=["'](\d+)["']/i)?.[1] ||
        html.match(/"viewCount"\s*:\s*"(\d+)"/)?.[1];
      if (viewMatch) views = formatCompactCount(viewMatch);

      const pubMatch =
        html.match(/itemprop=["']datePublished["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        html.match(/"publishDate"\s*:\s*"([^"]+)"/)?.[1];
      if (pubMatch) publishedAt = pubMatch.slice(0, 10);

      const catMatch = html.match(/"category"\s*:\s*"([^"]+)"/)?.[1];
      if (catMatch) category = catMatch;

      if (!title) {
        const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
        if (ogTitle) title = decodeXmlEntities(ogTitle);
      }

      if (!author) {
        const authorMatch = html.match(/"author"\s*:\s*"([^"]+)"/)?.[1];
        if (authorMatch) author = decodeXmlEntities(authorMatch);
      }

      const channelIdMatch = html.match(/"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]+)"/)?.[1];
      if (!channelUrl && channelIdMatch) {
        channelUrl = `https://www.youtube.com/channel/${channelIdMatch}`;
      }

      if (/Creative Commons Attribution license/i.test(html)) {
        license = 'Creative Commons';
      }
    }
  } catch {
    // Public metadata fallback already populated from oEmbed
  }

  return {
    title,
    author,
    channelUrl,
    durationSec: durationSec || undefined,
    thumbnail,
    views,
    publishedAt,
    license,
    category,
    dataSource: 'Official Public Metadata',
  };
}

interface YouTubePlaylistMeta {
  playlistTitle?: string;
  author?: string;
  channelUrl?: string;
  thumbnail?: string;
  itemCount?: number;
  items: YouTubePlaylistItem[];
  dataSource: string;
}

async function fetchYouTubeDataApiPlaylist(
  playlistId: string,
  apiKey: string
): Promise<YouTubePlaylistMeta | null> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const [plRes, itemsRes] = await Promise.all([
      fetch(
        `https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&id=${encodeURIComponent(
          playlistId
        )}&key=${encodeURIComponent(apiKey)}`,
        { signal: ctrl.signal }
      ),
      fetch(
        `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=12&playlistId=${encodeURIComponent(
          playlistId
        )}&key=${encodeURIComponent(apiKey)}`,
        { signal: ctrl.signal }
      ),
    ]);
    clearTimeout(timer);
    if (!plRes.ok) return null;

    const plJson: any = await plRes.json();
    const pl = Array.isArray(plJson?.items) ? plJson.items[0] : null;
    if (!pl) return null;

    const itemsJson: any = itemsRes.ok ? await itemsRes.json() : { items: [] };
    const rawItems: any[] = Array.isArray(itemsJson?.items) ? itemsJson.items : [];
    const items: YouTubePlaylistItem[] = rawItems
      .map((entry): YouTubePlaylistItem | null => {
        const vid = entry?.contentDetails?.videoId || entry?.snippet?.resourceId?.videoId;
        if (!vid || !/^[A-Za-z0-9_-]{11}$/.test(vid)) return null;
        const t = entry?.snippet?.thumbnails || {};
        const thumb = t.high?.url || t.medium?.url || t.default?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        const ownerAuthor = entry?.snippet?.videoOwnerChannelTitle || entry?.snippet?.channelTitle;
        return {
          videoId: String(vid),
          title: String(entry?.snippet?.title || `Video (${vid})`),
          author: typeof ownerAuthor === 'string' ? ownerAuthor : undefined,
          thumbnail: sanitizeImageUrl(thumb) || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${vid}`,
        };
      })
      .filter((x): x is YouTubePlaylistItem => x !== null);

    const thumbs = pl.snippet?.thumbnails || {};
    const plThumb =
      thumbs.maxres?.url || thumbs.high?.url || thumbs.medium?.url || items[0]?.thumbnail || '';

    return {
      playlistTitle: pl.snippet?.title || undefined,
      author: pl.snippet?.channelTitle || undefined,
      channelUrl: pl.snippet?.channelId ? `https://www.youtube.com/channel/${pl.snippet.channelId}` : undefined,
      thumbnail: sanitizeImageUrl(plThumb),
      itemCount: Number(pl.contentDetails?.itemCount) || items.length,
      items,
      dataSource: 'YouTube Data API v3',
    };
  } catch {
    return null;
  }
}

async function fetchPublicYouTubePlaylist(playlistId: string): Promise<YouTubePlaylistMeta> {
  const plUrl = `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`;
  const [oembed, rssRes] = await Promise.all([
    fetchYouTubeOEmbed(plUrl),
    (async () => {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 7000);
        const res = await fetch(
          `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`,
          { signal: ctrl.signal, headers: { 'User-Agent': DEFAULT_UA } }
        );
        clearTimeout(timer);
        if (!res.ok) return '';
        return await res.text();
      } catch {
        return '';
      }
    })(),
  ]);

  let playlistTitle = oembed.title;
  let author = oembed.author;
  let channelUrl = oembed.channelUrl;
  const items: YouTubePlaylistItem[] = [];

  if (rssRes) {
    const feedTitleMatch = rssRes.match(/<feed[\s\S]*?<title>([^<]+)<\/title>/i)?.[1];
    if (!playlistTitle && feedTitleMatch) playlistTitle = decodeXmlEntities(feedTitleMatch);

    const feedAuthorMatch = rssRes.match(/<feed[\s\S]*?<author>\s*<name>([^<]+)<\/name>\s*<uri>([^<]+)<\/uri>/i);
    if (!author && feedAuthorMatch?.[1]) author = decodeXmlEntities(feedAuthorMatch[1]);
    if (!channelUrl && feedAuthorMatch?.[2]) channelUrl = sanitizeImageUrl(feedAuthorMatch[2]) || undefined;

    const entryMatches = rssRes.matchAll(/<entry>([\s\S]*?)<\/entry>/gi);
    for (const m of entryMatches) {
      if (items.length >= 15) break;
      const block = m[1];
      const vid = block.match(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/i)?.[1];
      if (!vid) continue;
      const itemTitle = decodeXmlEntities(block.match(/<title>([^<]+)<\/title>/i)?.[1] || `Video (${vid})`);
      const itemAuthor = decodeXmlEntities(block.match(/<author>\s*<name>([^<]+)<\/name>/i)?.[1] || author || '');
      const itemThumb =
        sanitizeImageUrl(block.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i)?.[1]) ||
        `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      items.push({
        videoId: vid,
        title: itemTitle,
        author: itemAuthor || undefined,
        thumbnail: itemThumb,
        url: `https://www.youtube.com/watch?v=${vid}`,
      });
    }
  }

  return {
    playlistTitle: playlistTitle || `YouTube Playlist (${playlistId})`,
    author: author || 'YouTube Creator',
    channelUrl,
    thumbnail: oembed.thumbnail || items[0]?.thumbnail || '',
    itemCount: items.length > 0 ? items.length : undefined,
    items,
    dataSource: 'Official Public Metadata',
  };
}

// =========================================================================
// Compliant YouTube Analyzer (Metadata + Shorts + Playlists + Policy Gate)
// =========================================================================
async function analyzeYouTube(parsed: URL) {
  const target = parseYouTubeUrlTarget(parsed);
  const apiKey = (process.env.YOUTUBE_API_KEY || '').trim();
  // Read presence strictly without exposing or transmitting YOUTUBE_COOKIES
  hasYouTubeCookiesConfigured();

  let videoMeta: YouTubeVideoMeta | null = null;
  let playlistMeta: YouTubePlaylistMeta | null = null;

  if (target.videoId) {
    videoMeta =
      (apiKey ? await fetchYouTubeDataApiVideo(target.videoId, apiKey) : null) ||
      (await fetchPublicYouTubeVideoMetadata(target.videoId, target.canonicalWatchUrl));
  }

  if (target.playlistId) {
    playlistMeta =
      (apiKey ? await fetchYouTubeDataApiPlaylist(target.playlistId, apiKey) : null) ||
      (await fetchPublicYouTubePlaylist(target.playlistId));
  }

  if (target.urlType === 'playlist' && (!playlistMeta || (!playlistMeta.playlistTitle && playlistMeta.items.length === 0))) {
    throw new Error('Could not find public metadata for this YouTube playlist. Verify the playlist is public and the URL is correct.');
  }

  const title =
    videoMeta?.title ||
    playlistMeta?.playlistTitle ||
    (target.videoId ? `YouTube Video (${target.videoId})` : `YouTube Playlist (${target.playlistId})`);
  const author = videoMeta?.author || playlistMeta?.author || 'YouTube Creator';
  const channelUrl = videoMeta?.channelUrl || playlistMeta?.channelUrl;
  const thumbnail =
    videoMeta?.thumbnail ||
    playlistMeta?.thumbnail ||
    (target.videoId ? `https://i.ytimg.com/vi/${target.videoId}/hqdefault.jpg` : '');

  const duration = target.videoId
    ? formatDurationSeconds(videoMeta?.durationSec)
    : playlistMeta?.itemCount
    ? `${playlistMeta.itemCount} videos`
    : 'Playlist';

  const isCreativeCommons = videoMeta?.license === 'Creative Commons';
  const restrictionNotice = isCreativeCommons
    ? 'This video lists a Creative Commons license on YouTube, but direct extraction from YouTube watch servers is disabled to respect YouTube technical controls. Use the official YouTube page or paste a direct public MP4/WebM/MP3 link instead.'
    : 'Direct downloading of third-party YouTube videos is restricted under YouTube terms and technical access controls. Use the official YouTube or YouTube Studio links below to watch or download your own uploads, or paste a direct public MP4/WebM/MP3 link to download right away.';

  return {
    platform: 'youtube',
    videoId: target.videoId,
    playlistId: target.playlistId,
    urlType: target.urlType,
    isShort: target.isShort,
    isPlaylist: target.isPlaylist,
    title,
    duration,
    thumbnail,
    author,
    channelUrl,
    originalUrl: target.canonicalWatchUrl,
    officialWatchUrl: target.canonicalWatchUrl,
    creatorStudioUrl: 'https://studio.youtube.com/',
    playlistTitle: playlistMeta?.playlistTitle,
    playlistCount: playlistMeta?.itemCount,
    playlistItems: playlistMeta?.items,
    metadata: {
      views: videoMeta?.views,
      publishedAt: videoMeta?.publishedAt,
      license: videoMeta?.license || 'Standard YouTube License',
      category: videoMeta?.category,
      dataSource: videoMeta?.dataSource || playlistMeta?.dataSource || 'Official Public Metadata',
    },
    isAuthorized: false,
    availableStreams: [],
    legalNotice:
      'Authorised media only: Vidoclip does not use session cookies or third-party workarounds to bypass YouTube technical controls.',
    restrictionNotice,
  };
}

function append4kAndAudioOptions(
  streams: StreamOption[],
  bestVideoUrl: string,
  title: string,
  headers?: Record<string, string>
) {
  if (!isSafeUpstreamUrl(bestVideoUrl)) return;
  const has4k = streams.some((s) => /2160|4k/i.test(s.quality));
  if (!has4k) {
    streams.unshift({
      quality: '2160p (4K Ultra HD)',
      format: 'MP4 (4K UHD Gallery Ready)',
      size: '4K UHD',
      extension: 'mp4',
      mimeType: 'video/mp4',
      url: registerTicket({
        mode: 'ffmpeg-scale',
        videoUrl: bestVideoUrl,
        targetHeight: 2160,
        headers,
        filename: sanitizeFilename(`${title}_4K_2160p`, 'mp4'),
        mimeType: 'video/mp4',
      }),
    });
  }

  const hasMp3 = streams.some((s) => s.extension === 'mp3');
  if (!hasMp3) {
    streams.push({
      quality: 'Audio Only (MP3)',
      format: 'MP3 (192kbps)',
      size: 'Audio MP3',
      extension: 'mp3',
      mimeType: 'audio/mpeg',
      url: registerTicket({
        mode: 'ffmpeg-mp3',
        audioUrl: bestVideoUrl,
        headers,
        filename: sanitizeFilename(`${title}_audio`, 'mp3'),
        mimeType: 'audio/mpeg',
      }),
    });
  }
}

// =========================================================================
// TikTok Analyzer (TikWM -> Clipto -> Cobalt -> yt-dlp)
// =========================================================================
async function analyzeTikTok(rawUrl: string) {
  // 1. TikWM API (HD No Watermark + SD + Original Audio)
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch('https://www.tikwm.com/api/', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
      },
      body: new URLSearchParams({ url: rawUrl, hd: '1' }).toString(),
    });
    clearTimeout(timer);

    if (res.ok) {
      const payload: any = await res.json();
      if (payload.code === 0 && payload.data) {
        const d = payload.data;
        const title = (d.title || 'TikTok Video').trim();
        const author = d.author?.unique_id ? `@${d.author.unique_id}` : d.author?.nickname || 'TikTok Creator';
        const duration = formatDurationSeconds(d.duration);
        const thumbnail = sanitizeImageUrl(d.cover || d.origin_cover);

        const streams: StreamOption[] = [];
        const bestVideo = d.hdplay || d.play;

        if (bestVideo && isSafeUpstreamUrl(bestVideo)) {
          streams.push({
            quality: '2160p (4K Ultra HD)',
            format: 'MP4 (4K No Watermark)',
            size: '4K UHD',
            extension: 'mp4',
            mimeType: 'video/mp4',
            url: registerTicket({
              mode: 'ffmpeg-scale',
              videoUrl: bestVideo,
              targetHeight: 2160,
              filename: sanitizeFilename(`${title}_4K_2160p`, 'mp4'),
              mimeType: 'video/mp4',
            }),
          });
        }

        if (d.hdplay && isSafeUpstreamUrl(d.hdplay)) {
          const hdBytes = Number(d.hd_size) || undefined;
          streams.push({
            quality: '1080p HD (No Watermark)',
            format: 'MP4 (Original HD)',
            size: formatFileSize(hdBytes),
            sizeBytes: hdBytes,
            extension: 'mp4',
            mimeType: 'video/mp4',
            url: registerTicket({
              mode: 'direct',
              videoUrl: d.hdplay,
              filename: sanitizeFilename(`${title}_HD`, 'mp4'),
              mimeType: 'video/mp4',
              estimatedSize: hdBytes,
            }),
          });
        }

        if (d.play && isSafeUpstreamUrl(d.play)) {
          const sdBytes = Number(d.size) || undefined;
          streams.push({
            quality: 'Standard MP4 (No Watermark)',
            format: 'MP4 (Fast Direct)',
            size: formatFileSize(sdBytes),
            sizeBytes: sdBytes,
            extension: 'mp4',
            mimeType: 'video/mp4',
            url: registerTicket({
              mode: 'direct',
              videoUrl: d.play,
              filename: sanitizeFilename(`${title}_SD`, 'mp4'),
              mimeType: 'video/mp4',
              estimatedSize: sdBytes,
            }),
          });
        }

        if (d.music && isSafeUpstreamUrl(d.music)) {
          streams.push({
            quality: 'Original Sound',
            format: 'MP3 Audio',
            size: 'Audio MP3',
            extension: 'mp3',
            mimeType: 'audio/mpeg',
            url: registerTicket({
              mode: 'direct',
              videoUrl: d.music,
              filename: sanitizeFilename(`${title}_sound`, 'mp3'),
              mimeType: 'audio/mpeg',
            }),
          });
        }

        if (streams.length > 0) {
          return {
            platform: 'tiktok',
            title,
            duration,
            thumbnail,
            author,
            isAuthorized: true,
            availableStreams: streams,
            legalNotice: 'TikTok content is protected by creator copyright. Ensure you have permission before reposting.',
          };
        }
      }
    }
  } catch {
    // fall through
  }

  // 2. Clipto API
  const clipto = await fetchCliptoExtract(rawUrl, 14000);
  const videoMedias = clipto.medias.filter(
    (m) => m.videoAvailable !== false && (m.extension === 'mp4' || !m.extension)
  );
  if (videoMedias.length > 0) {
    const title = clipto.title || 'TikTok Video';
    const streams: StreamOption[] = videoMedias.map((m, i) => ({
      quality: m.quality || (i === 0 ? '1080p HD (No Watermark)' : 'Standard MP4'),
      format: 'MP4 (Direct Stream)',
      size: 'Direct Stream',
      extension: 'mp4',
      mimeType: 'video/mp4',
      url: registerTicket({
        mode: 'direct',
        videoUrl: m.url,
        filename: sanitizeFilename(`${title}_${m.quality || 'tiktok'}`, 'mp4'),
        mimeType: 'video/mp4',
      }),
    }));
    append4kAndAudioOptions(streams, videoMedias[0].url, title);
    return {
      platform: 'tiktok',
      title,
      duration: formatDurationSeconds(clipto.durationSec),
      thumbnail: clipto.thumbnail || '',
      author: clipto.author || 'TikTok Creator',
      isAuthorized: true,
      availableStreams: streams,
      legalNotice: 'TikTok content is protected by creator copyright. Ensure you have permission before reposting.',
    };
  }

  // 3. Cobalt Multi-Instance Router
  const cobalt = await queryCobalt(rawUrl, { videoQuality: '1080' });
  if (cobalt) {
    const title = (cobalt.filename || 'TikTok Video').replace(/\.[^.]+$/, '');
    const streams: StreamOption[] = [
      {
        quality: 'Original HD (No Watermark)',
        format: 'MP4 (Direct Stream)',
        size: 'HD Stream',
        extension: 'mp4',
        mimeType: 'video/mp4',
        url: registerTicket({
          mode: 'direct',
          videoUrl: cobalt.url,
          filename: sanitizeFilename(`${title}_HD`, 'mp4'),
          mimeType: 'video/mp4',
        }),
      },
    ];
    append4kAndAudioOptions(streams, cobalt.url, title);
    return {
      platform: 'tiktok',
      title,
      duration: '00:00',
      thumbnail: '',
      author: 'TikTok Creator',
      isAuthorized: true,
      availableStreams: streams,
      legalNotice: 'TikTok content is protected by creator copyright. Ensure you have permission before reposting.',
    };
  }

  // 4. yt-dlp binary fallback
  const ytdlp = await runYtDlpExtract(rawUrl);
  if (ytdlp && ytdlp.streams.length > 0) {
    const title = ytdlp.title || 'TikTok Video';
    const streams: StreamOption[] = ytdlp.streams.map((s) => ({
      quality: s.quality,
      format: 'MP4 (Direct Stream)',
      size: formatFileSize(s.filesize),
      sizeBytes: s.filesize,
      extension: 'mp4',
      mimeType: 'video/mp4',
      url: registerTicket({
        mode: 'direct',
        videoUrl: s.url,
        filename: sanitizeFilename(`${title}_${s.quality}`, 'mp4'),
        mimeType: 'video/mp4',
        estimatedSize: s.filesize,
      }),
    }));
    append4kAndAudioOptions(streams, ytdlp.streams[0].url, title);
    return {
      platform: 'tiktok',
      title,
      duration: formatDurationSeconds(ytdlp.durationSec),
      thumbnail: ytdlp.thumbnail || '',
      author: ytdlp.author || 'TikTok Creator',
      isAuthorized: true,
      availableStreams: streams,
      legalNotice: 'TikTok content is protected by creator copyright. Ensure you have permission before reposting.',
    };
  }

  throw new Error('Unable to extract this TikTok video. Please verify that the link is public.');
}

// =========================================================================
// X / Twitter Analyzer (FXTwitter -> Cobalt -> Clipto -> yt-dlp)
// =========================================================================
async function analyzeTwitter(rawUrl: string, parsed: URL) {
  let effectivePath = parsed.pathname;
  // Resolve t.co short links safely
  if (parsed.hostname.toLowerCase() === 't.co') {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      const r = await fetch(rawUrl, { method: 'HEAD', redirect: 'follow', signal: ctrl.signal });
      clearTimeout(timer);
      if (isSafeUpstreamUrl(r.url)) {
        effectivePath = new URL(r.url).pathname;
      }
    } catch {
      // ignore
    }
  }

  // 1. Primary: api.fxtwitter.com
  const match = effectivePath.match(/\/([^/]+)\/status\/(\d+)/);
  if (match) {
    const [, user, statusId] = match;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const res = await fetch(
        `https://api.fxtwitter.com/${encodeURIComponent(user)}/status/${encodeURIComponent(statusId)}`,
        {
          signal: ctrl.signal,
          headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' },
        }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data: any = await res.json();
        const tweet = data?.tweet;
        const videos: any[] = tweet?.media?.videos || [];
        if (videos.length > 0) {
          const vid = videos[0];
          const variants: any[] = Array.isArray(vid.variants)
            ? vid.variants.filter((v: any) => v.content_type?.includes('mp4') && v.url && isSafeUpstreamUrl(v.url))
            : [];
          variants.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

          const title = (tweet.text || `X Video by @${tweet.author?.screen_name || user}`).slice(0, 120);
          const author = tweet.author?.screen_name ? `@${tweet.author.screen_name}` : user;
          const thumbnail = sanitizeImageUrl(vid.thumbnail_url);
          const duration = formatDurationSeconds(vid.duration);

          const streams: StreamOption[] = [];
          const seenUrls = new Set<string>();
          if (vid.url && isSafeUpstreamUrl(vid.url) && !seenUrls.has(vid.url)) {
            seenUrls.add(vid.url);
            streams.push({
              quality: vid.width && vid.height ? `${vid.height}p (Original HD)` : 'HD Original MP4',
              format: 'MP4 (Direct Stream)',
              size: 'HD Stream',
              extension: 'mp4',
              mimeType: 'video/mp4',
              url: registerTicket({
                mode: 'direct',
                videoUrl: vid.url,
                filename: sanitizeFilename(`${title}_HD`, 'mp4'),
                mimeType: 'video/mp4',
              }),
            });
          }

          for (const v of variants) {
            if (seenUrls.has(v.url)) continue;
            seenUrls.add(v.url);
            const resMatch = String(v.url).match(/\/(\d+)x(\d+)\//);
            const qLabel = resMatch ? `${resMatch[2]}p MP4` : `MP4 (${Math.round((v.bitrate || 0) / 1000)}kbps)`;
            streams.push({
              quality: qLabel,
              format: 'MP4 (Direct Stream)',
              size: 'Direct Stream',
              extension: 'mp4',
              mimeType: 'video/mp4',
              url: registerTicket({
                mode: 'direct',
                videoUrl: v.url,
                filename: sanitizeFilename(`${title}_${qLabel}`, 'mp4'),
                mimeType: 'video/mp4',
              }),
            });
          }

          if (streams.length > 0) {
            const bestUrl = (vid.url && isSafeUpstreamUrl(vid.url) ? vid.url : variants[0]?.url) || '';
            if (bestUrl) append4kAndAudioOptions(streams, bestUrl, title);
            return {
              platform: 'twitter',
              title,
              duration,
              thumbnail,
              author,
              isAuthorized: true,
              availableStreams: streams,
              legalNotice: 'Only download public X / Twitter videos that you are authorized to save.',
            };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  // 2. Cobalt fallback
  const cobalt = await queryCobalt(rawUrl, { videoQuality: '1080' });
  if (cobalt) {
    const title = (cobalt.filename || 'X Video').replace(/\.[^.]+$/, '');
    const streams: StreamOption[] = [
      {
        quality: '1080p / HD Original',
        format: 'MP4 (Direct Stream)',
        size: 'HD Stream',
        extension: 'mp4',
        mimeType: 'video/mp4',
        url: registerTicket({
          mode: 'direct',
          videoUrl: cobalt.url,
          filename: sanitizeFilename(`${title}_HD`, 'mp4'),
          mimeType: 'video/mp4',
        }),
      },
    ];
    append4kAndAudioOptions(streams, cobalt.url, title);
    return {
      platform: 'twitter',
      title,
      duration: '00:00',
      thumbnail: '',
      author: 'X Creator',
      isAuthorized: true,
      availableStreams: streams,
      legalNotice: 'Only download public X / Twitter videos that you are authorized to save.',
    };
  }

  // 3. Clipto fallback
  const clipto = await fetchCliptoExtract(rawUrl, 14000);
  const videoMedias = clipto.medias.filter(
    (m) => m.videoAvailable !== false && (m.extension === 'mp4' || !m.extension)
  );
  if (videoMedias.length > 0) {
    const title = clipto.title || 'X / Twitter Video';
    const streams: StreamOption[] = videoMedias.map((m, i) => ({
      quality: m.quality || (i === 0 ? 'HD MP4' : 'SD MP4'),
      format: 'MP4 (Direct Stream)',
      size: 'Direct Stream',
      extension: 'mp4',
      mimeType: 'video/mp4',
      url: registerTicket({
        mode: 'direct',
        videoUrl: m.url,
        filename: sanitizeFilename(`${title}_${m.quality || 'hd'}`, 'mp4'),
        mimeType: 'video/mp4',
      }),
    }));
    append4kAndAudioOptions(streams, videoMedias[0].url, title);
    return {
      platform: 'twitter',
      title,
      duration: formatDurationSeconds(clipto.durationSec),
      thumbnail: clipto.thumbnail || '',
      author: clipto.author || 'X Creator',
      isAuthorized: true,
      availableStreams: streams,
      legalNotice: 'Only download public X / Twitter videos that you are authorized to save.',
    };
  }

  // 4. yt-dlp fallback
  const ytdlp = await runYtDlpExtract(rawUrl);
  if (ytdlp && ytdlp.streams.length > 0) {
    const title = ytdlp.title || 'X / Twitter Video';
    const streams: StreamOption[] = ytdlp.streams.map((s) => ({
      quality: s.quality,
      format: 'MP4 (Direct Stream)',
      size: formatFileSize(s.filesize),
      sizeBytes: s.filesize,
      extension: 'mp4',
      mimeType: 'video/mp4',
      url: registerTicket({
        mode: 'direct',
        videoUrl: s.url,
        filename: sanitizeFilename(`${title}_${s.quality}`, 'mp4'),
        mimeType: 'video/mp4',
        estimatedSize: s.filesize,
      }),
    }));
    append4kAndAudioOptions(streams, ytdlp.streams[0].url, title);
    return {
      platform: 'twitter',
      title,
      duration: formatDurationSeconds(ytdlp.durationSec),
      thumbnail: ytdlp.thumbnail || '',
      author: ytdlp.author || 'X Creator',
      isAuthorized: true,
      availableStreams: streams,
      legalNotice: 'Only download public X / Twitter videos that you are authorized to save.',
    };
  }

  throw new Error('No public video found in this X / Twitter post, or the account is protected.');
}

// =========================================================================
// Universal Social Analyzer (Instagram, Facebook, Vimeo, Dailymotion, Reddit, Threads, Pinterest, Twitch, etc.)
// =========================================================================
async function analyzeSocialHtml(
  rawUrl: string,
  platform: 'instagram' | 'facebook' | 'direct',
  isSafeUrlFn: (u: string) => SafeUrlCheck
) {
  // 1. Run Clipto & Cobalt in parallel for maximum speed and coverage across ALL social platforms
  const [clipto, cobalt] = await Promise.all([
    fetchCliptoExtract(rawUrl, 14000),
    queryCobalt(rawUrl, { videoQuality: '1080' }, 14000),
  ]);

  const cliptoVideos = clipto.medias.filter(
    (m) =>
      m.videoAvailable !== false &&
      (m.extension === 'mp4' || (!m.extension && !m.url.includes('.m3u8'))) &&
      isSafeUrlFn(m.url).safe
  );
  const cliptoHls = clipto.medias.filter(
    (m) =>
      (m.extension === 'm3u8' || m.url.includes('.m3u8')) &&
      !m.url.toLowerCase().includes('/drm/') &&
      isSafeUrlFn(m.url).safe
  );

  if (cliptoVideos.length > 0 && (await probeUrlAlive(cliptoVideos[0].url))) {
    const title =
      clipto.title ||
      (platform === 'instagram'
        ? 'Instagram Video'
        : platform === 'facebook'
        ? 'Facebook Video'
        : 'Social Media Video');
    const seen = new Set<string>();
    const streams: StreamOption[] = [];

    for (const m of cliptoVideos) {
      if (seen.has(m.url)) continue;
      seen.add(m.url);
      const qRaw = String(m.quality || '').toUpperCase();
      const label = qRaw.includes('HD')
        ? '1080p / 720p HD'
        : qRaw.includes('SD')
        ? '480p SD (Fast Direct)'
        : m.quality || 'HD Public Stream';
      streams.push({
        quality: label,
        format: 'MP4 (Direct Stream)',
        size: 'Direct Stream',
        extension: 'mp4',
        mimeType: 'video/mp4',
        url: registerTicket({
          mode: 'direct',
          videoUrl: m.url,
          filename: sanitizeFilename(`${title}_${label}`, 'mp4'),
          mimeType: 'video/mp4',
        }),
      });
    }

    if (streams.length > 0) {
      append4kAndAudioOptions(streams, cliptoVideos[0].url, title);
      return {
        platform,
        title,
        duration: formatDurationSeconds(clipto.durationSec),
        thumbnail: clipto.thumbnail || '',
        author: clipto.author || (platform === 'instagram' ? 'Instagram Creator' : platform === 'facebook' ? 'Facebook Creator' : 'Public Creator'),
        isAuthorized: true,
        availableStreams: streams,
        legalNotice: 'Only download publicly shared videos you are authorized to save.',
      };
    }
  }

  // 2. Use Cobalt result only if reachable from our server (handles Facebook, Instagram Reels/Carousels, Reddit, Threads, Pinterest, Twitch, etc.)
  if (cobalt && isSafeUrlFn(cobalt.url).safe && (await probeUrlAlive(cobalt.url))) {
    const title =
      (cobalt.filename ? cobalt.filename.replace(/\.[^.]+$/, '') : undefined) ||
      clipto.title ||
      (platform === 'instagram'
        ? 'Instagram Video'
        : platform === 'facebook'
        ? 'Facebook Video'
        : 'Social Media Video');

    const streams: StreamOption[] = [];
    if (cobalt.pickerVideos && cobalt.pickerVideos.length > 1) {
      cobalt.pickerVideos.forEach((pv, idx) => {
        if (!isSafeUrlFn(pv.url).safe) return;
        streams.push({
          quality: `Clip ${idx + 1} (Original HD)`,
          format: 'MP4 (Direct Stream)',
          size: 'HD Stream',
          extension: 'mp4',
          mimeType: 'video/mp4',
          url: registerTicket({
            mode: 'direct',
            videoUrl: pv.url,
            filename: sanitizeFilename(`${title}_clip${idx + 1}`, 'mp4'),
            mimeType: 'video/mp4',
          }),
        });
      });
    } else {
      streams.push({
        quality: '1080p / Original HD',
        format: 'MP4 (Direct Stream)',
        size: 'HD Stream',
        extension: 'mp4',
        mimeType: 'video/mp4',
        url: registerTicket({
          mode: cobalt.isWebm ? 'ffmpeg-remux-mp4' : 'direct',
          videoUrl: cobalt.url,
          filename: sanitizeFilename(`${title}_HD`, 'mp4'),
          mimeType: 'video/mp4',
        }),
      });
    }

    if (streams.length > 0) {
      append4kAndAudioOptions(streams, cobalt.url, title);
      return {
        platform,
        title,
        duration: formatDurationSeconds(clipto.durationSec),
        thumbnail: cobalt.pickerVideos?.[0]?.thumb || clipto.thumbnail || '',
        author: clipto.author || (platform === 'instagram' ? 'Instagram Creator' : platform === 'facebook' ? 'Facebook Creator' : 'Public Creator'),
        isAuthorized: true,
        availableStreams: streams,
        legalNotice: 'Only download publicly shared videos you are authorized to save.',
      };
    }
  }

  // 2b. Clipto HLS (.m3u8) streams (e.g., Vimeo, Dailymotion, Twitch) converted into FastStart Gallery MP4
  if (cliptoHls.length > 0 && (await probeUrlAlive(cliptoHls[0].url))) {
    const title = clipto.title || 'Public Social Video';
    const hlsUrl = cliptoHls[0].url;
    const streams: StreamOption[] = [
      {
        quality: '1080p / Original HD',
        format: 'MP4 (FastStart Gallery Ready)',
        size: 'HD Stream',
        extension: 'mp4',
        mimeType: 'video/mp4',
        url: registerTicket({
          mode: 'ffmpeg-hls-mp4',
          videoUrl: hlsUrl,
          filename: sanitizeFilename(`${title}_HD`, 'mp4'),
          mimeType: 'video/mp4',
        }),
      },
    ];
    append4kAndAudioOptions(streams, hlsUrl, title);
    return {
      platform,
      title,
      duration: formatDurationSeconds(clipto.durationSec),
      thumbnail: clipto.thumbnail || '',
      author: clipto.author || 'Public Creator',
      isAuthorized: true,
      availableStreams: streams,
      legalNotice: 'Only download publicly shared videos you are authorized to save.',
    };
  }

  // 3. Native yt-dlp fallback (supports 1000+ social & video sites!)
  const ytdlp = await runYtDlpExtract(rawUrl);
  if (ytdlp && ytdlp.streams.length > 0) {
    const title = ytdlp.title || 'Public Social Video';
    const streams: StreamOption[] = ytdlp.streams.map((s) => ({
      quality: s.quality,
      format: 'MP4 (Direct Stream)',
      size: formatFileSize(s.filesize),
      sizeBytes: s.filesize,
      extension: 'mp4',
      mimeType: 'video/mp4',
      url: registerTicket({
        mode: 'direct',
        videoUrl: s.url,
        filename: sanitizeFilename(`${title}_${s.quality}`, 'mp4'),
        mimeType: 'video/mp4',
        estimatedSize: s.filesize,
      }),
    }));
    append4kAndAudioOptions(streams, ytdlp.streams[0].url, title);
    return {
      platform,
      title,
      duration: formatDurationSeconds(ytdlp.durationSec),
      thumbnail: ytdlp.thumbnail || '',
      author: ytdlp.author || 'Public Creator',
      isAuthorized: true,
      availableStreams: streams,
      legalNotice: 'Only download publicly shared videos you are authorized to save.',
    };
  }

  // 4. HTML / Embed Scraping fallback (+ Instagram /embed/captioned/ page)
  const urlsToInspect = [rawUrl];
  if (platform === 'instagram') {
    const scMatch = rawUrl.match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/);
    if (scMatch?.[1]) {
      urlsToInspect.unshift(`https://www.instagram.com/p/${scMatch[1]}/embed/captioned/`);
    }
  }

  const decodeHtml = (s: string) =>
    s
      .replace(/&amp;/g, '&')
      .replace(/\\u0026/g, '&')
      .replace(/\\\//g, '/')
      .replace(/&quot;/g, '"');

  let bestTitle =
    platform === 'instagram'
      ? 'Instagram Public Video'
      : platform === 'facebook'
      ? 'Facebook Public Video'
      : 'Public Social Video';
  let bestImage = '';
  const candidateUrls: Array<{ label: string; url: string }> = [];

  for (const target of urlsToInspect) {
    if (!isSafeUrlFn(target).safe) continue;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const res = await fetch(target, {
        signal: ctrl.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': DEFAULT_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      clearTimeout(timer);
      const html = await res.text();

      const ogTitle =
        html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        html.match(/<title>([^<]+)<\/title>/i)?.[1];
      if (ogTitle && !/instagram|facebook|login/i.test(ogTitle)) {
        bestTitle = decodeHtml(ogTitle);
      }

      const ogImage = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1];
      if (ogImage && !bestImage) bestImage = sanitizeImageUrl(decodeHtml(ogImage));

      const ogVideo =
        html.match(/<meta[^>]+property=["']og:video:secure_url["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        html.match(/<meta[^>]+property=["']og:video["'][^>]+content=["']([^"']+)["']/i)?.[1];
      if (ogVideo) candidateUrls.push({ label: 'HD Public Stream', url: decodeHtml(ogVideo) });

      const fbHd = html.match(/"playable_url_quality_hd"\s*:\s*"([^"]+)"/)?.[1];
      if (fbHd) candidateUrls.push({ label: 'HD 720p/1080p', url: decodeHtml(fbHd) });

      const fbSd = html.match(/"playable_url"\s*:\s*"([^"]+)"/)?.[1];
      if (fbSd) candidateUrls.push({ label: 'Standard SD', url: decodeHtml(fbSd) });

      const igVid = html.match(/"video_url"\s*:\s*"([^"]+)"/)?.[1];
      if (igVid) candidateUrls.push({ label: 'Original MP4', url: decodeHtml(igVid) });

      const rawMp4 = html.match(/https?:\/\/[^"'\s<>]+\.mp4[^"'\s<>]*/i)?.[0];
      if (rawMp4 && !rawMp4.includes('static')) {
        candidateUrls.push({ label: 'Direct MP4', url: decodeHtml(rawMp4) });
      }

      if (candidateUrls.length > 0) break;
    } catch {
      // try next
    }
  }

  const uniqueUrls = new Set<string>();
  const streams: StreamOption[] = [];
  let firstValidUrl: string | undefined;

  for (const cand of candidateUrls) {
    if (uniqueUrls.has(cand.url)) continue;
    if (!isSafeUrlFn(cand.url).safe || !isSafeUpstreamUrl(cand.url)) continue;
    uniqueUrls.add(cand.url);
    if (!firstValidUrl) firstValidUrl = cand.url;
    streams.push({
      quality: cand.label,
      format: 'MP4 (Direct Stream)',
      size: 'Direct Stream',
      extension: 'mp4',
      mimeType: 'video/mp4',
      url: registerTicket({
        mode: 'direct',
        videoUrl: cand.url,
        filename: sanitizeFilename(`${bestTitle}_${cand.label}`, 'mp4'),
        mimeType: 'video/mp4',
      }),
    });
  }

  if (streams.length === 0) {
    return {
      platform,
      title: bestTitle,
      duration: '00:00',
      thumbnail: bestImage,
      author: platform === 'instagram' ? 'Instagram Creator' : platform === 'facebook' ? 'Facebook Page' : 'Creator',
      isAuthorized: false,
      availableStreams: [],
      legalNotice: 'Private or login-gated social posts cannot be extracted without authentication.',
      restrictionNotice: `${
        platform === 'instagram' ? 'Instagram' : platform === 'facebook' ? 'Facebook' : 'This site'
      } marked this post private, deleted, or login-gated. Try another public link from YouTube, TikTok, Facebook, X/Twitter, Instagram, Vimeo, or a direct MP4 URL.`,
    };
  }

  if (firstValidUrl) {
    append4kAndAudioOptions(streams, firstValidUrl, bestTitle);
  }

  return {
    platform,
    title: bestTitle,
    duration: '00:00',
    thumbnail: bestImage,
    author: platform === 'instagram' ? 'Instagram Creator' : platform === 'facebook' ? 'Facebook Creator' : 'Public Creator',
    isAuthorized: true,
    availableStreams: streams,
    legalNotice: 'Only download publicly shared videos you are authorized to save.',
  };
}

// =========================================================================
// Direct Media URL Analyzer (falls back to universal social pipeline for HTML pages)
// =========================================================================
async function analyzeDirectUrl(rawUrl: string, parsed: URL, isSafeUrlFn: (u: string) => SafeUrlCheck) {
  const dnsCheck = await verifySafePublicUrlWithDns(rawUrl);
  if (!dnsCheck.safe) {
    throw new Error(dnsCheck.reason || 'Unsafe or unreachable direct media URL.');
  }

  let res: globalThis.Response | null = null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    res = await fetch(rawUrl, {
      method: 'HEAD',
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': DEFAULT_UA },
    });
    clearTimeout(timer);

    if (res.url) {
      const redirSafe = await verifySafePublicUrlWithDns(res.url);
      if (!redirSafe.safe) {
        throw new Error('Redirected target points to a restricted network address.');
      }
    }

    if (!res.ok || res.status === 405) {
      const ctrl2 = new AbortController();
      const timer2 = setTimeout(() => ctrl2.abort(), 8000);
      res = await fetch(rawUrl, {
        method: 'GET',
        signal: ctrl2.signal,
        redirect: 'follow',
        headers: { 'User-Agent': DEFAULT_UA, Range: 'bytes=0-1023' },
      });
      clearTimeout(timer2);
      res.body?.cancel().catch(() => {});
      if (res.url) {
        const redirSafe2 = await verifySafePublicUrlWithDns(res.url);
        if (!redirSafe2.safe) {
          throw new Error('Redirected target points to a restricted network address.');
        }
      }
    }
  } catch (err: any) {
    if (err?.message?.includes('restricted')) throw err;
    return analyzeSocialHtml(rawUrl, 'direct', isSafeUrlFn);
  }

  if (!res || (!res.ok && res.status !== 206)) {
    return analyzeSocialHtml(rawUrl, 'direct', isSafeUrlFn);
  }

  const contentType = (res.headers.get('content-type') || 'video/mp4').split(';')[0].trim().toLowerCase();

  // If the pasted URL is a web page (HTML) from any social site, inspect public metadata
  if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
    return analyzeSocialHtml(rawUrl, 'direct', isSafeUrlFn);
  }

  const contentRange = res.headers.get('content-range');
  let sizeBytes = Number(res.headers.get('content-length')) || 0;
  if (contentRange) {
    const m = contentRange.match(/\/(\d+)$/);
    if (m) sizeBytes = Number(m[1]);
  }

  if (sizeBytes > MAX_TEMP_MEDIA_BYTES) {
    throw new Error(
      `Media file (${formatFileSize(sizeBytes)}) exceeds the maximum server limit of ${formatFileSize(
        MAX_TEMP_MEDIA_BYTES
      )}.`
    );
  }

  const extMap: Record<string, string> = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'video/x-matroska': 'mkv',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
  };

  const urlFile = parsed.pathname.split('/').pop() || 'media_file';
  const extFromUrl = urlFile.includes('.') ? urlFile.split('.').pop()?.toLowerCase() : undefined;
  const ext = extMap[contentType] || (extFromUrl && extFromUrl.length <= 5 ? extFromUrl : 'mp4');
  const title = decodeURIComponent(urlFile.replace(/\.[^.]+$/, '')) || 'Direct Media File';

  const streams: StreamOption[] = [
    {
      quality: 'Original Source File',
      format: `${ext.toUpperCase()} (Direct Stream)`,
      size: formatFileSize(sizeBytes),
      sizeBytes: sizeBytes || undefined,
      extension: ext,
      mimeType: contentType,
      url: registerTicket({
        mode: 'direct',
        videoUrl: rawUrl,
        filename: sanitizeFilename(title, ext),
        mimeType: contentType.startsWith('video/') || contentType.startsWith('audio/') ? contentType : 'video/mp4',
        estimatedSize: sizeBytes || undefined,
      }),
    },
  ];

  if (contentType.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv'].includes(ext)) {
    append4kAndAudioOptions(streams, rawUrl, title);
  }

  return {
    platform: 'direct',
    title,
    duration: 'Direct',
    thumbnail: '',
    author: parsed.hostname,
    isAuthorized: true,
    availableStreams: streams,
    legalNotice: 'Direct public media file validated and ready to save to your device.',
  };
}

function probeMediaDurationAndHasAudio(
  filePath: string
): Promise<{ valid: boolean; durationSec: number; hasVideo: boolean; hasAudio: boolean }> {
  return new Promise((resolve) => {
    const proc = spawn(
      getFfprobePath(),
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { shell: false }
    );
    let stdout = '';
    const timer = setTimeout(() => {
      if (!proc.killed) proc.kill('SIGKILL');
      resolve({ valid: false, durationSec: 0, hasVideo: false, hasAudio: false });
    }, 10000);
    proc.stdout.on('data', (chunk) => {
      if (stdout.length < 256 * 1024) stdout += chunk.toString();
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve({ valid: false, durationSec: 0, hasVideo: false, hasAudio: false });
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !stdout.trim()) {
        return resolve({ valid: false, durationSec: 0, hasVideo: false, hasAudio: false });
      }
      try {
        const parsed: any = JSON.parse(stdout);
        const streams: any[] = Array.isArray(parsed.streams) ? parsed.streams : [];
        const hasVideo = streams.some((s) => s.codec_type === 'video');
        const hasAudio = streams.some((s) => s.codec_type === 'audio');
        const durationSec = Number(parsed.format?.duration) || 0;
        resolve({ valid: hasVideo || hasAudio, durationSec, hasVideo, hasAudio });
      } catch {
        resolve({ valid: false, durationSec: 0, hasVideo: false, hasAudio: false });
      }
    });
  });
}

// =========================================================================
// Express Route: POST /api/media/authorized-download
// (Strictly authenticated workflow for user-owned uploads, documented
// permission assets, and direct permitted media URLs -> MP4 / MP3)
// =========================================================================
export async function handleAuthorizedDownloadPrepare(
  req: Request,
  res: Response,
  isSafeUrlFn: (u: string) => SafeUrlCheck,
  session: VerifiedSessionContext | null
) {
  if (!session) {
    return res.status(401).json({
      error: 'Authentication required or session expired. Please sign in to process authorised media downloads.',
    });
  }

  const {
    authorizationType,
    permissionReference,
    title: requestedTitle,
    mediaUrl,
    fileBase64,
    filename,
  } = req.body || {};

  const allowedAuthTypes = ['owned-upload', 'documented-permission', 'direct-permitted'];
  if (!allowedAuthTypes.includes(authorizationType)) {
    return res.status(403).json({
      error: 'Authorisation proof is required. Choose Creator Owned File, Documented Permission, or Permitted Direct Media URL.',
    });
  }

  if (authorizationType === 'documented-permission') {
    const cleanRef = typeof permissionReference === 'string' ? permissionReference.trim() : '';
    if (cleanRef.length < 4) {
      return res.status(403).json({
        error: 'Please enter a valid license or documented permission reference (at least 4 characters).',
      });
    }
  }

  const hasFilePayload = typeof fileBase64 === 'string' && fileBase64.trim().length > 0;
  const hasMediaUrl = typeof mediaUrl === 'string' && mediaUrl.trim().length > 0;

  if (!hasFilePayload && !hasMediaUrl) {
    return res.status(400).json({
      error: 'Provide an uploaded media file or a permitted direct media URL (MP4/WebM/MOV/MP3).',
    });
  }

  // Case A: Creator-uploaded local media file (stored securely in confined os.tmpdir())
  if (hasFilePayload) {
    const rawStr = String(fileBase64).trim();
    const base64Body = rawStr.includes(',') ? rawStr.split(',')[1] : rawStr;
    const approxBytes = Math.floor((base64Body.length * 3) / 4);
    if (approxBytes > MAX_AUTHORISED_UPLOAD_BYTES) {
      return res.status(413).json({
        error: `Uploaded file exceeds the ${formatFileSize(MAX_AUTHORISED_UPLOAD_BYTES)} maximum upload size.`,
      });
    }

    const buf = Buffer.from(base64Body, 'base64');
    if (buf.length < 128) {
      return res.status(400).json({ error: 'Uploaded media file appears empty or corrupted.' });
    }
    if (buf.length > MAX_AUTHORISED_UPLOAD_BYTES) {
      return res.status(413).json({
        error: `Uploaded file exceeds the ${formatFileSize(MAX_AUTHORISED_UPLOAD_BYTES)} maximum upload size.`,
      });
    }

    const safeTmpIn = buildSafeTempPath('bin');
    try {
      await fs.promises.writeFile(safeTmpIn, buf);
      const probe = await probeMediaDurationAndHasAudio(safeTmpIn);
      if (!probe.valid) {
        cleanupTempFile(safeTmpIn);
        return res.status(400).json({
          error: 'Unrecognized media format. Upload a valid MP4, WebM, MOV, MP3, or M4A file.',
        });
      }

      const rawTitle =
        (typeof requestedTitle === 'string' && requestedTitle.trim()) ||
        (typeof filename === 'string' && filename.replace(/\.[^.]+$/, '').trim()) ||
        'Authorised Creator Media';
      const durationSec = probe.durationSec || 0;
      const streams: StreamOption[] = [];

      if (probe.hasVideo) {
        streams.push({
          quality: 'Original Quality (MP4)',
          format: 'MP4 (FastStart Gallery Ready)',
          size: formatFileSize(buf.length),
          sizeBytes: buf.length,
          extension: 'mp4',
          mimeType: 'video/mp4',
          requiresAuth: true,
          url: registerTicket({
            mode: 'local-file-mp4',
            localFilePath: safeTmpIn,
            targetHeight: 0,
            filename: sanitizeFilename(`${rawTitle}_original`, 'mp4'),
            mimeType: 'video/mp4',
            estimatedSize: buf.length,
            ownerSub: session.sub,
            requiresAuth: true,
            authorizationType,
          }),
        });

        const est720 = durationSec ? Math.round((1500000 / 8) * durationSec) : Math.round(buf.length * 0.7);
        streams.push({
          quality: '720p (HD)',
          format: 'MP4 (H.264 + AAC)',
          size: formatFileSize(est720),
          sizeBytes: est720,
          extension: 'mp4',
          mimeType: 'video/mp4',
          requiresAuth: true,
          url: registerTicket({
            mode: 'local-file-mp4',
            localFilePath: safeTmpIn,
            targetHeight: 720,
            filename: sanitizeFilename(`${rawTitle}_720p`, 'mp4'),
            mimeType: 'video/mp4',
            estimatedSize: est720,
            ownerSub: session.sub,
            requiresAuth: true,
            authorizationType,
          }),
        });
      }

      if (probe.hasAudio) {
        const estMp3 = durationSec ? Math.round((192000 / 8) * durationSec) : Math.max(32768, Math.round(buf.length * 0.2));
        streams.push({
          quality: 'Audio Only (MP3)',
          format: 'MP3 (192kbps)',
          size: formatFileSize(estMp3),
          sizeBytes: estMp3,
          extension: 'mp3',
          mimeType: 'audio/mpeg',
          requiresAuth: true,
          url: registerTicket({
            mode: 'local-file-mp3',
            localFilePath: safeTmpIn,
            filename: sanitizeFilename(`${rawTitle}_audio`, 'mp3'),
            mimeType: 'audio/mpeg',
            estimatedSize: estMp3,
            ownerSub: session.sub,
            requiresAuth: true,
            authorizationType,
          }),
        });
      }

      return res.json({
        platform: 'direct',
        title: rawTitle,
        duration: durationSec ? formatDurationSeconds(durationSec) : 'Ready',
        thumbnail: '',
        author: session.sub,
        isAuthorized: true,
        availableStreams: streams,
        legalNotice:
          'Authorised creator/permission media prepared securely. Temporary server files are automatically deleted after processing.',
      });
    } catch (err: any) {
      cleanupTempFile(safeTmpIn);
      return res.status(500).json({ error: err?.message || 'Unable to process uploaded media file.' });
    }
  }

  // Case B: Authorised direct media URL (must NOT be YouTube watch/stream bypass URL)
  const cleanUrl = String(mediaUrl).trim();
  const safety = isSafeUrlFn(cleanUrl);
  if (!safety.safe || !safety.parsedUrl) {
    return res.status(400).json({ error: safety.reason || 'Invalid direct media URL.' });
  }
  if (isYouTubeDomain(safety.parsedUrl.hostname)) {
    return res.status(403).json({
      error:
        'Direct extraction of YouTube watch or stream URLs is not permitted. Upload your creator video file or provide an authorised direct MP4/WebM/MP3 link.',
    });
  }

  const dnsCheck = await verifySafePublicUrlWithDns(cleanUrl);
  if (!dnsCheck.safe) {
    return res.status(400).json({ error: dnsCheck.reason || 'Blocked unsafe or unreachable media URL.' });
  }

  let headRes: globalThis.Response;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    headRes = await fetch(cleanUrl, {
      method: 'HEAD',
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': DEFAULT_UA },
    });
    clearTimeout(timer);

    if (headRes.url) {
      const redirDns = await verifySafePublicUrlWithDns(headRes.url);
      if (!redirDns.safe) {
        return res.status(400).json({ error: 'Redirected media URL points to a blocked network host.' });
      }
      if (isYouTubeDomain(new URL(headRes.url).hostname)) {
        return res.status(403).json({ error: 'Redirects to YouTube media streams are not permitted.' });
      }
    }

    if (!headRes.ok || headRes.status === 405) {
      const ctrl2 = new AbortController();
      const timer2 = setTimeout(() => ctrl2.abort(), 8000);
      headRes = await fetch(cleanUrl, {
        method: 'GET',
        signal: ctrl2.signal,
        redirect: 'follow',
        headers: { 'User-Agent': DEFAULT_UA, Range: 'bytes=0-1023' },
      });
      clearTimeout(timer2);
      headRes.body?.cancel().catch(() => {});
    }
  } catch {
    return res.status(502).json({
      error: 'Network error while reaching the remote media file. Verify the host is online and accessible.',
    });
  }

  if (!headRes.ok && headRes.status !== 206) {
    return res.status(502).json({
      error: `Remote media host returned HTTP ${headRes.status}. Ensure the file link is publicly downloadable.`,
    });
  }

  const contentType = (headRes.headers.get('content-type') || 'video/mp4').split(';')[0].trim().toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
    return res.status(400).json({
      error: 'URL returned an HTML web page instead of a direct media file (MP4, WebM, MOV, M4A, or MP3).',
    });
  }

  const rangeHeader = headRes.headers.get('content-range');
  let sizeBytes = Number(headRes.headers.get('content-length')) || 0;
  if (rangeHeader) {
    const m = rangeHeader.match(/\/(\d+)$/);
    if (m) sizeBytes = Number(m[1]);
  }

  if (sizeBytes > MAX_TEMP_MEDIA_BYTES) {
    return res.status(413).json({
      error: `Remote file (${formatFileSize(sizeBytes)}) exceeds the maximum download limit of ${formatFileSize(
        MAX_TEMP_MEDIA_BYTES
      )}.`,
    });
  }

  const ext = contentType.includes('audio/mpeg')
    ? 'mp3'
    : contentType.includes('audio/mp4')
    ? 'm4a'
    : contentType.includes('video/webm')
    ? 'webm'
    : 'mp4';

  const rawTitle =
    (typeof requestedTitle === 'string' && requestedTitle.trim()) ||
    decodeURIComponent((safety.parsedUrl.pathname.split('/').pop() || 'Authorised Media').replace(/\.[^.]+$/, '')) ||
    'Authorised Media';

  const streams: StreamOption[] = [
    {
      quality: 'Original Source File',
      format: `${ext.toUpperCase()} (Authorised Direct)`,
      size: formatFileSize(sizeBytes || undefined),
      sizeBytes: sizeBytes || undefined,
      extension: ext,
      mimeType: contentType.startsWith('video/') || contentType.startsWith('audio/') ? contentType : 'video/mp4',
      requiresAuth: true,
      url: registerTicket({
        mode: 'direct',
        videoUrl: cleanUrl,
        filename: sanitizeFilename(`${rawTitle}_original`, ext),
        mimeType: contentType.startsWith('video/') || contentType.startsWith('audio/') ? contentType : 'video/mp4',
        estimatedSize: sizeBytes || undefined,
        ownerSub: session.sub,
        requiresAuth: true,
        authorizationType,
      }),
    },
  ];

  if (contentType.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv'].includes(ext)) {
    streams.push({
      quality: '720p (HD)',
      format: 'MP4 (H.264 + AAC)',
      size: sizeBytes ? `~${formatFileSize(Math.round(sizeBytes * 0.7))}` : '720p MP4',
      extension: 'mp4',
      mimeType: 'video/mp4',
      requiresAuth: true,
      url: registerTicket({
        mode: 'ffmpeg-scale',
        videoUrl: cleanUrl,
        targetHeight: 720,
        filename: sanitizeFilename(`${rawTitle}_720p`, 'mp4'),
        mimeType: 'video/mp4',
        ownerSub: session.sub,
        requiresAuth: true,
        authorizationType,
      }),
    });
    streams.push({
      quality: 'Audio Only (MP3)',
      format: 'MP3 (192kbps)',
      size: 'Audio MP3',
      extension: 'mp3',
      mimeType: 'audio/mpeg',
      requiresAuth: true,
      url: registerTicket({
        mode: 'ffmpeg-mp3',
        audioUrl: cleanUrl,
        filename: sanitizeFilename(`${rawTitle}_audio`, 'mp3'),
        mimeType: 'audio/mpeg',
        ownerSub: session.sub,
        requiresAuth: true,
        authorizationType,
      }),
    });
  }

  return res.json({
    platform: 'direct',
    title: rawTitle,
    duration: 'Authorised',
    thumbnail: '',
    author: session.sub,
    isAuthorized: true,
    availableStreams: streams,
    legalNotice: 'Authorised media stream verified cleanly.',
  });
}

// =========================================================================
// Express Route: POST /api/media/analyze
// =========================================================================
export async function handleMediaAnalyze(
  req: Request,
  res: Response,
  isSafeUrlFn: (u: string) => SafeUrlCheck
) {
  const { url, platform } = req.body || {};

  if (!url || typeof url !== 'string' || !url.trim()) {
    return res.status(400).json({ error: 'A valid video URL is required.' });
  }

  const cleanUrl = url.trim();
  const safetyCheck = isSafeUrlFn(cleanUrl);
  if (!safetyCheck.safe || !safetyCheck.parsedUrl) {
    return res.status(400).json({ error: safetyCheck.reason || 'Invalid URL.' });
  }

  const parsed = safetyCheck.parsedUrl;
  const hostname = parsed.hostname.toLowerCase();

  let detectedPlatform = platform || 'direct';
  if (isYouTubeDomain(hostname)) {
    detectedPlatform = 'youtube';
  } else if (hostname.includes('tiktok.com')) {
    detectedPlatform = 'tiktok';
  } else if (hostname.includes('instagram.com')) {
    detectedPlatform = 'instagram';
  } else if (hostname.includes('facebook.com') || hostname.includes('fb.watch') || hostname.includes('fb.com')) {
    detectedPlatform = 'facebook';
  } else if (hostname.includes('x.com') || hostname.includes('twitter.com') || hostname.includes('t.co')) {
    detectedPlatform = 'twitter';
  } else {
    detectedPlatform = 'direct';
  }

  try {
    if (detectedPlatform === 'youtube') {
      const result = await analyzeYouTube(parsed);
      return res.json(result);
    }

    if (detectedPlatform === 'tiktok') {
      const result = await analyzeTikTok(cleanUrl);
      return res.json(result);
    }

    if (detectedPlatform === 'twitter') {
      const result = await analyzeTwitter(cleanUrl, parsed);
      return res.json(result);
    }

    if (detectedPlatform === 'instagram' || detectedPlatform === 'facebook') {
      const result = await analyzeSocialHtml(cleanUrl, detectedPlatform, isSafeUrlFn);
      return res.json(result);
    }

    const result = await analyzeDirectUrl(cleanUrl, parsed, isSafeUrlFn);
    return res.json(result);
  } catch (err: any) {
    const message = err?.message || 'Unable to analyze this media URL.';
    return res.status(400).json({ error: message });
  }
}

// =========================================================================
// Gallery-Compatible FFmpeg Pipeline (Standard FastStart MP4 / MP3 / M4A)
// =========================================================================
function buildSafeTempPath(ext: 'mp4' | 'mp3' | 'm4a' | 'bin'): string {
  const baseDir = path.resolve(os.tmpdir());
  const filePath = path.resolve(baseDir, `vidoclip_${crypto.randomUUID()}.${ext}`);
  if (!filePath.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid temporary output path.');
  }
  return filePath;
}

function cleanupTempFile(filePath: string) {
  fs.promises.unlink(filePath).catch(() => {});
}

async function runFfmpegToTempAndServe(
  req: Request,
  res: Response,
  args: string[],
  ext: 'mp4' | 'mp3' | 'm4a',
  setDownloadHeaders: (exactSize?: number) => void
): Promise<void> {
  const tmpPath = buildSafeTempPath(ext);
  const fullArgs = [...args, '-y', tmpPath];

  await new Promise<void>((resolve, reject) => {
    const ff = spawn(getFfmpegPath(), fullArgs, { shell: false });
    let stderrBuf = '';
    let clientClosed = false;

    const killTimer = setTimeout(() => {
      if (!ff.killed) ff.kill('SIGKILL');
      reject(new Error('Media encoding timed out. Please try a lower resolution or Fast Direct option.'));
    }, 5 * 60 * 1000);

    const onClose = () => {
      clientClosed = true;
      if (!ff.killed) ff.kill('SIGKILL');
    };
    req.on('close', onClose);

    ff.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString();
      if (stderrBuf.length > 2000) stderrBuf = stderrBuf.slice(-2000);
    });

    ff.on('error', (err) => {
      clearTimeout(killTimer);
      req.off('close', onClose);
      reject(err);
    });

    ff.on('close', (code) => {
      clearTimeout(killTimer);
      req.off('close', onClose);
      if (clientClosed) return reject(new Error('CLIENT_ABORTED'));
      if (code === 0) return resolve();
      console.warn('[ffmpeg] exited with code', code, stderrBuf.trim());
      reject(new Error('Unable to process media stream with FFmpeg.'));
    });
  }).catch((err) => {
    cleanupTempFile(tmpPath);
    throw err;
  });

  try {
    const stat = await fs.promises.stat(tmpPath);
    if (stat.size === 0) {
      cleanupTempFile(tmpPath);
      throw new Error('Encoded media file was empty.');
    }

    setDownloadHeaders(stat.size);
    const readStream = fs.createReadStream(tmpPath);
    const cleanup = () => cleanupTempFile(tmpPath);
    res.on('finish', cleanup);
    res.on('close', () => {
      readStream.destroy();
      cleanup();
    });
    readStream.on('error', () => {
      cleanup();
      if (!res.writableEnded) res.end();
    });
    readStream.pipe(res);
  } catch (err) {
    cleanupTempFile(tmpPath);
    throw err;
  }
}

function buildFfmpegInputArgs(url: string, headers?: Record<string, string>): string[] {
  if (!isSafeUpstreamUrl(url)) {
    throw new Error('Blocked unsafe upstream media URL.');
  }
  const headerStr = headers
    ? Object.entries(headers)
        .filter(([k, v]) => !/[\r\n]/.test(k) && !/[\r\n]/.test(v))
        .map(([k, v]) => `${k}: ${v}\r\n`)
        .join('')
    : undefined;
  const out = ['-user_agent', DEFAULT_UA];
  if (!url.includes('.m3u8')) {
    out.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '2');
  }
  if (headerStr) out.push('-headers', headerStr);
  out.push('-i', url);
  return out;
}

async function resolveSafeFinalUrl(url: string, headers?: Record<string, string>): Promise<string> {
  const initialDns = await verifySafePublicUrlWithDns(url);
  if (!initialDns.safe) {
    throw new Error(initialDns.reason || 'Blocked unsafe upstream media URL.');
  }
  if (url.includes('.m3u8')) return url;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(url, {
      method: 'HEAD',
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': DEFAULT_UA, ...(headers || {}) },
    });
    clearTimeout(timer);
    if (res.url) {
      const finalDns = await verifySafePublicUrlWithDns(res.url);
      if (!finalDns.safe) {
        throw new Error('Blocked unsafe redirected media stream URL.');
      }
      return res.url;
    }
  } catch (err: any) {
    if (err?.message?.includes('Blocked')) throw err;
  }
  return url;
}

const RANGE_CHUNK_BYTES = 8 * 1024 * 1024;

async function downloadFastToTemp(
  url: string,
  signal: AbortSignal,
  headers?: Record<string, string>
): Promise<string> {
  const dnsCheck = await verifySafePublicUrlWithDns(url);
  if (!dnsCheck.safe) {
    throw new Error(dnsCheck.reason || 'Blocked unsafe upstream media URL.');
  }
  const tmpPath = buildSafeTempPath('bin');
  const reqHeaders = { 'User-Agent': DEFAULT_UA, ...(headers || {}) };
  let fh: fs.promises.FileHandle | null = null;

  try {
    const firstRes = await fetch(url, {
      signal,
      redirect: 'follow',
      headers: { ...reqHeaders, Range: `bytes=0-${RANGE_CHUNK_BYTES - 1}` },
    });

    if (firstRes.url) {
      const redirCheck = await verifySafePublicUrlWithDns(firstRes.url);
      if (!redirCheck.safe) {
        firstRes.body?.cancel().catch(() => {});
        throw new Error('Blocked unsafe redirected media stream URL.');
      }
    }

    if (!firstRes.ok && firstRes.status !== 206) {
      throw new Error(`Upstream media stream failed (HTTP ${firstRes.status}).`);
    }

    fh = await fs.promises.open(tmpPath, 'w');

    if (firstRes.status === 206) {
      const firstBuf = Buffer.from(await firstRes.arrayBuffer());
      await fh.write(firstBuf, 0, firstBuf.length, 0);

      const contentRange = firstRes.headers.get('content-range') || '';
      const totalMatch = contentRange.match(/\/(\d+)$/);
      const totalSize = totalMatch ? Number(totalMatch[1]) : firstBuf.length;

      if (totalSize > MAX_TEMP_MEDIA_BYTES) {
        throw new Error(`Media stream exceeds maximum supported file size (${formatFileSize(MAX_TEMP_MEDIA_BYTES)}).`);
      }

      if (totalSize > firstBuf.length) {
        const ranges: Array<{ start: number; end: number }> = [];
        for (let start = firstBuf.length; start < totalSize; start += RANGE_CHUNK_BYTES) {
          ranges.push({ start, end: Math.min(totalSize - 1, start + RANGE_CHUNK_BYTES - 1) });
        }

        const concurrency = 4;
        let nextIdx = 0;
        const worker = async () => {
          while (nextIdx < ranges.length) {
            if (signal.aborted) throw new Error('CLIENT_ABORTED');
            const range = ranges[nextIdx++];
            const chunkRes = await fetch(url, {
              signal,
              redirect: 'follow',
              headers: { ...reqHeaders, Range: `bytes=${range.start}-${range.end}` },
            });
            if (chunkRes.url) {
              const redirCheck = await verifySafePublicUrlWithDns(chunkRes.url);
              if (!redirCheck.safe) {
                chunkRes.body?.cancel().catch(() => {});
                throw new Error('Blocked unsafe redirected media stream URL.');
              }
            }
            if (!chunkRes.ok && chunkRes.status !== 206) {
              throw new Error(`Upstream chunk failed (HTTP ${chunkRes.status}).`);
            }
            const chunkBuf = Buffer.from(await chunkRes.arrayBuffer());
            await fh!.write(chunkBuf, 0, chunkBuf.length, range.start);
          }
        };

        await Promise.all(Array.from({ length: Math.min(concurrency, ranges.length) }, () => worker()));
      }
    } else {
      if (!firstRes.body) throw new Error('Empty upstream media body.');
      const lenHeader = Number(firstRes.headers.get('content-length')) || 0;
      if (lenHeader > MAX_TEMP_MEDIA_BYTES) {
        firstRes.body.cancel().catch(() => {});
        throw new Error(`Media stream exceeds maximum supported file size (${formatFileSize(MAX_TEMP_MEDIA_BYTES)}).`);
      }
      const reader = firstRes.body.getReader();
      let offset = 0;
      while (true) {
        if (signal.aborted) throw new Error('CLIENT_ABORTED');
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          offset += value.byteLength;
          if (offset > MAX_TEMP_MEDIA_BYTES) {
            reader.cancel().catch(() => {});
            throw new Error(`Media stream exceeds maximum supported file size (${formatFileSize(MAX_TEMP_MEDIA_BYTES)}).`);
          }
          await fh.write(value, 0, value.byteLength, offset - value.byteLength);
        }
      }
    }

    await fh.close();
    fh = null;
    return tmpPath;
  } catch (err: any) {
    if (fh) await fh.close().catch(() => {});
    cleanupTempFile(tmpPath);
    if (err?.name === 'AbortError' || signal.aborted) {
      throw new Error('CLIENT_ABORTED');
    }
    throw err;
  }
}

async function muxAndServeMp4(
  req: Request,
  res: Response,
  videoUrl: string,
  setDownloadHeaders: (exactSize?: number) => void,
  audioUrl?: string,
  headers?: Record<string, string>,
  isHls = false
) {
  const safeVideo = await resolveSafeFinalUrl(videoUrl, headers);
  const safeAudio = audioUrl ? await resolveSafeFinalUrl(audioUrl, headers) : undefined;

  const baseInputs = ['-loglevel', 'error', ...buildFfmpegInputArgs(safeVideo, headers)];
  if (safeAudio) {
    baseInputs.push(...buildFfmpegInputArgs(safeAudio, headers));
  }

  const copyArgs = isHls
    ? [...baseInputs, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', '-f', 'mp4']
    : [...baseInputs, '-c:v', 'copy', '-c:a', 'copy', '-movflags', '+faststart', '-f', 'mp4'];

  try {
    return await runFfmpegToTempAndServe(req, res, copyArgs, 'mp4', setDownloadHeaders);
  } catch (err: any) {
    if (err?.message === 'CLIENT_ABORTED' || res.headersSent) throw err;
  }

  try {
    const audioFixArgs = [
      ...baseInputs,
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
    ];
    return await runFfmpegToTempAndServe(req, res, audioFixArgs, 'mp4', setDownloadHeaders);
  } catch (err: any) {
    if (err?.message === 'CLIENT_ABORTED' || res.headersSent) throw err;
  }

  return await encodeAndServeScaledMp4(req, res, safeVideo, 0, setDownloadHeaders, safeAudio, headers, true);
}

async function encodeAndServeScaledMp4(
  req: Request,
  res: Response,
  videoUrl: string,
  targetHeight: number,
  setDownloadHeaders: (exactSize?: number) => void,
  audioUrl?: string,
  headers?: Record<string, string>,
  keepNativeResolution = false
) {
  const safeVideo = await resolveSafeFinalUrl(videoUrl, headers);
  const safeAudio = audioUrl ? await resolveSafeFinalUrl(audioUrl, headers) : undefined;

  const args = ['-loglevel', 'error', ...buildFfmpegInputArgs(safeVideo, headers)];
  if (safeAudio) {
    args.push(...buildFfmpegInputArgs(safeAudio, headers));
  }

  if (!keepNativeResolution && targetHeight > 0) {
    const scaleFlag = targetHeight >= 2160 ? 'fast_bilinear' : 'bicubic';
    const scaleExpr = `scale='if(gt(iw,ih),-2,${targetHeight})':'if(gt(iw,ih),${targetHeight},-2)':flags=${scaleFlag}`;
    args.push('-vf', scaleExpr);
  }

  const preset = targetHeight >= 2160 ? 'ultrafast' : 'veryfast';
  const crf = targetHeight >= 2160 ? '25' : targetHeight >= 1080 ? '22' : '23';

  args.push(
    '-threads',
    '0',
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    crf,
    ...(targetHeight >= 2160 ? ['-maxrate', '14M', '-bufsize', '28M'] : []),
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
    'mp4'
  );

  await runFfmpegToTempAndServe(req, res, args, 'mp4', setDownloadHeaders);
}

async function encodeAndServeAudio(
  req: Request,
  res: Response,
  sourceUrl: string,
  format: 'mp3' | 'm4a',
  setDownloadHeaders: (exactSize?: number) => void,
  headers?: Record<string, string>
) {
  const safeSource = await resolveSafeFinalUrl(sourceUrl, headers);
  const args: string[] = ['-loglevel', 'error', ...buildFfmpegInputArgs(safeSource, headers), '-vn'];
  if (format === 'mp3') {
    args.push('-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3');
  } else {
    args.push('-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'ipod');
  }
  await runFfmpegToTempAndServe(req, res, args, format, setDownloadHeaders);
}

async function serveLocalAuthorisedMedia(
  req: Request,
  res: Response,
  localPath: string,
  mode: 'local-file-mp4' | 'local-file-mp3',
  targetHeight: number,
  setDownloadHeaders: (exactSize?: number) => void
) {
  const baseDir = path.resolve(os.tmpdir());
  const resolved = path.resolve(localPath);
  if (!resolved.startsWith(baseDir + path.sep) || !fs.existsSync(resolved)) {
    return res.status(404).json({ error: 'Authorised upload session expired. Please re-attach your media file.' });
  }

  if (mode === 'local-file-mp3') {
    const args = ['-loglevel', 'error', '-i', resolved, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3'];
    return await runFfmpegToTempAndServe(req, res, args, 'mp3', setDownloadHeaders);
  }

  const args = ['-loglevel', 'error', '-i', resolved];
  if (targetHeight > 0) {
    args.push(
      '-vf',
      `scale='if(gt(iw,ih),-2,${targetHeight})':'if(gt(iw,ih),${targetHeight},-2)':flags=bicubic`,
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
      '-movflags',
      '+faststart',
      '-f',
      'mp4'
    );
  } else {
    args.push('-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4');
  }

  try {
    return await runFfmpegToTempAndServe(req, res, args, 'mp4', setDownloadHeaders);
  } catch (err: any) {
    if (err?.message === 'CLIENT_ABORTED' || res.headersSent) throw err;
    const fallbackArgs = [
      '-loglevel',
      'error',
      '-i',
      resolved,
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
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
    ];
    return await runFfmpegToTempAndServe(req, res, fallbackArgs, 'mp4', setDownloadHeaders);
  }
}

async function proxyDirectStream(
  req: Request,
  res: Response,
  targetUrl: string,
  setDownloadHeaders: (exactSize?: number) => void,
  headers?: Record<string, string>
) {
  const dnsCheck = await verifySafePublicUrlWithDns(targetUrl);
  if (!dnsCheck.safe) {
    return res.status(400).json({ error: dnsCheck.reason || 'Blocked unsafe media stream URL.' });
  }
  const ctrl = new AbortController();
  req.on('close', () => ctrl.abort());

  const upstream = await fetch(targetUrl, {
    signal: ctrl.signal,
    redirect: 'follow',
    headers: {
      'User-Agent': DEFAULT_UA,
      ...(headers || {}),
    },
  });

  if (upstream.url) {
    const redirDns = await verifySafePublicUrlWithDns(upstream.url);
    if (!redirDns.safe) {
      upstream.body?.cancel().catch(() => {});
      return res.status(400).json({ error: 'Blocked unsafe redirected media stream URL.' });
    }
  }

  if (!upstream.ok || !upstream.body) {
    throw new Error(`Upstream media stream failed (HTTP ${upstream.status}).`);
  }

  const lenHeader = upstream.headers.get('content-length');
  const exactSize = lenHeader && Number(lenHeader) > 0 ? Number(lenHeader) : undefined;
  if (exactSize && exactSize > MAX_TEMP_MEDIA_BYTES) {
    upstream.body.cancel().catch(() => {});
    return res.status(413).json({
      error: `Media file (${formatFileSize(exactSize)}) exceeds the ${formatFileSize(MAX_TEMP_MEDIA_BYTES)} maximum file size limit.`,
    });
  }

  setDownloadHeaders(exactSize);

  const nodeStream = Readable.fromWeb(upstream.body as any);
  let streamedBytes = 0;
  nodeStream.on('data', (chunk: Buffer) => {
    streamedBytes += chunk.length;
    if (streamedBytes > MAX_TEMP_MEDIA_BYTES) {
      nodeStream.destroy(new Error('File size limit exceeded during download.'));
    }
  });
  nodeStream.on('error', () => {
    if (!res.writableEnded) res.end();
  });
  nodeStream.pipe(res);
}

// =========================================================================
// Express Route: GET /api/media/download/:token
// =========================================================================
export async function handleMediaDownload(
  req: Request,
  res: Response,
  session: VerifiedSessionContext | null = null
) {
  cleanupExpiredTickets();
  const token = req.params.token;
  const ticket = ticketStore.get(token);

  if (!ticket) {
    return res.status(404).json({
      error: 'This download link has expired. Please analyze or prepare the media again.',
    });
  }

  if (ticket.requiresAuth || ticket.ownerSub) {
    if (!session) {
      return res.status(401).json({
        error: 'Authentication required or session expired. Please sign in to download this authorised media.',
      });
    }
    if (ticket.ownerSub && session.sub !== ticket.ownerSub && session.role !== 'admin') {
      return res.status(403).json({
        error: 'Access denied. This authorised download ticket belongs to another user account.',
      });
    }
  }

  const setDownloadHeaders = (exactSize?: number) => {
    if (res.headersSent) return;
    res.setHeader('Content-Type', ticket.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${ticket.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Length, X-Estimated-Content-Length, Content-Disposition'
    );
    if (exactSize && exactSize > 0) {
      res.setHeader('Content-Length', String(exactSize));
    } else if (ticket.estimatedSize && ticket.estimatedSize > 0) {
      res.setHeader('X-Estimated-Content-Length', String(ticket.estimatedSize));
    }
  };

  try {
    if ((ticket.mode === 'local-file-mp4' || ticket.mode === 'local-file-mp3') && ticket.localFilePath) {
      return await serveLocalAuthorisedMedia(
        req,
        res,
        ticket.localFilePath,
        ticket.mode,
        ticket.targetHeight || 0,
        setDownloadHeaders
      );
    }

    if (ticket.mode === 'direct' && ticket.videoUrl) {
      return await proxyDirectStream(req, res, ticket.videoUrl, setDownloadHeaders, ticket.headers);
    }

    if (ticket.mode === 'ffmpeg-hls-mp4' && ticket.videoUrl) {
      return await muxAndServeMp4(
        req,
        res,
        ticket.videoUrl,
        setDownloadHeaders,
        ticket.audioUrl,
        ticket.headers,
        true
      );
    }

    if (ticket.mode === 'ffmpeg-remux-mp4' && ticket.videoUrl) {
      return await muxAndServeMp4(
        req,
        res,
        ticket.videoUrl,
        setDownloadHeaders,
        ticket.audioUrl,
        ticket.headers,
        false
      );
    }

    if (ticket.mode === 'ffmpeg-scale' && ticket.videoUrl) {
      return await encodeAndServeScaledMp4(
        req,
        res,
        ticket.videoUrl,
        ticket.targetHeight || 2160,
        setDownloadHeaders,
        ticket.audioUrl,
        ticket.headers,
        false
      );
    }

    if (ticket.mode === 'ffmpeg-mux' && ticket.videoUrl && ticket.audioUrl) {
      return await muxAndServeMp4(
        req,
        res,
        ticket.videoUrl,
        setDownloadHeaders,
        ticket.audioUrl,
        ticket.headers,
        false
      );
    }

    if (ticket.mode === 'ffmpeg-mp3' && ticket.audioUrl) {
      return await encodeAndServeAudio(req, res, ticket.audioUrl, 'mp3', setDownloadHeaders, ticket.headers);
    }

    if (ticket.mode === 'ffmpeg-m4a' && ticket.audioUrl) {
      return await encodeAndServeAudio(req, res, ticket.audioUrl, 'm4a', setDownloadHeaders, ticket.headers);
    }

    return res.status(400).json({ error: 'Unsupported stream configuration.' });
  } catch (err: any) {
    if (err?.message === 'CLIENT_ABORTED') return;
    if (!res.headersSent) {
      return res.status(502).json({
        error: err?.message || 'Unable to stream media right now. Please try again.',
      });
    }
    if (!res.writableEnded) res.end();
  }
}

export function stopMediaDownloaderTimers(): void {
  clearInterval(ticketSweepTimer);
}

