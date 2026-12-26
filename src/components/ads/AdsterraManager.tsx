import React, { useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useAdsterra } from '../../context/AdsterraContext';

/**
 * Central lifecycle supervisor for Vidoclip Adsterra placements.
 * Cleans up injected scripts when navigating onto tool/auth/admin routes
 * where ads must never appear, preventing script leaks and duplicate impressions.
 */
export const AdsterraManager: React.FC = () => {
  const { activeTool, user } = useApp();
  const { isRouteAllowedForAds, cleanupAllLiveScripts } = useAdsterra();

  useEffect(() => {
    if (!isRouteAllowedForAds(activeTool)) {
      cleanupAllLiveScripts();
    }
  }, [activeTool, user, isRouteAllowedForAds, cleanupAllLiveScripts]);

  return null;
};

export { AdsterraAdContainer } from './AdsterraAdContainer';
export { AdsterraNativeBanner } from './AdsterraNativeBanner';
export { AdsterraDisplayBanner } from './AdsterraDisplayBanner';
export { AdsterraNativeTestPreview } from './AdsterraNativeTestPreview';
export { AdsterraBannerTestPreview } from './AdsterraBannerTestPreview';
