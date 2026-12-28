export type AdsterraMode = 'TEST' | 'LIVE';

export type AdsterraBannerSize = '728x90' | '468x60' | '320x50' | '300x250';

export type AdsterraResponsiveVariant = 'responsive' | AdsterraBannerSize;

export interface AdsterraBannerDimensionSpec {
  size: AdsterraBannerSize;
  width: number;
  height: number;
  label: string;
  placementContext: string;
  key: string;
  invokeSrc: string;
  params: Record<string, unknown>;
}

export interface AdsterraNativeCodeConfig {
  containerId: string;
  scriptSrc: string;
  async: boolean;
  dataCfAsync: string;
}

export interface AdsterraEnvDefaults {
  nativeMode: AdsterraMode;
  nativeEnabled: boolean;
  bannerMode: AdsterraMode;
  bannerEnabled: boolean;
}

export interface AdsterraPublicConfig {
  nativeMode: AdsterraMode;
  nativeEnabled: boolean;
  bannerMode: AdsterraMode;
  bannerEnabled: boolean;
}

export interface AdsterraServerSettings extends AdsterraPublicConfig {
  overridden?: boolean;
  updatedAt?: string | null;
}

/**
 * Approved page routes where non-intrusive Vidoclip ads may mount
 * ONLY inside safe peripheral zones (below Recent Projects & Jobs, or above website Footer).
 * Ads MUST NEVER mount inside tool forms, upload areas, AI previews, timelines, or auth/admin routes.
 */
export const ADSTERRA_ALLOWED_ROUTES = new Set<string>([
  'home',
  'all-tools',
  'projects',
  'pricing',
  'faq',
  'about',
  'contact',
  'terms',
  'privacy',
  'dmca',
  'copyright',
  'ai-video-creator',
  'ai-image-studio',
  'ai-image-editor',
  'bg-remover',
  'ai-writer-audio',
  'video-compressor',
  'image-compressor',
  'image-editor',
  'video-downloader',
  'youtube-downloader',
  'converter',
  'media-converter',
  'social-resizer',
]);

/**
 * Routes where Native Banner placement below Recent Projects & Jobs is appropriate.
 */
export const ADSTERRA_NATIVE_ROUTES = new Set<string>([
  'home',
  'ai-video-creator',
  'ai-image-studio',
  'ai-image-editor',
  'bg-remover',
  'ai-writer-audio',
  'video-compressor',
  'image-compressor',
  'image-editor',
  'video-downloader',
  'youtube-downloader',
  'converter',
  'media-converter',
  'social-resizer',
]);

/**
 * Explicitly blocked routes where no ad markup or scripts may ever mount.
 */
export const ADSTERRA_BLOCKED_ROUTES = new Set<string>([
  'admin',
  'auth',
  'login',
]);

/**
 * Strict boolean environment parser.
 * Missing or unrecognized values default safely to `false` (disabled advertising).
 */
export function parseStrictEnvBoolean(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return false;
  return raw.trim().toLowerCase() === 'true';
}

/**
 * Strictly normalize advertising mode to 'TEST' | 'LIVE'.
 * Any unrecognized or missing value defaults safely to 'TEST'.
 */
export function normalizeAdsterraMode(raw: unknown): AdsterraMode {
  if (typeof raw === 'string' && raw.trim().toUpperCase() === 'LIVE') {
    return 'LIVE';
  }
  return 'TEST';
}

/**
 * Read independent Native & Banner environment defaults injected by Vite / Vercel at build time.
 * Missing or invalid settings default strictly to TEST mode and disabled (`false`).
 */
export function getAdsterraEnvDefaults(): AdsterraEnvDefaults {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env || {};
  return {
    nativeMode: normalizeAdsterraMode(env.VITE_ADSTERRA_NATIVE_MODE),
    nativeEnabled: parseStrictEnvBoolean(env.VITE_ADSTERRA_NATIVE_ENABLED),
    bannerMode: normalizeAdsterraMode(env.VITE_ADSTERRA_BANNER_MODE),
    bannerEnabled: parseStrictEnvBoolean(env.VITE_ADSTERRA_BANNER_ENABLED),
  };
}

