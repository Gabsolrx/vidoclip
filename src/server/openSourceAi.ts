import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { InferenceClient } from '@huggingface/inference';
import { GoogleGenAI } from '@google/genai';
import { getFfmpegPath, getFfprobePath } from './mediaBinaries';
import { generatePollinationsSpeech } from './services/pollinations';
import {
  checkCloudflareFairUseAndReserve,
  estimateCloudflareImageNeurons,
  getCloudflareQuotaSummary,
  getNextUtcMidnightReset,
  markCloudflareQuotaExhaustedToday,
} from './aiHistoryStore';

// Dedicated v1beta Gemini Audio client for Text-to-Speech (gemini-3.8-flash-lite-tts / gemini-3.8-flash-tts)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export interface AiModelInfo {
  id: string;
  label: string;
  task: 'text-to-image' | 'image-to-image' | 'image-segmentation' | 'text-to-video' | 'image-to-video';
  license: string;
  commercialUse: boolean;
  commercialNote: string;
  freeTierAvailable: boolean;
  providerType: 'cloudflare-workers-ai' | 'free-space' | 'hf-inference-provider';
  providers: string[];
  supportsNegativePrompt?: boolean;
  description: string;
}

export const AI_MODEL_CATALOG: AiModelInfo[] = [
  // CLOUDFLARE WORKERS AI (PRIMARY FREE TEXT-TO-IMAGE PROVIDER)
  {
    id: '@cf/black-forest-labs/flux-1-schnell',
    label: 'FLUX.1 Schnell (Cloudflare Workers AI)',
    task: 'text-to-image',
    license: 'Apache-2.0',
    commercialUse: true,
    commercialNote: 'Commercial use permitted (Apache-2.0 • Shared 10,000 Neurons/day website pool)',
    freeTierAvailable: true,
    providerType: 'cloudflare-workers-ai',
    providers: ['Cloudflare Workers AI'],
    supportsNegativePrompt: true,
    description: 'Primary free FLUX.1 Schnell generator running on Cloudflare Workers AI (~173 Neurons/image).',
  },
  {
    id: '@cf/black-forest-labs/flux-2-klein-4b',
    label: 'FLUX.2 Klein 4B (Cloudflare Workers AI)',
    task: 'text-to-image',
    license: 'FLUX.2 Open Weights',
    commercialUse: false,
    commercialNote: 'Non-commercial / Open weights via Cloudflare Workers AI (custom aspect dimensions)',
    freeTierAvailable: true,
    providerType: 'cloudflare-workers-ai',
    providers: ['Cloudflare Workers AI'],
    supportsNegativePrompt: true,
    description: 'Fast 4-step Cloudflare Workers AI FLUX.2 model with native custom width & height output.',
  },
  // HUGGING FACE TEXT-TO-IMAGE MODELS (SECONDARY / FALLBACK)
  {
    id: 'black-forest-labs/FLUX.1-schnell',
    label: 'FLUX.1 Schnell (HF Free Space)',
    task: 'text-to-image',
    license: 'Apache-2.0',
    commercialUse: true,
    commercialNote: 'Commercial use permitted (Apache-2.0)',
    freeTierAvailable: true,
    providerType: 'free-space',
    providers: ['HF Space (Free)', 'fal-ai', 'wavespeed'],
    supportsNegativePrompt: true,
    description: 'Fast 4-step high-resolution open-weight image generator.',
  },
  {
    id: 'black-forest-labs/FLUX.1-dev',
    label: 'FLUX.1 Dev (High Detail)',
    task: 'text-to-image',
    license: 'FLUX.1-dev Non-Commercial',
    commercialUse: false,
    commercialNote: 'Non-commercial license (requires commercial agreement for business use)',
    freeTierAvailable: true,
    providerType: 'free-space',
    providers: ['HF Space (Free)', 'fal-ai', 'wavespeed'],
    supportsNegativePrompt: true,
    description: '28-step flagship FLUX architecture for intricate scenes & lighting.',
  },
  {
    id: 'black-forest-labs/FLUX.1-Krea-dev',
    label: 'FLUX.1 Krea Dev (Photorealism)',
    task: 'text-to-image',
    license: 'FLUX.1-dev Non-Commercial',
    commercialUse: false,
    commercialNote: 'Non-commercial license (research & personal creative projects)',
    freeTierAvailable: true,
    providerType: 'free-space',
    providers: ['HF Space (Free)', 'fal-ai', 'wavespeed'],
    supportsNegativePrompt: true,
    description: 'Tuned for natural photographic skin tones, composition & realism.',
  },
  {
    id: 'Qwen/Qwen-Image',
    label: 'Qwen-Image (Apache-2.0)',
    task: 'text-to-image',
    license: 'Apache-2.0',
    commercialUse: true,
    commercialNote: 'Commercial use permitted (Apache-2.0)',
    freeTierAvailable: true,
    providerType: 'free-space',
    providers: ['HF Space (Free)', 'fal-ai', 'wavespeed'],
    supportsNegativePrompt: false,
    description: 'Open-weight multimodal image generator strong at text rendering & scenes.',
  },

  // TRUE IMAGE-TO-IMAGE EDITING MODELS
  {
    id: 'Qwen/Qwen-Image-Edit',
    label: 'Qwen-Image-Edit (Apache-2.0)',
    task: 'image-to-image',
    license: 'Apache-2.0',
    commercialUse: true,
    commercialNote: 'Commercial use permitted (Apache-2.0)',
    freeTierAvailable: true,
    providerType: 'free-space',
    providers: ['HF Space (Free)', 'fal-ai', 'wavespeed'],
    description: 'Instruction-guided photo editing preserving subject identity.',
  },
  {
    id: 'black-forest-labs/FLUX.1-Kontext-dev',
    label: 'FLUX.1 Kontext Dev (Identity Edit)',
    task: 'image-to-image',
    license: 'FLUX.1-dev Non-Commercial',
    commercialUse: false,
    commercialNote: 'Non-commercial license (research & personal use)',
    freeTierAvailable: true,
    providerType: 'free-space',
    providers: ['HF Space (Free)', 'fal-ai', 'wavespeed'],
    description: 'Contextual image editing for outfits, backgrounds, and object swaps.',
  },

  // BACKGROUND REMOVAL MODELS
  {
    id: 'rembg/isnet-general-use',
    label: 'rembg ISNet General (Open-Source MIT)',
    task: 'image-segmentation',
    license: 'MIT Open Source',
    commercialUse: true,
    commercialNote: 'Open-source MIT license via dedicated rembg HTTP service or rembg worker',
    freeTierAvailable: true,
    providerType: 'free-space',
    providers: ['Dedicated rembg Service', 'HF rembg Space'],
    description: 'Separate open-source rembg background remover supporting portraits, products, and objects.',
  },
  {
    id: 'briaai/RMBG-1.4',
    label: 'BRIA RMBG-1.4 (Dedicated Fast Matting)',
    task: 'image-segmentation',
    license: 'BRIA Non-Commercial',
    commercialUse: false,
    commercialNote: 'Non-commercial open access (commercial license available from BRIA)',
    freeTierAvailable: true,
    providerType: 'free-space',
    providers: ['HF Space (Free Reliable)'],
    description: 'Fast dedicated segmentation engine with clean transparent PNG output.',
  },

  // VIDEO GENERATION MODELS
  {
    id: 'Lightricks/LTX-Video-Distilled',
    label: 'LTX-Video Distilled (Free Text & Image to Video)',
    task: 'text-to-video',
    license: 'LTX Open License',
    commercialUse: true,
    commercialNote: 'Commercial use permitted under LTX-Video Open Weights terms',
    freeTierAvailable: true,
    providerType: 'free-space',
    providers: ['HF Space (Free)'],
    description: 'Fast open-source video diffusion supporting text-to-video & image animation.',
  },
  {
    id: 'Wan-AI/Wan2.2-TI2V-5B',
    label: 'Wan 2.2 TI2V 5B (HF Inference Provider)',
    task: 'text-to-video',
    license: 'Apache-2.0',
    commercialUse: true,
    commercialNote: 'Commercial use permitted (Apache-2.0); hosted inference uses HF Provider credits',
    freeTierAvailable: false,
    providerType: 'hf-inference-provider',
    providers: ['fal-ai', 'wavespeed'],
    description: 'Unified 5B text-to-video and image-to-video model via HF Inference Providers.',
  },
  {
    id: 'Wan-AI/Wan2.1-I2V-14B-720P',
    label: 'Wan 2.1 Image-to-Video 14B 720p',
    task: 'image-to-video',
    license: 'Apache-2.0',
    commercialUse: true,
    commercialNote: 'Commercial use permitted (Apache-2.0); hosted inference uses HF Provider credits',
    freeTierAvailable: false,
    providerType: 'hf-inference-provider',
    providers: ['fal-ai', 'wavespeed'],
    description: 'High-motion 720p image animation model via HF Inference Providers.',
  },
];

export interface OpenSourceImageParams {
  prompt: string;
  model?: string;
  style?: string;
  aspectRatio?: string;
  quality?: 'standard' | '2k';
  negativePrompt?: string;
  variations?: number;
  allowPaidProviders?: boolean;
  maxRateLimitWaitSec?: number;
  clientIp?: string;
  userId?: string;
}

export interface GeneratedVariation {
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  seed: number;
}

export interface OpenSourceImageResult {
  dataUrl: string;
  variations: GeneratedVariation[];
  mimeType: string;
  aspectRatio: string;
  model: string;
  requestedModel: string;
  provider: string;
  license: string;
  commercialUse: boolean;
}

export interface ImageEditParams {
  imageBase64: string;
  instruction: string;
  model?: string;
  allowPaidProviders?: boolean;
}

export interface ImageEditResult {
  dataUrl: string;
  mimeType: string;
  model: string;
  provider: string;
  license: string;
  commercialUse: boolean;
}

export interface OpenSourceBgRemoveResult {
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  model: string;
  provider: string;
  license: string;
  commercialUse: boolean;
}

export type CharacterVoiceId = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export interface OpenSourceVideoParams {
  prompt?: string;
  imageBase64?: string;
  model?: string;
  style?: string;
  motion?: 'zoom-in' | 'zoom-out' | 'pan-right' | 'pan-left' | 'tilt-up' | 'orbit';
  aspectRatio?: '9:16' | '16:9' | '1:1' | '4:5';
  duration?: number;
  resolution?: '480p' | '720p';
  allowPaidProviders?: boolean;
  dialogueText?: string;
  voice?: CharacterVoiceId;
  voiceStyle?: string;
  voiceLanguage?: string;
  customAudioBase64?: string;
  customAudioMimeType?: string;
  showCaptions?: boolean;
  autoMatchAudioDuration?: boolean;
}

export interface OpenSourceVideoResult {
  buffer: Buffer;
  model: string;
  provider: string;
  license: string;
  commercialUse: boolean;
  hasVoiceAudio?: boolean;
  voiceModel?: string;
  voiceName?: string;
  durationSec?: number;
}

export interface PromptEnhancementBreakdown {
  mainSubject: string;
  subjectAppearance: string;
  clothing: string;
  environment: string;
  objects: string;
  lighting: string;
  cameraAngle: string;
  composition: string;
  visualStyle: string;
  videoMovement: string;
}

export interface PromptEnhancementResult {
  originalPrompt: string;
  enhancedPrompt: string;
  professionalPrompt: string;
  breakdown: PromptEnhancementBreakdown;
}

const IMAGE_STYLE_HINTS: Record<string, string> = {
  photorealistic: 'photorealistic 8k photograph, crisp natural lighting, rich textures, shallow depth of field',
  anime: 'vibrant anime illustration, clean cel shading, expressive colors, studio animation frame',
  'cinematic-3d': 'stylized 3D octane render, soft global illumination, detailed materials, cinematic framing',
  cyberpunk: 'futuristic cyberpunk scene, glowing neon reflections, atmospheric rain mist, dramatic contrast',
  fantasy: 'detailed fantasy concept art, ethereal volumetric light rays, painterly textures',
  vintage: 'authentic 1970s 35mm analog film photo, warm nostalgia tones, natural subtle film grain',
};

