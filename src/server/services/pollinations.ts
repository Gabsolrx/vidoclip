import crypto from 'crypto';
import { getSupabaseStatusSummary } from '../supabaseStore';

export const POLLINATIONS_BASE_URL = 'https://gen.pollinations.ai';

export type PollinationsCategory = 'text' | 'image' | 'imageEdit' | 'audio' | 'video';

export interface PollinationsModelInfo {
  id: string;
  title: string;
  description: string;
  publisher?: string;
  category: PollinationsCategory;
  inputModalities: string[];
  outputModalities: string[];
  supportedEndpoints: string[];
  paidOnly: boolean;
  pricing?: Record<string, string | number | undefined>;
  voices?: string[];
  resolutions?: string[];
  aspectRatios?: string[];
  videoCapabilities?: string[];
  minDuration?: number;
  maxDuration?: number;
  defaultDuration?: number;
  maxReferenceImages?: number;
  contextLength?: number;
  healthStatus?: string;
  supportsImageEdit: boolean;
  supportsTextToSpeech: boolean;
  supportsTranscription: boolean;
  supportsImageToVideo: boolean;
}

export interface PollinationsCatalog {
  fetchedAt: string;
  source: 'live' | 'fallback';
  configured: boolean;
  text: PollinationsModelInfo[];
  image: PollinationsModelInfo[];
  imageEdit: PollinationsModelInfo[];
  audio: PollinationsModelInfo[];
  video: PollinationsModelInfo[];
  counts: {
    text: number;
    image: number;
    imageEdit: number;
    audio: number;
    video: number;
  };
  notes: {
    imageEditSupported: boolean;
    audioTtsSupported: boolean;
    videoSupported: boolean;
    videoRequiresPaidCredits: boolean;
    negativePromptMode: 'instruction-appended';
  };
}

export interface PollinationsChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export class PollinationsApiError extends Error {
  status: number;
  code:
    | 'NOT_CONFIGURED'
    | 'INVALID_KEY'
    | 'INSUFFICIENT_CREDITS'
    | 'RATE_LIMIT'
    | 'UNSUPPORTED_MODEL'
    | 'VALIDATION_ERROR'
    | 'TIMEOUT'
    | 'DUPLICATE_REQUEST'
    | 'PAID_AUTHORIZATION_REQUIRED'
    | 'UPSTREAM_ERROR';
  retryAfterSec?: number;

