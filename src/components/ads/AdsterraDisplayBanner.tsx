import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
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
  size = '300x250',
  placement = 'tools-bottom-banner',
  label = 'Advertisement',
  isAdminPreview = false,
  className = '',
}) => {
  const rawInstanceId = useId();
  const cleanInstanceId = rawInstanceId.replace(/[^a-zA-Z0-9_-]/g, '');
  const wrapperContainerId = `adsterra-banner-wrap-${placement}-${cleanInstanceId}`;
  const slotMountId = `adsterra-banner-slot-${placement}-${cleanInstanceId}`;

  const { activeTool } = useApp();
  const {
    bannerMode,
    bannerEnabled,
    publisherConfig,
    isBannerSizeConfigured,
    isRouteAllowedForBanner,
    acquireBannerSlot,
    releaseBannerSlot,
    registerInjectedScript,
    unregisterInjectedScript,
    reportSlotBlocked,
  } = useAdsterra();

  const [resolvedSize, setResolvedSize] = useState<AdsterraBannerSize>(() => {
    if (size !== 'responsive') return size;
    if (typeof window === 'undefined') return '300x250';
    return resolveBannerSizeForViewport(window.innerWidth, publisherConfig);
  });

  const mountRef = useRef<HTMLDivElement | null>(null);
  const injectedSignatureRef = useRef<string | null>(null);
  const [hasSlotOwnership, setHasSlotOwnership] = useState(true);
  const [isBlockedOrFailed, setIsBlockedOrFailed] = useState(false);

  const routePermitted = isAdminPreview || isRouteAllowedForBanner(activeTool);

  // Enforce max 1 Standard Display Banner in public page areas simultaneously (prevents duplicates & window.atOptions collisions)
  useEffect(() => {
    if (isAdminPreview) {
      setHasSlotOwnership(true);
      return;
    }
    if (!routePermitted || !bannerEnabled) return;
    const acquired = acquireBannerSlot(rawInstanceId);
    setHasSlotOwnership(acquired);
    return () => {
      releaseBannerSlot(rawInstanceId);
    };
  }, [isAdminPreview, routePermitted, bannerEnabled, rawInstanceId, acquireBannerSlot, releaseBannerSlot]);

  useEffect(() => {
    if (size !== 'responsive') {
      setResolvedSize(size);
      return;
    }

    const updateSize = () => {
      const next = resolveBannerSizeForViewport(window.innerWidth, publisherConfig);
      setResolvedSize((prev) => (prev === next ? prev : next));
    };

    updateSize();
    window.addEventListener('resize', updateSize, { passive: true });
    return () => window.removeEventListener('resize', updateSize);
  }, [size, publisherConfig]);

  const sizeConfigured = isBannerSizeConfigured(resolvedSize);
  const spec = publisherConfig.banners[resolvedSize];
  const paramsJson = useMemo(() => JSON.stringify(spec.params || {}), [spec.params]);

  // LIVE MODE script injection (stable signature prevents repeated script injection across React renders)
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
      injectedSignatureRef.current = null;
      unregisterInjectedScript(slotKey);
      if (mountRef.current) {
        mountRef.current.innerHTML = '';
      }
      return;
    }

    const hostEl = mountRef.current;
    if (!hostEl || !spec.key || !spec.invokeSrc) return;

    const signature = `${slotKey}|${spec.key}|${spec.invokeSrc}|${spec.width}x${spec.height}|${spec.format}|${paramsJson}`;
    if (
      injectedSignatureRef.current === signature &&
      hostEl.querySelector(`script[data-adsterra-slot="${slotKey}"]`)
    ) {
      return;
    }

    // Clear any stray scripts sharing the same invokeSrc so duplicate scripts cannot occur
    document.querySelectorAll<HTMLScriptElement>('script[data-adsterra-slot]').forEach((node) => {
      if (node.src === spec.invokeSrc && node.parentNode) {
        node.parentNode.removeChild(node);
      }
    });

    hostEl.innerHTML = '';

    // Exact Adsterra Standard Banner configuration
    window.atOptions = {
      key: spec.key,
      format: spec.format || 'iframe',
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
    }, 6500);

    hostEl.appendChild(script);
    registerInjectedScript(slotKey, script);
    injectedSignatureRef.current = signature;

    return () => {
      window.clearTimeout(blockerCheckTimer);
      injectedSignatureRef.current = null;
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
    spec.format,
    spec.invokeSrc,
    paramsJson,
    registerInjectedScript,
    unregisterInjectedScript,
    reportSlotBlocked,
  ]);

  if (!routePermitted || !bannerEnabled || !hasSlotOwnership) {
    return null;
  }

  if (bannerMode === 'TEST') {
    return (
      <AdsterraBannerTestPreview
        size={resolvedSize}
        placement={placement}
        className={className}
      />
    );
  }

  if (!sizeConfigured) {
    return null;
  }

  if (isBlockedOrFailed && !isAdminPreview) {
    return null;
  }

  return (
    <AdsterraAdContainer
      containerId={wrapperContainerId}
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
            id={slotMountId}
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
