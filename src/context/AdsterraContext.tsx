import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ADSTERRA_ALLOWED_ROUTES,
  ADSTERRA_BANNER_TOOL_ROUTES,
  ADSTERRA_BLOCKED_ROUTES,
  ADSTERRA_NATIVE_ROUTES,
  AdsterraBannerSize,
  AdsterraEnvDefaults,
  AdsterraMode,
  AdsterraResolvedPublisherConfig,
  AdsterraServerSettings,
  buildResolvedPublisherConfig,
  getAdsterraEnvDefaults,
  getConfiguredBannerSizes,
  hasBannerPublisherScript,
  hasNativePublisherScript,
  normalizeAdsterraMode,
} from '../config/adsterra';
import { apiFetch, fetchPlatformConfigCached } from '../config/api';

interface UpdateAdSettingsInput {
  mode?: AdsterraMode;
  nativeMode?: AdsterraMode;
  bannerMode?: AdsterraMode;
  nativeEnabled?: boolean;
  bannerEnabled?: boolean;
  resetToDefaults?: boolean;
}

interface AdsterraContextValue {
  nativeMode: AdsterraMode;
  bannerMode: AdsterraMode;
  envDefaults: AdsterraEnvDefaults;
  publisherConfig: AdsterraResolvedPublisherConfig;
  hasAdminOverrides: boolean;
  isSavingAdSettings: boolean;
  adSettingsUpdatedAt: string | null;
  nativeEnabled: boolean;
  bannerEnabled: boolean;
  /** True only when real Native Banner publisher code is configured */
  nativeConfigured: boolean;
  /** True only when at least one real Standard Display Banner slot code is configured */
  bannerConfigured: boolean;
  isBannerSizeConfigured: (size: AdsterraBannerSize) => boolean;
  configuredBannerSizes: AdsterraBannerSize[];
  nativeCodePresent: boolean;
  bannerCodePresent: boolean;
  blockedSlots: Record<string, boolean>;
  reportSlotBlocked: (slotId: string, blocked: boolean) => void;
  refreshAdSettings: () => Promise<void>;
  applyServerAdSettings: (settings: AdsterraServerSettings) => void;
  updateAdminAdSettings: (
    patch: UpdateAdSettingsInput
  ) => Promise<{ success: boolean; error?: string; syncedToSupabase?: boolean }>;
  setNativeMode: (mode: AdsterraMode) => Promise<{ success: boolean; error?: string }>;
  setBannerMode: (mode: AdsterraMode) => Promise<{ success: boolean; error?: string }>;
  setNativeEnabled: (enabled: boolean) => Promise<{ success: boolean; error?: string }>;
  setBannerEnabled: (enabled: boolean) => Promise<{ success: boolean; error?: string }>;
  resetAdminOverrides: () => Promise<{ success: boolean; error?: string }>;
  isRouteAllowedForAds: (routeId: string) => boolean;
  isRouteAllowedForNative: (routeId: string) => boolean;
  isRouteAllowedForBanner: (routeId: string) => boolean;
  /** Ensures at most one Native Banner mounts on any page simultaneously */
  acquireNativeSlot: (instanceId: string) => boolean;
  releaseNativeSlot: (instanceId: string) => void;
  /** Ensures at most one Standard Display Banner mounts simultaneously */
  acquireBannerSlot: (instanceId: string) => boolean;
  releaseBannerSlot: (instanceId: string) => void;
  /** Prevents duplicate script tag injections across React navigation */
  registerInjectedScript: (scriptKey: string, scriptEl: HTMLScriptElement) => void;
  unregisterInjectedScript: (scriptKey: string) => void;
  cleanupLiveScriptsByPrefix: (prefix: 'native:' | 'banner:' | 'all') => void;
  cleanupAllLiveScripts: () => void;
}

const AdsterraContext = createContext<AdsterraContextValue | undefined>(undefined);
const AD_SYNC_PING_KEY = 'vidoclip_ad_settings_sync_ping';

declare global {
  interface Window {
    atOptions?: Record<string, unknown>;
  }
}

function broadcastAdSettingsUpdated() {
  try {
    window.dispatchEvent(new CustomEvent('vidoclip_ad_settings_updated'));
    window.localStorage.setItem(AD_SYNC_PING_KEY, String(Date.now()));
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('vidoclip_ad_channel');
      ch.postMessage({ updatedAt: Date.now() });
      ch.close();
    }
  } catch {
    // Ignore cross-tab notification errors
  }
}