  constructor(
    status: number,
    code: PollinationsApiError['code'],
    message: string,
    retryAfterSec?: number
  ) {
    super(message);
    this.name = 'PollinationsApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

interface RawPollinationsModel {
  name?: string;
  title?: string;
  description?: string;
  publisher?: string;
  category?: string;
  input_modalities?: string[];
  output_modalities?: string[];
  supported_endpoints?: string[];
  paid_only?: boolean;
  pricing?: Record<string, string | number | undefined>;
  voices?: string[];
  resolutions?: string[];
  aspect_ratios?: string[];
  video_capabilities?: string[];
  min_duration?: number;
  max_duration?: number;
  default_duration?: number;
  max_reference_images?: number;
  context_length?: number;
  health?: { status?: string };
}

// Verified fallback descriptors strictly matching https://gen.pollinations.ai/* catalogs
const FALLBACK_MODELS: Record<PollinationsCategory, PollinationsModelInfo[]> = {
  text: [
    {
      id: 'openai/gpt-5.4-nano',
      title: 'GPT-5.4 Nano',
      description: 'Fast everyday text generation, rewriting, captions, and chat.',
      publisher: 'OpenAI',
      category: 'text',
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      supportedEndpoints: ['/v1/chat/completions'],
      paidOnly: false,
      healthStatus: 'unknown',
      supportsImageEdit: false,
      supportsTextToSpeech: false,
      supportsTranscription: false,
      supportsImageToVideo: false,
    },
    {
      id: 'deepseek/deepseek-v4.1-flash-1017',
      title: 'DeepSeek V4.1 Flash',
      description: 'Fast general-purpose writing and reasoning model.',
      publisher: 'DeepSeek',
      category: 'text',
      inputModalities: ['text'],
      outputModalities: ['text'],
      supportedEndpoints: ['/v1/chat/completions'],
      paidOnly: false,
      healthStatus: 'unknown',
      supportsImageEdit: false,
      supportsTextToSpeech: false,
      supportsTranscription: false,
      supportsImageToVideo: false,
    },
    {
      id: 'mistralai/mistral-large-4',
      title: 'Mistral Large 4',
      description: 'Strong multilingual writing, blog posts, and summarization.',
      publisher: 'Mistral',
      category: 'text',
      inputModalities: ['text'],
      outputModalities: ['text'],
      supportedEndpoints: ['/v1/chat/completions'],
      paidOnly: false,
      healthStatus: 'unknown',
      supportsImageEdit: false,
      supportsTextToSpeech: false,
      supportsTranscription: false,
      supportsImageToVideo: false,
    },
  ],
  image: [
    {
      id: 'tongyi-mai/z-image-turbo',
      title: 'Z-Image Turbo',
      description: 'Fast sharp image generation with built-in upscaling.',
      publisher: 'Alibaba',
      category: 'image',
      inputModalities: ['text'],
      outputModalities: ['image'],
      supportedEndpoints: ['/v1/images/generations', '/image/{prompt}'],
      paidOnly: false,
      pricing: { currency: 'pollen', completionImageTokens: '0.004' },
      healthStatus: 'unknown',
      supportsImageEdit: false,
      supportsTextToSpeech: false,
      supportsTranscription: false,
      supportsImageToVideo: false,
    },
    {
      id: 'openmoss/moss-image',
      title: 'MOSS Image',
      description: 'Detailed native-resolution images with strong text rendering.',
      publisher: 'OpenMOSS',
      category: 'image',
      inputModalities: ['text'],
      outputModalities: ['image'],
      supportedEndpoints: ['/v1/images/generations', '/image/{prompt}'],
      paidOnly: false,
      pricing: { currency: 'pollen', completionImageTokens: '0.002' },
      healthStatus: 'unknown',
      supportsImageEdit: false,
      supportsTextToSpeech: false,
      supportsTranscription: false,
      supportsImageToVideo: false,
    },
    {
      id: 'black-forest-labs/flux.2-klein-4b',
      title: 'FLUX.2 Klein 4B',
      description: 'Fast FLUX.2 image generator and editor.',
      publisher: 'Black Forest Labs',
      category: 'image',
      inputModalities: ['text', 'image'],
      outputModalities: ['image'],
      supportedEndpoints: ['/v1/images/generations', '/v1/images/edits', '/image/{prompt}'],
      paidOnly: false,
      healthStatus: 'unknown',
      supportsImageEdit: true,
      supportsTextToSpeech: false,
      supportsTranscription: false,
      supportsImageToVideo: false,
    },
  ],
  imageEdit: [
    {
      id: 'black-forest-labs/flux.1-kontext-pro',
      title: 'FLUX.1 Kontext Pro',
      description: 'Instruction-guided image editing and transformation.',
      publisher: 'Black Forest Labs',
      category: 'imageEdit',
      inputModalities: ['text', 'image'],
      outputModalities: ['image'],
      supportedEndpoints: ['/v1/images/generations', '/v1/images/edits'],
      paidOnly: false,
      healthStatus: 'unknown',
      supportsImageEdit: true,
      supportsTextToSpeech: false,
      supportsTranscription: false,
      supportsImageToVideo: false,
    },
    {
      id: 'black-forest-labs/flux.2-klein-4b',
      title: 'FLUX.2 Klein 4B',
      description: 'Fast image-to-image transformation and editing.',
      publisher: 'Black Forest Labs',
      category: 'imageEdit',
      inputModalities: ['text', 'image'],
      outputModalities: ['image'],
      supportedEndpoints: ['/v1/images/generations', '/v1/images/edits'],
      paidOnly: false,
      healthStatus: 'unknown',
      supportsImageEdit: true,
      supportsTextToSpeech: false,
      supportsTranscription: false,
      supportsImageToVideo: false,
    },
  ],
  audio: [
    {
      id: 'openai/tts-1',
      title: 'TTS-1',
      description: 'Natural text-to-speech with six built-in voices.',
      publisher: 'OpenAI',
      category: 'audio',
      inputModalities: ['text'],
      outputModalities: ['audio'],
      supportedEndpoints: ['/v1/audio/speech', '/audio/{text}'],
      paidOnly: false,
      voices: ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'],
      healthStatus: 'unknown',
      supportsImageEdit: false,
      supportsTextToSpeech: true,
      supportsTranscription: false,
      supportsImageToVideo: false,
    },
    {
      id: 'openai/tts-1-hd',
      title: 'TTS-1 HD',
      description: 'Higher-fidelity text-to-speech narration.',
      publisher: 'OpenAI',
      category: 'audio',
      inputModalities: ['text'],
      outputModalities: ['audio'],
      supportedEndpoints: ['/v1/audio/speech', '/audio/{text}'],
      paidOnly: false,
      voices: ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'],
      healthStatus: 'unknown',
      supportsImageEdit: false,
      supportsTextToSpeech: true,
      supportsTranscription: false,
      supportsImageToVideo: false,
    },
  ],
  video: [
    {
      id: 'alibaba/happywan',
      title: 'HappyWan',
      description: 'Video generation with audio (paid Pollen credits required).',
      publisher: 'Alibaba',
      category: 'video',
      inputModalities: ['text', 'image', 'video', 'audio'],
      outputModalities: ['video', 'audio'],
      supportedEndpoints: ['/video/{prompt}'],
      paidOnly: true,
      pricing: { currency: 'pollen', completionVideoSeconds: '0.05' },
      healthStatus: 'unknown',
      supportsImageEdit: false,
      supportsTextToSpeech: false,
      supportsTranscription: false,
      supportsImageToVideo: true,
    },
  ],
};

// In-memory catalog cache (5-minute TTL)
let cachedCatalog: { expiresAt: number; data: PollinationsCatalog } | null = null;

// Duplicate & cooldown request guards per user
const recentRequestFingerprints = new Map<string, number>();
const actorLastRequestAt = new Map<string, number>();
const userUsageCounts = new Map<string, { date: string; count: number; byTool: Record<string, number> }>();

function getPollinationsApiKey(): string {
  const raw = (process.env.POLLINATIONS_API_KEY || '').trim().replace(/^["']|["']$/g, '').trim();
  return raw;
}

export function isPollinationsConfigured(): boolean {
  return Boolean(getPollinationsApiKey());
}

function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const key = getPollinationsApiKey();
  if (!key) {
    throw new PollinationsApiError(
      503,
      'NOT_CONFIGURED',
      'POLLINATIONS_API_KEY is not configured in server environment secrets.'
    );
  }
  return {
    Authorization: `Bearer ${key}`,
    ...(extra || {}),
  };
}

function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function recordPollinationsUserUsage(userId: string, toolType: string): void {
  const key = (userId || 'anonymous').toLowerCase();
  const today = getTodayKey();
  const existing = userUsageCounts.get(key);
  if (!existing || existing.date !== today) {
    userUsageCounts.set(key, {
      date: today,
      count: 1,
      byTool: { [toolType]: 1 },
    });
  } else {
    existing.count += 1;
    existing.byTool[toolType] = (existing.byTool[toolType] || 0) + 1;
  }
  if (userUsageCounts.size > 5000) {
    for (const [k, v] of userUsageCounts.entries()) {
      if (v.date < today) userUsageCounts.delete(k);
    }
  }
}

export function getPollinationsUserUsage(userId: string): {
  date: string;
  requestsToday: number;
  dailySoftCap: number;
  remainingToday: number;
  byTool: Record<string, number>;
  supabaseActive: boolean;
} {
  const today = getTodayKey();
  const dailySoftCap = Math.max(5, Number(process.env.POLLINATIONS_USER_DAILY_LIMIT || 60));
  const entry = userUsageCounts.get((userId || 'anonymous').toLowerCase());
  const requestsToday = entry && entry.date === today ? entry.count : 0;
  return {
    date: today,
    requestsToday,
    dailySoftCap,
    remainingToday: Math.max(0, dailySoftCap - requestsToday),
    byTool: entry && entry.date === today ? entry.byTool : {},
    supabaseActive: getSupabaseStatusSummary().configured,
  };
}

export function assertPollinationsGuardrails(params: {
  userId: string;
  toolType: string;
  fingerprintSource: string;
  cooldownMs?: number;
}): void {
  const now = Date.now();
  const userKey = (params.userId || 'anonymous').toLowerCase();
  const today = getTodayKey();
  const dailySoftCap = Math.max(5, Number(process.env.POLLINATIONS_USER_DAILY_LIMIT || 60));
  const usage = userUsageCounts.get(userKey);
  if (usage && usage.date === today && usage.count >= dailySoftCap) {
    throw new PollinationsApiError(
      429,
      'RATE_LIMIT',
      `Daily Pollinations usage limit reached (${dailySoftCap} requests/day per user) to protect Pollen credits. Resets at 00:00 UTC.`
    );
  }

  for (const [k, ts] of recentRequestFingerprints.entries()) {
    if (now - ts > 15_000) recentRequestFingerprints.delete(k);
  }
  for (const [k, ts] of actorLastRequestAt.entries()) {
    if (now - ts > 60_000) actorLastRequestAt.delete(k);
  }

  const hash = crypto
    .createHash('sha256')
    .update(`${userKey}|${params.toolType}|${params.fingerprintSource.slice(0, 500)}`)
    .digest('hex')
    .slice(0, 16);

  const prevDup = recentRequestFingerprints.get(hash);
  if (prevDup && now - prevDup < 8_000) {
    throw new PollinationsApiError(
      429,
      'DUPLICATE_REQUEST',
      'Duplicate request ignored to prevent accidental double submissions. Please wait a few seconds before retrying.'
    );
  }

  const cooldown = params.cooldownMs ?? 1500;
  const prevActor = actorLastRequestAt.get(userKey);
  if (prevActor && now - prevActor < cooldown) {
    throw new PollinationsApiError(
      429,
      'RATE_LIMIT',
      'Please wait a brief moment between AI requests.'
    );
  }

  recentRequestFingerprints.set(hash, now);
  actorLastRequestAt.set(userKey, now);
}

async function parsePollinationsError(response: Response, fallbackContext: string): Promise<PollinationsApiError> {
  const status = response.status;
  const retryHeader = Number(response.headers.get('retry-after') || 0);
  const retryAfterSec = Number.isFinite(retryHeader) && retryHeader > 0 ? Math.ceil(retryHeader) : undefined;

  let bodyText = '';
  try {
    bodyText = await response.text();
  } catch {
    bodyText = '';
  }

  let extractedMessage = '';
  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText) as {
        error?: { message?: string; code?: string } | string;
        message?: string;
      };
      if (typeof parsed.error === 'string') extractedMessage = parsed.error;
      else if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
        extractedMessage = parsed.error.message;
      } else if (parsed.message) {
        extractedMessage = parsed.message;
      }
    } catch {
      extractedMessage = bodyText.slice(0, 260);
    }
  }

  const lower = `${extractedMessage} ${bodyText}`.toLowerCase();

  if (status === 401 || lower.includes('invalid api key') || lower.includes('valid api key is required')) {
    return new PollinationsApiError(
      401,
      'INVALID_KEY',
      'The configured POLLINATIONS_API_KEY was rejected by Pollinations. Please verify the key in Project Secrets.'
    );
  }
  if (
    status === 402 ||
    lower.includes('insufficient') ||
    lower.includes('balance') ||
    lower.includes('pollen') && lower.includes('credit') ||
    lower.includes('quota exceeded') ||
    lower.includes('payment required')
  ) {
    return new PollinationsApiError(
      402,
      'INSUFFICIENT_CREDITS',
      extractedMessage
        ? `Insufficient Pollinations Pollen credits: ${extractedMessage}`
        : 'Insufficient Pollinations Pollen balance for this model or request. Choose a lower-cost/free-tier model or top up Pollen credits.'
    );
  }
  if (status === 429 || lower.includes('rate limit') || lower.includes('too many requests')) {
    return new PollinationsApiError(
      429,
      'RATE_LIMIT',
      retryAfterSec
        ? `Pollinations rate limit reached. Please retry in ${retryAfterSec} seconds.`
        : 'Pollinations rate limit reached. Please wait a moment and try again.',
      retryAfterSec
    );
  }
  if (status === 404 || lower.includes('model not found') || lower.includes('unknown model')) {
    return new PollinationsApiError(
      400,
      'UNSUPPORTED_MODEL',
      extractedMessage || `The selected model is unavailable for ${fallbackContext}.`
    );
  }
  if (status === 504 || status === 408) {
    return new PollinationsApiError(
      504,
      'TIMEOUT',
      `Pollinations timed out while handling ${fallbackContext}. Please try again.`
    );
  }

  return new PollinationsApiError(
    status >= 400 && status < 600 ? status : 502,
    'UPSTREAM_ERROR',
    extractedMessage || `Pollinations request failed for ${fallbackContext} (HTTP ${status}).`
  );
}

