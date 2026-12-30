import React from 'react';
import { AdsterraMode } from '../../config/adsterra';

interface AdsterraAdContainerProps {
  containerId?: string;
  mode: AdsterraMode;
  placement: string;
  formatLabel: string;
  dimensionsLabel?: string;
  minHeightPx?: number;
  liveLabel?: 'Sponsored' | 'Advertisement';
  className?: string;
  children: React.ReactNode;
}

export const AdsterraAdContainer: React.FC<AdsterraAdContainerProps> = ({
  containerId,
  mode,
  placement,
  formatLabel,
  dimensionsLabel,
  minHeightPx,
  liveLabel = 'Sponsored',
  className = '',
  children,
}) => {
  const headerText =
    mode === 'TEST' ? 'ADVERTISEMENT – TEST MODE' : liveLabel;

  return (
    <aside
      id={containerId}
      aria-label={`${headerText} — ${formatLabel}`}
      data-adsterra-container={placement}
      data-adsterra-mode={mode}
      className={`w-full rounded-2xl bg-[#0F172A]/90 border border-slate-800/90 px-4 py-3.5 sm:px-5 sm:py-4 transition-colors duration-150 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b border-slate-800/80 text-[11px]">
        <span
          className={
            mode === 'TEST'
              ? 'font-bold tracking-wider uppercase text-amber-300'
              : 'font-semibold tracking-wider uppercase text-slate-400'
          }
        >
          {headerText}
        </span>
        <span className="font-mono tabular-nums text-slate-400">
          {formatLabel}
          {dimensionsLabel ? ` · ${dimensionsLabel}` : ''}
        </span>
      </div>

      <div
        className="w-full flex items-center justify-center"
        style={minHeightPx ? { minHeight: `${minHeightPx}px` } : undefined}
      >
        {children}
      </div>
    </aside>
  );
};