const VIDEO_STYLE_HINTS: Record<string, string> = {
  cinematic: '4K anamorphic cinematic film aesthetic, dramatic lighting, smooth filmic color grade',
  cyberpunk: 'glowing neon cyberpunk atmosphere, reflective surfaces, cyan and magenta rim lighting',
  anime: 'vibrant studio anime style, expressive lighting, clean cel-shaded frames',
  '3d-pixar': 'stylized 3D animated film look, soft global illumination, rich depth of field',
  documentary: 'crisp natural documentary realism, organic textures, authentic daylight',
  'neon-abstract': 'dynamic glowing motion graphics, luminous contrast, fluid kinetic energy',
};

const VIDEO_MOTION_HINTS: Record<string, string> = {
  'zoom-in': 'camera slowly pushes forward into the focal subject with steady smooth motion',
  'zoom-out': 'camera smoothly pulls back to reveal the wider environment',
  'pan-right': 'camera performs a steady horizontal tracking pan from left to right',
  'pan-left': 'camera glides smoothly from right to left across the scene',
  'tilt-up': 'camera executes an upward crane tilt from foreground to sky',
  orbit: 'camera orbits smoothly around the main subject with natural parallax',
};

export function getHfToken(): string {
  // Strictly server-side token lookup prioritizing HF_TOKEN as required
  return (
    process.env.HF_TOKEN ||
    process.env.HF_API_TOKEN ||
    process.env.HUGGINGFACE_API_KEY ||
    ''
  ).trim();
}

export function getCloudflareCredentials(): { accountId: string; apiToken: string; configured: boolean } {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  return {
    accountId,
    apiToken,
    configured: Boolean(accountId && apiToken),
  };
}

export function getRembgServiceUrl(): string {
  return (process.env.REMBG_SERVICE_URL || process.env.REMBG_API_URL || '').trim();
}

function getPollinationsKey(): string {
  return (process.env.POLLINATIONS_API_KEY || '').trim();
}

export function classifyProviderError(err: unknown, modelId: string): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (
    lower.includes('neurons') ||
    lower.includes('fair-use') ||
    lower.includes('duplicate request blocked') ||
    lower.includes('daily ai allowance')
  ) {
    return { status: 429, message: raw };
  }
  if (lower.includes('cloudflare_account_id') || lower.includes('cloudflare_api_token')) {
    return { status: 503, message: raw };
  }

  if (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('free limit') ||
    lower.includes('zerogpu') ||
    lower.includes('quota') ||
    lower.includes('retry after')
  ) {
    return {
      status: 429,
      message: raw.includes('POLLINATIONS_API_KEY')
        ? raw
        : `The open-source worker for ${modelId} hit its temporary free rate limit. Please wait a moment and retry, or authorize HF Inference Providers.`,
    };
  }
  if (
    lower.includes('402') ||
    lower.includes('insufficient credits') ||
    lower.includes('monthly included credits') ||
    lower.includes('payment required')
  ) {
    return {
      status: 402,
      message: `Hugging Face Inference Provider reported insufficient credits for ${modelId}. Paid inference was not activated automatically. Choose a Free Space model (such as FLUX.1-schnell, Qwen-Image, Qwen-Image-Edit, BRIA RMBG-1.4, or LTX-Video-Distilled) or review your HF billing quota.`,
    };
  }
  if (lower.includes('401') || lower.includes('unauthorized') || lower.includes('invalid token')) {
    return {
      status: 401,
      message: 'Your Hugging Face token (HF_TOKEN) was rejected or expired. Verify HF_TOKEN in AI Studio Secrets.',
    };
  }
  if (lower.includes('403') || lower.includes('gated') || lower.includes('accept the license')) {
    return {
      status: 403,
      message: `Model ${modelId} requires accepting its model license on Hugging Face Hub with your HF_TOKEN account.`,
    };
  }
  if (lower.includes('timeout') || lower.includes('aborted')) {
    return {
      status: 504,
      message: `The free GPU queue for ${modelId} timed out before finishing. Please retry shortly or switch to another editing/generation model.`,
    };
  }
  return {
    status: 503,
    message: raw || `The model provider for ${modelId} is currently unavailable.`,
  };
}

function createTempFile(prefix: string, ext: string): string {
  const baseDir = path.resolve(os.tmpdir());
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeExt = ext.replace(/[^a-zA-Z0-9.]/g, '');
  const candidate = path.resolve(
    baseDir,
    `${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}${safeExt}`
  );
  if (!candidate.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid temporary file path');
  }
  return candidate;
}

async function cleanupFiles(paths: string[]) {
  for (const p of paths) {
    try {
      if (p && fs.existsSync(p)) await fs.promises.unlink(p);
    } catch {
      // ignore
    }
  }
}

function runFfmpegLocal(args: string[], timeoutMs = 180000): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(getFfmpegPath(), args, { shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString();
    });
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('FFmpeg processing timed out'));
    }, timeoutMs);
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg failed (${code}): ${stderr.slice(-300)}`));
    });
  });
}

function runFfprobeInfo(filePath: string): Promise<{ durationSec: number; width: number; height: number }> {
  return new Promise((resolve) => {
    const proc = spawn(
      getFfprobePath(),
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { shell: false }
    );
    let out = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve({ durationSec: 3, width: 1024, height: 1024 });
    }, 10000);
    proc.stdout.on('data', (c: Buffer) => {
      out += c.toString();
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve({ durationSec: 3, width: 1024, height: 1024 });
    });
    proc.on('close', () => {
      clearTimeout(timer);
      try {
        const parsed: any = JSON.parse(out);
        const streams: any[] = Array.isArray(parsed?.streams) ? parsed.streams : [];
        const v = streams.find((s) => s.width && s.height) || streams[0];
        const dur = Number(parsed?.format?.duration);
        resolve({
          durationSec: Number.isFinite(dur) && dur > 0.3 ? dur : 3,
          width: Number(v?.width) || 1024,
          height: Number(v?.height) || 1024,
        });
      } catch {
        resolve({ durationSec: 3, width: 1024, height: 1024 });
      }
    });
  });
}

function getImageDimensions(aspectRatio: string, quality: 'standard' | '2k') {
  const high = quality === '2k';
  switch (aspectRatio) {
    case '9:16':
      return high ? { width: 768, height: 1344 } : { width: 576, height: 1024 };
    case '16:9':
      return high ? { width: 1344, height: 768 } : { width: 1024, height: 576 };
    case '3:4':
      return high ? { width: 896, height: 1152 } : { width: 640, height: 832 };
    case '4:3':
      return high ? { width: 1152, height: 896 } : { width: 832, height: 640 };
    case '4:5':
      return high ? { width: 896, height: 1120 } : { width: 640, height: 800 };
    case '1:1':
    default:
      return high ? { width: 1024, height: 1024 } : { width: 768, height: 768 };
  }
}

async function convertImageBufferToPng(
  inputBuffer: Buffer,
  extHint = '.webp',
  targetSize?: { width: number; height: number },
  cropToAspect = false
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const inPath = createTempFile('os-img-in', extHint);
  const outPath = createTempFile('os-img-out', '.png');
  try {
    await fs.promises.writeFile(inPath, inputBuffer);
    const probe = await runFfprobeInfo(inPath);
    const isPng =
      inputBuffer.length > 8 &&
      inputBuffer[0] === 0x89 &&
      inputBuffer[1] === 0x50 &&
      inputBuffer[2] === 0x4e &&
      inputBuffer[3] === 0x47;

    if (isPng && (!targetSize || (probe.width === targetSize.width && probe.height === targetSize.height))) {
      return { buffer: inputBuffer, width: probe.width, height: probe.height };
    }

    const vfParts = ['format=rgba'];
    if (targetSize && (probe.width !== targetSize.width || probe.height !== targetSize.height)) {
      if (cropToAspect) {
        vfParts.unshift(
          `scale=${targetSize.width}:${targetSize.height}:force_original_aspect_ratio=increase:flags=lanczos`,
          `crop=${targetSize.width}:${targetSize.height}`
        );
      } else {
        vfParts.unshift(`scale=${targetSize.width}:${targetSize.height}:flags=lanczos`);
      }
    }

    await runFfmpegLocal(
      ['-y', '-i', inPath, '-frames:v', '1', '-vf', vfParts.join(','), outPath],
      35000
    );
    const outBuf = await fs.promises.readFile(outPath);
    const outProbe = await runFfprobeInfo(outPath);
    return { buffer: outBuf, width: outProbe.width, height: outProbe.height };
  } finally {
    await cleanupFiles([inPath, outPath]);
  }
}

function parseGradioCompleteEvent(sseText: string): any[] | null {
  const lines = sseText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === 'event: complete') {
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j].trim();
        if (next.startsWith('data:')) {
          const jsonStr = next.slice(5).trim();
          try {
            const parsed = JSON.parse(jsonStr);
            return Array.isArray(parsed) ? parsed : [parsed];
          } catch {
            return null;
          }
        }
      }
    } else if (line === 'event: error') {
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j].trim();
        if (next.startsWith('data:')) {
          const raw = next.slice(5).trim();
          if (raw && raw !== 'null') {
            try {
              const parsedErr = JSON.parse(raw);
              const errMsg = parsedErr?.error || parsedErr?.message || parsedErr?.title;
              if (errMsg) throw new Error(String(errMsg));
            } catch (parseEx) {
              if (parseEx instanceof Error && !parseEx.message.includes('JSON')) {
                throw parseEx;
              }
            }
            throw new Error(raw);
          }
          throw new Error('Open-source ZeroGPU worker quota or timeout error (429)');
        }
      }
    }
  }
  return null;
}

// ============================================================================
// LIVE PROVIDER AVAILABILITY CHECKER (/api/ai/status)
// ============================================================================
export async function checkHuggingFaceAvailability() {
  const hfToken = getHfToken();
  const cf = getCloudflareCredentials();
  const rembgUrl = getRembgServiceUrl();
  const sampleChecks = await Promise.all(
    [
      'https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/info',
      'https://qwen-qwen-image-edit.hf.space/gradio_api/info',
      'https://briaai-bria-rmbg-1-4.hf.space/info',
      'https://lightricks-ltx-video-distilled.hf.space/gradio_api/info',
    ].map(async (url) => {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
        return { url, online: r.ok };
      } catch {
        return { url, online: false };
      }
    })
  );

  let hfTokenValid: boolean | null = null;
  let hfUsername: string | null = null;
  if (hfToken) {
    try {
      const who = await fetch('https://huggingface.co/api/whoami-v2', {
        headers: { Authorization: `Bearer ${hfToken}` },
        signal: AbortSignal.timeout(5000),
      });
      hfTokenValid = who.ok;
      if (who.ok) {
        const whoJson: any = await who.json().catch(() => null);
        hfUsername = whoJson?.name || null;
      }
    } catch {
      hfTokenValid = false;
    }
  }

  let cloudflareTokenValid: boolean | null = null;
  if (cf.configured) {
    try {
      const cfVerify = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cf.accountId)}/ai/models/search?per_page=1`,
        {
          headers: { Authorization: `Bearer ${cf.apiToken}` },
          signal: AbortSignal.timeout(5000),
        }
      );
      cloudflareTokenValid = cfVerify.ok;
    } catch {
      cloudflareTokenValid = false;
    }
  }

  return {
    cloudflareConfigured: cf.configured,
    cloudflareTokenValid,
    cloudflareQuota: getCloudflareQuotaSummary(cf.configured),
    rembgServiceConfigured: Boolean(rembgUrl),
    hfTokenConfigured: Boolean(hfToken),
    hfTokenValid,
    hfAccount: hfUsername,
    pollinationsKeyConfigured: Boolean(getPollinationsKey()),
    freeSpacesOnline: sampleChecks.filter((c) => c.online).length,
    totalSpacesChecked: sampleChecks.length,
    models: AI_MODEL_CATALOG,
  };
}

