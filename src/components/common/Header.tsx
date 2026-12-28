import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { ToolId } from '../../types/media';
import { VidoclipLogo } from './VidoclipLogo';

export const Header: React.FC = () => {
  const { activeTool, navigateTo, user, addToast } = useApp();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems: { label: string; id: ToolId; isHot?: boolean }[] = [
    { label: 'Home', id: 'home' },
    { label: 'AI Video', id: 'ai-video-creator', isHot: true },
    { label: 'AI Images', id: 'ai-image-studio', isHot: true },
    { label: 'AI Edit', id: 'ai-image-editor', isHot: true },
    { label: 'BG Remover', id: 'bg-remover', isHot: true },
    { label: 'AI Writer', id: 'ai-writer-audio', isHot: true },
    { label: 'Social Resizer', id: 'social-resizer' },
    { label: 'Compress Image', id: 'image-compressor' },
    { label: 'Compress Video', id: 'video-compressor' },
    { label: 'Photo Editor', id: 'image-editor' },
    { label: 'Download Video', id: 'video-downloader' },
    { label: 'YouTube Tool', id: 'youtube-downloader' },
    { label: 'Projects', id: 'projects' },
  ];

  const handleNav = (id: ToolId) => {
    navigateTo(id);
    setMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-50 w-full bg-[#080B16]/90 backdrop-blur-xl border-b border-white/10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* Brand Logo */}
        <button
          onClick={() => handleNav('home')}
          className="flex items-center gap-3 group focus:outline-none cursor-pointer"
        >
          <VidoclipLogo size="md" />
          <div className="flex flex-col text-left">
            <span className="font-extrabold text-xl tracking-tight text-white leading-none">
              vido<span className="bg-gradient-to-r from-[#A855F7] via-[#6366F1] to-[#22D3EE] bg-clip-text text-transparent">clip</span>
            </span>
            <span className="text-[10px] font-medium text-[#A6B2C8] tracking-wider uppercase mt-0.5">
              AI Media Studio
            </span>
          </div>
        </button>

        {/* Desktop Nav */}
        <nav className="hidden xl:flex items-center gap-0.5">
          {navItems.map((item) => {
            const isActive = activeTool === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleNav(item.id)}
                className={`px-2 py-1.5 rounded-xl text-[11px] font-semibold transition-all duration-150 flex items-center gap-1 cursor-pointer relative whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-white/10 text-white border border-white/15 shadow-sm'
                    : 'text-[#CBD5E1] hover:text-white hover:bg-white/5'
                }`}
              >
                {item.label}
                {item.isHot && (
                  <span className="px-1 py-0.2 rounded-full text-[8px] font-black uppercase bg-gradient-to-r from-violet-600 to-cyan-500 text-white">
                    AI
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Actions */}
        <div className="hidden md:flex items-center gap-2 shrink-0">
          {user ? (
            <button
              onClick={() => handleNav('auth')}
              className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-[#F8FAFC] text-xs font-semibold border border-white/15 transition-colors cursor-pointer"
            >
              <span>{user.name || user.email.split('@')[0]}</span>
              <span className="px-1.5 py-0.5 text-[10px] uppercase font-bold rounded bg-slate-700 text-slate-300">
                Free
              </span>
            </button>
          ) : (
            <button
              onClick={() => handleNav('auth')}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
            >
              Sign In
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              addToast(
                'info',
                'Go Pro is not available right now',
                'Pro subscriptions are currently unavailable. Enjoy all core tools for free!'
              )
            }
            className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-400 bg-slate-800/70 border border-slate-700/80 cursor-not-allowed opacity-75"
            title="Go Pro is not available right now"
          >
            Go Pro (Not Available)
          </button>

          <button
            onClick={() => handleNav('ai-video-creator')}
            className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-[#8B5CF6] via-[#6366F1] to-[#06B6D4] hover:opacity-95 shadow-lg shadow-[#8B5CF6]/25 transition-all cursor-pointer"
          >
            Create AI Video
          </button>
        </div>

        {/* Mobile / Compact Menu Button */}
        <div className="flex xl:hidden items-center gap-2">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="px-3 py-1.5 rounded-xl text-[#CBD5E1] hover:bg-white/10 text-xs font-bold border border-white/10"
            aria-label="Toggle Menu"
          >
            {mobileMenuOpen ? 'Close' : 'Menu'}
          </button>
        </div>
      </div>

      {/* Mobile / Compact Dropdown */}
      {mobileMenuOpen && (
        <div className="xl:hidden bg-[#0E1425] border-b border-white/10 px-4 pt-2 pb-6 space-y-2 shadow-2xl">
          <div className="grid grid-cols-2 gap-1.5 pt-2">
            {navItems.map((item) => {
              const isActive = activeTool === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => handleNav(item.id)}
                  className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold text-left ${
                    isActive
                      ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white'
                      : 'text-[#CBD5E1] hover:bg-white/5 bg-white/[0.03]'
                  }`}
                >
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2">
            <button
              onClick={() => handleNav('auth')}
              className="flex-1 py-2.5 px-4 rounded-xl text-xs font-semibold text-[#F8FAFC] bg-white/10 hover:bg-white/15 text-center"
            >
              {user ? `Account (${user.email.split('@')[0]})` : 'Sign In'}
            </button>
            <button
              type="button"
              onClick={() => {
                addToast(
                  'info',
                  'Go Pro is not available right now',
                  'Pro plans are currently unavailable. All tools are free to use!'
                );
                setMobileMenuOpen(false);
              }}
              className="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-slate-400 bg-slate-800/80 border border-slate-700/80 text-center cursor-not-allowed opacity-75"
            >
              Go Pro (Not Available)
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
