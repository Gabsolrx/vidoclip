import React from 'react';

interface VidoclipLogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'light' | 'dark' | 'gradient';
}

export const VidoclipLogo: React.FC<VidoclipLogoProps> = ({
  className = '',
  size = 'md',
}) => {
  const sizeClasses = {
    sm: 'w-7 h-7',
    md: 'w-9 h-9',
    lg: 'w-12 h-12',
  }[size];

  return (
    <div
      className={`relative inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 shadow-sm border border-purple-200/60 bg-slate-950 ${sizeClasses} ${className}`}
    >
      <img
        src="/assets/aistudio/vidoclip_logo.webp"
        alt="vidoclip logo"
        width={96}
        height={96}
        className="w-full h-full object-cover object-center scale-[2.35] filter brightness-110 contrast-125 saturate-150 hue-rotate-[210deg]"
        loading="eager"
        decoding="async"
      />
    </div>
  );
};