export const AdsterraProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const envDefaults = useMemo(() => getAdsterraEnvDefaults(), []);
  const [serverSettings, setServerSettings] = useState<AdsterraServerSettings | null>(null);
  const [isSavingAdSettings, setIsSavingAdSettings] = useState(false);
  const [blockedSlots, setBlockedSlots] = useState<Record<string, boolean>>({});

  // Singleton tracking for duplicate prevention across React navigation & re-renders
  const injectedScriptsRef = useRef<Map<string, HTMLScriptElement>>(new Map());
  const activeNativeInstanceRef = useRef<string | null>(null);
  const activeBannerInstanceRef = useRef<string | null>(null);

  const publisherConfig = useMemo<AdsterraResolvedPublisherConfig>(
    () =>
      buildResolvedPublisherConfig(
        serverSettings?.publisherCodes,
        serverSettings?.publisherCodesSource === 'backend_env'
      ),
    [serverSettings?.publisherCodes, serverSettings?.publisherCodesSource]
  );

  const hasAdminOverrides = Boolean(serverSettings?.overridden);
  const nativeMode: AdsterraMode = serverSettings
    ? normalizeAdsterraMode(serverSettings.nativeMode)
    : envDefaults.nativeMode;
  const bannerMode: AdsterraMode = serverSettings
    ? normalizeAdsterraMode(serverSettings.bannerMode)
    : envDefaults.bannerMode;
  const nativeEnabled = serverSettings
    ? Boolean(serverSettings.nativeEnabled)
    : envDefaults.nativeEnabled;
  const bannerEnabled = serverSettings
    ? Boolean(serverSettings.bannerEnabled)
    : envDefaults.bannerEnabled;
  const adSettingsUpdatedAt = serverSettings?.updatedAt || null;

  const nativeCodePresent = useMemo(
    () => hasNativePublisherScript(publisherConfig),
    [publisherConfig]
  );
  const configuredBannerSizes = useMemo(
    () => getConfiguredBannerSizes(publisherConfig),
    [publisherConfig]
  );
  const bannerCodePresent = configuredBannerSizes.length > 0;

  const nativeConfigured = nativeCodePresent;
  const bannerConfigured = bannerCodePresent;

  const applyServerAdSettings = useCallback((settings: AdsterraServerSettings) => {
    setServerSettings((prev) => ({
      nativeMode: normalizeAdsterraMode(settings.nativeMode),
      nativeEnabled: Boolean(settings.nativeEnabled),
      bannerMode: normalizeAdsterraMode(settings.bannerMode),
      bannerEnabled: Boolean(settings.bannerEnabled),
      overridden:
        typeof settings.overridden === 'boolean' ? settings.overridden : prev?.overridden ?? false,
      updatedAt: settings.updatedAt !== undefined ? settings.updatedAt : prev?.updatedAt ?? null,
      publisherCodes:
        settings.publisherCodes !== undefined ? settings.publisherCodes : prev?.publisherCodes,
      publisherCodesSource:
        settings.publisherCodesSource !== undefined
          ? settings.publisherCodesSource
          : prev?.publisherCodesSource,
    }));
  }, []);

  const refreshAdSettings = useCallback(
    async (forceRefresh: boolean = true) => {
      try {
        const cfg = (await fetchPlatformConfigCached(forceRefresh)) as {
          advertising?: AdsterraServerSettings;
        } | null;
        if (!cfg) return;
        if (cfg.advertising) {
          applyServerAdSettings(cfg.advertising);
        } else {
          setServerSettings(null);
        }
      } catch {
        // Fall back safely to resolved defaults
      }
    },
    [applyServerAdSettings]
  );

  useEffect(() => {
    void refreshAdSettings(false);

    const handleSync = () => {
      void refreshAdSettings(true);
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === AD_SYNC_PING_KEY) {
        void refreshAdSettings(true);
      }
    };

    window.addEventListener('vidoclip_ad_settings_updated', handleSync);
    window.addEventListener('storage', handleStorage);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('vidoclip_ad_channel');
        channel.onmessage = () => {
          void refreshAdSettings();
        };
      }
    } catch {
      // Ignore broadcast channel errors
    }

    return () => {
      window.removeEventListener('vidoclip_ad_settings_updated', handleSync);
      window.removeEventListener('storage', handleStorage);
      if (channel) {
        channel.close();
      }
    };
  }, [refreshAdSettings]);

  const isBannerSizeConfigured = useCallback(
    (size: AdsterraBannerSize) => hasBannerPublisherScript(size, publisherConfig),
    [publisherConfig]
  );

  const reportSlotBlocked = useCallback((slotId: string, blocked: boolean) => {
    setBlockedSlots((prev) => {
      if (Boolean(prev[slotId]) === blocked) return prev;
      return { ...prev, [slotId]: blocked };
    });
  }, []);

  const updateAdminAdSettings = useCallback(
    async (
      patch: UpdateAdSettingsInput
    ): Promise<{ success: boolean; error?: string; syncedToSupabase?: boolean }> => {
      setIsSavingAdSettings(true);
      try {
        const res = await apiFetch('/api/admin/advertising', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const payload = (await res.json().catch(() => null)) as {
          success?: boolean;
          error?: string;
          advertising?: AdsterraServerSettings;
          syncedToSupabase?: boolean;
        } | null;

        if (!res.ok || !payload?.success || !payload.advertising) {
          return {
            success: false,
            error: payload?.error || 'Could not update advertising settings.',
          };
        }

        if (patch.resetToDefaults) {
          await refreshAdSettings();
        } else {
          applyServerAdSettings(payload.advertising);
        }
        broadcastAdSettingsUpdated();
        return {
          success: true,
          syncedToSupabase: payload.syncedToSupabase,
        };
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Unable to reach backend to save settings.',
        };
      } finally {
        setIsSavingAdSettings(false);
      }
    },
    [applyServerAdSettings, refreshAdSettings]
  );

  const setNativeMode = useCallback(
    (nextMode: AdsterraMode) => updateAdminAdSettings({ nativeMode: nextMode }),
    [updateAdminAdSettings]
  );

  const setBannerMode = useCallback(
    (nextMode: AdsterraMode) => updateAdminAdSettings({ bannerMode: nextMode }),
    [updateAdminAdSettings]
  );

  const setNativeEnabled = useCallback(
    (enabled: boolean) => updateAdminAdSettings({ nativeEnabled: enabled }),
    [updateAdminAdSettings]
  );

  const setBannerEnabled = useCallback(
    (enabled: boolean) => updateAdminAdSettings({ bannerEnabled: enabled }),
    [updateAdminAdSettings]
  );

  const resetAdminOverrides = useCallback(
    () => updateAdminAdSettings({ resetToDefaults: true }),
    [updateAdminAdSettings]
  );

  const isRouteAllowedForAds = useCallback((routeId: string) => {
    if (ADSTERRA_BLOCKED_ROUTES.has(routeId)) return false;
    return ADSTERRA_ALLOWED_ROUTES.has(routeId);
  }, []);

  const isRouteAllowedForNative = useCallback((routeId: string) => {
    if (ADSTERRA_BLOCKED_ROUTES.has(routeId)) return false;
    return ADSTERRA_NATIVE_ROUTES.has(routeId);
  }, []);

  const isRouteAllowedForBanner = useCallback((routeId: string) => {
    if (ADSTERRA_BLOCKED_ROUTES.has(routeId)) return false;
    return ADSTERRA_BANNER_TOOL_ROUTES.has(routeId);
  }, []);

  const acquireNativeSlot = useCallback((instanceId: string) => {
    if (activeNativeInstanceRef.current === null || activeNativeInstanceRef.current === instanceId) {
      activeNativeInstanceRef.current = instanceId;
      return true;
    }
    return false;
  }, []);

  const releaseNativeSlot = useCallback((instanceId: string) => {
    if (activeNativeInstanceRef.current === instanceId) {
      activeNativeInstanceRef.current = null;
    }
  }, []);

  const acquireBannerSlot = useCallback((instanceId: string) => {
    if (activeBannerInstanceRef.current === null || activeBannerInstanceRef.current === instanceId) {
      activeBannerInstanceRef.current = instanceId;
      return true;
    }
    return false;
  }, []);

  const releaseBannerSlot = useCallback((instanceId: string) => {
    if (activeBannerInstanceRef.current === instanceId) {
      activeBannerInstanceRef.current = null;
    }
  }, []);

  const registerInjectedScript = useCallback((scriptKey: string, scriptEl: HTMLScriptElement) => {
    const existing = injectedScriptsRef.current.get(scriptKey);
    if (existing && existing !== scriptEl && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
    // Enforce zero duplicate scripts sharing the same src in the document
    if (typeof document !== 'undefined' && scriptEl.src) {
      document.querySelectorAll<HTMLScriptElement>('script[data-adsterra-slot]').forEach((node) => {
        if (node !== scriptEl && node.src === scriptEl.src && node.parentNode) {
          node.parentNode.removeChild(node);
        }
      });
    }
    injectedScriptsRef.current.set(scriptKey, scriptEl);
  }, []);

  const unregisterInjectedScript = useCallback((scriptKey: string) => {
    const existing = injectedScriptsRef.current.get(scriptKey);
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
    injectedScriptsRef.current.delete(scriptKey);
  }, []);

  const cleanupLiveScriptsByPrefix = useCallback((prefix: 'native:' | 'banner:' | 'all') => {
    injectedScriptsRef.current.forEach((scriptEl, key) => {
      if (prefix === 'all' || key.startsWith(prefix)) {
        if (scriptEl.parentNode) {
          scriptEl.parentNode.removeChild(scriptEl);
        }
        injectedScriptsRef.current.delete(key);
      }
    });

    if ((prefix === 'all' || prefix === 'banner:') && typeof window !== 'undefined' && 'atOptions' in window) {
      try {
        delete window.atOptions;
      } catch {
        window.atOptions = undefined;
      }
    }
  }, []);

  const cleanupAllLiveScripts = useCallback(() => {
    cleanupLiveScriptsByPrefix('all');
  }, [cleanupLiveScriptsByPrefix]);

  // Clean up only the matching format when its independent mode switches away from LIVE
  useEffect(() => {
    if (nativeMode !== 'LIVE' || !nativeEnabled) {
      cleanupLiveScriptsByPrefix('native:');
    }
  }, [nativeMode, nativeEnabled, cleanupLiveScriptsByPrefix]);

  useEffect(() => {
    if (bannerMode !== 'LIVE' || !bannerEnabled) {
      cleanupLiveScriptsByPrefix('banner:');
    }
  }, [bannerMode, bannerEnabled, cleanupLiveScriptsByPrefix]);

  const value = useMemo<AdsterraContextValue>(
    () => ({
      nativeMode,
      bannerMode,
      envDefaults,
      publisherConfig,
      hasAdminOverrides,
      isSavingAdSettings,
      adSettingsUpdatedAt,
      nativeEnabled,
      bannerEnabled,
      nativeConfigured,
      bannerConfigured,
      isBannerSizeConfigured,
      configuredBannerSizes,
      nativeCodePresent,
      bannerCodePresent,
      blockedSlots,
      reportSlotBlocked,
      refreshAdSettings,
      applyServerAdSettings,
      updateAdminAdSettings,
      setNativeMode,
      setBannerMode,
      setNativeEnabled,
      setBannerEnabled,
      resetAdminOverrides,
      isRouteAllowedForAds,
      isRouteAllowedForNative,
      isRouteAllowedForBanner,
      acquireNativeSlot,
      releaseNativeSlot,
      acquireBannerSlot,
      releaseBannerSlot,
      registerInjectedScript,
      unregisterInjectedScript,
      cleanupLiveScriptsByPrefix,
      cleanupAllLiveScripts,
    }),
    [
      nativeMode,
      bannerMode,
      envDefaults,
      publisherConfig,
      hasAdminOverrides,
      isSavingAdSettings,
      adSettingsUpdatedAt,
      nativeEnabled,
      bannerEnabled,
      nativeConfigured,
      bannerConfigured,
      isBannerSizeConfigured,
      configuredBannerSizes,
      nativeCodePresent,
      bannerCodePresent,
      blockedSlots,
      reportSlotBlocked,
      refreshAdSettings,
      applyServerAdSettings,
      updateAdminAdSettings,
      setNativeMode,
      setBannerMode,
      setNativeEnabled,
      setBannerEnabled,
      resetAdminOverrides,
      isRouteAllowedForAds,
      isRouteAllowedForNative,
      isRouteAllowedForBanner,
      acquireNativeSlot,
      releaseNativeSlot,
      acquireBannerSlot,
      releaseBannerSlot,
      registerInjectedScript,
      unregisterInjectedScript,
      cleanupLiveScriptsByPrefix,
      cleanupAllLiveScripts,
    ]
  );

  return <AdsterraContext.Provider value={value}>{children}</AdsterraContext.Provider>;
};

export function useAdsterra(): AdsterraContextValue {
  const ctx = useContext(AdsterraContext);
  if (!ctx) {
    throw new Error('useAdsterra must be used within an AdsterraProvider');
  }
  return ctx;
}
