import React, { useEffect, useId, useRef, useState } from 'react';
import { ADSTERRA_PUBLISHER_CODES } from '../../config/adsterra';
import { useApp } from '../../context/AppContext';
import { useAdsterra } from '../../context/AdsterraContext';
import { AdsterraAdContainer } from './AdsterraAdContainer';
import { AdsterraNativeTestPreview } from './AdsterraNativeTestPreview';

interface AdsterraNativeBannerProps {
  placement?: string;
  label?: 'Sponsored' | 'Advertisement';
  isAdminPreview?: boolean;
  className?: string;
}

export const AdsterraNativeBanner: React.FC<AdsterraNativeBannerProps> = ({
  placement = 'tools-below-recent-jobs',
  label = 'Sponsored',
  isAdminPreview = false,
  className = '',
}) => {
  const instanceId = useId();
  const { activeTool } = useApp();
  const {
    nativeMode,
    nativeEnabled,
    nativeConfigured,
    isRouteAllowedForNative,
    acquireNativeSlot,
    releaseNativeSlot,
    registerInjectedScript,
    unregisterInjectedScript,
    reportSlotBlocked,
  } = useAdsterra();

  const mountRef = useRef<HTMLDivElement | null>(null);
  const [hasSlotOwnership, setHasSlotOwnership] = useState(true);
  const [isBlockedOrFailed, setIsBlockedOrFailed] = useState(false);

  const routePermitted = isAdminPreview || isRouteAllowedForNative(activeTool);

  // Enforce max 1 Native Banner block on any page simultaneously (outside admin preview)
  useEffect(() => {
    if (isAdminPreview) {
      setHasSlotOwnership(true);
      return;
    }
    if (!routePermitted || !nativeEnabled) return;
    const acquired = acquireNativeSlot(instanceId);
    setHasSlotOwnership(acquired);
    return () => {
      releaseNativeSlot(instanceId);
    };
  }, [isAdminPreview, routePermitted, nativeEnabled, instanceId, acquireNativeSlot, releaseNativeSlot]);

  // LIVE MODE script injection (only runs when nativeMode === 'LIVE', enabled, configured, and permitted)
  useEffect(() => {
    const slotKey = `native:${placement}`;
    setIsBlockedOrFailed(false);

    if (
      nativeMode !== 'LIVE' ||
      !nativeEnabled ||
      !nativeConfigured ||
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
    const { containerId, scriptSrc, async: isAsync, dataCfAsync } = ADSTERRA_PUBLISHER_CODES.native;

    const adTarget = document.createElement('div');
    adTarget.id = containerId;
    hostEl.appendChild(adTarget);

    const script = document.createElement('script');
    script.async = isAsync;
    script.src = scriptSrc;
    if (dataCfAsync) {
      script.setAttribute('data-cfasync', dataCfAsync);
    }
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
      if (!loaded && adTarget.childElementCount === 0 && adTarget.textContent?.trim() === '') {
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
    nativeMode,
    nativeEnabled,
    nativeConfigured,
    routePermitted,
    hasSlotOwnership,
    placement,
    registerInjectedScript,
    unregisterInjectedScript,
    reportSlotBlocked,
  ]);

  if (!routePermitted || !nativeEnabled || !hasSlotOwnership) {
    return null;
  }

  // TEST MODE: never load real scripts, show simulated Native Banner preview
  if (nativeMode === 'TEST') {
    return <AdsterraNativeTestPreview placement={placement} className={className} />;
  }

  // LIVE MODE: if publisher script is not inserted yet
  if (!nativeConfigured) {
    if (!isAdminPreview) {
      return null;
    }
    return (
      <AdsterraAdContainer
        mode="LIVE"
        placement={placement}
        formatLabel="Native Banner"
        dimensionsLabel="Code Pending"
        minHeightPx={96}
        liveLabel={label}
        className={className}
      >
        <div className="text-center space-y-1 py-2">
          <p className="text-xs font-semibold text-amber-300">
            LIVE Mode Active — Native Banner Publisher Code Pending
          </p>
          <p className="text-[11px] text-slate-400">
            Insert your real Adsterra Native Banner parameters at{' '}
            <code className="font-mono text-cyan-300">[NATIVE BANNER ADSTERRA PUBLISHER CODE]</code> inside{' '}
            <code className="font-mono text-cyan-300">src/config/adsterra.ts</code>.
          </p>
        </div>
      </AdsterraAdContainer>
    );
  }

  // LIVE MODE: if ad blocker prevented the script on public pages, collapse gracefully
  if (isBlockedOrFailed && !isAdminPreview) {
    return null;
  }

  return (
    <AdsterraAdContainer
      mode="LIVE"
      placement={placement}
      formatLabel="Native Banner"
      liveLabel={label}
      minHeightPx={110}
      className={className}
    >
      {isBlockedOrFailed && isAdminPreview ? (
        <p className="text-xs text-slate-400 py-4 text-center">
          Native ad script blocked or unavailable in this browser session (graceful fallback active).
        </p>
      ) : (
        <div ref={mountRef} className="w-full min-h-[90px]" />
      )}
    </AdsterraAdContainer>
  );
};
