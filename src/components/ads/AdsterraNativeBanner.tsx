import React, { useEffect, useId, useRef, useState } from 'react';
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
  const rawInstanceId = useId();
  const cleanInstanceId = rawInstanceId.replace(/[^a-zA-Z0-9_-]/g, '');
  const wrapperContainerId = `adsterra-native-wrap-${placement}-${cleanInstanceId}`;

  const { activeTool } = useApp();
  const {
    nativeMode,
    nativeEnabled,
    nativeConfigured,
    publisherConfig,
    isRouteAllowedForNative,
    acquireNativeSlot,
    releaseNativeSlot,
    registerInjectedScript,
    unregisterInjectedScript,
    reportSlotBlocked,
  } = useAdsterra();

  const mountRef = useRef<HTMLDivElement | null>(null);
  const injectedSignatureRef = useRef<string | null>(null);
  const [hasSlotOwnership, setHasSlotOwnership] = useState(true);
  const [isBlockedOrFailed, setIsBlockedOrFailed] = useState(false);

  const routePermitted = isAdminPreview || isRouteAllowedForNative(activeTool);
  const nativeSpec = publisherConfig.native;

  // Enforce max 1 Native Banner block on any page simultaneously (outside admin preview)
  useEffect(() => {
    if (isAdminPreview) {
      setHasSlotOwnership(true);
      return;
    }
    if (!routePermitted || !nativeEnabled) return;
    const acquired = acquireNativeSlot(rawInstanceId);
    setHasSlotOwnership(acquired);
    return () => {
      releaseNativeSlot(rawInstanceId);
    };
  }, [isAdminPreview, routePermitted, nativeEnabled, rawInstanceId, acquireNativeSlot, releaseNativeSlot]);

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
      injectedSignatureRef.current = null;
      unregisterInjectedScript(slotKey);
      if (mountRef.current) {
        mountRef.current.innerHTML = '';
      }
      return;
    }

    const hostEl = mountRef.current;
    if (!hostEl) return;

    const { containerId, scriptSrc, async: isAsync, fetchPriority, dataCfAsync } = nativeSpec;
    if (!containerId || !scriptSrc) return;

    const signature = `${slotKey}|${containerId}|${scriptSrc}`;
    if (
      injectedSignatureRef.current === signature &&
      hostEl.querySelector(`#${CSS.escape(containerId)}`) &&
      hostEl.querySelector(`script[data-adsterra-slot="${slotKey}"]`)
    ) {
      return;
    }

    // Remove any duplicate native containers or orphaned scripts elsewhere before injecting
    document.querySelectorAll(`#${CSS.escape(containerId)}`).forEach((node) => {
      if (!hostEl.contains(node) && node.parentNode) {
        node.parentNode.removeChild(node);
      }
    });
    document.querySelectorAll<HTMLScriptElement>('script[data-adsterra-slot]').forEach((node) => {
      if (node.src === scriptSrc && node.parentNode) {
        node.parentNode.removeChild(node);
      }
    });

    hostEl.innerHTML = '';

    const adTarget = document.createElement('div');
    adTarget.id = containerId;
    hostEl.appendChild(adTarget);

    const script = document.createElement('script');
    script.async = isAsync;
    script.setAttribute('fetchpriority', fetchPriority || 'high');
    if (dataCfAsync) {
      script.setAttribute('data-cfasync', dataCfAsync);
    }
    script.src = scriptSrc;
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
    nativeMode,
    nativeEnabled,
    nativeConfigured,
    routePermitted,
    hasSlotOwnership,
    placement,
    nativeSpec.containerId,
    nativeSpec.scriptSrc,
    nativeSpec.async,
    nativeSpec.fetchPriority,
    nativeSpec.dataCfAsync,
    registerInjectedScript,
    unregisterInjectedScript,
    reportSlotBlocked,
  ]);

  if (!routePermitted || !nativeEnabled || !hasSlotOwnership) {
    return null;
  }

  if (nativeMode === 'TEST') {
    return <AdsterraNativeTestPreview placement={placement} className={className} />;
  }

  if (!nativeConfigured) {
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