// ============================================================================
// 1. AI PROMPT ENHANCER (/api/ai/prompt-enhance)
// ============================================================================
export async function enhanceAiPrompt(params: {
  prompt: string;
  mode?: 'image' | 'edit' | 'video';
  style?: string;
  motion?: string;
}): Promise<PromptEnhancementResult> {
  const original = params.prompt.trim().slice(0, 1000);
  if (!original) {
    throw new Error('Please enter a prompt first so the AI Prompt Enhancer can improve it.');
  }

  const mode = params.mode || 'image';
  const styleDesc =
    mode === 'video'
      ? VIDEO_STYLE_HINTS[params.style || 'cinematic'] || VIDEO_STYLE_HINTS.cinematic
      : IMAGE_STYLE_HINTS[params.style || 'photorealistic'] || IMAGE_STYLE_HINTS.photorealistic;

  const lower = original.toLowerCase();

  // Extract structured prompt dimensions intelligently from natural language
  const hasPerson = /\b(woman|man|person|girl|boy|portrait|model|astronaut|chef|athlete|walker|runner)\b/i.test(lower);
  const hasVehicle = /\b(car|supercar|motorcycle|train|drone|boat|ship)\b/i.test(lower);
  const hasAnimal = /\b(dog|puppy|cat|dragon|bird|fox|horse|lion)\b/i.test(lower);

  const mainSubject = hasPerson
    ? 'Expressive human figure with natural facial structure and lifelike posture'
    : hasVehicle
    ? 'Sleek hero vehicle with authentic surface reflections and crisp bodywork'
    : hasAnimal
    ? 'Detailed expressive creature with sharp fur/scale micro-textures'
    : original.split(/[,.]/)[0].trim();

  const subjectAppearance = hasPerson
    ? 'Clear skin texture, focused eyes, natural proportions, authentic hair strands'
    : 'Crisp surface fidelity, rich material detail, clean silhouette separation';

  const clothing = /\b(wear|wearing|jacket|coat|dress|suit|hoodie|armor|shirt|raincoat)\b/i.test(lower)
    ? 'Detailed fabric weave, realistic creases, natural drape matching the prompt'
    : hasPerson
    ? 'Curated modern wardrobe harmonizing with the scene palette'
    : 'Natural textures & cohesive material styling';

  const environment = /\b(city|forest|ocean|beach|mountain|room|studio|office|street|desert|space|library)\b/i.test(lower)
    ? 'Deep atmospheric background layered with foreground depth cues'
    : 'Balanced contextual environment with atmospheric depth and clean perspective';

  const objects = 'Supporting props and environmental details placed naturally along rule-of-thirds depth planes';
  const lighting = /\b(neon|night|dark|cyberpunk)\b/i.test(lower)
    ? 'Dramatic volumetric neon rim lighting with glossy specular highlights and deep shadows'
    : /\b(sunset|golden|sunrise|warm)\b/i.test(lower)
    ? 'Warm golden-hour directional sunlight with soft atmospheric haze and rim glow'
    : 'Balanced directional studio lighting with soft fill, crisp rim highlights, and realistic ambient occlusion';

  const cameraAngle =
    mode === 'video'
      ? 'Anamorphic 35mm cinema lens, smooth stabilized gimbal framing'
      : '85mm / 35mm prime lens, crisp foreground focus with natural optical bokeh';

  const composition = 'Rule-of-thirds hero framing, clean headroom, layered depth from foreground to horizon';
  const visualStyle = styleDesc;
  const videoMovement =
    mode === 'video'
      ? VIDEO_MOTION_HINTS[params.motion || 'zoom-in'] ||
        'Smooth natural subject motion, realistic breeze physics on hair/fabric, and steady camera movement'
      : 'Static high-resolution frame composition';

  // Optional fast LLM enhancement when HF_TOKEN is configured (never blocks if offline/busy)
  const hfToken = getHfToken();
  if (hfToken) {
    try {
      const client = new InferenceClient(hfToken);
      const llmRes = await client.chatCompletion(
        {
          model: 'Qwen/Qwen2.5-7B-Instruct',
          messages: [
            {
              role: 'system',
              content:
                'You are a concise visual prompt engineer. Return strict JSON with keys "enhancedPrompt" and "professionalPrompt". Keep all user intent and subject details intact while upgrading lighting, composition, camera lens, environment, and (for video) natural motion.',
            },
            {
              role: 'user',
              content: `Mode: ${mode}. Style: ${styleDesc}. Original prompt: "${original}". Respond only with JSON.`,
            },
          ],
          max_tokens: 320,
          temperature: 0.4,
        },
        { signal: AbortSignal.timeout(8000) }
      );
      const rawContent = llmRes?.choices?.[0]?.message?.content || '';
      const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed: any = JSON.parse(jsonMatch[0]);
        if (parsed?.enhancedPrompt && parsed?.professionalPrompt) {
          return {
            originalPrompt: original,
            enhancedPrompt: String(parsed.enhancedPrompt).trim(),
            professionalPrompt: String(parsed.professionalPrompt).trim(),
            breakdown: {
              mainSubject,
              subjectAppearance,
              clothing,
              environment,
              objects,
              lighting,
              cameraAngle,
              composition,
              visualStyle,
              videoMovement,
            },
          };
        }
      }
    } catch {
      // Fall back cleanly to deterministic structured prompt enhancement below
    }
  }

  const enhancedPrompt =
    mode === 'video'
      ? `${original}. ${videoMovement}, ${lighting}, ${cameraAngle}, ${visualStyle}.`
      : mode === 'edit'
      ? `${original}. Preserve original subject identity, facial features, and natural proportions while seamlessly blending ${lighting} and ${visualStyle}.`
      : `${original}, featuring ${lighting}, ${cameraAngle}, ${composition}, ${visualStyle}.`;

  const professionalPrompt =
    mode === 'video'
      ? `${original}. Scene direction: ${mainSubject}; ${environment}; ${lighting}; camera framing: ${cameraAngle}, ${composition}; continuous natural physics & motion: ${videoMovement}; finish: ${visualStyle}, crisp temporal consistency, ultra-clean detail.`
      : mode === 'edit'
      ? `${original}. Precision edit directive: maintain exact subject identity and structure, match scene perspective and ${lighting}, seamless edge integration, crisp texture continuity, ${visualStyle}.`
      : `${original}. Master visual composition: ${mainSubject}, ${subjectAppearance}, ${environment}, ${lighting}, shot on ${cameraAngle}, ${composition}, rendered in ${visualStyle}, ultra-sharp micro-detail and balanced color grading.`;

  return {
    originalPrompt: original,
    enhancedPrompt,
    professionalPrompt,
    breakdown: {
      mainSubject,
      subjectAppearance,
      clothing,
      environment,
      objects,
      lighting,
      cameraAngle,
      composition,
      visualStyle,
      videoMovement,
    },
  };
}

// ============================================================================
// 2. AI IMAGE GENERATION (FLUX.1-schnell, FLUX.1-dev, FLUX.1-Krea-dev, Qwen-Image)
// ============================================================================
async function callGradioImageSpace(
  spaceHost: string,
  payloadData: any[],
  timeoutMs = 55000
): Promise<Buffer | null> {
  const hfToken = getHfToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0',
  };
  if (hfToken) headers.Authorization = `Bearer ${hfToken}`;

  const callRes = await fetch(`${spaceHost}/gradio_api/call/infer`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ data: payloadData }),
    signal: AbortSignal.timeout(20000),
  });
  if (!callRes.ok) return null;

  const callJson: any = await callRes.json().catch(() => null);
  const eventId = callJson?.event_id;
  if (!eventId) return null;

  const streamHeaders: Record<string, string> = { 'User-Agent': 'Mozilla/5.0' };
  if (hfToken) streamHeaders.Authorization = `Bearer ${hfToken}`;

  const sseRes = await fetch(`${spaceHost}/gradio_api/call/infer/${encodeURIComponent(eventId)}`, {
    headers: streamHeaders,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!sseRes.ok) return null;

  const sseText = await sseRes.text();
  const completed = parseGradioCompleteEvent(sseText);
  const fileUrl: string | undefined = completed?.[0]?.url;
  if (!fileUrl) return null;

  const imgRes = await fetch(fileUrl, { headers: streamHeaders, signal: AbortSignal.timeout(25000) });
  if (!imgRes.ok) return null;

  const rawBuf = Buffer.from(await imgRes.arrayBuffer());
  return rawBuf.length > 512 ? rawBuf : null;
}

async function generateSingleImageFromSpace(
  modelId: string,
  prompt: string,
  aspectRatio: string,
  width: number,
  height: number,
  quality: 'standard' | '2k',
  seed: number
): Promise<{ buffer: Buffer; model: string; provider: string } | null> {
  if (modelId === 'black-forest-labs/FLUX.1-dev') {
    const raw = await callGradioImageSpace('https://black-forest-labs-flux-1-dev.hf.space', [
      prompt,
      seed,
      false,
      width,
      height,
      3.5,
      quality === '2k' ? 28 : 22,
    ]);
    if (raw) return { buffer: raw, model: 'black-forest-labs/FLUX.1-dev', provider: 'HF Space (Free)' };
  }

  if (modelId === 'black-forest-labs/FLUX.1-Krea-dev') {
    const raw = await callGradioImageSpace('https://black-forest-labs-flux-1-krea-dev.hf.space', [
      prompt,
      seed,
      false,
      width,
      height,
      4.5,
      quality === '2k' ? 28 : 22,
    ]);
    if (raw) return { buffer: raw, model: 'black-forest-labs/FLUX.1-Krea-dev', provider: 'HF Space (Free)' };
  }

  if (modelId === 'Qwen/Qwen-Image') {
    const qwenRatio = ['1:1', '16:9', '9:16', '4:3', '3:4'].includes(aspectRatio) ? aspectRatio : '1:1';
    const raw = await callGradioImageSpace('https://qwen-qwen-image.hf.space', [
      prompt,
      seed,
      false,
      qwenRatio,
      4,
      quality === '2k' ? 35 : 24,
      false,
    ]);
    if (raw) return { buffer: raw, model: 'Qwen/Qwen-Image', provider: 'HF Space (Free)' };
  }

  // Default / FLUX.1-schnell
  const raw = await callGradioImageSpace('https://black-forest-labs-flux-1-schnell.hf.space', [
    prompt,
    seed,
    false,
    width,
    height,
    quality === '2k' ? 6 : 4,
  ]);
  if (raw) return { buffer: raw, model: 'black-forest-labs/FLUX.1-schnell', provider: 'HF Space (Free)' };

  return null;
}

let pollinationsQueue: Promise<void> = Promise.resolve();
let nextPollinationsAllowedAt = 0;

function enqueuePollinationsRequest<T>(task: () => Promise<T>, maxQueueWaitSec = 25): Promise<T> {
  const run = pollinationsQueue.then(async () => {
    const waitMs = nextPollinationsAllowedAt - Date.now();
    if (waitMs > 0) {
      if (waitMs / 1000 > maxQueueWaitSec) {
        throw new Error(
          `Open-source FLUX mirror free cooldown active (retry after ${Math.ceil(waitMs / 1000)}s). Configure POLLINATIONS_API_KEY in AI Studio Secrets for dedicated throughput.`
        );
      }
      await new Promise((r) => setTimeout(r, waitMs));
    }
    try {
      return await task();
    } finally {
      const cooldownMs = getPollinationsKey() ? 600 : 8000;
      nextPollinationsAllowedAt = Math.max(nextPollinationsAllowedAt, Date.now() + cooldownMs);
    }
  });
  pollinationsQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function fetchPollinationsCandidate(
  url: string,
  headers: Record<string, string>
): Promise<{ buffer?: Buffer; retryAfterSec?: number; status: number }> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(55000) });
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (res.ok && ct.startsWith('image/')) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 1000) {
      return { buffer: buf, status: res.status };
    }
  }
  if (res.status === 402 || res.status === 429) {
    const errText = await res.text().catch(() => '');
    const retryHeader = Number(res.headers.get('retry-after') || '0');
    const waitMatch = errText.match(/Retry after\s+(\d+)s/i);
    const waitSec = waitMatch ? Number(waitMatch[1]) : retryHeader > 0 ? retryHeader : 15;
    nextPollinationsAllowedAt = Math.max(nextPollinationsAllowedAt, Date.now() + (waitSec + 1) * 1000);
    return { retryAfterSec: waitSec, status: res.status };
  }
  return { status: res.status };
}

