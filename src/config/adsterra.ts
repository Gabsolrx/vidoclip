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
  format: string;
  params: Record<string, unknown>;
}

export interface AdsterraNativeCodeConfig {
  containerId: string;
  scriptSrc: string;
  async: boolean;
  fetchPriority: 'high' | 'low' | 'auto';
  dataCfAsync: string;
}

export interface AdsterraPublisherCodesEnvJson {
  nativeBanner?: {
    invokeSrc?: string;
    containerId?: string;
  } | null;
  standardBanner?: {
    key?: string;
    invokeSrc?: string;
    width?: number;
    height?: number;
    format?: string;
    params?: Record<string, unknown>;
  } | null;
}

export interface AdsterraResolvedPublisherConfig {
  native: AdsterraNativeCodeConfig;
  banners: Record<AdsterraBannerSize, AdsterraBannerDimensionSpec>;
  source: 'backend_env' | 'vite_env' | 'default';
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
  publisherCodes?: AdsterraPublisherCodesEnvJson | null;
  publisherCodesSource?: 'backend_env' | 'default';
}

/**
 * Approved page routes where non-intrusive Vidoclip ads may mount.
 * Ads MUST NEVER mount inside upload controls, previews, download controls, or auth/admin routes.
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
  'converter',
  'media-converter',
  'social-resizer',
]);

/**
 * Selected tool pages where the 300x250 Standard Banner mounts cleanly near the bottom
 * (below the main workspace and Recent Projects & Jobs).
 */
export const ADSTERRA_BANNER_TOOL_ROUTES = new Set<string>([
  'ai-video-creator',
  'ai-image-studio',
  'ai-image-editor',
  'bg-remover',
  'ai-writer-audio',
  'video-compressor',
  'image-compressor',
  'image-editor',
  'video-downloader',
  'converter',
  'media-converter',
  'social-resizer',
]);

/**
 * Routes where Native Banner placement below Recent Projects & Jobs appears.
 */
export const ADSTERRA_NATIVE_ROUTES = new Set<string>([
  'home',
  ...ADSTERRA_BANNER_TOOL_ROUTES,
]);

/**
 * Explicitly blocked routes where no ad markup or scripts may ever mount.
 */
export const ADSTERRA_BLOCKED_ROUTES = new Set<string>([
  'admin',
  'auth',
  'login',
]);

export function parseStrictEnvBoolean(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return false;
  return raw.trim().toLowerCase() === 'true';
}

export function normalizeAdsterraMode(raw: unknown): AdsterraMode {
  if (typeof raw === 'string' && raw.trim().toUpperCase() === 'LIVE') {
    return 'LIVE';
  }
  return 'TEST';
}

function isValidHttpUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return trimmed.startsWith('https://') || trimmed.startsWith('//');
}

/**
 * Genuine Vidoclip Adsterra Publisher Codes.
 * Runtime values from Render's ADSTERRA_PUBLISHER_CODES (via /api/platform/config)
 * or Vercel's VITE_ADSTERRA_PUBLISHER_CODES override/supply these values dynamically.
 */
export const ADSTERRA_PUBLISHER_CODES: {
  native: AdsterraNativeCodeConfig;
  banners: Record<AdsterraBannerSize, AdsterraBannerDimensionSpec>;
} = {
  native: {
    containerId: 'container-58c10f2f469162c60e2f331a9aedeec6',
    scriptSrc: 'https://bauval.org/21/58c10f2f469162c60e2f331a9aedeec6',
    async: true,
    fetchPriority: 'high',
    dataCfAsync: 'false',
  },
  banners: {
    '300x250': {
      size: '300x250',
      width: 300,
      height: 250,
      label: 'Standard Banner',
      placementContext: 'Selected tool pages (below workspace & recent projects)',
      key: '6e5a1d7f7d459ad1ecd5f5420e08301d',
      invokeSrc: 'https://bauval.org/22/6e5a1d7f7d459ad1ecd5f5420e08301d',
      format: 'iframe',
      params: {},
    },
    '728x90': {
      size: '728x90',
      width: 728,
      height: 90,
      label: 'Desktop Leaderboard',
      placementContext: 'Not configured (300×250 active)',
      key: '',
      invokeSrc: '',
      format: 'iframe',
      params: {},
    },
    '468x60': {
      size: '468x60',
      width: 468,
      height: 60,
      label: 'Medium Banner',
      placementContext: 'Not configured (300×250 active)',
      key: '',
      invokeSrc: '',
      format: 'iframe',
      params: {},
    },
    '320x50': {
      size: '320x50',
      width: 320,
      height: 50,
      label: 'Mobile Banner',
      placementContext: 'Not configured (300×250 active)',
      key: '',
      invokeSrc: '',
      format: 'iframe',
      params: {},
    },
  },
};

