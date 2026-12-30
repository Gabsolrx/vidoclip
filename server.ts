import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import compression from 'compression';
import session from 'express-session';
import path from 'path';
import os from 'os';
import fs from 'fs';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { getFfmpegPath, getFfprobePath } from './src/server/mediaBinaries';
import { PersistentSupabaseSessionStore } from './src/server/sessionStore';
import {
  AI_MODEL_CATALOG,
  CharacterVoiceId,
  checkHuggingFaceAvailability,
  classifyProviderError,
  editImageWithHuggingFace,
  enhanceAiPrompt,
  generateOpenSourceImage,
  generateOpenSourceVideo,
  getCloudflareCredentials,
  removeOpenSourceImageBackground,
  replaceImageBackgroundServer,
  synthesizeCharacterSpeech,
} from './src/server/openSourceAi';
import {
  checkOutputAssetExists,
  getActiveJobBuffer,
  getCloudflareQuotaSummary,
  getDailyAiUsageSummary,
  hydrateAiHistoryFromSupabase,
  incrementDailyAiUsage,
  listScopedAiGenerations,
  recordAiGeneration,
  resolveAiGenerationById,
  resolveOutputAssetBuffer,
  saveOutputFileToDurableStorage,
  setActiveJobBuffer,
  syncAiGenerationsToSupabase,
  updateAiGenerationStatus,
} from './src/server/aiHistoryStore';
import {
  handleMediaAnalyze,
  handleMediaDownload,
  SafeUrlCheck,
  stopMediaDownloaderTimers,
} from './src/server/mediaDownloader';
import { createPollinationsRouter } from './src/server/routes/pollinations';
import { isPollinationsConfigured } from './src/server/services/pollinations';
import {
  registerOrUpdateUser,
  authenticateOrFetchUser,
  resolveRegisteredUserByEmail,
  updateAuthenticatedUserProfile,
  deleteRegisteredUser,
  resetUserUsageCount,
  deleteAllRegisteredUsers,
  resetToolUsageById,
  resetAllToolUsage,
  deleteUsageEventById,
  clearAllUsageEvents,
  resetAllAdminData,
  recordToolUsageEvent,
  getAdminDashboardData,
  getPublicPlatformConfigSummary,
  syncAllLocalUsersToSupabase,
  syncPlatformSettingsToSupabase,
  hydrateFromSupabase,
  getSupabaseStatusSummary,
  resolveSupabaseDetails,
  testSupabaseConnection,
  connectDatabaseSchemaWithWebsite,
  getPlatformLimits,
  updatePlatformLimits,
  getPlatformAdSettings,
  updatePlatformAdSettings,
  verifyAdminCredentials,
  updateAdminPasscode,
  isCustomAdminPasscodeSet,
  needsAdminSetup,
  needsAdminUsernameSetup,
  setupInitialAdminPasscode,
  getEffectiveAdminUsername,
  isEnvAdminUsernameLocked,
  isEnvAdminPasscodeLocked,
} from './src/server/supabaseStore';

// App Configuration & Environment Limits
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const CONFIG = {
  freeMaxVideoUploadMB: Number(process.env.FREE_MAX_VIDEO_UPLOAD_MB || 300),
  premiumMaxVideoUploadMB: Number(process.env.PREMIUM_MAX_VIDEO_UPLOAD_MB || 2048),
  freeMaxImageUploadMB: Number(process.env.FREE_MAX_IMAGE_UPLOAD_MB || 30),
  rateLimitRequestsPerMin: Number(process.env.RATE_LIMIT_PER_MIN || 60),
  appStartTime: Date.now(),
};

// In-Memory Analytics & Job Store for Admin Dashboard
interface ServerJobRecord {
  id: string;
  type: 'video-compress' | 'image-compress' | 'video-download' | 'convert' | 'ai-video' | 'social-resize';
  name: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  inputSize: number;
  outputSize?: number;
  createdAt: number;
}

const serverStats = {
  totalJobsProcessed: 0,
  totalBytesSaved: 0,
  activeQueueCount: 0,
  recentJobs: [] as ServerJobRecord[],
};

interface ProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  audioCodec: string;
  bitRateBps: number;
}

function runFfprobe(filePath: string): Promise<ProbeInfo> {
  return new Promise((resolve) => {
    const proc = spawn(
      getFfprobePath(),
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { shell: false }
    );
    let stdout = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve({ durationSec: 10, width: 1280, height: 720, hasAudio: true, audioCodec: '', bitRateBps: 0 });
    }, 15000);

    proc.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 512 * 1024) stdout += chunk.toString();
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve({ durationSec: 10, width: 1280, height: 720, hasAudio: true, audioCodec: '', bitRateBps: 0 });
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !stdout.trim()) {
        return resolve({ durationSec: 10, width: 1280, height: 720, hasAudio: true, audioCodec: '', bitRateBps: 0 });
      }
      try {
        const parsed: any = JSON.parse(stdout);
        const streams: any[] = Array.isArray(parsed.streams) ? parsed.streams : [];
        const vStream = streams.find((s) => s.codec_type === 'video');
        const aStream = streams.find((s) => s.codec_type === 'audio');
        const dur =
          Number(parsed.format?.duration) ||
          Number(vStream?.duration) ||
          10;
        const br = Number(parsed.format?.bit_rate) || 0;
        resolve({
          durationSec: dur > 0 ? dur : 10,
          width: Number(vStream?.width) || 1280,
          height: Number(vStream?.height) || 720,
          hasAudio: Boolean(aStream),
          audioCodec: aStream?.codec_name ? String(aStream.codec_name).toLowerCase() : '',
          bitRateBps: br > 0 ? br : 0,
        });
      } catch {
        resolve({ durationSec: 10, width: 1280, height: 720, hasAudio: true, audioCodec: '', bitRateBps: 0 });
      }
    });
  });
}

// Helper: Run FFmpeg safely with spawn (shell: false) and timeout
function runFfmpeg(args: string[], timeoutMs = 180000): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(getFfmpegPath(), args, {
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) {
        stderr += chunk.toString();
      }
    });
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('FFmpeg video processing timed out'));
    }, timeoutMs);

    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderr.slice(-400)}`));
      }
    });
  });
}

// Helper: Run FFmpeg with live `-progress pipe:1` parsing so long encodes report real percentage
function runFfmpegWithProgress(
  args: string[],
  durationSec: number,
  onProgress: (pct: number, processedSec: number) => void,
  timeoutMs = 240000
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanArgs = [...args];
    const progressArgs = ['-progress', 'pipe:1', '-nostats', ...cleanArgs];
    const proc = spawn(getFfmpegPath(), progressArgs, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let stdoutBuf = '';
    const safeDuration = Math.max(0.5, durationSec);

    proc.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('out_time_us=')) {
          const us = Number(trimmed.slice('out_time_us='.length));
          if (Number.isFinite(us) && us >= 0) {
            const sec = us / 1_000_000;
            const pct = Math.min(98, Math.max(1, Math.round((sec / safeDuration) * 100)));
            onProgress(pct, Math.min(safeDuration, sec));
          }
        } else if (trimmed.startsWith('out_time_ms=')) {
          const msOrUs = Number(trimmed.slice('out_time_ms='.length));
          if (Number.isFinite(msOrUs) && msOrUs >= 0) {
            const sec = msOrUs / 1_000_000;
            const pct = Math.min(98, Math.max(1, Math.round((sec / safeDuration) * 100)));
            onProgress(pct, Math.min(safeDuration, sec));
          }
        } else if (trimmed === 'progress=end') {
          onProgress(99, safeDuration);
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) {
        stderr += chunk.toString();
      }
    });

    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('FFmpeg video processing timed out'));
    }, timeoutMs);

    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderr.slice(-400)}`));
      }
    });
  });
}

// Helper: Ensure a temporary file path is strictly confined inside os.tmpdir()
function createConfinedTempPath(prefix: string, ext: string): string {
  const baseDir = path.resolve(os.tmpdir());
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeExt = ext.replace(/[^a-zA-Z0-9.]/g, '');
  const unique = `${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}${safeExt}`;
  const candidate = path.resolve(baseDir, unique);
  if (!candidate.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid temporary file path');
  }
  return candidate;
}

// Helper: Safely remove temporary files
async function removeTempFiles(paths: string[]) {
  for (const p of paths) {
    try {
      if (p && fs.existsSync(p)) {
        await fs.promises.unlink(p);
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

function resolveSessionSigningKey(): string {
  const configured = (process.env.SESSION_SECRET || '').trim();
  if (configured) return configured;
  if (IS_PRODUCTION) {
    console.error(
      '[Startup Error] Missing required environment variable SESSION_SECRET in production. Configure SESSION_SECRET in Render Environment Variables before starting.'
    );
    process.exit(1);
  }
  console.warn('[Config] SESSION_SECRET not set in development; using dev-only session key.');
  return crypto.randomBytes(32).toString('hex');
}

const SESSION_SIGNING_KEY = resolveSessionSigningKey();
const SESSION_COOKIE_NAME = 'vidoclip.sid';
const DEFAULT_USER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SHORT_USER_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

interface SessionPayload {
  role: 'admin' | 'user';
  sub: string;
  username?: string;
  exp: number;
}

function signAdminBearerToken(username?: string): string {
  const payload: SessionPayload = {
    role: 'admin',
    sub: 'admin',
    ...(username ? { username } : {}),
    exp: Date.now() + ADMIN_SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SIGNING_KEY).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function getActiveAdminFromSession(req: Request): SessionPayload | null {
  const adminSess = req.session?.admin;
  if (!adminSess?.authenticated) return null;
  if (typeof adminSess.expiresAt !== 'number' || adminSess.expiresAt <= Date.now()) {
    delete req.session.admin;
    return null;
  }
  return {
    role: 'admin',
    sub: 'admin',
    ...(adminSess.username ? { username: adminSess.username } : {}),
    exp: adminSess.expiresAt,
  };
}

async function getActiveUserFromSession(req: Request): Promise<SessionPayload | null> {
  const userSess = req.session?.user;
  if (!userSess?.email) return null;
  const registered = await resolveRegisteredUserByEmail(userSess.email);
  if (!registered) {
    delete req.session.user;
    return null;
  }
  const cookieExp = req.session?.cookie?.expires
    ? new Date(req.session.cookie.expires).getTime()
    : Date.now() + DEFAULT_USER_SESSION_TTL_MS;
  if (cookieExp <= Date.now()) {
    delete req.session.user;
    return null;
  }
  return { role: 'user', sub: registered.email, exp: cookieExp };
}

async function extractSessionToken(req: Request, preferredRole?: 'admin' | 'user'): Promise<SessionPayload | null> {
  if (preferredRole === 'admin') {
    const adminSess = getActiveAdminFromSession(req);
    if (adminSess) return adminSess;
  } else if (preferredRole === 'user') {
    const userSess = await getActiveUserFromSession(req);
    if (userSess) return userSess;
  } else {
    const userSess = await getActiveUserFromSession(req);
    if (userSess) return userSess;
    const adminSess = getActiveAdminFromSession(req);
    if (adminSess) return adminSess;
  }

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    if (parsed.role !== 'admin' && parsed.role !== 'user') return null;
    if (preferredRole && parsed.role !== preferredRole) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || forwardedProto === 'https';
}

function hasCrossOriginFrontendConfigured(requestHost?: string): boolean {
  const candidates = [
    process.env.FRONTEND_URL || '',
    process.env.ADDITIONAL_ALLOWED_ORIGINS || '',
  ]
    .join(',')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  if (candidates.length === 0) return false;
  if (!requestHost) return true;
  const cleanReqHost = requestHost.toLowerCase();
  return candidates.some((raw) => {
    try {
      return new URL(raw).host.toLowerCase() !== cleanReqHost;
    } catch {
      return false;
    }
  });
}

function resolveCookiePolicyForRequest(req: Request): {
  httpOnly: boolean;
  path: string;
  domain: string | undefined;
  sameSite: 'lax' | 'none' | 'strict';
  secure: boolean;
} {
  const https = isHttpsRequest(req);
  const envSameSite = (process.env.SESSION_COOKIE_SAMESITE || '').trim().toLowerCase();
  const cookieDomain = (process.env.SESSION_COOKIE_DOMAIN || '').trim() || undefined;
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const secFetchDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  const originHeader = String(req.headers.origin || '').toLowerCase();
  const requestHost = (req.get('host') || '').toLowerCase();
  const originIsCrossHost = Boolean(originHeader && requestHost && !originHeader.includes(requestHost));
  const isCrossOriginFrontend = hasCrossOriginFrontendConfigured(requestHost);
  const isEmbeddedCloudPreview = requestHost.endsWith('.run.app');

  let sameSite: 'lax' | 'none' | 'strict' = 'lax';
  if (envSameSite === 'strict' || envSameSite === 'lax' || envSameSite === 'none') {
    sameSite = envSameSite === 'none' && !https ? 'lax' : envSameSite;
  } else if (
    https &&
    (isCrossOriginFrontend ||
      originIsCrossHost ||
      isEmbeddedCloudPreview ||
      secFetchSite === 'cross-site' ||
      secFetchDest === 'iframe')
  ) {
    sameSite = 'none';
  }

  return {
    httpOnly: true,
    path: '/',
    domain: cookieDomain,
    sameSite,
    secure: sameSite === 'none' ? true : IS_PRODUCTION ? https : https,
  };
}

function applySessionCookiePolicy(req: Request): void {
  if (!req.session?.cookie) return;
  const policy = resolveCookiePolicyForRequest(req);
  req.session.cookie.httpOnly = policy.httpOnly;
  req.session.cookie.path = policy.path;
  if (policy.domain) req.session.cookie.domain = policy.domain;
  req.session.cookie.sameSite = policy.sameSite;
  req.session.cookie.secure = policy.secure;
}

function ensureSessionCsrfToken(req: Request): string {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  return req.session.csrfToken;
}

function saveExpressSession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!req.session) {
      resolve();
      return;
    }
    applySessionCookiePolicy(req);
    req.session.save((err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function regenerateAndSaveSession(
  req: Request,
  mutate: (nextSession: express.Request['session']) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!req.session) {
      reject(new Error('Session middleware is unavailable.'));
      return;
    }
    const existingUser = req.session.user;
    const existingAdmin = req.session.admin;
    req.session.regenerate((regenErr) => {
      if (regenErr) {
        reject(regenErr);
        return;
      }
      if (existingUser) req.session.user = existingUser;
      if (existingAdmin) req.session.admin = existingAdmin;
      req.session.csrfToken = crypto.randomBytes(24).toString('hex');
      mutate(req.session);
      applySessionCookiePolicy(req);
      req.session.save((saveErr) => {
        if (saveErr) {
          reject(saveErr);
          return;
        }
        resolve(req.session.csrfToken || '');
      });
    });
  });
}

function destroyExpressSession(req: Request, res: Response): Promise<void> {
  return new Promise((resolve) => {
    const policy = resolveCookiePolicyForRequest(req);
    const clearOpts: express.CookieOptions = {
      httpOnly: true,
      path: policy.path,
      sameSite: policy.sameSite,
      secure: policy.secure,
      ...(policy.domain ? { domain: policy.domain } : {}),
    };
    if (!req.session) {
      res.clearCookie(SESSION_COOKIE_NAME, clearOpts);
      resolve();
      return;
    }
    req.session.destroy(() => {
      res.clearCookie(SESSION_COOKIE_NAME, clearOpts);
      resolve();
    });
  });
}

interface RequestWithSession extends Request {
  verifiedSession?: SessionPayload;
}

function signOutputAccessToken(
  jobId: string,
  userId: string,
  ttlMs = 6 * 60 * 60 * 1000
): string {
  const payload = { jobId, userId, exp: Date.now() + ttlMs };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SIGNING_KEY).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyOutputAccessToken(
  token: string,
  expectedJobId: string
): { jobId: string; userId: string } | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      jobId?: string;
      userId?: string;
      exp?: number;
    };
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    if (parsed.jobId !== expectedJobId || typeof parsed.userId !== 'string') {
      return null;
    }
    return { jobId: parsed.jobId, userId: parsed.userId };
  } catch {
    return null;
  }
}