async function tryPollinationsImage(
  prompt: string,
  width: number,
  height: number,
  seed: number,
  maxWaitSec = 25
): Promise<{ buffer: Buffer; model: string; provider: string } | null> {
  return enqueuePollinationsRequest(async () => {
    const apiKey = getPollinationsKey();
    const encodedPrompt = encodeURIComponent(prompt);
    const endpoints: Array<{ url: string; headers: Record<string, string>; label: string; model: string }> = [];

    if (apiKey) {
      endpoints.push({
        url: `https://gen.pollinations.ai/image/${encodedPrompt}?model=flux&width=${width}&height=${height}&seed=${seed}&nologo=true`,
        headers: { 'User-Agent': 'Mozilla/5.0', Authorization: `Bearer ${apiKey}` },
        label: 'Pollinations API (FLUX)',
        model: 'black-forest-labs/FLUX.1-schnell',
      });
      endpoints.push({
        url: `https://gen.pollinations.ai/image/${encodedPrompt}?model=sana&width=${width}&height=${height}&seed=${seed}&nologo=true`,
        headers: { 'User-Agent': 'Mozilla/5.0', Authorization: `Bearer ${apiKey}` },
        label: 'Pollinations API (Sana)',
        model: 'Efficient-Large-Model/Sana',
      });
    }

    endpoints.push({
      url: `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${width}&height=${height}&model=flux&seed=${seed}&nologo=true`,
      headers: { 'User-Agent': 'Mozilla/5.0' },
      label: 'Open-Source FLUX Mirror',
      model: 'black-forest-labs/FLUX.1-schnell',
    });
    endpoints.push({
      url: `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${width}&height=${height}&model=sana&seed=${seed}&nologo=true`,
      headers: { 'User-Agent': 'Mozilla/5.0' },
      label: 'Open-Source Sana Mirror',
      model: 'Efficient-Large-Model/Sana',
    });

    let lastRateStatus = 0;
    let lastWaitSec = 15;

    for (const candidate of endpoints) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await fetchPollinationsCandidate(candidate.url, candidate.headers);
        if (res.buffer) {
          return {
            buffer: res.buffer,
            model: candidate.model,
            provider: candidate.label,
          };
        }
        if (res.status === 402 || res.status === 429) {
          lastRateStatus = res.status;
          const waitSec = res.retryAfterSec ?? 15;
          lastWaitSec = waitSec;
          if (attempt < 2 && waitSec > 0 && waitSec <= maxWaitSec) {
            await new Promise((r) => setTimeout(r, (waitSec + 1) * 1000));
            continue;
          }
          break;
        }
        break;
      }
    }

    if (lastRateStatus === 402 || lastRateStatus === 429) {
      throw new Error(
        `Open-source FLUX mirror rate limit reached (retry after ${lastWaitSec}s). Configure POLLINATIONS_API_KEY in AI Studio Secrets for dedicated throughput.`
      );
    }
    return null;
  }, maxWaitSec);
}

async function runCloudflareWorkersAiImageCall(params: {
  accountId: string;
  apiToken: string;
  modelId: string;
  prompt: string;
  width: number;
  height: number;
  steps: number;
  seed: number;
}): Promise<Buffer> {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
    params.accountId
  )}/ai/run/${params.modelId}`;

  let response: Response;
  if (params.modelId === '@cf/black-forest-labs/flux-2-klein-4b') {
    const form = new FormData();
    form.append('prompt', params.prompt);
    form.append('width', String(params.width));
    form.append('height', String(params.height));
    form.append('seed', String(params.seed));
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${params.apiToken}` },
      body: form,
      signal: AbortSignal.timeout(60000),
    });
  } else {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: params.prompt,
        steps: Math.min(8, Math.max(1, params.steps)),
      }),
      signal: AbortSignal.timeout(60000),
    });
  }

  const ct = (response.headers.get('content-type') || '').toLowerCase();
  if (response.ok && ct.startsWith('image/')) {
    const rawBuf = Buffer.from(await response.arrayBuffer());
    if (rawBuf.length > 512) return rawBuf;
  }

  const jsonBody: any = await response.json().catch(() => null);
  if (!response.ok || jsonBody?.success === false) {
    const cfErr = jsonBody?.errors?.[0];
    const cfMsg = String(cfErr?.message || `HTTP ${response.status}`);
    const cfCode = Number(cfErr?.code || 0);
    const lower = cfMsg.toLowerCase();
    const reset = getNextUtcMidnightReset();

    if (response.status === 401 || response.status === 403 || cfCode === 10000) {
      throw new Error(
        'Cloudflare Workers AI authentication failed. Check CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in AI Studio Secrets.'
      );
    }
    if (
      response.status === 429 ||
      cfCode === 4006 ||
      lower.includes('neuron') ||
      lower.includes('quota') ||
      lower.includes('limit') ||
      lower.includes('free allocation')
    ) {
      markCloudflareQuotaExhaustedToday();
      throw new Error(
        `Shared website daily AI allowance (10,000 Neurons/day) is exhausted. Resets at ${reset.label}.`
      );
    }
    throw new Error(`Cloudflare Workers AI error: ${cfMsg}`);
  }

  const b64Image: string | undefined = jsonBody?.result?.image;
  if (!b64Image || typeof b64Image !== 'string') {
    throw new Error('Cloudflare Workers AI returned no image data.');
  }
  const cleanB64 = b64Image.includes(',') ? b64Image.split(',')[1] : b64Image;
  const imgBuf = Buffer.from(cleanB64, 'base64');
  if (imgBuf.length < 512) {
    throw new Error('Cloudflare Workers AI returned an invalid empty image payload.');
  }
  return imgBuf;
}

export async function generateOpenSourceImage(
  params: OpenSourceImageParams
): Promise<OpenSourceImageResult> {
  const {
    prompt,
    model = '@cf/black-forest-labs/flux-1-schnell',
    style = 'photorealistic',
    aspectRatio = '1:1',
    quality = 'standard',
    negativePrompt,
    variations = 1,
    allowPaidProviders = false,
    clientIp = 'unknown',
    userId = 'anonymous',
  } = params;

  const allowedRatios = new Set(['1:1', '3:4', '4:3', '9:16', '16:9', '4:5']);
  const safeRatio = allowedRatios.has(aspectRatio) ? aspectRatio : '1:1';
  const { width, height } = getImageDimensions(safeRatio, quality);
  const styleDesc = IMAGE_STYLE_HINTS[String(style)] || IMAGE_STYLE_HINTS.photorealistic;
  const cleanNeg = typeof negativePrompt === 'string' && negativePrompt.trim() ? negativePrompt.trim().slice(0, 180) : '';
  const negDirective = cleanNeg ? ` Exclude: ${cleanNeg}.` : '';
  const fullPrompt = `${prompt.trim().slice(0, 900)}, ${styleDesc}.${negDirective}`;
  const count = Math.min(2, Math.max(1, Math.round(Number(variations) || 1)));

  const modelMeta = AI_MODEL_CATALOG.find((m) => m.id === model) || AI_MODEL_CATALOG[0];
  const cf = getCloudflareCredentials();
  const hfToken = getHfToken();
  const generatedVariations: GeneratedVariation[] = [];
  let actualModel = modelMeta.id;
  let actualProvider = modelMeta.providerType === 'cloudflare-workers-ai' ? 'Cloudflare Workers AI' : 'HF Space (Free)';
  const errors: string[] = [];

  // Primary Free Provider: Cloudflare Workers AI when a Cloudflare FLUX model is requested
  const isCloudflareModel = modelMeta.providerType === 'cloudflare-workers-ai';
  if (isCloudflareModel) {
    if (!cf.configured) {
      throw new Error(
        'Cloudflare Workers AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in AI Studio Secrets. Select a Hugging Face Free Space model below or configure Cloudflare Secrets.'
      );
    }

    const cfSteps = modelMeta.id === '@cf/black-forest-labs/flux-1-schnell' ? (quality === '2k' ? 6 : 4) : 4;
    const estimatedNeurons = estimateCloudflareImageNeurons(modelMeta.id, cfSteps, width, height, count);
    const reservation = checkCloudflareFairUseAndReserve({
      ip: clientIp,
      userId,
      fingerprint: `${modelMeta.id}|${safeRatio}|${quality}|${count}|${prompt.trim().toLowerCase()}`,
      estimatedNeurons,
      variations: count,
    });

    if (reservation.ok === false) {
      throw new Error(reservation.message);
    }

    let successCount = 0;
    for (let idx = 0; idx < count; idx++) {
      const seed = Math.floor(Math.random() * 2_000_000_000);
      const rawBuf = await runCloudflareWorkersAiImageCall({
        accountId: cf.accountId,
        apiToken: cf.apiToken,
        modelId: modelMeta.id,
        prompt: fullPrompt,
        width,
        height,
        steps: cfSteps,
        seed,
      });

      const cropForSchnell = modelMeta.id === '@cf/black-forest-labs/flux-1-schnell' && safeRatio !== '1:1';
      const targetDim = cropForSchnell ? { width, height } : undefined;
      const converted = await convertImageBufferToPng(rawBuf, '.jpg', targetDim, cropForSchnell);
      successCount += 1;
      generatedVariations.push({
        dataUrl: `data:image/png;base64,${converted.buffer.toString('base64')}`,
        mimeType: 'image/png',
        width: converted.width,
        height: converted.height,
        seed,
      });
    }

    const actualNeurons = estimateCloudflareImageNeurons(modelMeta.id, cfSteps, width, height, successCount);
    reservation.commit(actualNeurons);

    return {
      dataUrl: generatedVariations[0].dataUrl,
      variations: generatedVariations,
      mimeType: 'image/png',
      aspectRatio: safeRatio,
      model: modelMeta.id,
      requestedModel: modelMeta.id,
      provider: 'Cloudflare Workers AI',
      license: modelMeta.license,
      commercialUse: modelMeta.commercialUse,
    };
  }

  for (let idx = 0; idx < count; idx++) {
    const seed = Math.floor(Math.random() * 2_000_000_000);
    let picked: { buffer: Buffer; model: string; provider: string } | null = null;

    // Step 1: If user explicitly authorized HF Inference Providers and HF_TOKEN is configured, use @huggingface/inference SDK
    if (allowPaidProviders && hfToken) {
      try {
        const client = new InferenceClient(hfToken);
        const blob = await client.textToImage(
          {
            provider: 'auto',
            model: modelMeta.id,
            inputs: fullPrompt,
            parameters: {
              width,
              height,
              ...(cleanNeg ? { negative_prompt: cleanNeg } : {}),
              num_inference_steps: modelMeta.id.includes('schnell') ? 4 : 24,
            },
          },
          { signal: AbortSignal.timeout(55000) }
        );
        const rawBuf = Buffer.from(await blob.arrayBuffer());
        if (rawBuf.length > 1000) {
          picked = { buffer: rawBuf, model: modelMeta.id, provider: 'HuggingFace Inference Provider' };
        }
      } catch (err) {
        const classified = classifyProviderError(err, modelMeta.id);
        // Never silently mask insufficient credit errors when user explicitly selected paid inference
        if (classified.status === 402 || classified.status === 401) {
          throw new Error(classified.message);
        }
        errors.push(classified.message);
      }
    }

    // Step 2: Free Open-Source Hugging Face Space for the chosen model
    if (!picked) {
      try {
        picked = await generateSingleImageFromSpace(
          modelMeta.id,
          fullPrompt,
          safeRatio,
          width,
          height,
          quality,
          seed
        );
      } catch (err) {
        errors.push(classifyProviderError(err, modelMeta.id).message);
      }
    }

    // Step 3: If chosen Space hit ZeroGPU quota, try free FLUX.1-schnell Space (unless already tried)
    if (!picked && modelMeta.id !== 'black-forest-labs/FLUX.1-schnell') {
      try {
        picked = await generateSingleImageFromSpace(
          'black-forest-labs/FLUX.1-schnell',
          fullPrompt,
          safeRatio,
          width,
          height,
          quality,
          seed
        );
      } catch (err) {
        errors.push(classifyProviderError(err, 'black-forest-labs/FLUX.1-schnell').message);
      }
    }

    // Step 4: Keyless Open-Source FLUX fallback
    if (!picked) {
      try {
        picked = await tryPollinationsImage(
          fullPrompt,
          width,
          height,
          seed,
          params.maxRateLimitWaitSec ?? 25
        );
      } catch (err) {
        errors.push(classifyProviderError(err, modelMeta.id).message);
      }
    }

    if (picked) {
      const converted = await convertImageBufferToPng(picked.buffer, '.webp');
      actualModel = picked.model;
      actualProvider = picked.provider;
      generatedVariations.push({
        dataUrl: `data:image/png;base64,${converted.buffer.toString('base64')}`,
        mimeType: 'image/png',
        width: converted.width,
        height: converted.height,
        seed,
      });
    }
  }

  if (generatedVariations.length === 0) {
    throw new Error(
      errors[0] ||
        `Unable to generate image with ${modelMeta.id} right now. Free Space workers may be busy; please retry shortly or authorize HF Inference Providers with HF_TOKEN.`
    );
  }

  const finalMeta = AI_MODEL_CATALOG.find((m) => m.id === actualModel) || modelMeta;
  return {
    dataUrl: generatedVariations[0].dataUrl,
    variations: generatedVariations,
    mimeType: 'image/png',
    aspectRatio: safeRatio,
    model: actualModel,
    requestedModel: modelMeta.id,
    provider: actualProvider,
    license: finalMeta.license,
    commercialUse: finalMeta.commercialUse,
  };
}

