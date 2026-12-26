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
  ADSTERRA_BLOCKED_ROUTES,
  AdsterraAdminOverrides,
  AdsterraBannerSize,
  AdsterraEnvDefaults,
  AdsterraMode,
  clearAdsterraAdminOverrides,
  getAdsterraEnvDefaults,
  getConfiguredBannerSizes,
  hasBannerPublisherScript,
  hasNativePublisherScript,
  loadAdsterraAdminOverrides,
  saveAdsterraAdminOverrides,
} from '../config/adsterra';

interface AdsterraContextValue {
  mode: AdsterraMode;
  envDefaults: AdsterraEnvDefaults;
  hasAdminOverrides: boolean;
  nativeEnabled: boolean;
  bannerEnabled: boolean;
  /** True only when both VITE_ADSTERRA_NATIVE_CODE_CONFIGURED=true and real script code exist */
  nativeConfigured: boolean;
  /** True only when VITE_ADSTERRA_BANNER_CODE_CONFIGURED=true and at least one real banner slot code exists */
  bannerConfigured: boolean;
  isBannerSizeConfigured: (size: AdsterraBannerSize) => boolean;
  configuredBannerSizes: AdsterraBannerSize[];
  nativeCodePresent: boolean;
  bannerCodePresent: boolean;
  blockedSlots: Record<string, boolean>;
  reportSlotBlocked: (slotId: string, blocked: boolean) => void;
  setAdminMode: (mode: AdsterraMode) => void;
  setNativeEnabled: (enabled: boolean) => void;
  setBannerEnabled: (enabled: boolean) => void;
  resetAdminOverrides: () => void;
  isRouteAllowedForAds: (routeId: string) => boolean;
  /** Ensures at most one Native Banner mounts on any page simultaneously */
  acquireNativeSlot: (instanceId: string) => boolean;
  releaseNativeSlot: (instanceId: string) => void;
  /** Prevents duplicate script tag injections across React navigation */
  registerInjectedScript: (scriptKey: string, scriptEl: HTMLScriptElement) => void;
  unregisterInjectedScript: (scriptKey: string) => void;
  cleanupAllLiveScripts: () => void;
}

const AdsterraContext = createContext<AdsterraContextValue | undefined>(undefined);

declare global {
  interface Window {
    atOptions?: Record<string, unknown>;
  }
}