export function parseVitePublisherCodesEnv(): {
  hasEnv: boolean;
  json: AdsterraPublisherCodesEnvJson | null;
} {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env || {};
  const raw = env.VITE_ADSTERRA_PUBLISHER_CODES;
  if (typeof raw !== 'string' || !raw.trim()) {
    return { hasEnv: false, json: null };
  }
  try {
    const parsed = JSON.parse(raw) as AdsterraPublisherCodesEnvJson;
    return { hasEnv: true, json: parsed && typeof parsed === 'object' ? parsed : {} };
  } catch {
    return { hasEnv: true, json: {} };
  }
}

export function buildResolvedPublisherConfig(
  backendJson?: AdsterraPublisherCodesEnvJson | null,
  hasBackendOverride?: boolean
): AdsterraResolvedPublisherConfig {
  const viteParsed = parseVitePublisherCodesEnv();
  const activeOverride = hasBackendOverride
    ? backendJson || {}
    : viteParsed.hasEnv
    ? viteParsed.json || {}
    : null;

  const source: AdsterraResolvedPublisherConfig['source'] = hasBackendOverride
    ? 'backend_env'
    : viteParsed.hasEnv
    ? 'vite_env'
    : 'default';

  const baseBanners: Record<AdsterraBannerSize, AdsterraBannerDimensionSpec> = {
    '300x250': { ...ADSTERRA_PUBLISHER_CODES.banners['300x250'], params: { ...ADSTERRA_PUBLISHER_CODES.banners['300x250'].params } },
    '728x90': { ...ADSTERRA_PUBLISHER_CODES.banners['728x90'], params: {} },
    '468x60': { ...ADSTERRA_PUBLISHER_CODES.banners['468x60'], params: {} },
    '320x50': { ...ADSTERRA_PUBLISHER_CODES.banners['320x50'], params: {} },
  };

  if (!activeOverride) {
    return {
      native: { ...ADSTERRA_PUBLISHER_CODES.native },
      banners: baseBanners,
      source,
    };
  }

  // Strictly build from supplied JSON (never fabricate missing entries when override is explicitly provided)
  const nativeObj = activeOverride.nativeBanner;
  const resolvedNative: AdsterraNativeCodeConfig =
    nativeObj && isValidHttpUrl(nativeObj.invokeSrc) && typeof nativeObj.containerId === 'string' && nativeObj.containerId.trim()
      ? {
          containerId: nativeObj.containerId.trim(),
          scriptSrc: nativeObj.invokeSrc!.trim(),
          async: true,
          fetchPriority: 'high',
          dataCfAsync: 'false',
        }
      : {
          containerId: '',
          scriptSrc: '',
          async: true,
          fetchPriority: 'high',
          dataCfAsync: 'false',
        };

  const stdObj = activeOverride.standardBanner;
  const validStd =
    stdObj &&
    typeof stdObj.key === 'string' &&
    stdObj.key.trim().length > 0 &&
    isValidHttpUrl(stdObj.invokeSrc);

  baseBanners['300x250'] = validStd
    ? {
        size: '300x250',
        width: Number.isFinite(Number(stdObj!.width)) && Number(stdObj!.width) > 0 ? Math.round(Number(stdObj!.width)) : 300,
        height: Number.isFinite(Number(stdObj!.height)) && Number(stdObj!.height) > 0 ? Math.round(Number(stdObj!.height)) : 250,
        label: 'Standard Banner',
        placementContext: 'Selected tool pages (below workspace & recent projects)',
        key: stdObj!.key!.trim(),
        invokeSrc: stdObj!.invokeSrc!.trim(),
        format: typeof stdObj!.format === 'string' && stdObj!.format.trim() ? stdObj!.format.trim() : 'iframe',
        params:
          stdObj!.params && typeof stdObj!.params === 'object' && !Array.isArray(stdObj!.params)
            ? stdObj!.params
            : {},
      }
    : {
        ...baseBanners['300x250'],
        key: '',
        invokeSrc: '',
        params: {},
      };

  return {
    native: resolvedNative,
    banners: baseBanners,
    source,
  };
}