// ============================================================================
// 3. AI IMAGE EDITING (TRUE IMAGE-TO-IMAGE MODELS ONLY)
// ============================================================================
async function uploadToGradioSpace(spaceHost: string, pngInput: Buffer): Promise<string | null> {
  const hfToken = getHfToken();
  const headers: Record<string, string> = { 'User-Agent': 'Mozilla/5.0' };
  if (hfToken) headers.Authorization = `Bearer ${hfToken}`;

  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(pngInput)], { type: 'image/png' }), 'input.png');

  const uploadRes = await fetch(`${spaceHost}/gradio_api/upload`, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(25000),
  });
  if (!uploadRes.ok) return null;
  const uploaded: any = await uploadRes.json().catch(() => null);
  return Array.isArray(uploaded) ? uploaded[0] : null;
}

export async function editImageWithHuggingFace(params: ImageEditParams): Promise<ImageEditResult> {
  const {
    imageBase64,
    instruction,
    model = 'Qwen/Qwen-Image-Edit',
    allowPaidProviders = false,
  } = params;

  const cleanInstruction = instruction.trim().slice(0, 900);
  if (!cleanInstruction) {
    throw new Error('Please describe the edit you want to apply to the uploaded image.');
  }

  const cleanB64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
  const rawBuf = Buffer.from(cleanB64, 'base64');
  if (rawBuf.length < 100) throw new Error('Uploaded image file is invalid or empty.');
  if (rawBuf.length > 25 * 1024 * 1024) throw new Error('Uploaded image must be under 25MB.');

  const { buffer: pngInput } = await convertImageBufferToPng(rawBuf, '.png');
  const hfToken = getHfToken();
  const targetModel =
    model === 'black-forest-labs/FLUX.1-Kontext-dev'
      ? 'black-forest-labs/FLUX.1-Kontext-dev'
      : 'Qwen/Qwen-Image-Edit';
  const modelMeta = AI_MODEL_CATALOG.find((m) => m.id === targetModel) || AI_MODEL_CATALOG[4];
  const errors: string[] = [];

  // 1. Optional HF Inference Providers via @huggingface/inference SDK (only if explicitly authorized)
  if (allowPaidProviders && hfToken) {
    try {
      const client = new InferenceClient(hfToken);
      const editBlob = await client.imageToImage(
        {
          provider: 'auto',
          model: targetModel,
          inputs: new Blob([new Uint8Array(pngInput)], { type: 'image/png' }),
          parameters: { prompt: cleanInstruction },
        },
        { signal: AbortSignal.timeout(60000) }
      );
      const outBuf = Buffer.from(await editBlob.arrayBuffer());
      if (outBuf.length > 512) {
        const pngOut = await convertImageBufferToPng(outBuf, '.png');
        return {
          dataUrl: `data:image/png;base64,${pngOut.buffer.toString('base64')}`,
          mimeType: 'image/png',
          model: targetModel,
          provider: 'HuggingFace Inference Provider',
          license: modelMeta.license,
          commercialUse: modelMeta.commercialUse,
        };
      }
    } catch (err) {
      const classified = classifyProviderError(err, targetModel);
      if (classified.status === 402 || classified.status === 401) {
        throw new Error(classified.message);
      }
      errors.push(classified.message);
    }
  }

  // 2. Try selected Free Open-Source Image Editing Space (and fallback only to another true image-editing model!)
  const spaceOrder =
    targetModel === 'black-forest-labs/FLUX.1-Kontext-dev'
      ? ['black-forest-labs/FLUX.1-Kontext-dev', 'Qwen/Qwen-Image-Edit']
      : ['Qwen/Qwen-Image-Edit', 'black-forest-labs/FLUX.1-Kontext-dev'];

  for (const editModelId of spaceOrder) {
    const spaceHost =
      editModelId === 'Qwen/Qwen-Image-Edit'
        ? 'https://qwen-qwen-image-edit.hf.space'
        : 'https://black-forest-labs-flux-1-kontext-dev.hf.space';
    try {
      const remotePath = await uploadToGradioSpace(spaceHost, pngInput);
      if (!remotePath) continue;

      const fileData = {
        path: remotePath,
        url: `${spaceHost}/gradio_api/file=${remotePath}`,
        orig_name: 'input.png',
        meta: { _type: 'gradio.FileData' },
      };
      const payload =
        editModelId === 'Qwen/Qwen-Image-Edit'
          ? [fileData, cleanInstruction, 0, true, 4, 16, false]
          : [fileData, cleanInstruction, 0, true, 2.5, 18];

      const rawOut = await callGradioImageSpace(spaceHost, payload, 110000);
      if (rawOut) {
        const pngOut = await convertImageBufferToPng(rawOut, '.webp');
        const usedMeta = AI_MODEL_CATALOG.find((m) => m.id === editModelId) || modelMeta;
        return {
          dataUrl: `data:image/png;base64,${pngOut.buffer.toString('base64')}`,
          mimeType: 'image/png',
          model: editModelId,
          provider: 'HF Space (Free)',
          license: usedMeta.license,
          commercialUse: usedMeta.commercialUse,
        };
      }
    } catch (err) {
      errors.push(classifyProviderError(err, editModelId).message);
    }
  }

  // Strictly NEVER pretend a text-to-image model supports image editing
  throw new Error(
    errors[0] ||
      'Image-editing providers (Qwen-Image-Edit & FLUX.1-Kontext-dev) are temporarily busy or quota-limited. Please retry shortly or authorize HF Inference Providers with HF_TOKEN.'
  );
}

// ============================================================================
// 4. AI BACKGROUND REMOVER & REPLACEMENT (rembg & briaai/RMBG-1.4)
// ============================================================================
async function callGradioBgSpace(
  spaceHost: string,
  endpoint: string,
  pngInput: Buffer,
  extractUrl: (completed: any[]) => string | undefined,
  buildArgs?: (fileData: any) => any[]
): Promise<Buffer | null> {
  const hfToken = getHfToken();
  const baseHeaders: Record<string, string> = { 'User-Agent': 'Mozilla/5.0' };
  if (hfToken) baseHeaders.Authorization = `Bearer ${hfToken}`;

  const remotePath = await uploadToGradioSpace(spaceHost, pngInput);
  if (!remotePath) return null;

  const fileData = { path: remotePath, meta: { _type: 'gradio.FileData' } };
  const callRes = await fetch(`${spaceHost}/gradio_api/call/${endpoint}`, {
    method: 'POST',
    headers: { ...baseHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      data: buildArgs ? buildArgs(fileData) : [fileData],
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!callRes.ok) return null;
  const callJson: any = await callRes.json().catch(() => null);
  const eventId = callJson?.event_id;
  if (!eventId) return null;

  const sseRes = await fetch(
    `${spaceHost}/gradio_api/call/${endpoint}/${encodeURIComponent(eventId)}`,
    { headers: baseHeaders, signal: AbortSignal.timeout(45000) }
  );
  if (!sseRes.ok) return null;

  const sseText = await sseRes.text();
  const completed = parseGradioCompleteEvent(sseText);
  if (!completed) return null;

  const fileUrl = extractUrl(completed);
  if (!fileUrl) return null;

  const imgRes = await fetch(fileUrl, { headers: baseHeaders, signal: AbortSignal.timeout(25000) });
  if (!imgRes.ok) return null;
  const rawOut = Buffer.from(await imgRes.arrayBuffer());
  return rawOut.length > 256 ? rawOut : null;
}

async function callDedicatedRembgService(pngInput: Buffer): Promise<Buffer | null> {
  const rawUrl = getRembgServiceUrl();
  if (!rawUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  } catch {
    return null;
  }

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(pngInput)], { type: 'image/png' }), 'input.png');
  const res = await fetch(parsed.toString(), {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) return null;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.startsWith('image/')) {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 256 ? buf : null;
  }
  const j: any = await res.json().catch(() => null);
  const b64 = j?.image || j?.dataUrl;
  if (typeof b64 === 'string' && b64.length > 64) {
    const clean = b64.includes(',') ? b64.split(',')[1] : b64;
    const buf = Buffer.from(clean, 'base64');
    return buf.length > 256 ? buf : null;
  }
  return null;
}

export async function removeOpenSourceImageBackground(
  imageBase64: string,
  preferredModel = 'rembg/isnet-general-use',
  allowPaidProviders = false
): Promise<OpenSourceBgRemoveResult> {
  const cleanB64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
  const rawBuf = Buffer.from(cleanB64, 'base64');
  if (rawBuf.length < 100) throw new Error('Uploaded image file is invalid or empty.');
  if (rawBuf.length > 25 * 1024 * 1024) throw new Error('Uploaded image must be under 25MB.');

  const { buffer: pngInput, width: origW, height: origH } = await convertImageBufferToPng(rawBuf, '.png');
  const hfToken = getHfToken();
  const errors: string[] = [];

  // 1. Optional separate rembg HTTP microservice (REMBG_SERVICE_URL)
  if (preferredModel.startsWith('rembg/') || getRembgServiceUrl()) {
    try {
      const rembgServiceOut = await callDedicatedRembgService(pngInput);
      if (rembgServiceOut) {
        const pngOut = await convertImageBufferToPng(rembgServiceOut, '.png', { width: origW, height: origH });
        return {
          dataUrl: `data:image/png;base64,${pngOut.buffer.toString('base64')}`,
          mimeType: 'image/png',
          width: origW,
          height: origH,
          model: 'rembg/isnet-general-use',
          provider: 'Dedicated rembg Service',
          license: 'MIT Open Source',
          commercialUse: true,
        };
      }
    } catch (err) {
      errors.push(classifyProviderError(err, 'rembg/service').message);
    }
  }

  // 2. Open-Source rembg Space workers when rembg is requested (or as separate open-source engine)
  if (preferredModel.startsWith('rembg/')) {
    try {
      const rembgOut = await callGradioBgSpace(
        'https://kenjiedec-rembg.hf.space',
        'inference',
        pngInput,
        (c) => c?.[0]?.url || c?.[0]?.[0]?.url,
        (fd) => [fd, 'isnet-general-use', 0, 0]
      );
      if (rembgOut) {
        const pngOut = await convertImageBufferToPng(rembgOut, '.png', { width: origW, height: origH });
        return {
          dataUrl: `data:image/png;base64,${pngOut.buffer.toString('base64')}`,
          mimeType: 'image/png',
          width: origW,
          height: origH,
          model: 'rembg/isnet-general-use',
          provider: 'rembg Worker (Free Open-Source)',
          license: 'MIT Open Source',
          commercialUse: true,
        };
      }
    } catch (err) {
      errors.push(classifyProviderError(err, 'rembg/isnet-general-use').message);
    }

    try {
      const rembgBackup = await callGradioBgSpace(
        'https://leonelhs-rembg.hf.space',
        'predict',
        pngInput,
        (c) => c?.[0]?.url || c?.[0]?.[1]?.url,
        (fd) => [fd, 'u2net']
      );
      if (rembgBackup) {
        const pngOut = await convertImageBufferToPng(rembgBackup, '.png', { width: origW, height: origH });
        return {
          dataUrl: `data:image/png;base64,${pngOut.buffer.toString('base64')}`,
          mimeType: 'image/png',
          width: origW,
          height: origH,
          model: 'rembg/u2net',
          provider: 'rembg Worker (Backup)',
          license: 'MIT Open Source',
          commercialUse: true,
        };
      }
    } catch (err) {
      errors.push(classifyProviderError(err, 'rembg/u2net').message);
    }
  }

  // 3. Official BRIA RMBG-1.4 Dedicated Space (always fast & reliable)
  try {
    const rawOut = await callGradioBgSpace(
      'https://briaai-bria-rmbg-1-4.hf.space',
      'run',
      pngInput,
      (c) => c?.[1]?.url || c?.[0]?.[1]?.url
    );
    if (rawOut) {
      const pngOut = await convertImageBufferToPng(rawOut, '.png', { width: origW, height: origH });
      return {
        dataUrl: `data:image/png;base64,${pngOut.buffer.toString('base64')}`,
        mimeType: 'image/png',
        width: origW,
        height: origH,
        model: 'briaai/RMBG-1.4',
        provider: 'HF Space (Free Reliable)',
        license: 'BRIA Non-Commercial',
        commercialUse: false,
      };
    }
  } catch (err) {
    errors.push(classifyProviderError(err, 'briaai/RMBG-1.4').message);
  }

  // 6. Secondary rembg / RMBG fallbacks
  try {
    const rawOut = await callGradioBgSpace(
      'https://not-lain-background-removal.hf.space',
      'png',
      pngInput,
      (c) => c?.[0]?.url
    );
    if (rawOut) {
      const pngOut = await convertImageBufferToPng(rawOut, '.png', { width: origW, height: origH });
      return {
        dataUrl: `data:image/png;base64,${pngOut.buffer.toString('base64')}`,
        mimeType: 'image/png',
        width: origW,
        height: origH,
        model: 'briaai/RMBG-1.4',
        provider: 'HF Space (Backup)',
        license: 'BRIA Non-Commercial',
        commercialUse: false,
      };
    }
  } catch (err) {
    errors.push(classifyProviderError(err, 'briaai/RMBG-1.4').message);
  }

  throw new Error(
    errors[0] ||
      'Background removal providers are currently unavailable. No fake cutout was generated; please try again shortly.'
  );
}