export const AdsterraProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const envDefaults = useMemo(() => getAdsterraEnvDefaults(), []);
  const [overrides, setOverrides] = useState<AdsterraAdminOverrides>(() =>
    loadAdsterraAdminOverrides()
  );
  const [blockedSlots, setBlockedSlots] = useState<Record<string, boolean>>({});

  // Singleton tracking for duplicate prevention across React navigation & re-renders
  const injectedScriptsRef = useRef<Map<string, HTMLScriptElement>>(new Map());
  const activeNativeInstanceRef = useRef<string | null>(null);

  const mode: AdsterraMode = overrides.mode ?? envDefaults.mode;
  const nativeEnabled = overrides.nativeEnabled ?? envDefaults.nativeEnabled;
  const bannerEnabled = overrides.bannerEnabled ?? envDefaults.bannerEnabled;

  const nativeCodePresent = useMemo(() => hasNativePublisherScript(), []);
  const configuredBannerSizes = useMemo(() => getConfiguredBannerSizes(), []);
  const bannerCodePresent = configuredBannerSizes.length > 0;

  const nativeConfigured = envDefaults.nativeCodeConfiguredFlag && nativeCodePresent;
  const bannerConfigured = envDefaults.bannerCodeConfiguredFlag && bannerCodePresent;

  const hasAdminOverrides =
    overrides.mode !== undefined ||
    overrides.nativeEnabled !== undefined ||
    overrides.bannerEnabled !== undefined;

  const isBannerSizeConfigured = useCallback(
    (size: AdsterraBannerSize) =>
      envDefaults.bannerCodeConfiguredFlag && hasBannerPublisherScript(size),
    [envDefaults.bannerCodeConfiguredFlag]
  );

  const reportSlotBlocked = useCallback((slotId: string, blocked: boolean) => {
    setBlockedSlots((prev) => {
      if (Boolean(prev[slotId]) === blocked) return prev;
      return { ...prev, [slotId]: blocked };
    });
  }, []);

  const updateOverrides = useCallback((updater: (prev: AdsterraAdminOverrides) => AdsterraAdminOverrides) => {
    setOverrides((prev) => {
      const next = updater(prev);
      saveAdsterraAdminOverrides(next);
      return next;
    });
  }, []);

  const setAdminMode = useCallback(
    (nextMode: AdsterraMode) => {
      updateOverrides((prev) => ({
        ...prev,
        mode: nextMode === envDefaults.mode ? undefined : nextMode,
      }));
    },
    [envDefaults.mode, updateOverrides]
  );

  const setNativeEnabled = useCallback(
    (enabled: boolean) => {
      updateOverrides((prev) => ({
        ...prev,
        nativeEnabled: enabled === envDefaults.nativeEnabled ? undefined : enabled,
      }));
    },
    [envDefaults.nativeEnabled, updateOverrides]
  );

  const setBannerEnabled = useCallback(
    (enabled: boolean) => {
      updateOverrides((prev) => ({
        ...prev,
        bannerEnabled: enabled === envDefaults.bannerEnabled ? undefined : enabled,
      }));
    },
    [envDefaults.bannerEnabled, updateOverrides]
  );

  const resetAdminOverrides = useCallback(() => {
    clearAdsterraAdminOverrides();
    setOverrides({});
  }, []);

  const isRouteAllowedForAds = useCallback((routeId: string) => {
    if (ADSTERRA_BLOCKED_ROUTES.has(routeId)) return false;
    return ADSTERRA_ALLOWED_ROUTES.has(routeId);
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

  const registerInjectedScript = useCallback((scriptKey: string, scriptEl: HTMLScriptElement) => {
    const existing = injectedScriptsRef.current.get(scriptKey);
    if (existing && existing !== scriptEl && existing.parentNode) {
      existing.parentNode.removeChild(existing);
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

  const cleanupAllLiveScripts = useCallback(() => {
    injectedScriptsRef.current.forEach((scriptEl) => {
      if (scriptEl.parentNode) {
        scriptEl.parentNode.removeChild(scriptEl);
      }
    });
    injectedScriptsRef.current.clear();

    if (typeof window !== 'undefined' && 'atOptions' in window) {
      try {
        delete window.atOptions;
      } catch {
        window.atOptions = undefined;
      }
    }
  }, []);

  // Ensure zero live scripts persist when switching back to TEST mode
  useEffect(() => {
    if (mode !== 'LIVE') {
      cleanupAllLiveScripts();
    }
  }, [mode, cleanupAllLiveScripts]);

  // Keep cross-tab admin overrides synchronized cleanly
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'vidoclip_adsterra_admin_overrides') {
        setOverrides(loadAdsterraAdminOverrides());
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const value = useMemo<AdsterraContextValue>(
    () => ({
      mode,
      envDefaults,
      hasAdminOverrides,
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
      setAdminMode,
      setNativeEnabled,
      setBannerEnabled,
      resetAdminOverrides,
      isRouteAllowedForAds,
      acquireNativeSlot,
      releaseNativeSlot,
      registerInjectedScript,
      unregisterInjectedScript,
      cleanupAllLiveScripts,
    }),
    [
      mode,
      envDefaults,
      hasAdminOverrides,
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
      setAdminMode,
      setNativeEnabled,
      setBannerEnabled,
      resetAdminOverrides,
      isRouteAllowedForAds,
      acquireNativeSlot,
      releaseNativeSlot,
      registerInjectedScript,
      unregisterInjectedScript,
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