export function getAdsterraEnvDefaults(): AdsterraEnvDefaults {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env || {};
  const resolved = buildResolvedPublisherConfig();
  const nativeReady = hasNativePublisherScript(resolved);
  const bannerReady = getConfiguredBannerSizes(resolved).length > 0;

  const hasViteNativeMode = typeof env.VITE_ADSTERRA_NATIVE_MODE === 'string' && env.VITE_ADSTERRA_NATIVE_MODE.trim().length > 0;
  const hasViteNativeEnabled = typeof env.VITE_ADSTERRA_NATIVE_ENABLED === 'string' && env.VITE_ADSTERRA_NATIVE_ENABLED.trim().length > 0;
  const hasViteBannerMode = typeof env.VITE_ADSTERRA_BANNER_MODE === 'string' && env.VITE_ADSTERRA_BANNER_MODE.trim().length > 0;
  const hasViteBannerEnabled = typeof env.VITE_ADSTERRA_BANNER_ENABLED === 'string' && env.VITE_ADSTERRA_BANNER_ENABLED.trim().length > 0;

  return {
    nativeMode: hasViteNativeMode ? normalizeAdsterraMode(env.VITE_ADSTERRA_NATIVE_MODE) : nativeReady ? 'LIVE' : 'TEST',
    nativeEnabled: hasViteNativeEnabled ? parseStrictEnvBoolean(env.VITE_ADSTERRA_NATIVE_ENABLED) : nativeReady,
    bannerMode: hasViteBannerMode ? normalizeAdsterraMode(env.VITE_ADSTERRA_BANNER_MODE) : bannerReady ? 'LIVE' : 'TEST',
    bannerEnabled: hasViteBannerEnabled ? parseStrictEnvBoolean(env.VITE_ADSTERRA_BANNER_ENABLED) : bannerReady,
  };
}

export function hasNativePublisherScript(config: AdsterraResolvedPublisherConfig = {
  native: ADSTERRA_PUBLISHER_CODES.native,
  banners: ADSTERRA_PUBLISHER_CODES.banners,
  source: 'default',
}): boolean {
  const cfg = config.native;
  return Boolean(cfg.containerId.trim()) && isValidHttpUrl(cfg.scriptSrc);
}

export function hasBannerPublisherScript(
  size: AdsterraBannerSize,
  config: AdsterraResolvedPublisherConfig = {
    native: ADSTERRA_PUBLISHER_CODES.native,
    banners: ADSTERRA_PUBLISHER_CODES.banners,
    source: 'default',
  }
): boolean {
  const spec = config.banners[size];
  if (!spec) return false;
  return Boolean(spec.key.trim()) && isValidHttpUrl(spec.invokeSrc);
}

export function getConfiguredBannerSizes(
  config: AdsterraResolvedPublisherConfig = {
    native: ADSTERRA_PUBLISHER_CODES.native,
    banners: ADSTERRA_PUBLISHER_CODES.banners,
    source: 'default',
  }
): AdsterraBannerSize[] {
  return (Object.keys(config.banners) as AdsterraBannerSize[]).filter((size) =>
    hasBannerPublisherScript(size, config)
  );
}

export function resolveBannerSizeForViewport(
  viewportWidth: number,
  config?: AdsterraResolvedPublisherConfig
): AdsterraBannerSize {
  const preferred: AdsterraBannerSize =
    viewportWidth >= 1024 ? '728x90' : viewportWidth >= 520 ? '468x60' : '320x50';
  if (config && hasBannerPublisherScript(preferred, config)) {
    return preferred;
  }
  if (config && hasBannerPublisherScript('300x250', config)) {
    return '300x250';
  }
  return '300x250';
}
