import React from 'react';
import { AdsterraResponsiveVariant } from '../../config/adsterra';
import { useApp } from '../../context/AppContext';
import { useAdsterra } from '../../context/AdsterraContext';
import { AdsterraDisplayBanner } from './AdsterraDisplayBanner';
import { AdsterraNativeBanner } from './AdsterraNativeBanner';

interface AdsterraPlacementProps {
  type: 'native' | 'banner';
  placement: string;
  size?: AdsterraResponsiveVariant;
  label?: 'Sponsored' | 'Advertisement';
  isAdminPreview?: boolean;
  className?: string;
  adClassName?: string;
}

class AdsterraRenderErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch() {
    // Isolate any third-party ad failure so Vidoclip tools and layout keep functioning cleanly
  }

  render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

/**
 * Shared placement wrapper for Vidoclip website-wide Adsterra ads.
 * Handles route safety, independent format activation, zero-height collapse, and error containment.
 */
export const AdsterraPlacement: React.FC<AdsterraPlacementProps> = ({
  type,
  placement,
  size = '300x250',
  label,
  isAdminPreview = false,
  className = '',
  adClassName = '',
}) => {
  const { activeTool } = useApp();
  const {
    nativeEnabled,
    bannerEnabled,
    isRouteAllowedForNative,
    isRouteAllowedForBanner,
  } = useAdsterra();

  if (!isAdminPreview) {
    if (type === 'native' && (!nativeEnabled || !isRouteAllowedForNative(activeTool))) {
      return null;
    }
    if (type === 'banner' && (!bannerEnabled || !isRouteAllowedForBanner(activeTool))) {
      return null;
    }
  }

  return (
    <AdsterraRenderErrorBoundary>
      <div
        data-adsterra-placement-zone={placement}
        className={`w-full ${className}`.trim()}
      >
        {type === 'native' ? (
          <AdsterraNativeBanner
            placement={placement}
            label={label || 'Sponsored'}
            isAdminPreview={isAdminPreview}
            className={adClassName}
          />
        ) : (
          <AdsterraDisplayBanner
            size={size}
            placement={placement}
            label={label || 'Advertisement'}
            isAdminPreview={isAdminPreview}
            className={adClassName}
          />
        )}
      </div>
    </AdsterraRenderErrorBoundary>
  );
};
