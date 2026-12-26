import React, { useEffect, useId, useRef, useState } from 'react';
import {
  ADSTERRA_PUBLISHER_CODES,
  AdsterraBannerSize,
  AdsterraResponsiveVariant,
  resolveBannerSizeForViewport,
} from '../../config/adsterra';
import { useApp } from '../../context/AppContext';
import { useAdsterra } from '../../context/AdsterraContext';
import { AdsterraAdContainer } from './AdsterraAdContainer';
import { AdsterraBannerTestPreview } from './AdsterraBannerTestPreview';

interface AdsterraDisplayBannerProps {
  size?: AdsterraResponsiveVariant;
  placement?: string;
  label?: 'Sponsored' | 'Advertisement';
  isAdminPreview?: boolean;
  className?: string;
}

export const AdsterraDisplayBanner: React.FC<AdsterraDisplayBannerProps> = ({
  size = 'responsive',
  placement = 'site-footer-banner',
  label = 'Advertisement',
  isAdminPreview = false,
  className = '',
}) => {
  const instanceId = useId();
  const { activeTool } = useApp();
  const {
    bannerMode,
    bannerEnabled,
    isBannerSizeConfigured,
    isRouteAllowedForAds,
    acquireBannerSlot,
    releaseBannerSlot,
    registerInjectedScript,
    unregisterInjectedScript,
    reportSlotBlocked,
  } = useAdsterra();

  const [resolvedSize, setResolvedSize] = useState<AdsterraBannerSize>(() => {
    if (size !== 'responsive') return size;
    if (typeof window === 'undefined') return '728x90';
    return resolveBannerSizeForViewport(window.innerWidth);
  });

  const mountRef = useRef<HTMLDivElement | null>(null);
  const [hasSlotOwnership, setHasSlotOwnership] = useState(true);
  const [isBlockedOrFailed, setIsBlockedOrFailed] = useState(false);

  const routePermitted = isAdminPreview || isRouteAllowedForAds(activeTool);

  // Enforce max 1 Standard Display Banner in public page areas simultaneously (prevents duplicates & window.atOptions collisions)
  useEffect(() => {
    if (isAdminPreview) {
      setHasSlotOwnership(true);
      return;
    }
    if (!routePermitted || !bannerEnabled) return;
    const acquired = acquireBannerSlot(instanceId);
    setHasSlotOwnership(acquired);
    return () => {
      releaseBannerSlot(instanceId);
    };
  }, [isAdminPreview, routePermitted, bannerEnabled, instanceId, acquireBannerSlot, releaseBannerSlot]);

  // Sync responsive dimension cleanly when viewport crosses desktop/tablet/mobile thresholds
  useEffect(() => {
    if (size !== 'responsive') {
      setResolvedSize(size);
      return;
    }

    const updateSize = () => {
      const next = resolveBannerSizeForViewport(window.innerWidth);
      setResolvedSize((prev) => (prev === next ? prev : next));
    };

    updateSize();
    window.addEventListener('resize', updateSize, { passive: true });
    return () => window.removeEventListener('resize', updateSize);
  }, [size]);

  const sizeConfigured = isBannerSizeConfigured(resolvedSize);
  const spec = ADSTERRA_PUBLISHER_CODES.banners[resolvedSize];

  // LIVE MODE script injection for active banner size
  useEffect(() => {
    const slotKey = `banner:${placement}:${resolvedSize}`;
    setIsBlockedOrFailed(false);

    if (
      bannerMode !== 'LIVE' ||
      !bannerEnabled ||
      !sizeConfigured ||
      !routePermitted ||
      !hasSlotOwnership
    ) {
      unregisterInjectedScript(slotKey);
      if (mountRef.current) {
        mountRef.current.innerHTML = '';
      }
      return;
    }

    const hostEl = mountRef.current;
    if (!hostEl) return;

    hostEl.innerHTML = '';

    // Set exact Adsterra atOptions configuration without distorting parameters
    window.atOptions = {
      key: spec.key,
      format: 'iframe',
      height: spec.height,
      width: spec.width,
      params: spec.params || {},
    };

    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.async = true;
    script.src = spec.invokeSrc;
    script.dataset.adsterraSlot = slotKey;

    let loaded = false;
    script.onload = () => {
      loaded = true;
      reportSlotBlocked(slotKey, false);
    };
    script.onerror = () => {
      setIsBlockedOrFailed(true);
      reportSlotBlocked(slotKey, true);
    };

    const blockerCheckTimer = window.setTimeout(() => {
      if (!loaded && hostEl.querySelector('iframe') === null) {
        setIsBlockedOrFailed(true);
        reportSlotBlocked(slotKey, true);
      }
    }, 4500);

    hostEl.appendChild(script);
    registerInjectedScript(slotKey, script);

    return () => {
      window.clearTimeout(blockerCheckTimer);
      unregisterInjectedScript(slotKey);
      if (hostEl) {
        hostEl.innerHTML = '';
      }
    };
  }, [
    bannerMode,
    bannerEnabled,
    sizeConfigured,
    routePermitted,
    hasSlotOwnership,
    placement,
    resolvedSize,
    spec.key,
    spec.height,
    spec.width,
    spec.params,
    spec.invokeSrc,
    registerInjectedScript,
    unregisterInjectedScript,
    reportSlotBlocked,
  ]);

  if (!routePermitted || !bannerEnabled || !hasSlotOwnership) {
    return null;
  }

  // TEST MODE: never load Adsterra publisher scripts
  if (bannerMode === 'TEST') {
    return (
      <AdsterraBannerTestPreview
        size={resolvedSize}
        placement={placement}
        className={className}
      />
    );
  }

  // LIVE MODE: if publisher script for this size is not configured
  if (!sizeConfigured) {
    if (!isAdminPreview) {
      return null;
    }
    return (
      <AdsterraAdContainer
        mode="LIVE"
        placement={placement}
        formatLabel={`Standard Banner (${spec.label})`}
        dimensionsLabel={`${spec.width} × ${spec.height} px · Code Pending`}
        minHeightPx={spec.height}
        liveLabel={label}
        className={className}
      >
        <div className="text-center space-y-1 py-2">
          <p className="text-xs font-semibold text-amber-300">
            LIVE Mode Active — Standard Banner ({resolvedSize}) Publisher Code Pending
          </p>
          <p className="text-[11px] text-slate-400">
            Insert your <code className="font-mono text-cyan-300">{resolvedSize}</code> parameters at{' '}
            <code className="font-mono text-cyan-300">[STANDARD BANNER ADSTERRA PUBLISHER CODE]</code> inside{' '}
            <code className="font-mono text-cyan-300">src/config/adsterra.ts</code>.
          </p>
        </div>
      </AdsterraAdContainer>
    );
  }

  // LIVE MODE: graceful collapse if blocked on public pages
  if (isBlockedOrFailed && !isAdminPreview) {
    return null;
  }

  return (
    <AdsterraAdContainer
      mode="LIVE"
      placement={placement}
      formatLabel={`Standard Banner (${spec.label})`}
      dimensionsLabel={`${spec.width} × ${spec.height} px`}
      minHeightPx={spec.height}
      liveLabel={label}
      className={className}
    >
      {isBlockedOrFailed && isAdminPreview ? (
        <p className="text-xs text-slate-400 py-3 text-center">
          Standard Banner script blocked or unavailable in this browser session.
        </p>
      ) : (
        <div className="w-full overflow-x-auto flex justify-center">
          <div
            ref={mountRef}
            style={{
              width: `${spec.width}px`,
              height: `${spec.height}px`,
            }}
            className="shrink-0 overflow-hidden flex items-center justify-center"
          />
        </div>
      )}
    </AdsterraAdContainer>
  );
};
