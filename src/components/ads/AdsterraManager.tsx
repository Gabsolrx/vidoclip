import React, { useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useAdsterra } from '../../context/AdsterraContext';

/**
 * Central lifecycle supervisor for Vidoclip Adsterra placements.
 * Cleans up injected scripts when navigating onto blocked routes (auth/admin)
 * or unauthenticated protected screens, preventing script leaks and duplicate impressions.
 */
export const AdsterraManager: React.FC = () => {
  const { activeTool, user } = useApp();
  const {
    isRouteAllowedForAds,
    isRouteAllowedForNative,
    isRouteAllowedForBanner,
    cleanupLiveScriptsByPrefix,
    cleanupAllLiveScripts,
  } = useAdsterra();

  useEffect(() => {
    if (!isRouteAllowedForAds(activeTool)) {
      cleanupAllLiveScripts();
      return;
    }
    if (!isRouteAllowedForNative(activeTool)) {
      cleanupLiveScriptsByPrefix('native:');
    }
    if (!isRouteAllowedForBanner(activeTool)) {
      cleanupLiveScriptsByPrefix('banner:');
    }
  }, [
    activeTool,
    user,
    isRouteAllowedForAds,
    isRouteAllowedForNative,
    isRouteAllowedForBanner,
    cleanupLiveScriptsByPrefix,
    cleanupAllLiveScripts,
  ]);

  return null;
};

export { AdsterraAdContainer } from './AdsterraAdContainer';
export { AdsterraPlacement } from './AdsterraPlacement';
export { AdsterraNativeBanner } from './AdsterraNativeBanner';
export { AdsterraDisplayBanner } from './AdsterraDisplayBanner';
export { AdsterraNativeTestPreview } from './AdsterraNativeTestPreview';
export { AdsterraBannerTestPreview } from './AdsterraBannerTestPreview';