function mapRawModel(raw: RawPollinationsModel, category: PollinationsCategory): PollinationsModelInfo | null {
  if (!raw.name || typeof raw.name !== 'string') return null;
  const inputModalities = Array.isArray(raw.input_modalities) ? raw.input_modalities : [];
  const outputModalities = Array.isArray(raw.output_modalities) ? raw.output_modalities : [];
  const supportedEndpoints = Array.isArray(raw.supported_endpoints) ? raw.supported_endpoints : [];

  return {
    id: raw.name,
    title: raw.title || raw.name,
    description: raw.description || '',
    publisher: raw.publisher,
    category,
    inputModalities,
    outputModalities,
    supportedEndpoints,
    paidOnly: Boolean(raw.paid_only),
    pricing: raw.pricing,
    voices: Array.isArray(raw.voices) ? raw.voices.slice(0, 40) : undefined,
    resolutions: Array.isArray(raw.resolutions) ? raw.resolutions : undefined,
    aspectRatios: Array.isArray(raw.aspect_ratios) ? raw.aspect_ratios : undefined,
    videoCapabilities: Array.isArray(raw.video_capabilities) ? raw.video_capabilities : undefined,
    minDuration: typeof raw.min_duration === 'number' ? raw.min_duration : undefined,
    maxDuration: typeof raw.max_duration === 'number' ? raw.max_duration : undefined,
    defaultDuration: typeof raw.default_duration === 'number' ? raw.default_duration : undefined,
    maxReferenceImages: typeof raw.max_reference_images === 'number' ? raw.max_reference_images : undefined,
    contextLength: typeof raw.context_length === 'number' ? raw.context_length : undefined,
    healthStatus: raw.health?.status || 'unknown',
    supportsImageEdit:
      supportedEndpoints.includes('/v1/images/edits') && inputModalities.includes('image'),
    supportsTextToSpeech:
      outputModalities.includes('audio') &&
      (supportedEndpoints.includes('/v1/audio/speech') || supportedEndpoints.includes('/audio/{text}')),
    supportsTranscription:
      inputModalities.includes('audio') &&
      outputModalities.includes('text') &&
      supportedEndpoints.includes('/v1/audio/transcriptions'),
    supportsImageToVideo:
      outputModalities.includes('video') && inputModalities.includes('image'),
  };
}

