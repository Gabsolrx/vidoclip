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
        src="/assets/aistudio/Screenshot_2026-10-26-00-39-35-397_com.openai.chatgpt_c61276df.jpg"
        alt="vidoclip logo"
        className="w-full h-full object-cover object-center scale-[2.35] filter brightness-110 contrast-125 saturate-150 hue-rotate-[210deg]"
        loading="eager"
      />
    </div>
  );
};