// Server-side background compositing for /api/ai/background-replace
export async function replaceImageBackgroundServer(params: {
  cutoutBase64: string;
  backgroundType: 'transparent' | 'color' | 'image';
  backgroundColor?: string;
  backgroundImageBase64?: string;
  scale?: number;
  offsetX?: number;
  offsetY?: number;
}): Promise<{ dataUrl: string; mimeType: string }> {
  const cleanCutout = params.cutoutBase64.includes(',')
    ? params.cutoutBase64.split(',')[1]
    : params.cutoutBase64;
  const fgBuf = Buffer.from(cleanCutout, 'base64');
  if (fgBuf.length < 100) throw new Error('Invalid foreground cutout image.');

  const { buffer: fgPng, width, height } = await convertImageBufferToPng(fgBuf, '.png');
  if (params.backgroundType === 'transparent') {
    return { dataUrl: `data:image/png;base64,${fgPng.toString('base64')}`, mimeType: 'image/png' };
  }

  const fgPath = createTempFile('bg-rep-fg', '.png');
  const bgPath = createTempFile('bg-rep-bg', '.png');
  const outPath = createTempFile('bg-rep-out', '.png');
  const rawScale = Number(params.scale);
  const scaleFactor = Number.isFinite(rawScale) ? Math.min(2.0, Math.max(0.25, rawScale)) : 1;
  const rawDx = Number(params.offsetX);
  const rawDy = Number(params.offsetY);
  const dx = Number.isFinite(rawDx) ? Math.min(width * 2, Math.max(-width * 2, Math.round(rawDx))) : 0;
  const dy = Number.isFinite(rawDy) ? Math.min(height * 2, Math.max(-height * 2, Math.round(rawDy))) : 0;
  const fgScaledW = Math.max(32, Math.round(width * scaleFactor));
  const fgScaledH = Math.max(32, Math.round(height * scaleFactor));

  try {
    await fs.promises.writeFile(fgPath, fgPng);

    if (params.backgroundType === 'image' && params.backgroundImageBase64) {
      const cleanBg = params.backgroundImageBase64.includes(',')
        ? params.backgroundImageBase64.split(',')[1]
        : params.backgroundImageBase64;
      const bgBuf = Buffer.from(cleanBg, 'base64');
      await fs.promises.writeFile(bgPath, bgBuf);
      await runFfmpegLocal(
        [
          '-y',
          '-threads', '0',
          '-i', bgPath,
          '-i', fgPath,
          '-filter_complex',
          `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase:flags=bilinear,crop=${width}:${height}[bg];[1:v]scale=${fgScaledW}:${fgScaledH}:flags=bilinear[fg];[bg][fg]overlay=(W-w)/2+(${dx}):(H-h)/2+(${dy}):format=auto,format=rgba`,
          '-frames:v', '1',
          outPath,
        ],
        35000
      );
    } else {
      const safeHex = /^#[0-9A-Fa-f]{6}$/.test(String(params.backgroundColor || ''))
        ? String(params.backgroundColor).slice(1)
        : 'FFFFFF';
      await runFfmpegLocal(
        [
          '-y',
          '-threads', '0',
          '-f', 'lavfi',
          '-i', `color=c=0x${safeHex}:s=${width}x${height}:d=1`,
          '-i', fgPath,
          '-filter_complex',
          `[1:v]scale=${fgScaledW}:${fgScaledH}:flags=bilinear[fg];[0:v][fg]overlay=(W-w)/2+(${dx}):(H-h)/2+(${dy}):format=auto,format=rgba`,
          '-frames:v', '1',
          outPath,
        ],
        35000
      );
    }

    const outBuf = await fs.promises.readFile(outPath);
    return {
      dataUrl: `data:image/png;base64,${outBuf.toString('base64')}`,
      mimeType: 'image/png',
    };
  } finally {
    await cleanupFiles([fgPath, bgPath, outPath]);
  }
}

// ============================================================================
// 5. AI VIDEO GENERATION (Wan2.2-TI2V-5B + LTX-Video-Distilled + Wan2.1)
// ============================================================================
function getTargetVideoDimensions(aspectRatio: string, resolution: '480p' | '720p' = '720p') {
  const is480 = resolution === '480p';
  switch (aspectRatio) {
    case '16:9':
      return is480
        ? { targetW: 854, targetH: 480, ltxW: 704, ltxH: 416 }
        : { targetW: 1280, targetH: 720, ltxW: 704, ltxH: 416 };
    case '1:1':
      return is480
        ? { targetW: 512, targetH: 512, ltxW: 512, ltxH: 512 }
        : { targetW: 720, targetH: 720, ltxW: 512, ltxH: 512 };
    case '4:5':
      return is480
        ? { targetW: 512, targetH: 640, ltxW: 448, ltxH: 576 }
        : { targetW: 720, targetH: 900, ltxW: 448, ltxH: 576 };
    case '9:16':
    default:
      return is480
        ? { targetW: 480, targetH: 854, ltxW: 416, ltxH: 704 }
        : { targetW: 720, targetH: 1280, ltxW: 416, ltxH: 704 };
  }
}

function getStyleFilterChain(style: string): string {
  switch (style) {
    case 'cyberpunk':
      return 'eq=contrast=1.12:saturation=1.28:brightness=-0.02,colorbalance=bs=0.08:rh=0.06';
    case 'anime':
      return 'eq=contrast=1.06:saturation=1.22:brightness=0.02';
    case 'vintage':
      return 'eq=contrast=0.96:saturation=0.88:brightness=0.01,colorbalance=rs=0.06:bs=-0.06';
    case 'neon-abstract':
      return 'eq=contrast=1.18:saturation=1.35';
    case 'cinematic':
    default:
      return 'eq=contrast=1.06:saturation=1.08';
  }
}

const VALID_CHARACTER_VOICES = new Set<CharacterVoiceId>(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);