function appendOutputAccessUrl(
  outputUrl: string | undefined,
  jobId: string,
  userId: string
): string | undefined {
  if (!outputUrl || (!outputUrl.startsWith('/api/ai/') && !outputUrl.startsWith('/api/media/'))) {
    return outputUrl;
  }
  const cleanBase = outputUrl.split('?')[0];
  const access = signOutputAccessToken(jobId, userId);
  return `${cleanBase}?access=${encodeURIComponent(access)}`;
}

async function requireAdminAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const sessionCtx = await extractSessionToken(req, 'admin');
    if (!sessionCtx || sessionCtx.role !== 'admin') {
      res.status(401).json({ error: 'Administrator authentication required.' });
      return;
    }
    (req as RequestWithSession).verifiedSession = sessionCtx;
    next();
  } catch (err) {
    next(err);
  }
}

async function requireUserOrAdminAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const sessionCtx = await extractSessionToken(req);
    if (!sessionCtx) {
      res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
      return;
    }
    if (sessionCtx.role === 'user' && !(await resolveRegisteredUserByEmail(sessionCtx.sub))) {
      res.status(401).json({ error: 'Session is no longer active. Please sign in again.' });
      return;
    }
    (req as RequestWithSession).verifiedSession = sessionCtx;
    next();
  } catch (err) {
    next(err);
  }
}

async function getAllowedVideoUploadMB(session?: SessionPayload): Promise<number> {
  const limits = getPlatformLimits();
  if (session?.role === 'admin') {
    return limits.premiumMaxVideoUploadMB || CONFIG.premiumMaxVideoUploadMB;
  }
  if (session?.role === 'user') {
    const user = await resolveRegisteredUserByEmail(session.sub);
    if (user?.plan === 'pro') {
      return limits.premiumMaxVideoUploadMB || CONFIG.premiumMaxVideoUploadMB;
    }
  }
  return limits.freeMaxVideoUploadMB || CONFIG.freeMaxVideoUploadMB;
}

async function enforceVideoUploadLimitHeader(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const maxMB = await getAllowedVideoUploadMB((req as RequestWithSession).verifiedSession);
    const maxBytes = maxMB * 1024 * 1024;
    const rawLength = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(rawLength) && rawLength > maxBytes) {
      res.status(413).json({
        error: `Uploaded video exceeds the maximum allowed limit of ${maxMB} MB for your current plan.`,
      });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}

function createRateLimiter(getMaxRequests: () => number, windowMs: number, errorMessage: string) {
  const buckets = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0].trim()
        : '') ||
      req.ip ||
      'unknown';
    const now = Date.now();
    const maxRequests = Math.max(1, getMaxRequests());
    const recent = (buckets.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      res.status(429).json({ error: errorMessage });
      return;
    }
    recent.push(now);
    buckets.set(ip, recent);
    if (buckets.size > 2000) {
      for (const [k, list] of buckets.entries()) {
        if (list.every((ts) => now - ts >= windowMs)) {
          buckets.delete(k);
        }
      }
    }
    next();
  };
}

function buildAllowedCorsOrigins(): Set<string> {
  const origins = new Set<string>([
    'http://localhost:5173',
    'http://localhost:3000',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:3000',
  ]);
  const rawList = [
    process.env.FRONTEND_URL || '',
    process.env.ADDITIONAL_ALLOWED_ORIGINS || '',
    process.env.RENDER_EXTERNAL_URL || '',
  ]
    .join(',')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  for (const candidate of rawList) {
    try {
      const parsed = new URL(candidate);
      origins.add(`${parsed.protocol}//${parsed.host}`);
    } catch {
      if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
        origins.add(candidate);
      }
    }
  }
  return origins;
}

