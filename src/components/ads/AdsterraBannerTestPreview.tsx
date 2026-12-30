import React from 'react';
import { AdsterraBannerSize } from '../../config/adsterra';
import { useAdsterra } from '../../context/AdsterraContext';
import { AdsterraAdContainer } from './AdsterraAdContainer';

interface AdsterraBannerTestPreviewProps {
  size: AdsterraBannerSize;
  placement: string;
  className?: string;
}

export const AdsterraBannerTestPreview: React.FC<AdsterraBannerTestPreviewProps> = ({
  size,
  placement,
  className = '',
}) => {
  const { publisherConfig } = useAdsterra();
  const spec = publisherConfig.banners[size];
  const isCompactMobile = size === '320x50';
  const isMediumBanner = size === '468x60';
  const isMediumRect = size === '300x250';

  return (
    <AdsterraAdContainer
      mode="TEST"
      placement={placement}
      formatLabel={`Standard Banner (${spec.label})`}
      dimensionsLabel={`${spec.width} × ${spec.height} px`}
      minHeightPx={spec.height}
      className={className}
    >
      <div className="w-full overflow-x-auto flex justify-center py-0.5">
        <div
          data-adsterra-test-preview="banner"
          data-adsterra-size={size}
          style={{
            width: `${spec.width}px`,
            height: `${spec.height}px`,
          }}
          className="shrink-0 rounded-xl bg-[#121A2D] border border-dashed border-amber-400/50 flex items-center justify-between px-3.5 overflow-hidden select-none"
        >
          {isMediumRect ? (
            <div className="w-full h-full py-4 flex flex-col items-center justify-between text-center">
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                  ADVERTISEMENT – TEST MODE
                </div>
                <div className="font-mono tabular-nums text-sm font-bold text-white">
                  {spec.width} × {spec.height}
                </div>
                <div className="text-xs font-semibold text-cyan-300">
                  {spec.label}
                </div>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed max-w-[240px]">
                Simulated placeholder container. Exact Adsterra creative loads here in LIVE mode without stretching or cropping.
              </p>
              <div className="text-[10px] font-mono text-slate-400 border-t border-slate-800 pt-2 w-full">
                No external script · Zero impressions
              </div>
            </div>
          ) : (
            <>
              <div className="min-w-0 flex items-center gap-3">
                <div className="px-2 py-1 rounded bg-[#080B16] border border-slate-700 font-mono tabular-nums text-[11px] font-bold text-amber-300 shrink-0">
                  {spec.width}×{spec.height}
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] sm:text-xs font-bold text-white truncate">
                    {isCompactMobile
                      ? 'TEST MODE · Mobile Banner'
                      : isMediumBanner
                      ? 'ADVERTISEMENT – TEST MODE · Medium Banner'
                      : 'ADVERTISEMENT – TEST MODE · Desktop Leaderboard'}
                  </div>
                  {!isCompactMobile && (
                    <div className="text-[10px] text-slate-400 truncate">
                      Simulated placeholder · Exact non-distorted {spec.width}×{spec.height} placement
                    </div>
                  )}
                </div>
              </div>
              <span className="font-mono text-[10px] font-semibold text-cyan-300 shrink-0 pl-2">
                {isCompactMobile ? '320×50' : 'Placeholder'}
              </span>
            </>
          )}
        </div>
      </div>
    </AdsterraAdContainer>
  );
};