function sortByHealthAndFree(list: PollinationsModelInfo[]): PollinationsModelInfo[] {
  return [...list].sort((a, b) => {
    const paidDiff = Number(a.paidOnly) - Number(b.paidOnly);
    if (paidDiff !== 0) return paidDiff;
    const hScore = (s?: string) => (s === 'healthy' ? 0 : s === 'unknown' ? 1 : 2);
    return hScore(a.healthStatus) - hScore(b.healthStatus);
  });
}

export async function discoverPollinationsModels(forceRefresh = false): Promise<PollinationsCatalog> {
  if (!forceRefresh && cachedCatalog && Date.now() < cachedCatalog.expiresAt) {
    return {
      ...cachedCatalog.data,
      configured: isPollinationsConfigured(),
    };
  }

  try {
    const [textRes, imageRes, audioRes, videoRes] = await Promise.all([
      fetch(`${POLLINATIONS_BASE_URL}/text/models`, { signal: AbortSignal.timeout(9000) }),
      fetch(`${POLLINATIONS_BASE_URL}/image/models`, { signal: AbortSignal.timeout(9000) }),
      fetch(`${POLLINATIONS_BASE_URL}/audio/models`, { signal: AbortSignal.timeout(9000) }),
      fetch(`${POLLINATIONS_BASE_URL}/video/models`, { signal: AbortSignal.timeout(9000) }),
    ]);

    const readList = async (res: Response): Promise<RawPollinationsModel[]> => {
      if (!res.ok) return [];
      const json = (await res.json()) as unknown;
      return Array.isArray(json) ? (json as RawPollinationsModel[]) : [];
    };

    const [rawText, rawImage, rawAudio, rawVideo] = await Promise.all([
      readList(textRes),
      readList(imageRes),
      readList(audioRes),
      readList(videoRes),
    ]);

    const textModels = sortByHealthAndFree(
      rawText
        .map((m) => mapRawModel(m, 'text'))
        .filter(
          (m): m is PollinationsModelInfo =>
            m !== null &&
            m.outputModalities.includes('text') &&
            m.supportedEndpoints.includes('/v1/chat/completions') &&
            m.healthStatus !== 'down'
        )
    ).slice(0, 30);

    const allImageMapped = rawImage
      .map((m) => mapRawModel(m, 'image'))
      .filter(
        (m): m is PollinationsModelInfo =>
          m !== null &&
          m.outputModalities.includes('image') &&
          (m.supportedEndpoints.includes('/v1/images/generations') ||
            m.supportedEndpoints.includes('/image/{prompt}')) &&
          m.healthStatus !== 'down'
      );

    const imageModels = sortByHealthAndFree(allImageMapped).slice(0, 24);
    const imageEditModels = sortByHealthAndFree(
      allImageMapped
        .filter((m) => m.supportsImageEdit)
        .map((m) => ({ ...m, category: 'imageEdit' as const }))
    ).slice(0, 18);

    const audioModels = sortByHealthAndFree(
      rawAudio
        .map((m) => mapRawModel(m, 'audio'))
        .filter(
          (m): m is PollinationsModelInfo =>
            m !== null && m.supportsTextToSpeech && m.healthStatus !== 'down'
        )
    ).slice(0, 16);

    const videoModels = sortByHealthAndFree(
      rawVideo
        .map((m) => mapRawModel(m, 'video'))
        .filter(
          (m): m is PollinationsModelInfo =>
            m !== null &&
            m.outputModalities.includes('video') &&
            m.supportedEndpoints.includes('/video/{prompt}') &&
            m.healthStatus !== 'down'
        )
    ).slice(0, 18);

    const catalog: PollinationsCatalog = {
      fetchedAt: new Date().toISOString(),
      source: textModels.length || imageModels.length ? 'live' : 'fallback',
      configured: isPollinationsConfigured(),
      text: textModels.length > 0 ? textModels : FALLBACK_MODELS.text,
      image: imageModels.length > 0 ? imageModels : FALLBACK_MODELS.image,
      imageEdit: imageEditModels.length > 0 ? imageEditModels : FALLBACK_MODELS.imageEdit,
      audio: audioModels.length > 0 ? audioModels : FALLBACK_MODELS.audio,
      video: videoModels.length > 0 ? videoModels : FALLBACK_MODELS.video,
      counts: {
        text: textModels.length > 0 ? textModels.length : FALLBACK_MODELS.text.length,
        image: imageModels.length > 0 ? imageModels.length : FALLBACK_MODELS.image.length,
        imageEdit: imageEditModels.length > 0 ? imageEditModels.length : FALLBACK_MODELS.imageEdit.length,
        audio: audioModels.length > 0 ? audioModels.length : FALLBACK_MODELS.audio.length,
        video: videoModels.length > 0 ? videoModels.length : FALLBACK_MODELS.video.length,
      },
      notes: {
        imageEditSupported: (imageEditModels.length > 0 ? imageEditModels : FALLBACK_MODELS.imageEdit).length > 0,
        audioTtsSupported: (audioModels.length > 0 ? audioModels : FALLBACK_MODELS.audio).length > 0,
        videoSupported: (videoModels.length > 0 ? videoModels : FALLBACK_MODELS.video).length > 0,
        videoRequiresPaidCredits: (videoModels.length > 0 ? videoModels : FALLBACK_MODELS.video).every(
          (m) => m.paidOnly
        ),
        negativePromptMode: 'instruction-appended',
      },
    };

    cachedCatalog = { expiresAt: Date.now() + 5 * 60 * 1000, data: catalog };
    return catalog;
  } catch {
    return {
      fetchedAt: new Date().toISOString(),
      source: 'fallback',
      configured: isPollinationsConfigured(),
      text: FALLBACK_MODELS.text,
      image: FALLBACK_MODELS.image,
      imageEdit: FALLBACK_MODELS.imageEdit,
      audio: FALLBACK_MODELS.audio,
      video: FALLBACK_MODELS.video,
      counts: {
        text: FALLBACK_MODELS.text.length,
        image: FALLBACK_MODELS.image.length,
        imageEdit: FALLBACK_MODELS.imageEdit.length,
        audio: FALLBACK_MODELS.audio.length,
        video: FALLBACK_MODELS.video.length,
      },
      notes: {
        imageEditSupported: true,
        audioTtsSupported: true,
        videoSupported: true,
        videoRequiresPaidCredits: true,
        negativePromptMode: 'instruction-appended',
      },
    };
  }
}