function sanitizeDialogueForCaptions(text: string): string {
  return text
    .replace(/<(?:laugh|gasp|breath|sigh|cough|chuckle)>/gi, ' ')
    .replace(/\|[^|]{1,16}\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatAssTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(line: string): string {
  return line
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, '\\N');
}

function buildCaptionChunks(cleanDialogue: string): string[] {
  const words = cleanDialogue.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current: string[] = [];
  let currentLen = 0;

  for (const word of words) {
    if (current.length >= 6 || (currentLen + word.length + 1 > 34 && current.length > 0)) {
      chunks.push(current.join(' '));
      current = [word];
      currentLen = word.length;
    } else {
      current.push(word);
      currentLen += word.length + 1;
    }
  }
  if (current.length > 0) chunks.push(current.join(' '));
  return chunks;
}

async function createAssSubtitleFile(
  dialogueText: string,
  audioDurSec: number,
  targetW: number,
  targetH: number
): Promise<string | null> {
  const clean = sanitizeDialogueForCaptions(dialogueText);
  if (!clean) return null;
  const chunks = buildCaptionChunks(clean);
  if (chunks.length === 0) return null;

  const fontSize = Math.max(24, Math.min(46, Math.round(targetH * 0.04)));
  const marginV = Math.max(36, Math.round(targetH * 0.085));
  const totalChars = chunks.reduce((acc, c) => acc + Math.max(4, c.length), 0);
  const spanStart = 0.08;
  const spanEnd = Math.max(1.2, audioDurSec - 0.05);
  const totalSpan = Math.max(0.9, spanEnd - spanStart);

  let cursor = spanStart;
  const events: string[] = [];
  chunks.forEach((chunk, idx) => {
    const weight = Math.max(4, chunk.length) / totalChars;
    const end = idx === chunks.length - 1 ? spanEnd : Math.min(spanEnd, cursor + totalSpan * weight);
    events.push(
      `Dialogue: 0,${formatAssTimestamp(cursor)},${formatAssTimestamp(Math.max(cursor + 0.35, end))},SpeakCap,,0,0,0,,${escapeAssText(chunk)}`
    );
    cursor = end;
  });

  const assContent = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${targetW}`,
    `PlayResY: ${targetH}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: SpeakCap,Noto Sans Display,${fontSize},&H00FFFFFF,&H0000FFFF,&H000B0F1A,&H80080B16,-1,0,0,0,100,100,0,0,1,3,1,2,28,28,${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');

  const assPath = createTempFile('vidoclip_sub', '.ass');
  await fs.promises.writeFile(assPath, assContent, 'utf8');
  return assPath;
}

function escapeFfmpegFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export async function synthesizeCharacterSpeech(params: {
  dialogueText: string;
  voice?: string;
  voiceStyle?: string;
  voiceLanguage?: string;
}): Promise<{
  buffer: Buffer;
  mimeType: string;
  ext: string;
  durationSec: number;
  model: string;
  provider: string;
  voice: CharacterVoiceId;
}> {
  const cleanText = (params.dialogueText || '').trim().slice(0, 1500);
  if (!cleanText) {
    throw new Error('Please enter dialogue for the character to speak.');
  }

  const chosenVoice: CharacterVoiceId = VALID_CHARACTER_VOICES.has(params.voice as CharacterVoiceId)
    ? (params.voice as CharacterVoiceId)
    : 'Kore';
  const cleanStyle =
    typeof params.voiceStyle === 'string' && params.voiceStyle.trim()
      ? params.voiceStyle.trim().slice(0, 120)
      : 'Natural, expressive character speaking clearly';
  const cleanLang =
    typeof params.voiceLanguage === 'string' && /^[a-z]{2}(-[A-Z]{2})?$/.test(params.voiceLanguage.trim())
      ? params.voiceLanguage.trim()
      : 'en-US';

  const hasGeminiKey = Boolean((process.env.GEMINI_API_KEY || '').trim());
  const hasVocalTags = /<(?:laugh|gasp|breath|sigh)>|\|[^|]{1,12}\|/i.test(cleanText);

  let audioBuf: Buffer | null = null;
  let audioMime = 'audio/wav';
  let audioExt = '.wav';
  let usedModel = 'gemini-3.8-flash-lite-tts';
  let usedProvider = 'Gemini Speech AI';

  if (hasGeminiKey) {
    const candidateModels = hasVocalTags
      ? ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']
      : ['gemini-3.8-flash-lite-tts'];

    let lastErr: unknown = null;
    for (const ttsModel of candidateModels) {
      try {
        const speechConfigPayload: any = [{ language: cleanLang, voice: chosenVoice }];

        const interaction = await audioAi.interactions.create({
          model: ttsModel,
          input: [
            {
              type: 'text',
              text: cleanText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: cleanStyle,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: speechConfigPayload,
          },
          store: false,
        });

        const b64 = interaction.output_audio?.data;
        if (b64) {
          audioBuf = Buffer.from(b64, 'base64');
          audioMime = interaction.output_audio?.mime_type || 'audio/wav';
          audioExt = audioMime.includes('mp3') || audioMime.includes('mpeg') ? '.mp3' : '.wav';
          usedModel = ttsModel;
          usedProvider = 'Gemini Speech AI';
          break;
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (!audioBuf && lastErr && !getPollinationsKey()) {
      const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
      throw new Error(`Character voice generation failed: ${msg}`);
    }
  }

  if (!audioBuf && getPollinationsKey()) {
    const pollinationsVoiceMap: Record<CharacterVoiceId, string> = {
      Kore: 'nova',
      Zephyr: 'shimmer',
      Puck: 'echo',
      Charon: 'onyx',
      Fenrir: 'fable',
    };
    const polSpeech = await generatePollinationsSpeech({
      text: sanitizeDialogueForCaptions(cleanText) || cleanText,
      voice: pollinationsVoiceMap[chosenVoice],
      format: 'wav',
      allowPaidProviders: false,
    });
    audioBuf = polSpeech.buffer;
    audioMime = polSpeech.mimeType;
    audioExt = '.wav';
    usedModel = polSpeech.model;
    usedProvider = 'Pollinations Speech API';
  }

  if (!audioBuf || audioBuf.length < 64) {
    throw new Error(
      'Character speech synthesis is not configured on this server (missing GEMINI_API_KEY or POLLINATIONS_API_KEY). You can still upload or record your own voice audio.'
    );
  }

  const probePath = createTempFile('vidoclip-tts', audioExt);
  try {
    await fs.promises.writeFile(probePath, audioBuf);
    const info = await runFfprobeInfo(probePath);
    return {
      buffer: audioBuf,
      mimeType: audioMime,
      ext: audioExt,
      durationSec: Math.max(0.8, info.durationSec),
      model: usedModel,
      provider: usedProvider,
      voice: chosenVoice,
    };
  } finally {
    await cleanupFiles([probePath]);
  }
}

async function normalizeAndExtendVideo(
  rawVideoPath: string,
  targetW: number,
  targetH: number,
  desiredDurationSec: number,
  style: string,
  options?: { audioPath?: string | null; assPath?: string | null }
): Promise<Buffer> {
  const outPath = createTempFile('os-vid-final', '.mp4');
  try {
    const info = await runFfprobeInfo(rawVideoPath);
    const loopsNeeded =
      desiredDurationSec > info.durationSec + 0.35
        ? Math.ceil(desiredDurationSec / info.durationSec) - 1
        : 0;
    const styleEq = getStyleFilterChain(style);
    const vfParts = [
      `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase:flags=fast_bilinear`,
      `crop=${targetW}:${targetH}`,
      styleEq,
      'setsar=1',
    ];
    if (options?.assPath) {
      vfParts.push(`subtitles='${escapeFfmpegFilterPath(options.assPath)}'`);
    }
    vfParts.push('format=yuv420p');

    const args: string[] = ['-y', '-threads', '0'];
    if (loopsNeeded > 0) args.push('-stream_loop', String(Math.min(8, loopsNeeded)));
    args.push('-i', rawVideoPath);
    if (options?.audioPath) {
      args.push('-i', options.audioPath);
      args.push('-map', '0:v:0', '-map', '1:a:0');
    }
    args.push(
      '-t', String(desiredDurationSec),
      '-vf', vfParts.join(','),
      '-r', '30',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '20'
    );
    if (options?.audioPath) {
      args.push(
        '-af', `apad=whole_dur=${desiredDurationSec}`,
        '-c:a', 'aac',
        '-b:a', '128k',
        '-ar', '44100',
        '-ac', '2'
      );
    } else {
      args.push('-an');
    }
    args.push('-movflags', '+faststart', '-f', 'mp4', outPath);
    await runFfmpegLocal(args, 150000);
    return await fs.promises.readFile(outPath);
  } finally {
    await cleanupFiles([outPath]);
  }
}

async function tryLtxVideoSpace(params: {
  prompt: string;
  imageBuffer?: Buffer;
  ltxW: number;
  ltxH: number;
  durationSec: number;
}): Promise<Buffer | null> {
  const hfToken = getHfToken();
  const baseHeaders: Record<string, string> = { 'User-Agent': 'Mozilla/5.0' };
  if (hfToken) baseHeaders.Authorization = `Bearer ${hfToken}`;

  let uploadedFileData: any = null;
  const isImageToVideo = Boolean(params.imageBuffer && params.imageBuffer.length > 100);

  if (isImageToVideo && params.imageBuffer) {
    const remotePath = await uploadToGradioSpace(
      'https://lightricks-ltx-video-distilled.hf.space',
      params.imageBuffer
    );
    if (!remotePath) return null;
    uploadedFileData = { path: remotePath, meta: { _type: 'gradio.FileData' } };
  }

  const endpoint = isImageToVideo ? 'image_to_video' : 'text_to_video';
  const ltxDuration = Math.min(5, Math.max(2, params.durationSec));
  const callRes = await fetch(
    `https://lightricks-ltx-video-distilled.hf.space/gradio_api/call/${endpoint}`,
    {
      method: 'POST',
      headers: { ...baseHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: [
          params.prompt,
          'worst quality, inconsistent motion, blurry, jittery, distorted, watermark',
          uploadedFileData,
          null,
          params.ltxH,
          params.ltxW,
          isImageToVideo ? 'image-to-video' : 'text-to-video',
          ltxDuration,
          9,
          42,
          true,
          1,
          true,
        ],
      }),
      signal: AbortSignal.timeout(20000),
    }
  );

  if (!callRes.ok) return null;
  const callJson: any = await callRes.json().catch(() => null);
  const eventId = callJson?.event_id;
  if (!eventId) return null;

  const sseRes = await fetch(
    `https://lightricks-ltx-video-distilled.hf.space/gradio_api/call/${endpoint}/${encodeURIComponent(eventId)}`,
    { headers: baseHeaders, signal: AbortSignal.timeout(70000) }
  );
  if (!sseRes.ok) return null;

  const sseText = await sseRes.text();
  const completed = parseGradioCompleteEvent(sseText);
  const videoUrl: string | undefined = completed?.[0]?.video?.url;
  if (!videoUrl) return null;

  const vidRes = await fetch(videoUrl, { headers: baseHeaders, signal: AbortSignal.timeout(35000) });
  if (!vidRes.ok) return null;

  const buf = Buffer.from(await vidRes.arrayBuffer());
  return buf.length > 1000 ? buf : null;
}

async function renderHighQualityMotionFromImage(params: {
  imageBuffer: Buffer;
  targetW: number;
  targetH: number;
  durationSec: number;
  motion: string;
  style: string;
  audioPath?: string | null;
  assPath?: string | null;
  isSpeakingCharacter?: boolean;
}): Promise<Buffer> {
  const inImg = createTempFile('os-anim-in', '.png');
  const outMp4 = createTempFile('os-anim-out', '.mp4');

  try {
    const clean = await convertImageBufferToPng(params.imageBuffer, '.png');
    await fs.promises.writeFile(inImg, clean.buffer);

    const fps = 30;
    const totalFrames = Math.max(60, Math.round(params.durationSec * fps));
    const superW = Math.round((params.targetW * 1.5) / 2) * 2;
    const superH = Math.round((params.targetH * 1.5) / 2) * 2;

    let zExpr = `1+0.14*(on/${totalFrames})`;
    let xExpr = 'iw/2-(iw/zoom/2)';
    let yExpr = 'ih/2-(ih/zoom/2)';

    if (params.isSpeakingCharacter) {
      // Natural speaking breathing & subtle expressive head-nod cadence around the character
      switch (params.motion) {
        case 'zoom-out':
          zExpr = `1.16-0.12*(on/${totalFrames})+0.012*sin(2*PI*on/38)`;
          yExpr = `ih/2-(ih/zoom/2)+ih*0.008*sin(2*PI*on/29)`;
          break;
        case 'pan-right':
          zExpr = `1.15+0.012*sin(2*PI*on/36)`;
          xExpr = `(iw-iw/zoom)*(on/${totalFrames})`;
          yExpr = `ih/2-(ih/zoom/2)+ih*0.008*sin(2*PI*on/29)`;
          break;
        case 'pan-left':
          zExpr = `1.15+0.012*sin(2*PI*on/36)`;
          xExpr = `(iw-iw/zoom)*(1-on/${totalFrames})`;
          yExpr = `ih/2-(ih/zoom/2)+ih*0.008*sin(2*PI*on/29)`;
          break;
        case 'tilt-up':
          zExpr = `1.15+0.012*sin(2*PI*on/36)`;
          yExpr = `(ih-ih/zoom)*(1-on/${totalFrames})`;
          break;
        case 'orbit':
          zExpr = `1.12+0.035*sin(PI*on/${totalFrames})+0.012*sin(2*PI*on/36)`;
          xExpr = `(iw/2-(iw/zoom/2))+(iw*0.028)*sin(2*PI*on/${totalFrames})`;
          yExpr = `(ih/2-(ih/zoom/2))+(ih*0.02)*cos(2*PI*on/${totalFrames})+ih*0.007*sin(2*PI*on/27)`;
          break;
        case 'zoom-in':
        default:
          zExpr = `1.04+0.11*(on/${totalFrames})+0.014*sin(2*PI*on/36)`;
          xExpr = `iw/2-(iw/zoom/2)+iw*0.006*sin(2*PI*on/53)`;
          yExpr = `ih/2-(ih/zoom/2)+ih*0.008*sin(2*PI*on/29)`;
          break;
      }
    } else {
      switch (params.motion) {
        case 'zoom-out':
          zExpr = `1.18-0.16*(on/${totalFrames})`;
          break;
        case 'pan-right':
          zExpr = '1.16';
          xExpr = `(iw-iw/zoom)*(on/${totalFrames})`;
          break;
        case 'pan-left':
          zExpr = '1.16';
          xExpr = `(iw-iw/zoom)*(1-on/${totalFrames})`;
          break;
        case 'tilt-up':
          zExpr = '1.16';
          yExpr = `(ih-ih/zoom)*(1-on/${totalFrames})`;
          break;
        case 'orbit':
          zExpr = `1.12+0.05*sin(PI*on/${totalFrames})`;
          xExpr = `(iw/2-(iw/zoom/2))+(iw*0.04)*sin(2*PI*on/${totalFrames})`;
          yExpr = `(ih/2-(ih/zoom/2))+(ih*0.03)*cos(2*PI*on/${totalFrames})`;
          break;
        case 'zoom-in':
        default:
          zExpr = `1+0.16*(on/${totalFrames})`;
          break;
      }
    }

    const styleEq = getStyleFilterChain(params.style);
    const vfParts = [
      `scale=${superW}:${superH}:force_original_aspect_ratio=increase:flags=bilinear`,
      `crop=${superW}:${superH}`,
      `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=${totalFrames}:s=${params.targetW}x${params.targetH}:fps=${fps}`,
      styleEq,
      'setsar=1',
    ];
    if (params.assPath) {
      vfParts.push(`subtitles='${escapeFfmpegFilterPath(params.assPath)}'`);
    }
    vfParts.push('format=yuv420p');

    const args: string[] = [
      '-y',
      '-threads', '0',
      '-loop', '1',
      '-i', inImg,
    ];
    if (params.audioPath) {
      args.push('-i', params.audioPath);
      args.push('-map', '0:v:0', '-map', '1:a:0');
    }
    args.push(
      '-vf', vfParts.join(','),
      '-t', String(params.durationSec),
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '19'
    );
    if (params.audioPath) {
      args.push(
        '-af', `apad=whole_dur=${params.durationSec}`,
        '-c:a', 'aac',
        '-b:a', '128k',
        '-ar', '44100',
        '-ac', '2'
      );
    } else {
      args.push('-an');
    }
    args.push('-movflags', '+faststart', '-f', 'mp4', outMp4);

    await runFfmpegLocal(args, 150000);

    return await fs.promises.readFile(outMp4);
  } finally {
    await cleanupFiles([inImg, outMp4]);
  }
}

export async function generateOpenSourceVideo(
  params: OpenSourceVideoParams
): Promise<OpenSourceVideoResult> {
  const {
    prompt = '',
    imageBase64,
    model = 'Lightricks/LTX-Video-Distilled',
    style = 'cinematic',
    motion = 'zoom-in',
    aspectRatio = '9:16',
    duration = 5,
    resolution = '720p',
    allowPaidProviders = false,
    dialogueText = '',
    voice = 'Kore',
    voiceStyle,
    voiceLanguage = 'en-US',
    customAudioBase64,
    customAudioMimeType,
    showCaptions = true,
    autoMatchAudioDuration = true,
  } = params;

  const cleanPrompt = prompt.trim().slice(0, 750);
  const cleanDialogue = typeof dialogueText === 'string' ? dialogueText.trim().slice(0, 1500) : '';
  const hasCustomAudio = typeof customAudioBase64 === 'string' && customAudioBase64.length > 64;
  const requestedDurSec = Math.min(20, Math.max(3, Math.round(Number(duration) || 5)));
  const { targetW, targetH, ltxW, ltxH } = getTargetVideoDimensions(aspectRatio, resolution);
  const styleDesc = VIDEO_STYLE_HINTS[String(style)] || VIDEO_STYLE_HINTS.cinematic;
  const motionDesc = VIDEO_MOTION_HINTS[String(motion)] || VIDEO_MOTION_HINTS['zoom-in'];

  const hasUploadedImage = typeof imageBase64 === 'string' && imageBase64.length > 64;
  let uploadedImageBytes: Buffer | undefined;

  if (hasUploadedImage && imageBase64) {
    const cleanB64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
    const rawBuf = Buffer.from(cleanB64, 'base64');
    if (rawBuf.length > 25 * 1024 * 1024) throw new Error('Uploaded image must be under 25MB.');
    uploadedImageBytes = (await convertImageBufferToPng(rawBuf, '.png')).buffer;
  }

  let voiceAudioPath: string | null = null;
  let subtitleAssPath: string | null = null;
  let voiceModelUsed: string | undefined;
  let voiceNameUsed: string | undefined;
  let effectiveDurSec = requestedDurSec;

  try {
    // Prepare spoken voice track FIRST so video length & speaking lip-movement match dialogue cleanly
    if (hasCustomAudio && customAudioBase64) {
      const cleanAudioB64 = customAudioBase64.includes(',') ? customAudioBase64.split(',')[1] : customAudioBase64;
      const rawAudioBuf = Buffer.from(cleanAudioB64, 'base64');
      if (rawAudioBuf.length > 25 * 1024 * 1024) {
        throw new Error('Uploaded voice audio must be under 25MB.');
      }
      const extHint = (customAudioMimeType || '').includes('webm')
        ? '.webm'
        : (customAudioMimeType || '').includes('mp3') || (customAudioMimeType || '').includes('mpeg')
        ? '.mp3'
        : (customAudioMimeType || '').includes('ogg')
        ? '.ogg'
        : (customAudioMimeType || '').includes('mp4') || (customAudioMimeType || '').includes('m4a')
        ? '.m4a'
        : '.wav';
      voiceAudioPath = createTempFile('vidoclip-custom-voice', extHint);
      await fs.promises.writeFile(voiceAudioPath, rawAudioBuf);
      const audioInfo = await runFfprobeInfo(voiceAudioPath);
      if (autoMatchAudioDuration !== false) {
        effectiveDurSec = Math.min(25, Math.max(requestedDurSec, Number((audioInfo.durationSec + 0.35).toFixed(2))));
      }
      voiceModelUsed = 'User Voice Track';
      voiceNameUsed = 'Custom Audio';
      if (showCaptions && cleanDialogue) {
        subtitleAssPath = await createAssSubtitleFile(cleanDialogue, audioInfo.durationSec, targetW, targetH);
      }
    } else if (cleanDialogue) {
      const speech = await synthesizeCharacterSpeech({
        dialogueText: cleanDialogue,
        voice,
        voiceStyle,
        voiceLanguage,
      });
      voiceAudioPath = createTempFile('vidoclip-voice', speech.ext);
      await fs.promises.writeFile(voiceAudioPath, speech.buffer);
      voiceModelUsed = speech.model;
      voiceNameUsed = speech.voice;
      if (autoMatchAudioDuration !== false) {
        effectiveDurSec = Math.min(25, Math.max(requestedDurSec, Number((speech.durationSec + 0.35).toFixed(2))));
      }
      if (showCaptions) {
        subtitleAssPath = await createAssSubtitleFile(cleanDialogue, speech.durationSec, targetW, targetH);
      }
    }

    const isSpeakingCharacter = Boolean(voiceAudioPath);
    const speakingDirective = isSpeakingCharacter
      ? ' The character looks naturally toward the camera and speaks expressively with authentic lip movement, blinking, and gentle head gestures.'
      : '';

    const fullVideoPrompt = hasUploadedImage
      ? `${cleanPrompt ? cleanPrompt + '. ' : ''}Animate smoothly with ${styleDesc}, ${motionDesc}.${speakingDirective}`
      : `${cleanPrompt}. ${styleDesc}, ${motionDesc}.${speakingDirective}`;

    const hfToken = getHfToken();
    const wantsWanModel = model.startsWith('Wan-AI/');

    // Cost Control Guard: Wan2.2-TI2V-5B & Wan2.1 only run on HF Inference Providers (fal-ai / wavespeed)
    if (wantsWanModel) {
      if (!hfToken) {
        throw new Error(
          `${model} runs via Hugging Face Inference Providers and requires HF_TOKEN in AI Studio Secrets. Select the free Lightricks/LTX-Video-Distilled model or configure HF_TOKEN.`
        );
      }
      if (!allowPaidProviders) {
        throw new Error(
          `${model} uses paid/credit-metered Hugging Face Inference Providers (fal-ai / wavespeed). Paid inference is not enabled automatically—toggle "Authorize HF Inference Providers" to proceed or choose free Lightricks/LTX-Video-Distilled.`
        );
      }

      try {
        const client = new InferenceClient(hfToken);
        const videoBlob =
          hasUploadedImage && uploadedImageBytes
            ? await client.imageToVideo(
                {
                  provider: 'auto',
                  model: model === 'Wan-AI/Wan2.2-TI2V-5B' ? 'Wan-AI/Wan2.2-TI2V-5B' : 'Wan-AI/Wan2.1-I2V-14B-720P',
                  inputs: new Blob([new Uint8Array(uploadedImageBytes)], { type: 'image/png' }),
                  parameters: { prompt: fullVideoPrompt },
                },
                { signal: AbortSignal.timeout(120000) }
              )
            : await client.textToVideo(
                {
                  provider: 'auto',
                  model,
                  inputs: fullVideoPrompt,
                },
                { signal: AbortSignal.timeout(120000) }
              );

        const rawVid = Buffer.from(await videoBlob.arrayBuffer());
        if (rawVid.length > 5000) {
          const tmpRaw = createTempFile('hf-wan-raw', '.mp4');
          try {
            await fs.promises.writeFile(tmpRaw, rawVid);
            const finalBuf = await normalizeAndExtendVideo(tmpRaw, targetW, targetH, effectiveDurSec, style, {
              audioPath: voiceAudioPath,
              assPath: subtitleAssPath,
            });
            return {
              buffer: finalBuf,
              model,
              provider: 'HuggingFace Inference Provider',
              license: 'Apache-2.0',
              commercialUse: true,
              hasVoiceAudio: isSpeakingCharacter,
              voiceModel: voiceModelUsed,
              voiceName: voiceNameUsed,
              durationSec: effectiveDurSec,
            };
          } finally {
            await cleanupFiles([tmpRaw]);
          }
        }
        throw new Error(`Provider returned an empty video payload for ${model}.`);
      } catch (err) {
        const classified = classifyProviderError(err, model);
        throw new Error(classified.message);
      }
    }

    // Free Open-Source LTX-Video-Distilled Engine (supports both Text-to-Video and Image-to-Video)
    try {
      const rawLtxBytes = await tryLtxVideoSpace({
        prompt: fullVideoPrompt,
        imageBuffer: uploadedImageBytes,
        ltxW,
        ltxH,
        durationSec: Math.min(5, effectiveDurSec),
      });

      if (rawLtxBytes && rawLtxBytes.length > 5000) {
        const tmpLtx = createTempFile('ltx-raw', '.mp4');
        try {
          await fs.promises.writeFile(tmpLtx, rawLtxBytes);
          const finalBuf = await normalizeAndExtendVideo(tmpLtx, targetW, targetH, effectiveDurSec, style, {
            audioPath: voiceAudioPath,
            assPath: subtitleAssPath,
          });
          return {
            buffer: finalBuf,
            model: isSpeakingCharacter ? 'Lightricks/LTX-Video-Distilled + Voice' : 'Lightricks/LTX-Video-Distilled',
            provider: 'HF Space (Free)',
            license: 'LTX Open License',
            commercialUse: true,
            hasVoiceAudio: isSpeakingCharacter,
            voiceModel: voiceModelUsed,
            voiceName: voiceNameUsed,
            durationSec: effectiveDurSec,
          };
        } finally {
          await cleanupFiles([tmpLtx]);
        }
      }
    } catch (err) {
      console.warn('LTX-Video Space busy, using FLUX keyframe + camera motion:', err instanceof Error ? err.message : err);
    }

    // Fallback: Generate prompt-accurate FLUX keyframe & render cinema / speaking motion with synced audio
    let sourceImageBuffer = uploadedImageBytes;
    if (!sourceImageBuffer) {
      const cf = getCloudflareCredentials();
      const cfQuota = getCloudflareQuotaSummary(cf.configured);
      let imgResult: OpenSourceImageResult | null = null;
      const keyframePrompt = isSpeakingCharacter
        ? `${cleanPrompt}, clear face looking toward camera`
        : cleanPrompt;
      if (cf.configured && !cfQuota.exhausted) {
        try {
          imgResult = await generateOpenSourceImage({
            prompt: keyframePrompt,
            model: '@cf/black-forest-labs/flux-1-schnell',
            style:
              style === '3d-pixar'
                ? 'cinematic-3d'
                : style === 'documentary'
                ? 'photorealistic'
                : style === 'neon-abstract'
                ? 'cyberpunk'
                : style,
            aspectRatio,
            quality: 'standard',
            variations: 1,
            allowPaidProviders: false,
            clientIp: 'video-keyframe',
            userId: 'system-video',
          });
        } catch {
          imgResult = null;
        }
      }
      if (!imgResult) {
        imgResult = await generateOpenSourceImage({
          prompt: keyframePrompt,
          model: 'black-forest-labs/FLUX.1-schnell',
          style:
            style === '3d-pixar'
              ? 'cinematic-3d'
              : style === 'documentary'
              ? 'photorealistic'
              : style === 'neon-abstract'
              ? 'cyberpunk'
              : style,
          aspectRatio,
          quality: 'standard',
          variations: 1,
          allowPaidProviders: Boolean(allowPaidProviders),
          maxRateLimitWaitSec: 48,
        });
      }
      const b64 = imgResult.dataUrl.includes(',') ? imgResult.dataUrl.split(',')[1] : imgResult.dataUrl;
      sourceImageBuffer = Buffer.from(b64, 'base64');
    }

    const animatedMp4 = await renderHighQualityMotionFromImage({
      imageBuffer: sourceImageBuffer,
      targetW,
      targetH,
      durationSec: effectiveDurSec,
      motion,
      style,
      audioPath: voiceAudioPath,
      assPath: subtitleAssPath,
      isSpeakingCharacter,
    });

    return {
      buffer: animatedMp4,
      model: hasUploadedImage
        ? isSpeakingCharacter
          ? 'Speaking Character Animator + Voice'
          : 'Cinema-Motion Image Animator'
        : isSpeakingCharacter
        ? 'FLUX.1-schnell + Speaking Voice'
        : 'FLUX.1-schnell + Cinema Motion',
      provider: 'Open-Source AI Keyframe Pipeline',
      license: 'Apache-2.0',
      commercialUse: true,
      hasVoiceAudio: isSpeakingCharacter,
      voiceModel: voiceModelUsed,
      voiceName: voiceNameUsed,
      durationSec: effectiveDurSec,
    };
  } finally {
    await cleanupFiles([voiceAudioPath || '', subtitleAssPath || '']);
  }
}
