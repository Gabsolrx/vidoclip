import React from 'react';
import { AdsterraAdContainer } from './AdsterraAdContainer';

interface AdsterraNativeTestPreviewProps {
  placement: string;
  className?: string;
}

const TEST_NATIVE_CARDS = [
  {
    id: 'slot-1',
    sponsorTag: 'Featured Partner',
    headline: 'Cloud Media Storage for 4K Teams',
    summary: 'Simulated native unit showing card alignment inside Vidoclip dashboard.',
    ctaLabel: 'Placeholder Preview',
  },
  {
    id: 'slot-2',
    sponsorTag: 'Workflow Asset',
    headline: 'Royalty-Free LUTs & Audio Stems',
    summary: 'Blends cleanly with existing dark slate surfaces without layout shift.',
    ctaLabel: 'Placeholder Preview',
  },
  {
    id: 'slot-3',
    sponsorTag: 'Creator Hardware',
    headline: 'Portable USB-C Capture & Monitor',
    summary: 'Responsive 1-to-3 column grid scales across desktop, tablet, and mobile.',
    ctaLabel: 'Placeholder Preview',
  },
] as const;

export const AdsterraNativeTestPreview: React.FC<AdsterraNativeTestPreviewProps> = ({
  placement,
  className = '',
}) => {
  return (
    <AdsterraAdContainer
      mode="TEST"
      placement={placement}
      formatLabel="Native Banner"
      dimensionsLabel="Responsive Grid · 1 per page"
      minHeightPx={136}
      className={className}
    >
      <div
        data-adsterra-test-preview="native"
        className="w-full space-y-3 select-none"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {TEST_NATIVE_CARDS.map((item) => (
            <div
              key={item.id}
              className="rounded-xl bg-[#121A2D] border border-slate-800 p-3.5 flex flex-col justify-between gap-2.5"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="font-semibold uppercase tracking-wider text-cyan-400">
                    Sponsored
                  </span>
                  <span className="text-slate-400 font-mono">
                    {item.sponsorTag}
                  </span>
                </div>
                <h3 className="text-xs sm:text-sm font-bold text-slate-100 leading-snug">
                  {item.headline}
                </h3>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {item.summary}
                </p>
              </div>
              <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-300">{item.ctaLabel}</span>
                <span className="font-mono text-[10px] text-amber-300/90">
                  TEST ONLY
                </span>
              </div>
            </div>
          ))}
        </div>

        <p className="text-[11px] text-slate-400 text-center">
          Simulated Native Banner preview · No external Adsterra script loaded, zero impressions or redirects generated.
        </p>
      </div>
    </AdsterraAdContainer>
  );
};