export async function fetchPollinationsBalance(): Promise<{
  ok: boolean;
  balance?: number;
  error?: string;
}> {
  if (!isPollinationsConfigured()) {
    return { ok: false, error: 'POLLINATIONS_API_KEY not configured' };
  }
  try {
    const res = await fetch(`${POLLINATIONS_BASE_URL}/account/balance`, {
      headers: getAuthHeaders(),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const err = await parsePollinationsError(res, 'account balance');
      return { ok: false, error: err.message };
    }
    const json = (await res.json()) as { balance?: number };
    return {
      ok: true,
      balance: typeof json.balance === 'number' ? json.balance : undefined,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to check balance' };
  }
}

export function resolveImageDimensions(aspectRatio?: string, quality?: string): {
  width: number;
  height: number;
  size: string;
} {
  const isHigh = quality === '2k' || quality === 'hd' || quality === 'high';
  const base = isHigh ? 1280 : 1024;
  switch (aspectRatio) {
    case '9:16':
      return { width: isHigh ? 768 : 720, height: base, size: `${isHigh ? 768 : 720}x${base}` };
    case '16:9':
      return { width: base, height: isHigh ? 768 : 720, size: `${base}x${isHigh ? 768 : 720}` };
    case '3:4':
      return { width: isHigh ? 960 : 768, height: isHigh ? 1280 : 1024, size: `${isHigh ? 960 : 768}x${isHigh ? 1280 : 1024}` };
    case '4:3':
      return { width: isHigh ? 1280 : 1024, height: isHigh ? 960 : 768, size: `${isHigh ? 1280 : 1024}x${isHigh ? 960 : 768}` };
    case '3:2':
      return { width: isHigh ? 1248 : 1152, height: isHigh ? 832 : 768, size: `${isHigh ? 1248 : 1152}x${isHigh ? 832 : 768}` };
    case '2:3':
      return { width: isHigh ? 832 : 768, height: isHigh ? 1248 : 1152, size: `${isHigh ? 832 : 768}x${isHigh ? 1248 : 1152}` };
    case '1:1':
    default:
      return { width: 1024, height: 1024, size: '1024x1024' };
  }
}

export async function generatePollinationsText(params: {
  model?: string;
  messages: PollinationsChatMessage[];
  temperature?: number;
  maxTokens?: number;
}): Promise<{ text: string; model: string; usage?: Record<string, number> }> {
  const catalog = await discoverPollinationsModels();
  const chosenModel = (params.model || '').trim() || catalog.text[0]?.id || 'openai/gpt-5.4-nano';
  const modelMeta = catalog.text.find((m) => m.id === chosenModel);

  const validMessages = params.messages
    .filter((m) => m && (m.role === 'system' || m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim().length > 0)
    .slice(-24)
    .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 12000) }));

  if (validMessages.length === 0) {
    throw new PollinationsApiError(400, 'VALIDATION_ERROR', 'Please provide at least one message or prompt.');
  }

  let res: Response;
  try {
    res = await fetch(`${POLLINATIONS_BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        model: chosenModel,
        messages: validMessages,
        temperature:
          typeof params.temperature === 'number'
            ? Math.max(0, Math.min(2, params.temperature))
            : 0.7,
        max_tokens:
          typeof params.maxTokens === 'number'
            ? Math.max(64, Math.min(4096, Math.round(params.maxTokens)))
            : 1200,
        stream: false,
      }),
      signal: AbortSignal.timeout(45_000),
    });
  } catch (err) {
    if (err instanceof PollinationsApiError) throw err;
    throw new PollinationsApiError(
      504,
      'TIMEOUT',
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Pollinations text generation timed out. Please try a shorter prompt or retry.'
        : 'Unable to reach Pollinations text API right now.'
    );
  }

  if (!res.ok) {
    throw await parsePollinationsError(res, `text model ${modelMeta?.title || chosenModel}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
    model?: string;
    usage?: Record<string, number>;
  };

  const rawContent = json.choices?.[0]?.message?.content;
  let text = '';
  if (typeof rawContent === 'string') {
    text = rawContent.trim();
  } else if (Array.isArray(rawContent)) {
    text = rawContent
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();
  }

  if (!text) {
    throw new PollinationsApiError(502, 'UPSTREAM_ERROR', 'Pollinations returned an empty text response.');
  }

  return {
    text,
    model: json.model || chosenModel,
    usage: json.usage,
  };
}