/**
 * ============================================================================
 * ADSTERRA PUBLISHER SCRIPT INSERTION POINTS (LIVE MODE ONLY)
 * ============================================================================
 * Leave fields empty until your Adsterra publisher tags are approved and ready.
 * Never invent publisher IDs, zone keys, script URLs, or tracking parameters.
 * Never store complete publisher scripts in environment variables.
 *
 * When ready for LIVE MODE:
 * 1. Insert your Native Banner parameters under `ADSTERRA_PUBLISHER_CODES.native`.
 * 2. Insert your Standard Display Banner `key` & `invokeSrc` under `ADSTERRA_PUBLISHER_CODES.banners`.
 * 3. Configure ADSTERRA_NATIVE_MODE=LIVE / ADSTERRA_BANNER_MODE=LIVE (and *_ENABLED=true)
 *    in Render Secrets or Admin Settings -> Advertising Controls.
 * ============================================================================
 */
export const ADSTERRA_PUBLISHER_CODES: {
  native: AdsterraNativeCodeConfig;
  banners: Record<AdsterraBannerSize, AdsterraBannerDimensionSpec>;
} = {
  native: {
    /* [NATIVE BANNER ADSTERRA PUBLISHER CODE] */
    containerId: '',
    scriptSrc: '',
    async: true,
    dataCfAsync: 'false',
  },
  banners: {
    '728x90': {
      size: '728x90',
      width: 728,
      height: 90,
      label: 'Desktop Leaderboard',
      placementContext: 'Desktop footer showcase (above website footer)',
      /* [STANDARD BANNER ADSTERRA PUBLISHER CODE] - 728x90 */
      key: '',
      invokeSrc: '',
      params: {},
    },
    '468x60': {
      size: '468x60',
      width: 468,
      height: 60,
      label: 'Medium Banner',
      placementContext: 'Tablet footer showcase (above website footer)',
      /* [STANDARD BANNER ADSTERRA PUBLISHER CODE] - 468x60 */
      key: '',
      invokeSrc: '',
      params: {},
    },
    '320x50': {
      size: '320x50',
      width: 320,
      height: 50,
      label: 'Mobile Banner',
      placementContext: 'Mobile footer showcase (above website footer)',
      /* [STANDARD BANNER ADSTERRA PUBLISHER CODE] - 320x50 */
      key: '',
      invokeSrc: '',
      params: {},
    },
    '300x250': {
      size: '300x250',
      width: 300,
      height: 250,
      label: 'Medium Rectangle',
      placementContext: 'Admin preview & balanced rectangular slot',
      /* [STANDARD BANNER ADSTERRA PUBLISHER CODE] - 300x250 */
      key: '',
      invokeSrc: '',
      params: {},
    },
  },
};

function isValidHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (
    trimmed.includes('NATIVE BANNER ADSTERRA') ||
    trimmed.includes('STANDARD BANNER ADSTERRA') ||
    trimmed.includes('INSERT ACTUAL ADSTERRA')
  ) {
    return false;
  }
  return trimmed.startsWith('https://') || trimmed.startsWith('//');
}

export function hasNativePublisherScript(): boolean {
  const cfg = ADSTERRA_PUBLISHER_CODES.native;
  return Boolean(cfg.containerId.trim()) && isValidHttpUrl(cfg.scriptSrc);
}

export function hasBannerPublisherScript(size: AdsterraBannerSize): boolean {
  const spec = ADSTERRA_PUBLISHER_CODES.banners[size];
  if (!spec) return false;
  return Boolean(spec.key.trim()) && isValidHttpUrl(spec.invokeSrc);
}

export function getConfiguredBannerSizes(): AdsterraBannerSize[] {
  return (Object.keys(ADSTERRA_PUBLISHER_CODES.banners) as AdsterraBannerSize[]).filter((size) =>
    hasBannerPublisherScript(size)
  );
}

export function resolveBannerSizeForViewport(viewportWidth: number): AdsterraBannerSize {
  if (viewportWidth >= 1024) return '728x90';
  if (viewportWidth >= 520) return '468x60';
  return '320x50';
}
