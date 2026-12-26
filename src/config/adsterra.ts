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
  mode: AdsterraMode;
  nativeEnabled: boolean;
  bannerEnabled: boolean;
  nativeCodeConfiguredFlag: boolean;
  bannerCodeConfiguredFlag: boolean;
}

export interface AdsterraAdminOverrides {
  mode?: AdsterraMode;
  nativeEnabled?: boolean;
  bannerEnabled?: boolean;
}

const ADMIN_OVERRIDES_STORAGE_KEY = 'vidoclip_adsterra_admin_overrides';

/**
 * Approved page routes where non-intrusive ads may appear.
 * Ads MUST NEVER appear on generator/editor tools, downloads, auth, projects, or public admin routes.
 */
export const ADSTERRA_ALLOWED_ROUTES = new Set<string>(['home', 'all-tools']);

/**
 * Explicitly blocked routes where no ad markup or scripts may ever mount.
 */
export const ADSTERRA_BLOCKED_ROUTES = new Set<string>([
  'admin',
  'auth',
  'login',
  'projects',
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
 * Parse boolean VITE_ environment flags with safe defaults.
 */
function parseEnvBoolean(raw: unknown, defaultValue: boolean): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return defaultValue;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return defaultValue;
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
 * Read immutable environment defaults injected by Vite / Vercel at build time.
 */
export function getAdsterraEnvDefaults(): AdsterraEnvDefaults {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env || {};
  return {
    mode: normalizeAdsterraMode(env.VITE_ADSTERRA_MODE),
    nativeEnabled: parseEnvBoolean(env.VITE_ADSTERRA_NATIVE_ENABLED, true),
    bannerEnabled: parseEnvBoolean(env.VITE_ADSTERRA_BANNER_ENABLED, true),
    nativeCodeConfiguredFlag: parseEnvBoolean(env.VITE_ADSTERRA_NATIVE_CODE_CONFIGURED, false),
    bannerCodeConfiguredFlag: parseEnvBoolean(env.VITE_ADSTERRA_BANNER_CODE_CONFIGURED, false),
  };
}

/**
 * ============================================================================
 * ADSTERRA PUBLISHER SCRIPT INSERTION POINTS (LIVE MODE ONLY)
 * ============================================================================
 * Leave blank until your Adsterra publisher tags are approved and ready.
 * Never invent keys, container IDs, or URLs.
 *
 * When ready for LIVE MODE:
 * 1. Insert your exact Adsterra Native Banner parameters under `ADSTERRA_PUBLISHER_CODES.native`.
 * 2. Insert your exact Adsterra Display Banner `key` and `invokeSrc` per slot under `ADSTERRA_PUBLISHER_CODES.banners`.
 * 3. Set VITE_ADSTERRA_NATIVE_CODE_CONFIGURED=true / VITE_ADSTERRA_BANNER_CODE_CONFIGURED=true
 *    and VITE_ADSTERRA_MODE=LIVE in Vercel Environment Variables, then redeploy.
 * ============================================================================
 */
export const ADSTERRA_PUBLISHER_CODES: {
  native: AdsterraNativeCodeConfig;
  banners: Record<AdsterraBannerSize, AdsterraBannerDimensionSpec>;
} = {
  native: {
    /* [INSERT ACTUAL ADSTERRA NATIVE BANNER SCRIPT HERE] */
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
      placementContext: 'Desktop primary content header & navigation rail',
      /* [INSERT ACTUAL ADSTERRA STANDARD BANNER SCRIPT HERE] - 728x90 */
      key: '',
      invokeSrc: '',
      params: {},
    },
    '468x60': {
      size: '468x60',
      width: 468,
      height: 60,
      label: 'Medium Banner',
      placementContext: 'Tablet & compact desktop viewport',
      /* [INSERT ACTUAL ADSTERRA STANDARD BANNER SCRIPT HERE] - 468x60 */
      key: '',
      invokeSrc: '',
      params: {},
    },
    '320x50': {
      size: '320x50',
      width: 320,
      height: 50,
      label: 'Mobile Banner',
      placementContext: 'Mobile viewport below tool navigation',
      /* [INSERT ACTUAL ADSTERRA STANDARD BANNER SCRIPT HERE] - 320x50 */
      key: '',
      invokeSrc: '',
      params: {},
    },
    '300x250': {
      size: '300x250',
      width: 300,
      height: 250,
      label: 'Medium Rectangle',
      placementContext: 'Balanced card / secondary slot',
      /* [INSERT ACTUAL ADSTERRA STANDARD BANNER SCRIPT HERE] - 300x250 */
      key: '',
      invokeSrc: '',
      params: {},
    },
  },
};

function isValidHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.includes('INSERT ACTUAL ADSTERRA')) return false;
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

export function loadAdsterraAdminOverrides(): AdsterraAdminOverrides {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ADMIN_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const overrides: AdsterraAdminOverrides = {};
    if (parsed.mode === 'TEST' || parsed.mode === 'LIVE') {
      overrides.mode = parsed.mode;
    }
    if (typeof parsed.nativeEnabled === 'boolean') {
      overrides.nativeEnabled = parsed.nativeEnabled;
    }
    if (typeof parsed.bannerEnabled === 'boolean') {
      overrides.bannerEnabled = parsed.bannerEnabled;
    }
    return overrides;
  } catch {
    return {};
  }
}

export function saveAdsterraAdminOverrides(overrides: AdsterraAdminOverrides): void {
  if (typeof window === 'undefined') return;
  try {
    if (
      overrides.mode === undefined &&
      overrides.nativeEnabled === undefined &&
      overrides.bannerEnabled === undefined
    ) {
      window.localStorage.removeItem(ADMIN_OVERRIDES_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(ADMIN_OVERRIDES_STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // Ignore storage access errors
  }
}

export function clearAdsterraAdminOverrides(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(ADMIN_OVERRIDES_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function resolveBannerSizeForViewport(viewportWidth: number): AdsterraBannerSize {
  if (viewportWidth >= 1024) return '728x90';
  if (viewportWidth >= 520) return '468x60';
  return '320x50';
}