export async function generatePollinationsImage(params: {
  prompt: string;
  model?: string;
  negativePrompt?: string;
  aspectRatio?: string;
  quality?: 'standard' | '2k' | 'hd' | 'low' | 'medium' | 'high';
  variations?: number;
  allowPaidProviders?: boolean;
  seed?: number;
}): Promise<{
  model: string;
  provider: string;
  paidOnly: boolean;
  variations: Array<{ buffer: Buffer; mimeType: string; dataUrl: string; width: number; height: number; seed: number }>;
}> {
  const cleanPrompt = (params.prompt || '').trim();
  if (!cleanPrompt) {
    throw new PollinationsApiError(400, 'VALIDATION_ERROR', 'Please enter a prompt describing the image.');
  }

  const catalog = await discoverPollinationsModels();
  const chosenModel = (params.model || '').trim() || catalog.image[0]?.id || 'tongyi-mai/z-image-turbo';
  const modelMeta = catalog.image.find((m) => m.id === chosenModel);

  if (modelMeta?.paidOnly && !params.allowPaidProviders) {
    throw new PollinationsApiError(
      402,
      'PAID_AUTHORIZATION_REQUIRED',
      `Model "${modelMeta.title}" requires paid Pollen credits. Enable "Authorize paid Pollen models" or pick a free-tier model.`
    );
  }

  const dims = resolveImageDimensions(params.aspectRatio, params.quality);
  const cleanNeg = (params.negativePrompt || '').trim();
  const fullPrompt = cleanNeg
    ? `${cleanPrompt}\n\nAvoid including: ${cleanNeg}.`
    : cleanPrompt;

  const count = Math.max(1, Math.min(2, Math.round(params.variations || 1)));
  const baseSeed =
    typeof params.seed === 'number' && Number.isFinite(params.seed) && params.seed >= 0
      ? Math.floor(params.seed)
      : Math.floor(Math.random() * 1_000_000_000);

  const variations: Array<{ buffer: Buffer; mimeType: string; dataUrl: string; width: number; height: number; seed: number }> = [];

  for (let i = 0; i < count; i++) {
    const seed = (baseSeed + i * 7919) % 2_147_483_647;
    let res: Response;
    try {
      res = await fetch(`${POLLINATIONS_BASE_URL}/v1/images/generations`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          prompt: fullPrompt.slice(0, 8000),
          model: chosenModel,
          n: 1,
          size: dims.size,
          quality: params.quality === '2k' ? 'hd' : params.quality || 'standard',
          response_format: 'b64_json',
          seed,
        }),
        signal: AbortSignal.timeout(75_000),
      });
    } catch (err) {
      if (err instanceof PollinationsApiError) throw err;
      throw new PollinationsApiError(
        504,
        'TIMEOUT',
        err instanceof Error && err.name === 'TimeoutError'
          ? 'Pollinations image generation timed out. Please retry.'
          : 'Unable to reach Pollinations image API.'
      );
    }

    if (!res.ok) {
      throw await parsePollinationsError(res, `image model ${modelMeta?.title || chosenModel}`);
    }

    const json = (await res.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const item = json.data?.[0];

    let buffer: Buffer | null = null;
    let mimeType = 'image/png';
    if (item?.b64_json) {
      buffer = Buffer.from(item.b64_json, 'base64');
      // Detect JPEG vs PNG vs WebP magic bytes
      if (buffer[0] === 0xff && buffer[1] === 0xd8) mimeType = 'image/jpeg';
      else if (buffer[0] === 0x52 && buffer[1] === 0x49) mimeType = 'image/webp';
      else mimeType = 'image/png';
    } else if (item?.url && /^https:\/\/[a-z0-9.-]*pollinations\.ai\//i.test(item.url)) {
      const imgFetch = await fetch(item.url, { signal: AbortSignal.timeout(30_000) });
      if (imgFetch.ok) {
        mimeType = imgFetch.headers.get('content-type') || 'image/png';
        buffer = Buffer.from(await imgFetch.arrayBuffer());
      }
    }

    if (!buffer || buffer.length < 100) {
      throw new PollinationsApiError(502, 'UPSTREAM_ERROR', 'Pollinations returned an invalid or empty image payload.');
    }

    variations.push({
      buffer,
      mimeType,
      dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
      width: dims.width,
      height: dims.height,
      seed,
    });
  }

  return {
    model: chosenModel,
    provider: `Pollinations AI (${modelMeta?.title || chosenModel})`,
    paidOnly: Boolean(modelMeta?.paidOnly),
    variations,
  };
}