function logStartupEnvironmentReadiness(
  sbHydrated: boolean,
  aiHydrated: boolean,
  sessionStoreMode: string
) {
  const sbSummary = getSupabaseStatusSummary();
  if (sbSummary.hasUrl && !sbSummary.hasServiceRoleKey) {
    console.error(
      '[CRITICAL CONFIG] SUPABASE_URL is set but SUPABASE_SERVICE_ROLE_KEY is missing. Backend database reads/writes cannot operate without SUPABASE_SERVICE_ROLE_KEY.'
    );
  }
  if (IS_PRODUCTION && !sbSummary.configured) {
    console.error(
      '[CRITICAL CONFIG] Persistent Supabase database is not configured in production (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).'
    );
  }
  const missingImportant: string[] = [];
  if (!sbSummary.configured) missingImportant.push('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  if (!process.env.FRONTEND_URL?.trim() && IS_PRODUCTION) missingImportant.push('FRONTEND_URL');
  if (!isEnvAdminPasscodeLocked()) missingImportant.push('ADMIN_PASSCODE');

  if (missingImportant.length > 0) {
    console.warn(`[Config] Optional or deployment env vars not set: ${missingImportant.join(', ')}`);
  }

  console.log(
    `[Config] mode=${IS_PRODUCTION ? 'production' : 'development'}, sessionStore=${sessionStoreMode}, supabase=${sbSummary.configured}, serviceRole=${sbSummary.hasServiceRoleKey}, hydrated=${sbHydrated}, aiHistoryHydrated=${aiHydrated}, pollinations=${isPollinationsConfigured()}, corsOrigins=${buildAllowedCorsOrigins().size}`
  );
}

async function startServer() {
  const sbDetails = resolveSupabaseDetails();
  if (IS_PRODUCTION && sbDetails.hasUrl && !sbDetails.hasServiceRoleKey) {
    console.error(
      '[Startup Error] SUPABASE_URL is configured in production without SUPABASE_SERVICE_ROLE_KEY. Refusing to start with degraded database access.'
    );
    process.exit(1);
  }

  const [sbHydrated, aiHydrated] = await Promise.all([
    hydrateFromSupabase(),
    hydrateAiHistoryFromSupabase(),
  ]);
  const persistedLimits = getPlatformLimits();
  CONFIG.freeMaxVideoUploadMB = persistedLimits.freeMaxVideoUploadMB || CONFIG.freeMaxVideoUploadMB;
  CONFIG.premiumMaxVideoUploadMB =
    persistedLimits.premiumMaxVideoUploadMB || CONFIG.premiumMaxVideoUploadMB;

  const sessionStore = new PersistentSupabaseSessionStore();
  logStartupEnvironmentReadiness(sbHydrated, aiHydrated, sessionStore.getModeLabel());

  const allowedCorsOrigins = buildAllowedCorsOrigins();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(
    compression({
      threshold: 1024,
      level: 6,
    })
  );

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // ============================================================================
  // 0. UPTIMEROBOT & RENDER HEALTH ENDPOINTS (NO AUTH, NO CACHE, NO RATE LIMIT)
  // ============================================================================
  const sendHealthHeaders = (res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  };

  app.head('/health', (_req: Request, res: Response) => {
    sendHealthHeaders(res);
    res.status(200).end();
  });

  app.get('/health', (_req: Request, res: Response) => {
    sendHealthHeaders(res);
    res.status(200).json({
      status: 'ok',
      service: 'vidoclip-backend',
      uptimeSeconds: Math.floor((Date.now() - CONFIG.appStartTime) / 1000),
      timestamp: new Date().toISOString(),
    });
  });

  app.head('/api/health', (_req: Request, res: Response) => {
    sendHealthHeaders(res);
    res.status(200).end();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    sendHealthHeaders(res);
    res.status(200).json({
      status: 'healthy',
      service: 'vidoclip-api',
      uptimeSeconds: Math.floor((Date.now() - CONFIG.appStartTime) / 1000),
      timestamp: new Date().toISOString(),
    });
  });

  // ============================================================================
  // 0B. STRICT CORS ALLOWLIST MIDDLEWARE (VERCEL FRONTEND + LOCAL DEV)
  // ============================================================================
  app.use((req: Request, res: Response, next: NextFunction) => {
    const originHeader = req.headers.origin;
    if (!originHeader) {
      next();
      return;
    }

    const cleanOrigin = originHeader.trim().replace(/\/+$/, '');
    let isSameHostOrigin = false;
    try {
      const originHost = new URL(cleanOrigin).host.toLowerCase();
      const requestHost = (req.get('host') || '').toLowerCase();
      isSameHostOrigin = Boolean(originHost && requestHost && originHost === requestHost);
    } catch {
      isSameHostOrigin = false;
    }

    const isAllowed = isSameHostOrigin || allowedCorsOrigins.has(cleanOrigin);
    if (!isAllowed) {
      if (req.path.startsWith('/api/') || req.method === 'OPTIONS') {
        res.status(403).json({
          error: 'Origin not allowed by Vidoclip CORS policy. Configure FRONTEND_URL on the backend.',
        });
        return;
      }
      next();
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', cleanOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type,Authorization,X-Requested-With,X-CSRF-Token,X-Admin-Confirm'
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Disposition,Content-Length,X-Estimated-Content-Length,X-Original-Size,X-Compressed-Size,X-Video-Duration,X-AI-Model,X-AI-Provider'
    );
    res.setHeader('Access-Control-Max-Age', '86400');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  // ============================================================================
  // 0C. PERSISTENT HTTP-ONLY EXPRESS SESSION & CSRF PROTECTION
  // ============================================================================
  const sessionMiddleware = session({
    name: SESSION_COOKIE_NAME,
    secret: SESSION_SIGNING_KEY,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    proxy: true,
    cookie: {
      httpOnly: true,
      path: '/',
      domain: (process.env.SESSION_COOKIE_DOMAIN || '').trim() || undefined,
      sameSite: 'lax',
      secure: IS_PRODUCTION ? 'auto' : false,
      maxAge: DEFAULT_USER_SESSION_TTL_MS,
    },
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/health' || req.path === '/api/health') {
      next();
      return;
    }
    sessionMiddleware(req, res, (err) => {
      if (err) {
        next(err);
        return;
      }
      applySessionCookiePolicy(req);
      next();
    });
  });

  // CSRF defense for cookie-authenticated API mutations
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }

    const originHeader = String(req.headers.origin || '').trim().replace(/\/+$/, '');
    const refererHeader = String(req.headers.referer || '').trim();
    const requestHost = (req.get('host') || '').toLowerCase();

    if (!originHeader && refererHeader) {
      try {
        const refUrl = new URL(refererHeader);
        const refOrigin = `${refUrl.protocol}//${refUrl.host}`;
        const sameHostRef = Boolean(requestHost && refUrl.host.toLowerCase() === requestHost);
        if (!sameHostRef && !allowedCorsOrigins.has(refOrigin)) {
          res.status(403).json({ error: 'Cross-site request blocked by CSRF policy.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid request referer.' });
        return;
      }
    }

    const hasCustomRequestedHeader = Boolean(req.headers['x-requested-with'] || req.headers['x-csrf-token']);
    if (!hasCustomRequestedHeader) {
      res.status(403).json({ error: 'Missing required CSRF verification header.' });
      return;
    }

    const hasAuthenticatedCookieSession = Boolean(req.session?.user || req.session?.admin);
    const sessionCsrf = req.session?.csrfToken;
    const isAuthEntryRoute =
      req.path === '/users/signin' ||
      req.path === '/users/register' ||
      req.path === '/admin/login' ||
      req.path === '/admin/setup';

    if (hasAuthenticatedCookieSession && sessionCsrf && !isAuthEntryRoute) {
      const providedCsrf = String(req.headers['x-csrf-token'] || '');
      const a = Buffer.from(providedCsrf, 'utf8');
      const b = Buffer.from(sessionCsrf, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(403).json({ error: 'Invalid or expired CSRF token. Please refresh the page.' });
        return;
      }
    }

    next();
  });

  app.use(express.json({ limit: '80mb' }));
  app.use(express.urlencoded({ extended: true, limit: '80mb' }));

  const authRateLimiter = createRateLimiter(
    () => 20,
    60_000,
    'Too many authentication attempts. Please wait one minute and try again.'
  );
  const adminAuthRateLimiter = createRateLimiter(
    () => 8,
    5 * 60_000,
    'Too many administrator login attempts. Please wait 5 minutes before trying again.'
  );
  const analyticsRateLimiter = createRateLimiter(
    () => 60,
    60_000,
    'Too many analytics events submitted. Please slow down.'
  );
  const aiMediaRateLimiter = createRateLimiter(
    () => CONFIG.rateLimitRequestsPerMin,
    60_000,
    'Rate limit exceeded. Please wait a few seconds before submitting more requests.'
  );

  // ============================================================================
  // 1. SESSION AUTHENTICATION, SUPABASE USER REGISTRATION & ADMIN API
  // ============================================================================

  app.get('/api/auth/me', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const activeUserCtx = await getActiveUserFromSession(req);
      const activeAdminCtx = getActiveAdminFromSession(req);
      const activeUser = activeUserCtx ? await resolveRegisteredUserByEmail(activeUserCtx.sub) : null;

      if (!activeUser && !activeAdminCtx) {
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          authenticated: false,
          user: null,
          admin: { authenticated: false },
        });
        return;
      }

      const csrfToken = ensureSessionCsrfToken(req);
      try {
        await saveExpressSession(req);
      } catch {
        // Non-fatal if session store write fails transiently
      }

      const effectiveAdminUsername = activeAdminCtx
        ? activeAdminCtx.username || getEffectiveAdminUsername() || undefined
        : undefined;
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        authenticated: Boolean(activeUser || activeAdminCtx),
        user: activeUser || null,
        admin: activeAdminCtx
          ? {
              authenticated: true,
              username: effectiveAdminUsername,
            }
          : { authenticated: false },
        ...(activeAdminCtx ? { adminToken: signAdminBearerToken(effectiveAdminUsername) } : {}),
        csrfToken,
      });
    } catch (err) {
      next(err);
    }
  });

  const handleUserLogout = async (req: Request, res: Response) => {
    await destroyExpressSession(req, res);
    res.json({ success: true, authenticated: false });
  };

  app.post('/api/auth/logout', handleUserLogout);
  app.post('/api/users/logout', handleUserLogout);

  app.get('/api/platform/config', async (_req: Request, res: Response) => {
    try {
      const configSummary = getPublicPlatformConfigSummary();
      const sbSummary = getSupabaseStatusSummary();
      res.json({
        limits: {
          ...CONFIG,
          ...configSummary.limits,
        },
        advertising: configSummary.advertising,
        isDatabaseConnected: configSummary.isDatabaseConnected,
        supabaseConfigured: sbSummary.configured,
        supabaseConnected: configSummary.supabaseConnected,
        supabaseServiceRoleConfigured: sbSummary.hasServiceRoleKey,
        supabaseAnonConfigured: sbSummary.hasAnonKey,
        pollinationsConfigured: isPollinationsConfigured(),
        isCustomAdminPasscode: isCustomAdminPasscodeSet(),
        needsAdminSetup: needsAdminSetup(),
        needsAdminUsernameSetup: needsAdminUsernameSetup(),
        isEnvAdminUsernameLocked: isEnvAdminUsernameLocked(),
        isEnvAdminPasscodeLocked: isEnvAdminPasscodeLocked(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load platform config' });
    }
  });

  app.post('/api/admin/setup', adminAuthRateLimiter, async (req: Request, res: Response) => {
    try {
      if (!needsAdminSetup() && !needsAdminUsernameSetup()) {
        res.status(409).json({
          success: false,
          error: 'Administrator credentials are already configured. Please sign in.',
        });
        return;
      }
      const { username, passcode } = req.body || {};
      const result = setupInitialAdminPasscode(
        typeof passcode === 'string' ? passcode : '',
        typeof username === 'string' ? username : ''
      );
      if (!result.success) {
        res.status(400).json({
          success: false,
          error: result.message,
        });
        return;
      }
      await syncPlatformSettingsToSupabase({ strict: true });
      const effectiveUsername = result.username || getEffectiveAdminUsername() || undefined;
      const csrfToken = await regenerateAndSaveSession(req, (nextSess) => {
        nextSess.admin = {
          authenticated: true,
          sub: 'admin',
          ...(effectiveUsername ? { username: effectiveUsername } : {}),
          authenticatedAt: Date.now(),
          expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
        };
      });
      res.json({
        success: true,
        authenticated: true,
        username: effectiveUsername,
        adminToken: signAdminBearerToken(effectiveUsername),
        csrfToken,
        isCustomAdminPasscode: true,
        needsAdminSetup: false,
        needsAdminUsernameSetup: false,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to set up admin credentials' });
    }
  });

  app.post('/api/admin/login', adminAuthRateLimiter, async (req: Request, res: Response) => {
    try {
      if (needsAdminSetup()) {
        res.status(403).json({
          authenticated: false,
          needsAdminSetup: true,
          error: 'Administrator credentials have not been configured yet. Complete initial setup first.',
        });
        return;
      }
      if (needsAdminUsernameSetup()) {
        res.status(403).json({
          authenticated: false,
          needsAdminUsernameSetup: true,
          error: 'Administrator username has not been configured yet. Register your username first.',
        });
        return;
      }
      const { username, passcode } = req.body || {};
      const cleanUsername = typeof username === 'string' ? username.trim() : '';
      const cleanPasscode = typeof passcode === 'string' ? passcode : '';
      const valid = verifyAdminCredentials({
        username: cleanUsername,
        passcode: cleanPasscode,
      });
      if (!valid) {
        res.status(401).json({
          authenticated: false,
          isEnvAdminUsernameLocked: isEnvAdminUsernameLocked(),
          isEnvAdminPasscodeLocked: isEnvAdminPasscodeLocked(),
          error: 'Invalid administrator username or password.',
        });
        return;
      }
      const effectiveUsername = getEffectiveAdminUsername() || cleanUsername;
      const csrfToken = await regenerateAndSaveSession(req, (nextSess) => {
        nextSess.admin = {
          authenticated: true,
          sub: 'admin',
          username: effectiveUsername,
          authenticatedAt: Date.now(),
          expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
        };
      });
      res.json({
        authenticated: true,
        username: effectiveUsername,
        adminToken: signAdminBearerToken(effectiveUsername),
        csrfToken,
        isCustomAdminPasscode: isCustomAdminPasscodeSet(),
        needsAdminSetup: false,
        needsAdminUsernameSetup: false,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to verify administrator credentials' });
    }
  });

  app.post('/api/admin/logout', async (req: Request, res: Response) => {
    if (req.session) {
      delete req.session.admin;
      if (!req.session.user) {
        await destroyExpressSession(req, res);
      } else {
        await saveExpressSession(req);
      }
    }
    res.json({ success: true, authenticated: false });
  });

  app.post('/api/admin/password', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const { currentPasscode, newPasscode, newUsername } = req.body || {};
      const result = updateAdminPasscode({
        currentPasscode: typeof currentPasscode === 'string' ? currentPasscode : undefined,
        newPasscode: typeof newPasscode === 'string' ? newPasscode : undefined,
        newUsername: typeof newUsername === 'string' ? newUsername : undefined,
      });
      if (!result.success) {
        res.status(400).json({
          success: false,
          error: result.message,
        });
        return;
      }
      const syncedToSupabase = await syncPlatformSettingsToSupabase({ strict: true });
      const effectiveUsername = result.username || getEffectiveAdminUsername() || undefined;
      const csrfToken = await regenerateAndSaveSession(req, (nextSess) => {
        nextSess.admin = {
          authenticated: true,
          sub: 'admin',
          ...(effectiveUsername ? { username: effectiveUsername } : {}),
          authenticatedAt: Date.now(),
          expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
        };
      });
      res.json({
        success: true,
        message: result.message,
        username: effectiveUsername,
        adminToken: signAdminBearerToken(effectiveUsername),
        csrfToken,
        syncedToSupabase,
        isCustomAdminPasscode: result.isCustomPasscode,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update admin credentials' });
    }
  });

  app.get('/api/admin/stats', requireAdminAuth, async (_req: Request, res: Response) => {
    try {
      const adminData = await getAdminDashboardData();
      res.json({
        ...adminData,
        limits: {
          ...CONFIG,
          ...adminData.limits,
        },
        metrics: {
          totalJobs: serverStats.totalJobsProcessed,
          completedJobs: serverStats.totalJobsProcessed,
          failedJobs: 0,
          activeJobs: serverStats.activeQueueCount,
          totalBytesProcessed: serverStats.totalBytesSaved,
        },
        recentJobs: serverStats.recentJobs.slice(0, 15),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load admin stats' });
    }
  });

  app.get('/api/admin/dashboard', requireAdminAuth, async (_req: Request, res: Response) => {
    try {
      const adminData = await getAdminDashboardData();
      const sbSummary = getSupabaseStatusSummary();
      res.json({
        ...adminData,
        adminUsername: getEffectiveAdminUsername(),
        isEnvAdminUsernameLocked: isEnvAdminUsernameLocked(),
        isEnvAdminPasscodeLocked: isEnvAdminPasscodeLocked(),
        supabaseStatus: {
          ...sbSummary,
        },
        limits: {
          ...CONFIG,
          ...adminData.limits,
        },
        advertising: getPlatformAdSettings(),
        recentJobs: serverStats.recentJobs.slice(0, 15),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load admin dashboard' });
    }
  });

  app.post('/api/admin/limits', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const { freeMaxVideoUploadMB, premiumMaxVideoUploadMB } = req.body || {};
      const updated = updatePlatformLimits({
        freeMaxVideoUploadMB: Number(freeMaxVideoUploadMB),
        premiumMaxVideoUploadMB: Number(premiumMaxVideoUploadMB),
      });
      CONFIG.freeMaxVideoUploadMB = updated.freeMaxVideoUploadMB;
      CONFIG.premiumMaxVideoUploadMB = updated.premiumMaxVideoUploadMB;
      await syncPlatformSettingsToSupabase({ strict: true });
      res.json({
        success: true,
        limits: {
          ...CONFIG,
          ...updated,
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update limits' });
    }
  });

  app.post('/api/admin/advertising', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const resetToDefaults = body.resetToDefaults === true;

      if (!resetToDefaults) {
        if (body.mode !== undefined && body.mode !== 'TEST' && body.mode !== 'LIVE') {
          res.status(400).json({ error: 'Invalid advertising mode. Allowed values are TEST or LIVE.' });
          return;
        }
        if (body.nativeMode !== undefined && body.nativeMode !== 'TEST' && body.nativeMode !== 'LIVE') {
          res.status(400).json({ error: 'Invalid nativeMode. Allowed values are TEST or LIVE.' });
          return;
        }
        if (body.bannerMode !== undefined && body.bannerMode !== 'TEST' && body.bannerMode !== 'LIVE') {
          res.status(400).json({ error: 'Invalid bannerMode. Allowed values are TEST or LIVE.' });
          return;
        }
        if (body.nativeEnabled !== undefined && typeof body.nativeEnabled !== 'boolean') {
          res.status(400).json({ error: 'nativeEnabled must be a boolean.' });
          return;
        }
        if (body.bannerEnabled !== undefined && typeof body.bannerEnabled !== 'boolean') {
          res.status(400).json({ error: 'bannerEnabled must be a boolean.' });
          return;
        }
      }

      const updated = updatePlatformAdSettings({
        resetToDefaults,
        mode: body.mode === 'LIVE' ? 'LIVE' : body.mode === 'TEST' ? 'TEST' : undefined,
        nativeMode:
          body.nativeMode === 'LIVE' ? 'LIVE' : body.nativeMode === 'TEST' ? 'TEST' : undefined,
        bannerMode:
          body.bannerMode === 'LIVE' ? 'LIVE' : body.bannerMode === 'TEST' ? 'TEST' : undefined,
        nativeEnabled: typeof body.nativeEnabled === 'boolean' ? body.nativeEnabled : undefined,
        bannerEnabled: typeof body.bannerEnabled === 'boolean' ? body.bannerEnabled : undefined,
      });
      const syncedToSupabase = await syncPlatformSettingsToSupabase({ strict: true });

      res.json({
        success: true,
        advertising: updated,
        syncedToSupabase,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update advertising settings',
      });
    }
  });

  app.post('/api/users/register', authRateLimiter, async (req: Request, res: Response) => {
    try {
      const { fullName, email, plan, password } = req.body || {};
      if (!email || typeof email !== 'string' || !email.trim()) {
        res.status(400).json({ error: 'A valid email address is required.' });
        return;
      }
      const callerSession = await extractSessionToken(req, 'admin');
      const isAdminCaller = callerSession?.role === 'admin';
      const result = await registerOrUpdateUser({
        fullName: typeof fullName === 'string' ? fullName : '',
        email,
        plan: isAdminCaller && plan === 'pro' ? 'pro' : 'free',
        password: typeof password === 'string' ? password : undefined,
        adminBypass: isAdminCaller,
      });
      let csrfToken: string | undefined;
      if (result.verifiedForSession && !isAdminCaller) {
        csrfToken = await regenerateAndSaveSession(req, (nextSess) => {
          nextSess.cookie.maxAge = DEFAULT_USER_SESSION_TTL_MS;
          nextSess.user = {
            email: result.user.email,
            fullName: result.user.fullName,
            plan: result.user.plan,
            authenticatedAt: Date.now(),
          };
        });
      }
      res.json({
        success: true,
        user: result.user,
        ...(csrfToken ? { csrfToken } : {}),
        syncedToSupabase: result.syncedToSupabase,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to register user';
      const status = msg.includes('already exists') ? 409 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/users/signin', authRateLimiter, async (req: Request, res: Response) => {
    try {
      const { email, password, fallbackName, rememberMe = true } = req.body || {};
      if (!email || typeof email !== 'string' || !email.trim()) {
        res.status(400).json({ error: 'A valid email address is required.' });
        return;
      }
      if (!password || typeof password !== 'string') {
        res.status(400).json({ error: 'Password is required to sign in.' });
        return;
      }
      const result = await authenticateOrFetchUser({
        email,
        password,
        fallbackName: typeof fallbackName === 'string' ? fallbackName : undefined,
      });
      const ttlMs = rememberMe === false ? SHORT_USER_SESSION_TTL_MS : DEFAULT_USER_SESSION_TTL_MS;
      const csrfToken = await regenerateAndSaveSession(req, (nextSess) => {
        nextSess.cookie.maxAge = ttlMs;
        nextSess.user = {
          email: result.user.email,
          fullName: result.user.fullName,
          plan: result.user.plan,
          authenticatedAt: Date.now(),
        };
      });
      res.json({
        success: true,
        user: result.user,
        csrfToken,
        syncedToSupabase: result.syncedToSupabase,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to sign in user';
      res.status(401).json({ error: msg });
    }
  });

  app.get('/api/users/me', requireUserOrAdminAuth, async (req: Request, res: Response) => {
    const sessionCtx = (req as RequestWithSession).verifiedSession!;
    const csrfToken = req.session ? ensureSessionCsrfToken(req) : undefined;
    if (req.session && (req.session.user || req.session.admin)) {
      try {
        await saveExpressSession(req);
      } catch {
        // Ignore transient save error
      }
    }
    if (sessionCtx.role === 'admin') {
      res.json({ authenticated: true, role: 'admin', ...(csrfToken ? { csrfToken } : {}) });
      return;
    }
    const user = await resolveRegisteredUserByEmail(sessionCtx.sub);
    if (!user) {
      res.status(401).json({ error: 'User account not found.' });
      return;
    }
    res.json({ authenticated: true, role: 'user', user, ...(csrfToken ? { csrfToken } : {}) });
  });

  app.put('/api/users/profile', requireUserOrAdminAuth, async (req: Request, res: Response) => {
    try {
      const userSessionCtx =
        (await extractSessionToken(req, 'user')) || (req as RequestWithSession).verifiedSession!;
      if (userSessionCtx.role !== 'user') {
        res.status(403).json({ error: 'User session required to update user profile.' });
        return;
      }
      const { fullName } = req.body || {};
      if (typeof fullName !== 'string' || !fullName.trim()) {
        res.status(400).json({ error: 'Please provide a valid display name.' });
        return;
      }
      const updated = await updateAuthenticatedUserProfile(userSessionCtx.sub, fullName);
      if (!updated) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }
      if (req.session?.user) {
        req.session.user.fullName = updated.fullName;
        await saveExpressSession(req).catch(() => {});
      }
      res.json({ success: true, user: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update profile' });
    }
  });

  app.delete('/api/admin/users/:idOrEmail', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const target = decodeURIComponent(String(req.params.idOrEmail || '')).trim();
      if (!target) {
        res.status(400).json({ error: 'Missing user identifier' });
        return;
      }
      const deleted = await deleteRegisteredUser(target);
      res.json({ success: deleted });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete user' });
    }
  });

  app.post('/api/admin/users/:idOrEmail/reset', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const target = decodeURIComponent(String(req.params.idOrEmail || '')).trim();
      if (!target) {
        res.status(400).json({ error: 'Missing user identifier' });
        return;
      }
      const reset = await resetUserUsageCount(target);
      res.json({ success: reset });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reset user usage' });
    }
  });

  app.delete('/api/admin/users', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const confirmToken =
        (req.body && typeof req.body.confirm === 'string' ? req.body.confirm : '') ||
        String(req.headers['x-admin-confirm'] || '');
      if (confirmToken !== 'DELETE_ALL_USERS') {
        res.status(400).json({
          error: 'Explicit confirmation required. Pass confirm: "DELETE_ALL_USERS" to delete all registered users.',
        });
        return;
      }
      await deleteAllRegisteredUsers();
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete all users' });
    }
  });

  app.post('/api/admin/tools/reset-all', requireAdminAuth, async (_req: Request, res: Response) => {
    try {
      await resetAllToolUsage();
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reset all tool usage' });
    }
  });

  app.post('/api/admin/tools/:toolId/reset', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const toolId = decodeURIComponent(String(req.params.toolId || '')).trim();
      if (!toolId) {
        res.status(400).json({ error: 'Missing toolId' });
        return;
      }
      await resetToolUsageById(toolId);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reset tool usage' });
    }
  });

  app.delete('/api/admin/usage-events/:eventId', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const eventId = decodeURIComponent(String(req.params.eventId || '')).trim();
      if (!eventId) {
        res.status(400).json({ error: 'Missing eventId' });
        return;
      }
      const deleted = await deleteUsageEventById(eventId);
      res.json({ success: deleted });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete usage event' });
    }
  });

  app.delete('/api/admin/usage-events', requireAdminAuth, async (_req: Request, res: Response) => {
    try {
      await clearAllUsageEvents();
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to clear usage events' });
    }
  });

  app.post('/api/admin/reset-all', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const confirmToken =
        (req.body && typeof req.body.confirm === 'string' ? req.body.confirm : '') ||
        String(req.headers['x-admin-confirm'] || '');
      if (confirmToken !== 'RESET_ALL_DATA') {
        res.status(400).json({
          error: 'Explicit confirmation required. Pass confirm: "RESET_ALL_DATA" to reset all platform data.',
        });
        return;
      }
      await resetAllAdminData();
      serverStats.totalJobsProcessed = 0;
      serverStats.totalBytesSaved = 0;
      serverStats.recentJobs = [];
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reset dashboard' });
    }
  });

  app.post('/api/analytics/tool-usage', analyticsRateLimiter, async (req: Request, res: Response) => {
    try {
      const { toolId, action, details } = req.body || {};
      if (!toolId || typeof toolId !== 'string') {
        res.status(400).json({ error: 'Missing toolId' });
        return;
      }
      const callerSession = await extractSessionToken(req);
      const verifiedEmail = callerSession?.role === 'user' ? callerSession.sub : undefined;
      const verifiedUser = verifiedEmail ? await resolveRegisteredUserByEmail(verifiedEmail) : null;
      await recordToolUsageEvent({
        toolId,
        action: action === 'completed' ? 'completed' : 'opened',
        userEmail: verifiedUser ? verifiedUser.email : undefined,
        userName: verifiedUser ? verifiedUser.fullName : undefined,
        details: typeof details === 'string' ? details : undefined,
      });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record tool usage' });
    }
  });

  app.post('/api/admin/sync-supabase', requireAdminAuth, async (_req: Request, res: Response) => {
    try {
      const [result, syncedAiCount] = await Promise.all([
        syncAllLocalUsersToSupabase(),
        syncAiGenerationsToSupabase(),
      ]);
      res.json({ ...result, syncedAiGenerationsCount: syncedAiCount });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to sync with Supabase' });
    }
  });

  app.post('/api/admin/test-supabase', requireAdminAuth, async (_req: Request, res: Response) => {
    try {
      const result = await testSupabaseConnection();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to test Supabase connection' });
    }
  });

  app.post('/api/admin/connect-schema', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const [result, syncedAiCount] = await Promise.all([
        connectDatabaseSchemaWithWebsite(req.body?.activeUser),
        syncAiGenerationsToSupabase(),
      ]);
      res.json({ ...result, syncedAiGenerationsCount: syncedAiCount });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to connect database schema' });
    }
  });

  // ============================================================================
  // 2. PUBLIC VIDEO URL ANALYZER & STREAMING DOWNLOADER
  // ============================================================================
  const checkSafePublicUrl = (rawUrl: string): SafeUrlCheck => {
    try {
      const parsed = new URL(rawUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        return { safe: false, reason: 'Only http:// and https:// URLs are supported.' };
      }
      if (parsed.username || parsed.password) {
        return { safe: false, reason: 'URLs with embedded credentials are not allowed.' };
      }
      const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (/^\d+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname) || /^0[0-7]+\./.test(hostname)) {
        return { safe: false, reason: 'Private or numeric IP addresses are not permitted.' };
      }
      const blocked = [
        /^localhost$/,
        /\.localhost$/,
        /\.local$/,
        /\.internal$/,
        /^metadata\.google\.internal$/,
        /^0\.0\.0\.0$/,
        /^0\./,
        /^127\./,
        /^10\./,
        /^192\.168\./,
        /^172\.(1[6-9]|2[0-9]|3[0-1])\./,
        /^169\.254\./,
        /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
        /^::1$/,
        /^::$/,
        /^::ffff:/,
        /^fc[0-9a-f]{2}:/,
        /^fd[0-9a-f]{2}:/,
        /^fe[89ab][0-9a-f]:/,
      ];
      if (blocked.some((re) => re.test(hostname))) {
        return { safe: false, reason: 'Local or private network URLs are not permitted.' };
      }
      return { safe: true, parsedUrl: parsed };
    } catch {
      return { safe: false, reason: 'Please enter a valid URL starting with https://' };
    }
  };

  app.post('/api/media/analyze', aiMediaRateLimiter, async (req: Request, res: Response) => {
    await handleMediaAnalyze(req, res, checkSafePublicUrl);
  });

  app.post('/api/downloader/analyze', aiMediaRateLimiter, async (req: Request, res: Response) => {
    await handleMediaAnalyze(req, res, checkSafePublicUrl);
  });

  app.get('/api/media/download/:token', aiMediaRateLimiter, async (req: Request, res: Response) => {
    serverStats.totalJobsProcessed += 1;
    const session = await extractSessionToken(req);
    await handleMediaDownload(req, res, session);
  });

  // ============================================================================
  // 3. HUGGING FACE & OPEN-SOURCE AI ENDPOINTS
  // ============================================================================
  async function resolveVerifiedActorId(req: Request): Promise<string> {
    const session = (req as RequestWithSession).verifiedSession || (await extractSessionToken(req));
    if (session?.sub) return session.sub;
    return 'anonymous';
  }

  function checkAiDailyLimit(res: Response): boolean {
    const usage = getDailyAiUsageSummary();
    if (usage.remaining <= 0) {
      res.status(429).json({
        error: `Daily AI generation quota (${usage.limit} runs) reached for ${usage.date}. Please try again tomorrow.`,
      });
      return false;
    }
    return true;
  }

  function decodeBase64DataUrl(dataUrl: string): Buffer {
    const clean = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    return Buffer.from(clean, 'base64');
  }

  async function authorizeJobAssetAccess(
    req: Request,
    res: Response,
    jobId: string,
    jobOwnerId?: string
  ): Promise<boolean> {
    const session = await extractSessionToken(req);
    if (session) {
      if (session.role === 'admin' || (jobOwnerId && jobOwnerId === session.sub)) {
        return true;
      }
      res.status(403).json({ error: 'You do not have permission to access this generation output.' });
      return false;
    }

    const accessToken = typeof req.query.access === 'string' ? req.query.access.trim() : '';
    if (!accessToken) {
      res.status(401).json({ error: 'Authentication required to access generated outputs.' });
      return false;
    }

    const verified = verifyOutputAccessToken(accessToken, jobId);
    if (!verified || (jobOwnerId && verified.userId !== jobOwnerId)) {
      res.status(403).json({ error: 'Invalid or expired output access token.' });
      return false;
    }
    return true;
  }

  // Live availability, model catalog, usage quota & async job status polling
  app.get('/api/ai/status', async (req: Request, res: Response) => {
    try {
      const callerSession = await extractSessionToken(req);
      const jobId = typeof req.query.jobId === 'string' ? req.query.jobId.trim() : '';
      if (jobId) {
        if (!callerSession) {
          res.status(401).json({ error: 'Authentication required to inspect AI generation jobs.' });
          return;
        }
        const job = await resolveAiGenerationById(jobId);
        if (!job) {
          res.status(404).json({ error: 'AI generation job not found.' });
          return;
        }
        if (callerSession.role !== 'admin' && job.userId !== callerSession.sub) {
          res.status(403).json({ error: 'You do not have permission to view this AI generation job.' });
          return;
        }
        const outputFilename = job.outputUrl?.startsWith('/api/ai/outputs/')
          ? job.outputUrl.split('?')[0].split('/').pop() || ''
          : '';
        const downloadAvailable = Boolean(
          getActiveJobBuffer(jobId) ||
            (outputFilename && (await checkOutputAssetExists(outputFilename))) ||
            (await checkOutputAssetExists(`${jobId}.mp4`))
        );
        res.json({
          job: {
            ...job,
            outputUrl: appendOutputAccessUrl(job.outputUrl, job.id, job.userId),
          },
          downloadAvailable,
        });
        return;
      }

      const requestedUserId =
        typeof req.query.userId === 'string' ? req.query.userId.trim() : undefined;
      let scopedGenerations: Awaited<ReturnType<typeof listScopedAiGenerations>> = [];
      if (callerSession?.role === 'admin') {
        scopedGenerations = await listScopedAiGenerations(requestedUserId, 25);
      } else if (callerSession?.role === 'user') {
        scopedGenerations = await listScopedAiGenerations(callerSession.sub, 25);
      }

      const signedGenerations = scopedGenerations.map((g) => ({
        ...g,
        outputUrl: appendOutputAccessUrl(g.outputUrl, g.id, g.userId),
      }));

      const availability = await checkHuggingFaceAvailability();
      res.json({
        ...availability,
        catalog: AI_MODEL_CATALOG,
        usage: getDailyAiUsageSummary(),
        recentGenerations: signedGenerations,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect AI provider status',
      });
    }
  });

  // Pollinations AI unified backend routes (dynamic models, text, chat, image, image-edit, audio TTS, video)
  app.use(
    '/api/pollinations',
    createPollinationsRouter({
      requireUserOrAdminAuth,
      extractSession: extractSessionToken,
      rateLimiter: aiMediaRateLimiter,
      signOutputUrl: appendOutputAccessUrl,
    })
  );

  // Confined generated output asset retrieval (owner/admin Bearer session or HMAC access token)
  app.get('/api/ai/outputs/:filename', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const filename = String(req.params.filename || '').trim();
      const jobId = path.parse(filename).name;
      const job = await resolveAiGenerationById(jobId);
      if (!(await authorizeJobAssetAccess(req, res, jobId, job?.userId))) {
        return;
      }

      const asset = await resolveOutputAssetBuffer(filename);
      if (!asset) {
        res.status(404).json({ error: 'Generated output file not found.' });
        return;
      }
      const wantsDownload = req.query.download === '1' || req.query.download === 'true';
      const safeFilename = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_') || `${jobId}.bin`;
      res.setHeader('Content-Type', job?.mimeType || asset.mimeType);
      res.setHeader('Content-Length', String(asset.buffer.length));
      res.setHeader('Content-Disposition', `${wantsDownload ? 'attachment' : 'inline'}; filename="${safeFilename}"`);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(asset.buffer);
    } catch (err) {
      next(err);
    }
  });

  // Download async completed video/image job
  app.get('/api/ai/jobs/:jobId/download', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = String(req.params.jobId || '').trim();
      const job = await resolveAiGenerationById(jobId);
      if (!(await authorizeJobAssetAccess(req, res, jobId, job?.userId))) {
        return;
      }

      const wantsDownload = req.query.download === '1' || req.query.download === 'true';
      const dispType = wantsDownload ? 'attachment' : 'inline';

      const cached = getActiveJobBuffer(jobId);
      if (cached) {
        res.setHeader('Content-Type', cached.mimeType);
        res.setHeader('Content-Length', String(cached.buffer.length));
        res.setHeader('Content-Disposition', `${dispType}; filename="${cached.filename}"`);
        res.setHeader('Cache-Control', 'no-store');
        res.send(cached.buffer);
        return;
      }

      const candidates: string[] = [];
      if (job?.outputUrl?.startsWith('/api/ai/outputs/')) {
        const explicitName = job.outputUrl.split('?')[0].split('/').pop();
        if (explicitName) candidates.push(explicitName);
      }
      candidates.push(`${jobId}.mp4`, `${jobId}.png`);

      for (const candidate of candidates) {
        const asset = await resolveOutputAssetBuffer(candidate);
        if (asset) {
          res.setHeader('Content-Type', job?.mimeType || asset.mimeType);
          res.setHeader('Content-Length', String(asset.buffer.length));
          res.setHeader('Content-Disposition', `${dispType}; filename="${asset.filename}"`);
          res.setHeader('Cache-Control', 'private, max-age=3600');
          res.send(asset.buffer);
          return;
        }
      }

      res.status(404).json({ error: 'Generated file is not ready or has expired.' });
    } catch (err) {
      next(err);
    }
  });

  // Structured AI Prompt Enhancer
  app.post(
    '/api/ai/prompt-enhance',
    requireUserOrAdminAuth,
    aiMediaRateLimiter,
    async (req: Request, res: Response) => {
      try {
        const { prompt, mode = 'image', style, motion } = req.body || {};
        if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
          res.status(400).json({ error: 'Please enter a prompt to enhance.' });
          return;
        }
        const safeMode = mode === 'video' ? 'video' : mode === 'edit' ? 'edit' : 'image';
        const enhanced = await enhanceAiPrompt({
          prompt,
          mode: safeMode,
          style: typeof style === 'string' ? style : undefined,
          motion: typeof motion === 'string' ? motion : undefined,
        });
        res.json(enhanced);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to enhance prompt.',
        });
      }
    }
  );

  // Text-to-Image Generation (Cloudflare Workers AI primary + Hugging Face fallback)
  const handleAiImageGeneration = async (req: Request, res: Response) => {
    const cfCreds = getCloudflareCredentials();
    const {
      prompt,
      model,
      style = 'photorealistic',
      aspectRatio = '1:1',
      quality = 'standard',
      negativePrompt,
      variations = 1,
      allowPaidProviders = false,
      enhancedPrompt,
      referenceImageBase64,
    } = req.body || {};
    const requestedModel =
      typeof model === 'string' && model.trim()
        ? model.trim()
        : cfCreds.configured
        ? '@cf/black-forest-labs/flux-1-schnell'
        : 'black-forest-labs/FLUX.1-schnell';
    const verifiedUserId = await resolveVerifiedActorId(req);
    const clientIp = req.ip || 'unknown';

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Please enter a text prompt describing the image you want to create.' });
      return;
    }

    if (!checkAiDailyLimit(res)) return;

    const jobId = `imgjob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    try {
      // If a legacy caller sends referenceImageBase64, run true image-to-image editing instead of faking with T2I
      if (typeof referenceImageBase64 === 'string' && referenceImageBase64.length > 64) {
        const editRes = await editImageWithHuggingFace({
          imageBase64: referenceImageBase64,
          instruction: prompt,
          model: typeof model === 'string' ? model : 'Qwen/Qwen-Image-Edit',
          allowPaidProviders: Boolean(allowPaidProviders),
        });
        const imgBuf = decodeBase64DataUrl(editRes.dataUrl);
        const outputUrl = await saveOutputFileToDurableStorage(jobId, imgBuf, '.png', 'image/png');
        incrementDailyAiUsage();
        await recordAiGeneration({
          id: jobId,
          userId: verifiedUserId,
          toolType: 'ai-image-edit',
          modelName: editRes.model,
          provider: editRes.provider,
          license: editRes.license,
          originalPrompt: prompt.trim(),
          enhancedPrompt: typeof enhancedPrompt === 'string' ? enhancedPrompt : undefined,
          status: 'completed',
          progress: 100,
          statusMessage: 'Image edited cleanly',
          outputUrl,
          mimeType: 'image/png',
        });
        serverStats.totalJobsProcessed += 1;
        res.json({
          ...editRes,
          variations: [
            {
              dataUrl: editRes.dataUrl,
              mimeType: 'image/png',
              width: 1024,
              height: 1024,
              seed: 0,
            },
          ],
          jobId,
          outputUrl: appendOutputAccessUrl(outputUrl, jobId, verifiedUserId),
          usage: getDailyAiUsageSummary(),
          cloudflareQuota: getCloudflareQuotaSummary(cfCreds.configured),
        });
        return;
      }

      const result = await generateOpenSourceImage({
        prompt,
        model: requestedModel,
        style: String(style),
        aspectRatio: String(aspectRatio),
        quality: quality === '2k' ? '2k' : 'standard',
        negativePrompt: typeof negativePrompt === 'string' ? negativePrompt : undefined,
        variations: Number(variations) || 1,
        allowPaidProviders: Boolean(allowPaidProviders),
        clientIp,
        userId: verifiedUserId,
      });

      const primaryBuf = decodeBase64DataUrl(result.dataUrl);
      const outputUrl = await saveOutputFileToDurableStorage(jobId, primaryBuf, '.png', 'image/png');
      incrementDailyAiUsage();
      await recordAiGeneration({
        id: jobId,
        userId: verifiedUserId,
        toolType: 'ai-image',
        modelName: result.model,
        provider: result.provider,
        license: result.license,
        originalPrompt: prompt.trim(),
        enhancedPrompt: typeof enhancedPrompt === 'string' ? enhancedPrompt : undefined,
        status: 'completed',
        progress: 100,
        statusMessage: 'Image generated cleanly',
        outputUrl,
        mimeType: 'image/png',
      });

      serverStats.totalJobsProcessed += 1;
      res.json({
        ...result,
        jobId,
        outputUrl: appendOutputAccessUrl(outputUrl, jobId, verifiedUserId),
        usage: getDailyAiUsageSummary(),
        cloudflareQuota: getCloudflareQuotaSummary(cfCreds.configured),
      });
    } catch (err: unknown) {
      const classified = classifyProviderError(err, requestedModel);
      console.error('AI Image Generation Error:', classified.message);
      res.status(classified.status).json({
        error: classified.message,
        cloudflareQuota: getCloudflareQuotaSummary(cfCreds.configured),
      });
    }
  };

  app.post('/api/ai/image', requireUserOrAdminAuth, aiMediaRateLimiter, handleAiImageGeneration);
  app.post('/api/ai/generate-image', requireUserOrAdminAuth, aiMediaRateLimiter, handleAiImageGeneration);

  // Dedicated True Image-to-Image Editing (/api/ai/image-edit)
  app.post('/api/ai/image-edit', requireUserOrAdminAuth, aiMediaRateLimiter, async (req: Request, res: Response) => {
    const {
      imageBase64,
      instruction,
      model = 'Qwen/Qwen-Image-Edit',
      allowPaidProviders = false,
      enhancedPrompt,
    } = req.body || {};
    const verifiedUserId = await resolveVerifiedActorId(req);

    if (!imageBase64 || typeof imageBase64 !== 'string' || imageBase64.length < 64) {
      res.status(400).json({ error: 'Please upload a valid PNG, JPG, or WebP image to edit.' });
      return;
    }
    if (!instruction || typeof instruction !== 'string' || !instruction.trim()) {
      res.status(400).json({ error: 'Please provide editing instructions (e.g., change jacket to red leather).' });
      return;
    }
    if (!checkAiDailyLimit(res)) return;

    const jobId = `editjob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const result = await editImageWithHuggingFace({
        imageBase64,
        instruction,
        model: String(model),
        allowPaidProviders: Boolean(allowPaidProviders),
      });
      const outBuf = decodeBase64DataUrl(result.dataUrl);
      const outputUrl = await saveOutputFileToDurableStorage(jobId, outBuf, '.png', 'image/png');
      incrementDailyAiUsage();
      await recordAiGeneration({
        id: jobId,
        userId: verifiedUserId,
        toolType: 'ai-image-edit',
        modelName: result.model,
        provider: result.provider,
        license: result.license,
        originalPrompt: instruction.trim(),
        enhancedPrompt: typeof enhancedPrompt === 'string' ? enhancedPrompt : undefined,
        status: 'completed',
        progress: 100,
        statusMessage: 'Image edit complete',
        outputUrl,
        mimeType: 'image/png',
      });
      serverStats.totalJobsProcessed += 1;
      res.json({
        ...result,
        jobId,
        outputUrl: appendOutputAccessUrl(outputUrl, jobId, verifiedUserId),
        usage: getDailyAiUsageSummary(),
      });
    } catch (err: unknown) {
      const classified = classifyProviderError(err, String(model));
      console.error('Hugging Face AI Image Edit Error:', classified.message);
      res.status(classified.status).json({ error: classified.message });
    }
  });

  // Dedicated AI Background Remover (/api/ai/background-remove + /api/ai/remove-background)
  const handleBackgroundRemove = async (req: Request, res: Response) => {
    const {
      imageBase64,
      model = 'rembg/isnet-general-use',
      allowPaidProviders = false,
    } = req.body || {};
    const verifiedUserId = await resolveVerifiedActorId(req);
    if (!imageBase64 || typeof imageBase64 !== 'string' || imageBase64.length < 64) {
      res.status(400).json({ error: 'Please upload a valid PNG, JPG, JPEG, or WebP image to remove its background.' });
      return;
    }
    if (!checkAiDailyLimit(res)) return;

    const requestedModel =
      typeof model === 'string' && model.trim()
        ? model.trim() === 'briaai/RMBG-2.0'
          ? 'briaai/RMBG-1.4'
          : model.trim()
        : 'rembg/isnet-general-use';

    const jobId = `bgjob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const result = await removeOpenSourceImageBackground(
        imageBase64,
        requestedModel,
        Boolean(allowPaidProviders)
      );
      const outBuf = decodeBase64DataUrl(result.dataUrl);
      const outputUrl = await saveOutputFileToDurableStorage(jobId, outBuf, '.png', 'image/png');
      incrementDailyAiUsage();
      await recordAiGeneration({
        id: jobId,
        userId: verifiedUserId,
        toolType: 'bg-remove',
        modelName: result.model,
        provider: result.provider,
        license: result.license,
        originalPrompt: 'Background Removal',
        status: 'completed',
        progress: 100,
        statusMessage: `Cutout ready (${result.width}x${result.height})`,
        outputUrl,
        mimeType: 'image/png',
      });
      serverStats.totalJobsProcessed += 1;
      res.json({
        ...result,
        jobId,
        outputUrl: appendOutputAccessUrl(outputUrl, jobId, verifiedUserId),
        usage: getDailyAiUsageSummary(),
      });
    } catch (err: unknown) {
      const classified = classifyProviderError(err, String(model));
      console.error('AI Background Removal Error:', classified.message);
      res.status(classified.status).json({ error: classified.message });
    }
  };

  app.post('/api/ai/background-remove', requireUserOrAdminAuth, aiMediaRateLimiter, handleBackgroundRemove);
  app.post('/api/ai/remove-background', requireUserOrAdminAuth, aiMediaRateLimiter, handleBackgroundRemove);

  // Server Background Replacement Composite (/api/ai/background-replace)
  app.post('/api/ai/background-replace', requireUserOrAdminAuth, aiMediaRateLimiter, async (req: Request, res: Response) => {
    const {
      cutoutBase64,
      backgroundType = 'transparent',
      backgroundColor,
      backgroundImageBase64,
      scale = 1,
      offsetX = 0,
      offsetY = 0,
    } = req.body || {};
    const verifiedUserId = await resolveVerifiedActorId(req);

    if (!cutoutBase64 || typeof cutoutBase64 !== 'string' || cutoutBase64.length < 64) {
      res.status(400).json({ error: 'Missing transparent foreground cutout image.' });
      return;
    }

    const jobId = `bgrep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const safeType =
        backgroundType === 'image' ? 'image' : backgroundType === 'color' ? 'color' : 'transparent';
      const result = await replaceImageBackgroundServer({
        cutoutBase64,
        backgroundType: safeType,
        backgroundColor: typeof backgroundColor === 'string' ? backgroundColor : undefined,
        backgroundImageBase64:
          typeof backgroundImageBase64 === 'string' ? backgroundImageBase64 : undefined,
        scale: Number(scale) || 1,
        offsetX: Number(offsetX) || 0,
        offsetY: Number(offsetY) || 0,
      });
      const outBuf = decodeBase64DataUrl(result.dataUrl);
      const outputUrl = await saveOutputFileToDurableStorage(jobId, outBuf, '.png', 'image/png');
      await recordAiGeneration({
        id: jobId,
        userId: verifiedUserId,
        toolType: 'bg-replace',
        modelName: 'FFmpeg RGBA Compositor',
        provider: 'Local Server Engine',
        license: 'Unrestricted',
        originalPrompt: `Background Replace (${safeType})`,
        status: 'completed',
        progress: 100,
        statusMessage: 'Background composite ready',
        outputUrl,
        mimeType: 'image/png',
      });
      res.json({
        ...result,
        jobId,
        outputUrl: appendOutputAccessUrl(outputUrl, jobId, verifiedUserId),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to composite background.';
      res.status(400).json({ error: msg });
    }
  });

  // AI Character Voice Preview (/api/ai/video-voice-preview)
  app.post('/api/ai/video-voice-preview', requireUserOrAdminAuth, aiMediaRateLimiter, async (req: Request, res: Response) => {
    try {
      const { dialogueText, voice, voiceStyle, voiceLanguage } = req.body || {};
      const cleanDialogue = typeof dialogueText === 'string' ? dialogueText.trim().slice(0, 1500) : '';
      if (!cleanDialogue) {
        res.status(400).json({ error: 'Please enter dialogue lines for the character to speak.' });
        return;
      }
      const speech = await synthesizeCharacterSpeech({
        dialogueText: cleanDialogue,
        voice: typeof voice === 'string' ? voice : undefined,
        voiceStyle: typeof voiceStyle === 'string' ? voiceStyle : undefined,
        voiceLanguage: typeof voiceLanguage === 'string' ? voiceLanguage : undefined,
      });
      res.json({
        dataUrl: `data:${speech.mimeType};base64,${speech.buffer.toString('base64')}`,
        mimeType: speech.mimeType,
        durationSec: Number(speech.durationSec.toFixed(2)),
        model: speech.model,
        provider: speech.provider,
        voice: speech.voice,
      });
    } catch (err: unknown) {
      const classified = classifyProviderError(err, 'gemini-3.8-flash-lite-tts');
      res.status(classified.status).json({ error: classified.message });
    }
  });

  // AI Video Generation (Supports both Async Queue Polling + Direct MP4 response + Speaking Character Voice)
  const handleAiVideoGeneration = async (req: Request, res: Response) => {
    const {
      prompt,
      imageBase64,
      model = 'Lightricks/LTX-Video-Distilled',
      style = 'cinematic',
      motion = 'zoom-in',
      aspectRatio = '9:16',
      duration = 5,
      resolution = '720p',
      allowPaidProviders = false,
      enhancedPrompt,
      async: asyncMode = false,
      dialogueText,
      voice = 'Kore',
      voiceStyle,
      voiceLanguage = 'en-US',
      customAudioBase64,
      customAudioMimeType,
      showCaptions = true,
      autoMatchAudioDuration = true,
    } = req.body || {};
    const verifiedUserId = await resolveVerifiedActorId(req);

    const cleanPrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 800) : '';
    const cleanDialogue = typeof dialogueText === 'string' ? dialogueText.trim().slice(0, 1500) : '';
    const hasCustomAudio = typeof customAudioBase64 === 'string' && customAudioBase64.length > 64;
    const hasVoiceTrack = Boolean(cleanDialogue || hasCustomAudio);
    const hasImage = typeof imageBase64 === 'string' && imageBase64.length > 64;

    if (!cleanPrompt && !hasImage) {
      res.status(400).json({ error: 'Please provide a text prompt or upload an image to animate.' });
      return;
    }
    if (!checkAiDailyLimit(res)) return;

    const durSec = Math.min(20, Math.max(3, Math.round(Number(duration) || 5)));
    const safeAspect: '9:16' | '16:9' | '1:1' | '4:5' =
      aspectRatio === '16:9' || aspectRatio === '1:1' || aspectRatio === '4:5'
        ? aspectRatio
        : '9:16';
    const safeResolution: '480p' | '720p' = resolution === '480p' ? '480p' : '720p';
    const safeMotion =
      motion === 'zoom-out' ||
      motion === 'pan-right' ||
      motion === 'pan-left' ||
      motion === 'tilt-up' ||
      motion === 'orbit'
        ? motion
        : 'zoom-in';
    const safeVoice: CharacterVoiceId =
      voice === 'Zephyr' || voice === 'Puck' || voice === 'Charon' || voice === 'Fenrir'
        ? voice
        : 'Kore';
    const safeModel = typeof model === 'string' && model.trim() ? model.trim() : 'Lightricks/LTX-Video-Distilled';
    const jobId = `vidjob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    if (asyncMode === true) {
      await recordAiGeneration({
        id: jobId,
        userId: verifiedUserId,
        toolType: 'ai-video',
        modelName: safeModel,
        provider: safeModel.startsWith('Wan-AI/') ? 'HuggingFace Inference Provider' : 'HF Space (Free)',
        license: safeModel.startsWith('Wan-AI/') ? 'Apache-2.0' : 'LTX Open License',
        originalPrompt: cleanDialogue
          ? `${cleanPrompt || 'Speaking Character'} — "${cleanDialogue.slice(0, 120)}"`
          : cleanPrompt || 'Image-to-Video Animation',
        enhancedPrompt: typeof enhancedPrompt === 'string' ? enhancedPrompt : undefined,
        status: 'queued',
        progress: 10,
        statusMessage: hasVoiceTrack
          ? 'Queued for character voice & speaking animation...'
          : 'Queued for AI video generation...',
      });

      // Kick off background processing immediately
      void (async () => {
        try {
          await updateAiGenerationStatus(jobId, {
            status: 'processing',
            progress: 28,
            statusMessage: hasVoiceTrack
              ? 'Synthesizing character speech & rendering talking video...'
              : hasImage
              ? `Animating uploaded image with ${safeModel}...`
              : `Synthesizing AI video frames with ${safeModel}...`,
          });

          const result = await generateOpenSourceVideo({
            prompt: cleanPrompt,
            imageBase64: hasImage ? imageBase64 : undefined,
            model: safeModel,
            style: String(style),
            motion: safeMotion,
            aspectRatio: safeAspect,
            duration: durSec,
            resolution: safeResolution,
            allowPaidProviders: Boolean(allowPaidProviders),
            dialogueText: cleanDialogue || undefined,
            voice: safeVoice,
            voiceStyle: typeof voiceStyle === 'string' ? voiceStyle : undefined,
            voiceLanguage: typeof voiceLanguage === 'string' ? voiceLanguage : undefined,
            customAudioBase64: hasCustomAudio ? customAudioBase64 : undefined,
            customAudioMimeType: typeof customAudioMimeType === 'string' ? customAudioMimeType : undefined,
            showCaptions: showCaptions !== false,
            autoMatchAudioDuration: autoMatchAudioDuration !== false,
          });

          const filename = `ai_video_${safeAspect.replace(':', 'x')}_${durSec}s.mp4`;
          await saveOutputFileToDurableStorage(jobId, result.buffer, '.mp4', 'video/mp4');
          setActiveJobBuffer(jobId, result.buffer, 'video/mp4', filename);
          incrementDailyAiUsage();

          await updateAiGenerationStatus(jobId, {
            status: 'completed',
            progress: 100,
            statusMessage: 'MP4 video ready!',
            modelName: result.model,
            provider: result.provider,
            license: result.license,
            mimeType: 'video/mp4',
            outputUrl: `/api/ai/jobs/${jobId}/download`,
          });

          serverStats.totalJobsProcessed += 1;
          serverStats.recentJobs.unshift({
            id: `srv-${Date.now().toString().slice(-4)}`,
            type: 'ai-video',
            name: filename,
            status: 'completed',
            inputSize: result.buffer.length,
            outputSize: result.buffer.length,
            createdAt: Date.now(),
          });
        } catch (err: unknown) {
          const classified = classifyProviderError(err, safeModel);
          console.error('Async AI Video Job Error:', classified.message);
          await updateAiGenerationStatus(jobId, {
            status: 'failed',
            progress: 0,
            statusMessage: 'Video generation failed',
            errorMessage: classified.message,
          });
        }
      })();

      res.status(202).json({
        jobId,
        status: 'queued',
        progress: 10,
        statusMessage: 'Queued for AI video generation...',
        model: safeModel,
      });
      return;
    }

    try {
      const result = await generateOpenSourceVideo({
        prompt: cleanPrompt,
        imageBase64: hasImage ? imageBase64 : undefined,
        model: safeModel,
        style: String(style),
        motion: safeMotion,
        aspectRatio: safeAspect,
        duration: durSec,
        resolution: safeResolution,
        allowPaidProviders: Boolean(allowPaidProviders),
        dialogueText: cleanDialogue || undefined,
        voice: safeVoice,
        voiceStyle: typeof voiceStyle === 'string' ? voiceStyle : undefined,
        voiceLanguage: typeof voiceLanguage === 'string' ? voiceLanguage : undefined,
        customAudioBase64: hasCustomAudio ? customAudioBase64 : undefined,
        customAudioMimeType: typeof customAudioMimeType === 'string' ? customAudioMimeType : undefined,
        showCaptions: showCaptions !== false,
        autoMatchAudioDuration: autoMatchAudioDuration !== false,
      });

      const diskUrl = await saveOutputFileToDurableStorage(jobId, result.buffer, '.mp4', 'video/mp4');
      incrementDailyAiUsage();
      await recordAiGeneration({
        id: jobId,
        userId: verifiedUserId,
        toolType: 'ai-video',
        modelName: result.model,
        provider: result.provider,
        license: result.license,
        originalPrompt: cleanDialogue
          ? `${cleanPrompt || 'Speaking Character'} — "${cleanDialogue.slice(0, 120)}"`
          : cleanPrompt || 'Image-to-Video Animation',
        enhancedPrompt: typeof enhancedPrompt === 'string' ? enhancedPrompt : undefined,
        status: 'completed',
        progress: 100,
        statusMessage: 'MP4 video ready!',
        outputUrl: diskUrl,
        mimeType: 'video/mp4',
      });

      serverStats.totalJobsProcessed += 1;
      serverStats.recentJobs.unshift({
        id: `srv-${Date.now().toString().slice(-4)}`,
        type: 'ai-video',
        name: `ai_video_${safeAspect.replace(':', 'x')}_${durSec}s.mp4`,
        status: 'completed',
        inputSize: result.buffer.length,
        outputSize: result.buffer.length,
        createdAt: Date.now(),
      });

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(result.buffer.length));
      res.setHeader('X-AI-Model', result.model);
      res.setHeader('X-AI-Provider', result.provider);
      res.setHeader('Cache-Control', 'no-store');
      res.send(result.buffer);
    } catch (err: unknown) {
      const classified = classifyProviderError(err, safeModel);
      console.error('Open-Source AI Video Error:', classified.message);
      res.status(classified.status).json({ error: classified.message });
    }
  };

  app.post('/api/ai/video', requireUserOrAdminAuth, aiMediaRateLimiter, handleAiVideoGeneration);
  app.post('/api/ai/generate-video', requireUserOrAdminAuth, aiMediaRateLimiter, handleAiVideoGeneration);

  // ============================================================================
  // 3A. TEMPORARY STAGED HTTPS DOWNLOADS (MOBILE / BROWSER DOWNLOAD RELIABILITY)
  // ============================================================================
  interface StagedDownloadEntry {
    filePath: string;
    filename: string;
    mimeType: string;
    ownerId: string;
    sizeBytes: number;
    expiresAt: number;
  }
  const stagedDownloads = new Map<string, StagedDownloadEntry>();

  interface AsyncVideoCompressJob {
    id: string;
    ownerId: string;
    status: 'queued' | 'processing' | 'completed' | 'failed';
    progress: number;
    phase: string;
    processedSeconds: number;
    totalSeconds: number;
    originalSize: number;
    compressedSize?: number;
    inputPath: string;
    outputPath: string;
    filename: string;
    downloadUrl?: string;
    error?: string;
    expiresAt: number;
  }
  const asyncVideoCompressJobs = new Map<string, AsyncVideoCompressJob>();

  const cleanupTempJobStores = () => {
    const now = Date.now();
    for (const [id, entry] of stagedDownloads.entries()) {
      if (entry.expiresAt <= now) {
        stagedDownloads.delete(id);
        void removeTempFiles([entry.filePath]);
      }
    }
    for (const [id, job] of asyncVideoCompressJobs.entries()) {
      if (job.expiresAt <= now) {
        asyncVideoCompressJobs.delete(id);
        void removeTempFiles([job.inputPath, job.outputPath]);
      }
    }
  };
  const tempCleanupInterval = setInterval(cleanupTempJobStores, 120_000);
  tempCleanupInterval.unref();

  app.post(
    '/api/media/stage-download',
    requireUserOrAdminAuth,
    aiMediaRateLimiter,
    express.raw({ type: '*/*', limit: '160mb' }),
    async (req: Request, res: Response) => {
      try {
        const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (bodyBuffer.length < 16) {
          res.status(400).json({ error: 'Empty file payload for download staging.' });
          return;
        }
        const ownerId = await resolveVerifiedActorId(req);
        const rawFilename = String(req.query.filename || 'vidoclip_media.bin').trim();
        const safeFilename =
          path.basename(rawFilename).replace(/[^a-zA-Z0-9._-]/g, '_') || 'vidoclip_media.bin';
        const ext = path.extname(safeFilename).toLowerCase() || '.bin';
        const rawMime = String(req.query.mimeType || 'application/octet-stream').trim().toLowerCase();
        const safeMime = /^(image|video|audio)\/[a-z0-9.+-]+$|^application\/(zip|octet-stream|pdf)$/i.test(rawMime)
          ? rawMime
          : 'application/octet-stream';

        cleanupTempJobStores();
        if (stagedDownloads.size >= 200) {
          const oldestKey = stagedDownloads.keys().next().value;
          if (oldestKey) {
            const oldest = stagedDownloads.get(oldestKey);
            stagedDownloads.delete(oldestKey);
            if (oldest) void removeTempFiles([oldest.filePath]);
          }
        }

        const stageId = `stg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const tempPath = createConfinedTempPath(stageId, ext);
        await fs.promises.writeFile(tempPath, bodyBuffer);

        stagedDownloads.set(stageId, {
          filePath: tempPath,
          filename: safeFilename,
          mimeType: safeMime,
          ownerId,
          sizeBytes: bodyBuffer.length,
          expiresAt: Date.now() + 15 * 60 * 1000,
        });

        const access = signOutputAccessToken(stageId, ownerId, 15 * 60 * 1000);
        const downloadUrl = `/api/media/staged-download/${encodeURIComponent(stageId)}?access=${encodeURIComponent(access)}&download=1`;
        res.json({
          stageId,
          downloadUrl,
          filename: safeFilename,
          sizeBytes: bodyBuffer.length,
        });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || 'Failed to prepare staged download.' });
      }
    }
  );

  app.get('/api/media/staged-download/:stageId', async (req: Request, res: Response) => {
    const stageId = String(req.params.stageId || '').trim();
    const entry = stagedDownloads.get(stageId);
    if (!entry || entry.expiresAt <= Date.now() || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Download link expired. Please click Download again.' });
      return;
    }
    if (!(await authorizeJobAssetAccess(req, res, stageId, entry.ownerId))) {
      return;
    }
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Content-Length', String(entry.sizeBytes));
    res.setHeader('Content-Disposition', `attachment; filename="${entry.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    const stream = fs.createReadStream(entry.filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to stream download.' });
      }
    });
    stream.pipe(res);
  });

  // Shared helper to compute fast FFmpeg video compression plan (supports custom bitrates from 0 to any number)
  function buildFastCompressPlan(
    preset: string,
    inputSize: number,
    probe: ProbeInfo,
    resolutionScale: number,
    includeAudio: boolean,
    targetBitrateMbps: number | null,
    fps: number
  ) {
    const durationSec = Math.max(0.5, probe.durationSec);
    const sourceTotalBps = Math.max(
      64000,
      probe.bitRateBps > 0 ? probe.bitRateBps : Math.round((inputSize * 8) / durationSec)
    );
    const hasCustomBitrate =
      preset === 'custom' && targetBitrateMbps !== null && Number.isFinite(targetBitrateMbps) && targetBitrateMbps >= 0;

    let ratio = 0.50;
    let crf = 24;
    let ffmpegPreset = 'ultrafast';

    if (preset === 'high') {
      ratio = 0.70;
      crf = 22;
      ffmpegPreset = inputSize > 30 * 1024 * 1024 ? 'ultrafast' : 'superfast';
    } else if (preset === 'small') {
      ratio = 0.34;
      crf = 27;
      ffmpegPreset = 'ultrafast';
    } else if (preset === 'social') {
      ratio = 0.55;
      crf = 23;
      ffmpegPreset = 'ultrafast';
    } else if (hasCustomBitrate && targetBitrateMbps !== null) {
      ffmpegPreset = 'ultrafast';
      crf = targetBitrateMbps <= 0.1 ? 34 : targetBitrateMbps < 0.8 ? 27 : 23;
    }

    let targetVideoKbps: number;
    let audioKbps: number;
    let canCopyAac = false;

    if (hasCustomBitrate && targetBitrateMbps !== null) {
      if (targetBitrateMbps <= 0) {
        // Minimum valid H.264 stream bitrate when user explicitly specifies 0 Mbps
        targetVideoKbps = 16;
        audioKbps = 24;
      } else {
        targetVideoKbps = Math.max(16, Math.round(targetBitrateMbps * 1000));
        audioKbps = targetBitrateMbps < 0.35 ? 32 : targetBitrateMbps < 1.0 ? 64 : 128;
        canCopyAac = probe.audioCodec === 'aac' && targetBitrateMbps >= 0.4;
      }
    } else {
      const audioBps =
        includeAudio && probe.hasAudio
          ? Math.min(128000, Math.max(48000, Math.round(sourceTotalBps * 0.12)))
          : 0;
      const targetTotalBps = Math.max(48000, Math.round(sourceTotalBps * ratio));
      const targetVideoBps = Math.max(24000, targetTotalBps - audioBps);
      targetVideoKbps = Math.max(24, Math.round(targetVideoBps / 1000));
      audioKbps = Math.max(48, Math.round(audioBps / 1000));
      canCopyAac = probe.audioCodec === 'aac';
    }

    const vfParts: string[] = [];
    if (resolutionScale < 0.99) {
      const scaledW = Math.max(120, Math.round((probe.width * resolutionScale) / 2) * 2);
      const scaledH = Math.max(90, Math.round((probe.height * resolutionScale) / 2) * 2);
      vfParts.push(`scale=${scaledW}:${scaledH}:flags=fast_bilinear`);
    } else if (probe.width % 2 !== 0 || probe.height % 2 !== 0) {
      const evenW = Math.round(probe.width / 2) * 2;
      const evenH = Math.round(probe.height / 2) * 2;
      vfParts.push(`scale=${evenW}:${evenH}:flags=fast_bilinear`);
    }
    vfParts.push('setsar=1', 'format=yuv420p');

    const buildEncodeArgs = (
      inPath: string,
      outPath: string,
      crfVal: number,
      maxKbps: number,
      forceAbr: boolean
    ): string[] => {
      const args = [
        '-y',
        '-threads', '0',
        '-i', inPath,
        '-vf', vfParts.join(','),
        ...(fps > 0 ? ['-r', String(fps)] : []),
        '-c:v', 'libx264',
        '-preset', ffmpegPreset,
      ];
      if (forceAbr || hasCustomBitrate) {
        const abrKbps = Math.max(16, maxKbps);
        args.push(
          '-b:v', `${abrKbps}k`,
          '-maxrate', `${Math.max(24, Math.round(abrKbps * 1.25))}k`,
          '-bufsize', `${Math.max(48, abrKbps * 2)}k`
        );
      } else {
        args.push(
          '-crf', String(crfVal),
          '-maxrate', `${maxKbps}k`,
          '-bufsize', `${maxKbps * 2}k`
        );
      }
      if (includeAudio && probe.hasAudio) {
        if (canCopyAac) {
          args.push('-c:a', 'copy');
        } else {
          args.push('-c:a', 'aac', '-b:a', `${audioKbps}k`);
        }
      } else {
        args.push('-an');
      }
      args.push('-movflags', '+faststart', '-f', 'mp4', outPath);
      return args;
    };

    return { durationSec, crf, targetVideoKbps, hasCustomBitrate, buildEncodeArgs };
  }

  // ============================================================================
  // 3B. ASYNC & SYNC FAST SERVER VIDEO COMPRESSOR (REAL FFMPEG PROGRESS)
  // ============================================================================
  app.post(
    '/api/media/compress-video/start',
    requireUserOrAdminAuth,
    aiMediaRateLimiter,
    enforceVideoUploadLimitHeader,
    express.raw({ type: '*/*', limit: '2100mb' }),
    async (req: Request, res: Response) => {
      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const allowedMB = await getAllowedVideoUploadMB((req as RequestWithSession).verifiedSession);
      if (bodyBuffer.length > allowedMB * 1024 * 1024) {
        res.status(413).json({
          error: `Uploaded video exceeds the maximum allowed limit of ${allowedMB} MB for your current plan.`,
        });
        return;
      }
      if (bodyBuffer.length < 128) {
        res.status(400).json({ error: 'Missing or empty video file payload.' });
        return;
      }

      const ownerId = await resolveVerifiedActorId(req);
      const preset = String(req.query.preset || 'balanced');
      const resolutionScale = Math.min(1.0, Math.max(0.25, Number(req.query.resolutionScale) || 1.0));
      const includeAudio = String(req.query.includeAudio ?? 'true') !== 'false';
      const rawBitrate = req.query.targetBitrateMbps;
      const parsedBitrate =
        rawBitrate !== undefined && rawBitrate !== '' && Number.isFinite(Number(rawBitrate))
          ? Math.max(0, Number(rawBitrate))
          : null;
      const fps = Math.min(60, Math.max(15, Number(req.query.fps) || 0));

      const jobId = `vcomp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const inPath = createConfinedTempPath(`${jobId}-in`, '.mp4');
      const outPath = createConfinedTempPath(`${jobId}-out`, '.mp4');

      try {
        await fs.promises.writeFile(inPath, bodyBuffer);
      } catch (err: any) {
        await removeTempFiles([inPath]);
        res.status(500).json({ error: err?.message || 'Failed to buffer video for compression.' });
        return;
      }

      const job: AsyncVideoCompressJob = {
        id: jobId,
        ownerId,
        status: 'queued',
        progress: 2,
        phase: 'Inspecting video stream...',
        processedSeconds: 0,
        totalSeconds: 10,
        originalSize: bodyBuffer.length,
        inputPath: inPath,
        outputPath: outPath,
        filename: `compressed_${preset}_${Date.now()}.mp4`,
        expiresAt: Date.now() + 20 * 60 * 1000,
      };
      cleanupTempJobStores();
      asyncVideoCompressJobs.set(jobId, job);

      res.status(202).json({
        jobId,
        status: 'queued',
        progress: 2,
        phase: job.phase,
      });

      void (async () => {
        try {
          job.status = 'processing';
          job.progress = 5;
          const probe = await runFfprobe(inPath);
          const plan = buildFastCompressPlan(
            preset,
            job.originalSize,
            probe,
            resolutionScale,
            includeAudio,
            parsedBitrate,
            fps
          );
          job.totalSeconds = plan.durationSec;
          job.phase = plan.hasCustomBitrate
            ? `Turbo-encoding at ${parsedBitrate} Mbps...`
            : 'Turbo-encoding H.264 MP4...';

          await runFfmpegWithProgress(
            plan.buildEncodeArgs(inPath, outPath, plan.crf, plan.targetVideoKbps, plan.hasCustomBitrate),
            plan.durationSec,
            (pct, procSec) => {
              job.progress = Math.max(5, Math.min(97, pct));
              job.processedSeconds = procSec;
              job.phase = `Compressing H.264 MP4 (${Math.round(procSec)}s / ${Math.round(plan.durationSec)}s)...`;
            },
            240000
          );

          let outStat = await fs.promises.stat(outPath);
          if (!plan.hasCustomBitrate && preset !== 'high' && outStat.size >= job.originalSize && job.originalSize > 16384) {
            job.phase = 'Finalizing smaller size...';
            const tighterKbps = Math.max(24, Math.round(plan.targetVideoKbps * 0.68));
            await runFfmpegWithProgress(
              plan.buildEncodeArgs(inPath, outPath, Math.min(29, plan.crf + 3), tighterKbps, true),
              plan.durationSec,
              (pct, procSec) => {
                job.progress = Math.max(85, Math.min(98, 70 + Math.round(pct * 0.28)));
                job.processedSeconds = procSec;
              },
              240000
            );
            outStat = await fs.promises.stat(outPath);
          }

          await removeTempFiles([inPath]);
          job.compressedSize = outStat.size;
          job.status = 'completed';
          job.progress = 100;
          job.processedSeconds = plan.durationSec;
          job.phase = 'Compression complete!';
          job.expiresAt = Date.now() + 20 * 60 * 1000;
          const access = signOutputAccessToken(jobId, ownerId, 20 * 60 * 1000);
          job.downloadUrl = `/api/media/compress-video/download/${encodeURIComponent(jobId)}?access=${encodeURIComponent(access)}&download=1`;

          serverStats.totalJobsProcessed += 1;
          serverStats.totalBytesSaved += Math.max(0, job.originalSize - outStat.size);
          serverStats.recentJobs.unshift({
            id: `srv-${Date.now().toString().slice(-4)}`,
            type: 'video-compress',
            name: job.filename,
            status: 'completed',
            inputSize: job.originalSize,
            outputSize: outStat.size,
            createdAt: Date.now(),
          });
        } catch (err: any) {
          await removeTempFiles([inPath, outPath]);
          job.status = 'failed';
          job.progress = 0;
          job.phase = 'Compression failed';
          job.error = err?.message || 'Failed to compress video.';
          console.error('Async Server Video Compression Error:', job.error);
        }
      })();
    }
  );

  app.get('/api/media/compress-video/status/:jobId', requireUserOrAdminAuth, (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '').trim();
    const job = asyncVideoCompressJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Compression job not found or expired.' });
      return;
    }
    const caller = (req as RequestWithSession).verifiedSession;
    if (caller?.role !== 'admin' && caller?.sub !== job.ownerId) {
      res.status(403).json({ error: 'Access denied for this compression job.' });
      return;
    }
    res.json({
      jobId: job.id,
      status: job.status,
      progress: job.progress,
      phase: job.phase,
      processedSeconds: job.processedSeconds,
      totalSeconds: job.totalSeconds,
      originalSize: job.originalSize,
      compressedSize: job.compressedSize,
      filename: job.filename,
      downloadUrl: job.downloadUrl,
      error: job.error,
    });
  });

  app.get('/api/media/compress-video/download/:jobId', async (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '').trim();
    const job = asyncVideoCompressJobs.get(jobId);
    if (!job || job.status !== 'completed' || !fs.existsSync(job.outputPath)) {
      res.status(404).json({ error: 'Compressed video file not found or expired.' });
      return;
    }
    if (!(await authorizeJobAssetAccess(req, res, jobId, job.ownerId))) {
      return;
    }
    const stat = await fs.promises.stat(job.outputPath);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${job.filename}"`);
    res.setHeader('X-Original-Size', String(job.originalSize));
    res.setHeader('X-Compressed-Size', String(stat.size));
    res.setHeader('X-Video-Duration', String(job.totalSeconds));
    res.setHeader('Cache-Control', 'no-store');
    const stream = fs.createReadStream(job.outputPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to stream compressed video.' });
      }
    });
    stream.pipe(res);
  });

  // Legacy synchronous endpoint kept for compatibility (now using fast presets & threads)
  app.post(
    '/api/media/compress-video',
    requireUserOrAdminAuth,
    aiMediaRateLimiter,
    enforceVideoUploadLimitHeader,
    express.raw({ type: '*/*', limit: '2100mb' }),
    async (req: Request, res: Response) => {
      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const allowedMB = await getAllowedVideoUploadMB((req as RequestWithSession).verifiedSession);
      if (bodyBuffer.length > allowedMB * 1024 * 1024) {
        res.status(413).json({
          error: `Uploaded video exceeds the maximum allowed limit of ${allowedMB} MB for your current plan.`,
        });
        return;
      }
      if (bodyBuffer.length < 128) {
        res.status(400).json({ error: 'Missing or empty video file payload.' });
        return;
      }

      const preset = String(req.query.preset || 'balanced');
      const resolutionScale = Math.min(1.0, Math.max(0.25, Number(req.query.resolutionScale) || 1.0));
      const includeAudio = String(req.query.includeAudio ?? 'true') !== 'false';
      const rawBitrate = req.query.targetBitrateMbps;
      const parsedBitrate =
        rawBitrate !== undefined && rawBitrate !== '' && Number.isFinite(Number(rawBitrate))
          ? Math.max(0, Number(rawBitrate))
          : null;
      const fps = Math.min(60, Math.max(15, Number(req.query.fps) || 0));

      const tempFiles: string[] = [];

      try {
        const inPath = createConfinedTempPath('compress-in', '.mp4');
        const outPath = createConfinedTempPath('compress-out', '.mp4');
        tempFiles.push(inPath, outPath);

        await fs.promises.writeFile(inPath, bodyBuffer);
        const probe = await runFfprobe(inPath);
        const inputSize = bodyBuffer.length;
        const plan = buildFastCompressPlan(
          preset,
          inputSize,
          probe,
          resolutionScale,
          includeAudio,
          parsedBitrate,
          fps
        );

        await runFfmpeg(
          plan.buildEncodeArgs(inPath, outPath, plan.crf, plan.targetVideoKbps, plan.hasCustomBitrate),
          240000
        );
        let outStat = await fs.promises.stat(outPath);

        if (!plan.hasCustomBitrate && preset !== 'high' && outStat.size >= inputSize && inputSize > 16384) {
          const tighterVideoKbps = Math.max(24, Math.round(plan.targetVideoKbps * 0.68));
          await runFfmpeg(
            plan.buildEncodeArgs(inPath, outPath, Math.min(29, plan.crf + 3), tighterVideoKbps, true),
            240000
          );
          outStat = await fs.promises.stat(outPath);
        }

        const compressedBytes = await fs.promises.readFile(outPath);
        serverStats.totalJobsProcessed += 1;
        serverStats.totalBytesSaved += Math.max(0, inputSize - compressedBytes.length);
        serverStats.recentJobs.unshift({
          id: `srv-${Date.now().toString().slice(-4)}`,
          type: 'video-compress',
          name: `compressed_${preset}.mp4`,
          status: 'completed',
          inputSize,
          outputSize: compressedBytes.length,
          createdAt: Date.now(),
        });

        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Length', String(compressedBytes.length));
        res.setHeader('Content-Disposition', `attachment; filename="compressed_${preset}.mp4"`);
        res.setHeader('X-Original-Size', String(inputSize));
        res.setHeader('X-Compressed-Size', String(compressedBytes.length));
        res.setHeader('X-Video-Duration', String(plan.durationSec));
        res.setHeader('Cache-Control', 'no-store');
        res.send(compressedBytes);
      } catch (err: any) {
        const msg = err?.message || 'Failed to compress video.';
        console.error('Server Video Compression Error:', msg);
        res.status(500).json({ error: msg });
      } finally {
        await removeTempFiles(tempFiles);
      }
    }
  );

  // ============================================================================
  // 4. SOCIAL MEDIA VIDEO RESIZER API (FAST ULTRAFAST + ASYNC PROGRESS + AUDIO COPY)
  // ============================================================================
  function buildSocialResizeArgs(
    inVideoPath: string,
    outVideoPath: string,
    targetW: number,
    targetH: number,
    safeFitMode: string,
    safeHex: string,
    probe: ProbeInfo
  ): string[] {
    let filterArgs: string[];
    if (safeFitMode === 'cover') {
      filterArgs = [
        '-vf',
        `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase:flags=fast_bilinear,crop=${targetW}:${targetH},setsar=1,format=yuv420p`,
      ];
    } else if (safeFitMode === 'contain') {
      filterArgs = [
        '-vf',
        `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease:flags=fast_bilinear,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=0x${safeHex},setsar=1,format=yuv420p`,
      ];
    } else {
      // Ultra-fast blur fill: 160px downsample + fast_bilinear scale saves ~65% CPU with identical visual look
      filterArgs = [
        '-filter_complex',
        `[0:v]scale=160:-2:flags=fast_bilinear,boxblur=6:1,eq=brightness=-0.12,scale=${targetW}:${targetH}:force_original_aspect_ratio=increase:flags=fast_bilinear,crop=${targetW}:${targetH}[bg];[0:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease:flags=fast_bilinear[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[vout]`,
        '-map', '[vout]',
        ...(probe.hasAudio ? ['-map', '0:a:0?'] : []),
      ];
    }

    const audioArgs = !probe.hasAudio
      ? ['-an']
      : probe.audioCodec === 'aac'
      ? ['-c:a', 'copy']
      : ['-c:a', 'aac', '-b:a', '128k'];

    return [
      '-y',
      '-threads', '0',
      '-i', inVideoPath,
      ...filterArgs,
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      ...audioArgs,
      '-movflags', '+faststart',
      '-f', 'mp4',
      outVideoPath,
    ];
  }

  app.post(
    '/api/media/resize-video/start',
    requireUserOrAdminAuth,
    aiMediaRateLimiter,
    express.raw({ type: '*/*', limit: '300mb' }),
    async (req: Request, res: Response) => {
      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const rawW = Number(req.query.width);
      const rawH = Number(req.query.height);
      if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW < 120 || rawH < 120 || rawW > 3840 || rawH > 3840) {
        res.status(400).json({ error: 'Target dimensions must be between 120px and 3840px.' });
        return;
      }
      const targetW = Math.round(rawW / 2) * 2;
      const targetH = Math.round(rawH / 2) * 2;
      const fitMode = String(req.query.fitMode || 'blur');
      const bgColor = String(req.query.bgColor || '#000000');
      const safeHex = /^#[0-9A-Fa-f]{6}$/.test(bgColor) ? bgColor.slice(1) : '000000';
      const safeFitMode = ['blur', 'cover', 'contain'].includes(fitMode) ? fitMode : 'blur';

      const allowedMB = await getAllowedVideoUploadMB((req as RequestWithSession).verifiedSession);
      const maxBytes = Math.min(allowedMB, 300) * 1024 * 1024;
      if (bodyBuffer.length < 100 || bodyBuffer.length > maxBytes) {
        res.status(400).json({ error: `Video file size must be under ${Math.min(allowedMB, 300)}MB for instant server resize.` });
        return;
      }

      const ownerId = await resolveVerifiedActorId(req);
      const jobId = `vresize-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const inVideoPath = createConfinedTempPath(`${jobId}-in`, '.mp4');
      const outVideoPath = createConfinedTempPath(`${jobId}-out`, '.mp4');
      const outFilename = `social_${targetW}x${targetH}_${safeFitMode}.mp4`;

      try {
        await fs.promises.writeFile(inVideoPath, bodyBuffer);
      } catch (err: any) {
        await removeTempFiles([inVideoPath]);
        res.status(500).json({ error: err?.message || 'Failed to buffer video for resizing.' });
        return;
      }

      const job: AsyncVideoCompressJob = {
        id: jobId,
        ownerId,
        status: 'queued',
        progress: 4,
        phase: 'Preparing fast resize...',
        processedSeconds: 0,
        totalSeconds: 10,
        originalSize: bodyBuffer.length,
        inputPath: inVideoPath,
        outputPath: outVideoPath,
        filename: outFilename,
        expiresAt: Date.now() + 20 * 60 * 1000,
      };
      cleanupTempJobStores();
      asyncVideoCompressJobs.set(jobId, job);

      res.status(202).json({
        jobId,
        status: 'queued',
        progress: 4,
        phase: job.phase,
      });

      void (async () => {
        try {
          job.status = 'processing';
          job.progress = 8;
          const probe = await runFfprobe(inVideoPath);
          job.totalSeconds = probe.durationSec;
          job.phase = `Turbo-resizing to ${targetW}x${targetH}...`;

          const args = buildSocialResizeArgs(
            inVideoPath,
            outVideoPath,
            targetW,
            targetH,
            safeFitMode,
            safeHex,
            probe
          );

          await runFfmpegWithProgress(
            args,
            probe.durationSec,
            (pct, procSec) => {
              job.progress = Math.max(8, Math.min(97, pct));
              job.processedSeconds = procSec;
              job.phase = `Resizing to ${targetW}x${targetH} (${Math.round(procSec)}s / ${Math.round(probe.durationSec)}s)...`;
            },
            240000
          );

          const outStat = await fs.promises.stat(outVideoPath);
          await removeTempFiles([inVideoPath]);
          job.compressedSize = outStat.size;
          job.status = 'completed';
          job.progress = 100;
          job.processedSeconds = probe.durationSec;
          job.phase = 'Resize complete!';
          job.expiresAt = Date.now() + 20 * 60 * 1000;
          const access = signOutputAccessToken(jobId, ownerId, 20 * 60 * 1000);
          job.downloadUrl = `/api/media/compress-video/download/${encodeURIComponent(jobId)}?access=${encodeURIComponent(access)}&download=1`;

          serverStats.totalJobsProcessed += 1;
          serverStats.recentJobs.unshift({
            id: `srv-${Date.now().toString().slice(-4)}`,
            type: 'social-resize',
            name: outFilename,
            status: 'completed',
            inputSize: job.originalSize,
            outputSize: outStat.size,
            createdAt: Date.now(),
          });
        } catch (err: any) {
          await removeTempFiles([inVideoPath, outVideoPath]);
          job.status = 'failed';
          job.progress = 0;
          job.phase = 'Video resize failed';
          job.error = err?.message || 'Failed to resize video.';
          console.error('Async Social Video Resize Error:', job.error);
        }
      })();
    }
  );

  app.post(
    '/api/media/resize-video',
    requireUserOrAdminAuth,
    aiMediaRateLimiter,
    express.raw({ type: (r) => !String(r.headers['content-type'] || '').toLowerCase().includes('application/json'), limit: '300mb' }),
    async (req: Request, res: Response) => {
      const isRawBinary = Buffer.isBuffer(req.body);
      const rawBody = req.body || {};
      const width = isRawBinary ? req.query.width : rawBody.width;
      const height = isRawBinary ? req.query.height : rawBody.height;
      const fitMode = String((isRawBinary ? req.query.fitMode : rawBody.fitMode) || 'blur');
      const bgColor = String((isRawBinary ? req.query.bgColor : rawBody.bgColor) || '#000000');
      const videoBase64 = !isRawBinary ? rawBody.videoBase64 : undefined;

      // Validate dimensions (must be even integers between 120 and 3840)
      const rawW = Number(width);
      const rawH = Number(height);
      if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW < 120 || rawH < 120 || rawW > 3840 || rawH > 3840) {
        res.status(400).json({ error: 'Target dimensions must be between 120px and 3840px.' });
        return;
      }
      const targetW = Math.round(rawW / 2) * 2;
      const targetH = Math.round(rawH / 2) * 2;

      const safeHex = /^#[0-9A-Fa-f]{6}$/.test(bgColor) ? bgColor.slice(1) : '000000';
      const safeFitMode = ['blur', 'cover', 'contain'].includes(fitMode) ? fitMode : 'blur';

      const tempFiles: string[] = [];

      try {
        let inputBuffer: Buffer;
        if (isRawBinary) {
          inputBuffer = req.body as Buffer;
        } else {
          if (!videoBase64 || typeof videoBase64 !== 'string') {
            res.status(400).json({ error: 'Missing video data to resize.' });
            return;
          }
          const base64Data = videoBase64.includes(',') ? videoBase64.split(',')[1] : videoBase64;
          inputBuffer = Buffer.from(base64Data, 'base64');
        }

        const allowedMB = await getAllowedVideoUploadMB((req as RequestWithSession).verifiedSession);
        const maxBytes = Math.min(allowedMB, 300) * 1024 * 1024;
        if (inputBuffer.length < 100 || inputBuffer.length > maxBytes) {
          res.status(400).json({ error: `Video file size must be under ${Math.min(allowedMB, 300)}MB for instant server resize.` });
          return;
        }

        const inVideoPath = createConfinedTempPath('resize-in', '.mp4');
        const outVideoPath = createConfinedTempPath('resize-out', '.mp4');
        tempFiles.push(inVideoPath, outVideoPath);

        await fs.promises.writeFile(inVideoPath, inputBuffer);
        const probe = await runFfprobe(inVideoPath);

        await runFfmpeg(
          buildSocialResizeArgs(inVideoPath, outVideoPath, targetW, targetH, safeFitMode, safeHex, probe),
          240000
        );

        const resizedBytes = await fs.promises.readFile(outVideoPath);
        const outFilename = `social_${targetW}x${targetH}_${safeFitMode}.mp4`;
        serverStats.totalJobsProcessed += 1;
        serverStats.recentJobs.unshift({
          id: `srv-${Date.now().toString().slice(-4)}`,
          type: 'social-resize',
          name: outFilename,
          status: 'completed',
          inputSize: inputBuffer.length,
          outputSize: resizedBytes.length,
          createdAt: Date.now(),
        });

        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Length', String(resizedBytes.length));
        res.setHeader('Content-Disposition', `attachment; filename="${outFilename}"`);
        res.setHeader('Cache-Control', 'no-store');
        res.send(resizedBytes);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to resize video';
        console.error('Social Video Resize Error:', msg);
        res.status(500).json({ error: msg });
      } finally {
        await removeTempFiles(tempFiles);
      }
    }
  );

  // ============================================================================
  // 5. SEO ROBOTS.TXT & SITEMAP.XML
  // ============================================================================
  app.get('/robots.txt', (_req: Request, res: Response) => {
    res.type('text/plain').send(
      `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nSitemap: https://vidoclip.com/sitemap.xml`
    );
  });

  app.get('/sitemap.xml', (_req: Request, res: Response) => {
    const baseUrl = 'https://vidoclip.com';
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${baseUrl}/</loc><priority>1.0</priority><changefreq>daily</changefreq></url>
  <url><loc>${baseUrl}/ai-video-creator</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>
  <url><loc>${baseUrl}/ai-image-studio</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>
  <url><loc>${baseUrl}/ai-image-editor</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>
  <url><loc>${baseUrl}/bg-remover</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>
  <url><loc>${baseUrl}/social-resizer</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>
  <url><loc>${baseUrl}/video-compressor</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>
  <url><loc>${baseUrl}/image-compressor</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>
  <url><loc>${baseUrl}/image-editor</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>
  <url><loc>${baseUrl}/video-downloader</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>
  <url><loc>${baseUrl}/converter</loc><priority>0.8</priority><changefreq>weekly</changefreq></url>
  <url><loc>${baseUrl}/pricing</loc><priority>0.7</priority><changefreq>monthly</changefreq></url>
  <url><loc>${baseUrl}/faq</loc><priority>0.7</priority><changefreq>monthly</changefreq></url>
</urlset>`;
    res.type('application/xml').send(xml);
  });

  // Clean API error handler (handles oversized uploads / malformed JSON without exposing internals)
  app.use('/api', (err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err?.type === 'entity.too.large' || err?.status === 413) {
      res.status(413).json({
        error: 'Uploaded payload exceeds the maximum server limit. Please use a smaller file.',
      });
      return;
    }
    if (err?.type === 'entity.parse.failed' || err?.status === 400) {
      res.status(400).json({ error: 'Invalid request payload.' });
      return;
    }
    res.status(err?.status || 500).json({
      error: err?.message || 'An unexpected server error occurred.',
    });
  });

  // ============================================================================
  // 6. VITE MIDDLEWARE (DEVELOPMENT) OR STATIC/API FALLBACK (PRODUCTION)
  // ============================================================================
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    const distIndexPath = path.join(distPath, 'index.html');
    if (fs.existsSync(distIndexPath)) {
      const distAssetsPath = path.join(distPath, 'assets');
      if (fs.existsSync(distAssetsPath)) {
        app.use(
          '/assets',
          express.static(distAssetsPath, {
            maxAge: '1y',
            immutable: true,
            etag: true,
          })
        );
      }
      app.use(
        express.static(distPath, {
          maxAge: '1h',
          etag: true,
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('index.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        })
      );
      app.get('*all', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(distIndexPath);
      });
    } else {
      app.get('/', (_req: Request, res: Response) => {
        res.status(200).json({
          status: 'ok',
          service: 'vidoclip-backend',
          health: '/health',
        });
      });
      app.use('/api', (_req: Request, res: Response) => {
        res.status(404).json({ error: 'API route not found.' });
      });
      app.use((_req: Request, res: Response) => {
        res.status(404).json({
          error: 'Endpoint not found. Vidoclip frontend is hosted separately.',
        });
      });
    }
  }

  const httpServer = app.listen(PORT, HOST, () => {
    console.log(`Vidoclip backend running on http://${HOST}:${PORT}`);
  });

  let isShuttingDown = false;
  const shutdown = (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[Shutdown] Received ${signal}. Closing Vidoclip backend gracefully...`);
    stopMediaDownloaderTimers();
    sessionStore.stop();
    httpServer.close((err) => {
      if (err) {
        console.error('[Shutdown] Error closing HTTP server:', err.message);
        process.exit(1);
      }
      console.log('[Shutdown] HTTP server closed cleanly.');
      process.exit(0);
    });
    setTimeout(() => {
      console.warn('[Shutdown] Forcing exit after 10s drain timeout.');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    console.error(
      '[Server] Unhandled promise rejection:',
      reason instanceof Error ? reason.message : String(reason)
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