export async function editPollinationsImage(params: {
  imageBase64: string;
  instruction: string;
  model?: string;
  aspectRatio?: string;
  quality?: 'standard' | '2k' | 'hd';
  allowPaidProviders?: boolean;
}): Promise<{
  buffer: Buffer;
  mimeType: string;
  dataUrl: string;
  model: string;
  provider: string;
}> {
  const cleanInstruction = (params.instruction || '').trim();
  if (!cleanInstruction) {
    throw new PollinationsApiError(400, 'VALIDATION_ERROR', 'Please describe how you want to edit the image.');
  }
  const cleanImg = (params.imageBase64 || '').trim();
  if (!cleanImg.startsWith('data:image/')) {
    throw new PollinationsApiError(400, 'VALIDATION_ERROR', 'Please upload a valid PNG, JPG, or WebP image data URL.');
  }

  const catalog = await discoverPollinationsModels();
  const chosenModel = (params.model || '').trim() || catalog.imageEdit[0]?.id || 'black-forest-labs/flux.1-kontext-pro';
  const modelMeta = catalog.imageEdit.find((m) => m.id === chosenModel);

  if (!modelMeta || !modelMeta.supportsImageEdit) {
    throw new PollinationsApiError(
      400,
      'UNSUPPORTED_MODEL',
      `Model "${chosenModel}" does not support image-to-image editing via /v1/images/edits. Choose a verified editing model.`
    );
  }
  if (modelMeta.paidOnly && !params.allowPaidProviders) {
    throw new PollinationsApiError(
      402,
      'PAID_AUTHORIZATION_REQUIRED',
      `Editing model "${modelMeta.title}" requires paid Pollen credits. Enable paid model authorization or choose a free-tier editing model.`
    );
  }

  const dims = params.aspectRatio ? resolveImageDimensions(params.aspectRatio, params.quality) : undefined;
  const body: Record<string, unknown> = {
    prompt: cleanInstruction.slice(0, 8000),
    image: [{ image_url: cleanImg }],
    model: chosenModel,
    n: 1,
    response_format: 'b64_json',
    seed: Math.floor(Math.random() * 1_000_000_000),
  };
  if (dims) body.size = dims.size;

  let res: Response;
  try {
    res = await fetch(`${POLLINATIONS_BASE_URL}/v1/images/edits`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (err) {
    if (err instanceof PollinationsApiError) throw err;
    throw new PollinationsApiError(
      504,
      'TIMEOUT',
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Pollinations image editing timed out. Please retry.'
        : 'Unable to reach Pollinations image edit API.'
    );
  }

  if (!res.ok) {
    throw await parsePollinationsError(res, `image edit model ${modelMeta.title}`);
  }

  const json = (await res.json()) as {
    data?: Array<{ b64_json?: string; url?: string }>;
  };
  const item = json.data?.[0];

  let buffer: Buffer | null = null;
  let mimeType = 'image/png';
  if (item?.b64_json) {
    buffer = Buffer.from(item.b64_json, 'base64');
    if (buffer[0] === 0xff && buffer[1] === 0xd8) mimeType = 'image/jpeg';
    else if (buffer[0] === 0x52 && buffer[1] === 0x49) mimeType = 'image/webp';
  } else if (item?.url && /^https:\/\/[a-z0-9.-]*pollinations\.ai\//i.test(item.url)) {
    const imgFetch = await fetch(item.url, { signal: AbortSignal.timeout(30_000) });
    if (imgFetch.ok) {
      mimeType = imgFetch.headers.get('content-type') || 'image/png';
      buffer = Buffer.from(await imgFetch.arrayBuffer());
    }
  }

  if (!buffer || buffer.length < 100) {
    throw new PollinationsApiError(502, 'UPSTREAM_ERROR', 'Pollinations returned an empty edited image.');
  }

  return {
    buffer,
    mimeType,
    dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
    model: chosenModel,
    provider: `Pollinations AI (${modelMeta.title})`,
  };
}

export async function generatePollinationsSpeech(params: {
  text: string;
  model?: string;
  voice?: string;
  format?: 'mp3' | 'wav' | 'opus' | 'aac' | 'flac';
  allowPaidProviders?: boolean;
}): Promise<{
  buffer: Buffer;
  mimeType: string;
  dataUrl: string;
  model: string;
  voice: string;
  format: string;
}> {
  const cleanText = (params.text || '').trim();
  if (!cleanText) {
    throw new PollinationsApiError(400, 'VALIDATION_ERROR', 'Please enter text to convert to speech.');
  }
  if (cleanText.length > 4000) {
    throw new PollinationsApiError(400, 'VALIDATION_ERROR', 'Text-to-speech input must be 4,000 characters or fewer.');
  }

  const catalog = await discoverPollinationsModels();
  const chosenModel = (params.model || '').trim() || catalog.audio[0]?.id || 'openai/tts-1';
  const modelMeta = catalog.audio.find((m) => m.id === chosenModel);

  if (modelMeta && !modelMeta.supportsTextToSpeech) {
    throw new PollinationsApiError(
      400,
      'UNSUPPORTED_MODEL',
      `Model "${chosenModel}" does not support text-to-speech generation.`
    );
  }
  if (modelMeta?.paidOnly && !params.allowPaidProviders) {
    throw new PollinationsApiError(
      402,
      'PAID_AUTHORIZATION_REQUIRED',
      `Audio model "${modelMeta.title}" requires paid Pollen credits. Enable paid model authorization or pick a free-tier voice model (e.g., TTS-1).`
    );
  }

  const allowedFormats = new Set(['mp3', 'wav', 'opus', 'aac', 'flac']);
  const format = params.format && allowedFormats.has(params.format) ? params.format : 'mp3';
  const availableVoices = modelMeta?.voices && modelMeta.voices.length > 0 ? modelMeta.voices : ['alloy'];
  const voice = params.voice && availableVoices.includes(params.voice) ? params.voice : availableVoices[0];

  let res: Response;
  try {
    res = await fetch(`${POLLINATIONS_BASE_URL}/v1/audio/speech`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        model: chosenModel,
        input: cleanText,
        voice,
        response_format: format,
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    if (err instanceof PollinationsApiError) throw err;
    throw new PollinationsApiError(
      504,
      'TIMEOUT',
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Pollinations audio generation timed out. Please retry.'
        : 'Unable to reach Pollinations audio API.'
    );
  }

  if (!res.ok) {
    throw await parsePollinationsError(res, `audio model ${modelMeta?.title || chosenModel}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 100) {
    throw new PollinationsApiError(502, 'UPSTREAM_ERROR', 'Pollinations returned an empty audio file.');
  }

  const mimeMap: Record<string, string> = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    opus: 'audio/opus',
    aac: 'audio/aac',
    flac: 'audio/flac',
  };
  const mimeType = mimeMap[format] || 'audio/mpeg';

  return {
    buffer,
    mimeType,
    dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
    model: chosenModel,
    voice,
    format,
  };
}

export async function generatePollinationsVideo(params: {
  prompt: string;
  model?: string;
  aspectRatio?: string;
  duration?: number;
  resolution?: string;
  imageUrl?: string;
  allowPaidProviders?: boolean;
}): Promise<{
  buffer: Buffer;
  mimeType: string;
  model: string;
  provider: string;
  duration: number;
}> {
  const cleanPrompt = (params.prompt || '').trim();
  if (!cleanPrompt) {
    throw new PollinationsApiError(400, 'VALIDATION_ERROR', 'Please enter a prompt describing the video.');
  }

  const catalog = await discoverPollinationsModels();
  const chosenModel = (params.model || '').trim() || catalog.video[0]?.id || 'alibaba/happywan';
  const modelMeta = catalog.video.find((m) => m.id === chosenModel);

  if (!modelMeta) {
    throw new PollinationsApiError(
      400,
      'UNSUPPORTED_MODEL',
      `Video model "${chosenModel}" is not in Pollinations' current supported video catalog.`
    );
  }
  if (modelMeta.paidOnly && !params.allowPaidProviders) {
    throw new PollinationsApiError(
      402,
      'PAID_AUTHORIZATION_REQUIRED',
      `Pollinations video model "${modelMeta.title}" requires paid Pollen credits. Check the paid provider authorization box to proceed.`
    );
  }

  const minD = modelMeta.minDuration ?? 4;
  const maxD = modelMeta.maxDuration ?? 10;
  const targetDur = Math.max(minD, Math.min(maxD, Math.round(params.duration || modelMeta.defaultDuration || 5)));

  const query = new URLSearchParams();
  query.set('model', chosenModel);
  query.set('duration', String(targetDur));
  if (params.aspectRatio && (!modelMeta.aspectRatios?.length || modelMeta.aspectRatios.includes(params.aspectRatio))) {
    query.set('aspectRatio', params.aspectRatio);
  }
  if (params.resolution && (!modelMeta.resolutions?.length || modelMeta.resolutions.includes(params.resolution))) {
    query.set('resolution', params.resolution);
  }
  if (params.imageUrl && modelMeta.supportsImageToVideo && /^https:\/\//i.test(params.imageUrl)) {
    query.set('image', params.imageUrl);
  }
  query.set('seed', String(Math.floor(Math.random() * 1_000_000_000)));

  const encodedPrompt = encodeURIComponent(cleanPrompt.slice(0, 1500));
  const url = `${POLLINATIONS_BASE_URL}/video/${encodedPrompt}?${query.toString()}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: getAuthHeaders(),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (err) {
    if (err instanceof PollinationsApiError) throw err;
    throw new PollinationsApiError(
      504,
      'TIMEOUT',
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Pollinations video generation timed out. Video generation may take longer than 3 minutes.'
        : 'Unable to reach Pollinations video API.'
    );
  }

  if (!res.ok) {
    throw await parsePollinationsError(res, `video model ${modelMeta.title}`);
  }

  const contentType = res.headers.get('content-type') || 'video/mp4';
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 1000) {
    throw new PollinationsApiError(502, 'UPSTREAM_ERROR', 'Pollinations returned an invalid or empty video payload.');
  }

  return {
    buffer,
    mimeType: contentType.startsWith('video/') ? contentType : 'video/mp4',
    model: chosenModel,
    provider: `Pollinations AI (${modelMeta.title})`,
    duration: targetDur,
  };
}
