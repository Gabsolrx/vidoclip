import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { ToolId } from '../../types/media';
import { TOOL_CATEGORIES, TOOL_REGISTRY, ToolCategory, PlatformTool } from '../../services/toolRegistry';
import { formatBytes } from '../../services/videoProcessor';
import { downloadMediaJob } from '../../services/mediaStorage';
import socialDownloaderImg from '../../assets/images/social_video_downloader_1796246235237.webp';
import aiVideoGenImg from '../../assets/images/ai_video_generator_1796244203662.webp';
import aiImageToVideoImg from '../../assets/images/ai_image_to_video_1796244203449.webp';
import { AdsterraPlacement } from '../ads/AdsterraManager';

export const HomePage: React.FC = () => {
  const { navigateTo, jobs, removeJob, clearJobs, addToast } = useApp();

  // Search & Filtering State
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<ToolCategory>('all');
  const [searchFocused, setSearchFocused] = useState(false);

  // Filtered tools based on search and category
  const filteredTools = useMemo(() => {
    let list = TOOL_REGISTRY;

    if (selectedCategory !== 'all') {
      list = list.filter((t) => t.category === selectedCategory || (selectedCategory === 'ai' && t.badge === 'AI'));
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.tagline.toLowerCase().includes(q) ||
          t.keywords.some((k) => k.toLowerCase().includes(q))
      );
    }

    return list;
  }, [searchQuery, selectedCategory]);

  // Live quick search suggestions
  const searchSuggestions = useMemo(() => {
    if (!searchQuery.trim() || searchQuery.length < 2) return [];
    const q = searchQuery.toLowerCase().trim();
    return TOOL_REGISTRY.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.keywords.some((k) => k.toLowerCase().includes(q))
    ).slice(0, 5);
  }, [searchQuery]);

  const handleLaunchTool = (toolId: ToolId) => {
    navigateTo(toolId);
  };

  return (
    <div className="min-h-screen bg-[#080B16] text-[#F8FAFC] font-[Poppins] selection:bg-violet-500/30 selection:text-cyan-300 overflow-x-hidden relative">
      
      {/* AUTHENTIC STRIP BACKGROUND FROM SCREENSHOT */}
      <div className="absolute top-0 left-0 right-0 h-[640px] sm:h-[820px] lg:h-[940px] pointer-events-none overflow-hidden z-0 select-none">
        <picture>
          <source srcSet="/assets/aistudio/strip_background_2x.webp 2x, /assets/aistudio/strip_background.webp 1x" type="image/webp" />
          <img
            src="/assets/aistudio/strip_background.png"
            alt="Vidoclip strip background"
            fetchPriority="high"
            decoding="async"
            className="w-full h-full object-cover object-top opacity-95 pointer-events-none"
          />
        </picture>
        {/* Side edge fades for seamless look on ultrawide viewports */}
        <div className="absolute inset-y-0 left-0 w-20 sm:w-40 bg-gradient-to-r from-[#080B16] to-transparent pointer-events-none" />
        <div className="absolute inset-y-0 right-0 w-20 sm:w-40 bg-gradient-to-l from-[#080B16] to-transparent pointer-events-none" />
        {/* Bottom smooth fade into the Bento Grid body */}
        <div className="absolute inset-x-0 bottom-0 h-44 sm:h-64 bg-gradient-to-t from-[#080B16] via-[#080B16]/85 to-transparent pointer-events-none" />
      </div>

      {/* BACKGROUND AMBIENT GLOW & ACCENTS */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[1000px] h-[500px] bg-gradient-to-b from-violet-600/10 via-cyan-500/10 to-transparent blur-[140px]" />
        <div className="absolute top-[40%] -left-40 w-[600px] h-[600px] bg-violet-600/10 blur-[160px]" />
        <div className="absolute top-[60%] -right-40 w-[600px] h-[600px] bg-cyan-500/10 blur-[160px]" />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-16 space-y-16 sm:space-y-24">

        {/* SECTION A: HERO & GLOBAL SEARCH (MATCHING USER SPECIFICATION) */}
        <section className="text-center space-y-8 max-w-4xl mx-auto pt-4 sm:pt-8">
          
          {/* Eyebrow Announcement Pill */}
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#121A2D] border border-slate-700/60 shadow-lg shadow-violet-950/40 text-xs font-semibold text-slate-300">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
            <span className="text-[11px] uppercase font-bold tracking-wider text-cyan-300">
              YOUR CREATIVE WORKSPACE
            </span>
          </div>

          {/* Glowing Headline */}
          <div className="space-y-4">
            <h1 className="text-4xl sm:text-6xl lg:text-7xl font-black tracking-tight leading-[1.12]">
              One Platform{' '}
              <br />
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400">
                Every
              </span>{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-purple-400 via-pink-400 to-rose-400">
                Media Tool
              </span>
            </h1>
            <p className="text-sm sm:text-lg text-slate-100/90 sm:text-slate-100 font-medium max-w-2xl mx-auto leading-relaxed drop-shadow-md">
              Download videos, create with AI, edit images, compress files, and convert media — all in one powerful, easy-to-use creative studio.
            </p>
          </div>

          {/* Primary & Secondary Hero CTAs */}
          <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
            <button
              onClick={() => handleLaunchTool('ai-video-creator')}
              className="px-6 py-3.5 rounded-xl font-bold text-sm text-white bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 shadow-xl shadow-cyan-500/20 hover:shadow-violet-500/30 transition transform active:scale-95 flex items-center gap-2"
            >
              <span>Start Creating Free</span>
            </button>
            <button
              onClick={() => handleLaunchTool('all-tools')}
              className="px-6 py-3.5 rounded-xl font-semibold text-sm text-slate-200 bg-[#121A2D] hover:bg-[#172139] border border-slate-700/80 hover:border-slate-600 shadow-lg transition"
            >
              Explore All Tools
            </button>
          </div>

          {/* Prominent Global Search Bar */}
          <div className="relative max-w-2xl mx-auto pt-4">
            <div className="relative flex items-center bg-[#121A2D] border border-slate-700/80 hover:border-violet-500/80 focus-within:border-cyan-400 focus-within:ring-2 focus-within:ring-cyan-400/20 rounded-2xl shadow-2xl transition">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => setSearchFocused(true)}
                placeholder="What would you like to create today? (e.g. AI video, AI writer, resize 9:16, compress video...)"
                className="w-full bg-transparent px-4 py-3.5 text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="pr-4 text-xs font-bold text-slate-400 hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Live Search Suggestions Dropdown */}
            {searchFocused && searchSuggestions.length > 0 && (
              <div 
                className="absolute top-full left-0 right-0 mt-2 bg-[#0E1425] border border-slate-700 rounded-2xl p-2 shadow-2xl z-50 text-left space-y-1 animate-in fade-in duration-150"
                onMouseDown={(e) => e.preventDefault()}
              >
                <div className="text-[10px] font-bold text-slate-400 px-3 py-1 uppercase tracking-wider">
                  Quick Matching Tools
                </div>
                {searchSuggestions.map((tool) => (
                  <button
                    key={tool.id}
                    onClick={() => {
                      handleLaunchTool(tool.toolId);
                      setSearchFocused(false);
                    }}
                    className="w-full px-3 py-2 rounded-xl hover:bg-[#172139] flex items-center justify-between text-left transition group"
                  >
                    <div>
                      <span className="text-xs font-bold text-white group-hover:text-cyan-400 transition-colors">
                        {tool.name}
                      </span>
                      <p className="text-[10px] text-slate-400">{tool.tagline}</p>
                    </div>
                    {tool.badge && (
                      <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-violet-950 text-violet-300 border border-violet-800">
                        {tool.badge}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {/* Quick Launch Tool Buttons (Replaced Category Filter Pills per user request) */}
            <div className="flex items-center justify-center flex-wrap gap-2 pt-4">
              <button
                onClick={() => handleLaunchTool('video-downloader')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-slate-200 hover:text-white border border-slate-700/80 hover:border-cyan-400 transition transform active:scale-95 shadow-md"
              >
                Video Downloader
              </button>
              <button
                onClick={() => handleLaunchTool('social-resizer')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-slate-200 hover:text-white border border-slate-700/80 hover:border-violet-400 transition transform active:scale-95 shadow-md"
              >
                Social Resizer
              </button>
              <button
                onClick={() => handleLaunchTool('video-compressor')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-slate-200 hover:text-white border border-slate-700/80 hover:border-cyan-400 transition transform active:scale-95 shadow-md"
              >
                Video Compressor
              </button>
              <button
                onClick={() => handleLaunchTool('image-compressor')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-slate-200 hover:text-white border border-slate-700/80 hover:border-emerald-400 transition transform active:scale-95 shadow-md"
              >
                Image Compressor
              </button>
              <button
                onClick={() => handleLaunchTool('ai-image-studio')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-cyan-300 hover:text-white border border-cyan-500/50 hover:border-cyan-400 transition transform active:scale-95 shadow-md flex items-center gap-1.5"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                <span>AI Image Studio</span>
              </button>
              <button
                onClick={() => handleLaunchTool('ai-video-creator')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-violet-300 hover:text-white border border-violet-500/50 hover:border-violet-400 transition transform active:scale-95 shadow-md flex items-center gap-1.5"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" />
                <span>AI Video Creator</span>
              </button>
              <button
                onClick={() => handleLaunchTool('ai-image-editor')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-cyan-300 hover:text-white border border-cyan-500/50 hover:border-cyan-400 transition transform active:scale-95 shadow-md flex items-center gap-1.5"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                <span>AI Image Editor</span>
              </button>
              <button
                onClick={() => handleLaunchTool('bg-remover')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-emerald-300 hover:text-white border border-emerald-500/50 hover:border-emerald-400 transition transform active:scale-95 shadow-md flex items-center gap-1.5"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>AI Background Remover</span>
              </button>
              <button
                onClick={() => handleLaunchTool('ai-writer-audio')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-violet-300 hover:text-white border border-violet-500/50 hover:border-violet-400 transition transform active:scale-95 shadow-md flex items-center gap-1.5"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" />
                <span>AI Writer</span>
              </button>
              <button
                onClick={() => handleLaunchTool('image-editor')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-slate-200 hover:text-white border border-slate-700/80 hover:border-slate-500 transition transform active:scale-95 shadow-md"
              >
                Image Editor
              </button>
              <button
                onClick={() => handleLaunchTool('converter')}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-[#121A2D] hover:bg-[#1a2540] text-slate-200 hover:text-white border border-slate-700/80 hover:border-slate-500 transition transform active:scale-95 shadow-md"
              >
                Media Converter
              </button>
            </div>
          </div>
        </section>

        {/* SECTION C: POPULAR AI & MEDIA TOOLS */}
        <section className="space-y-6">
          <div className="text-center space-y-1.5">
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 via-violet-300 to-pink-400">
              Popular AI & Media Tools
            </h2>
            <p className="text-xs sm:text-sm text-[#A6B2C8]">
              Most used tools by our 10M+ creators
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {/* 1. Social Media Video Downloader */}
            <div
              onClick={() => handleLaunchTool('video-downloader')}
              className="group relative bg-[#121A2D] hover:bg-[#172139] border border-slate-800/80 hover:border-cyan-500/60 rounded-2xl p-3.5 transition-all duration-200 cursor-pointer shadow-lg hover:shadow-cyan-500/10 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="aspect-video w-full rounded-xl overflow-hidden bg-slate-950 relative border border-slate-800 flex items-center justify-center group-hover:scale-[1.02] transition-transform">
                  <img
                    src={socialDownloaderImg}
                    alt="Social Media Video Downloader - 4K Ultra HD Video & Audio"
                    width={768}
                    height={428}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover opacity-90"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/20" />
                  <span className="absolute top-2 right-2 px-2 py-0.5 rounded text-[9px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                    4K UHD
                  </span>
                  <div className="absolute bottom-2 left-2 right-2 text-left bg-black/60 backdrop-blur-md p-1.5 rounded-lg border border-white/10 text-[10px] text-slate-300 truncate font-mono">
                    Paste Link • Save to Downloads & Gallery
                  </div>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white group-hover:text-cyan-400 transition-colors">
                    Social Media Video Downloader
                  </h3>
                  <p className="text-[11px] text-[#A6B2C8] mt-1 leading-snug">
                    Download public videos up to 4K Ultra HD from Facebook, TikTok, Instagram, X/Twitter, and direct links directly to your device and phone gallery.
                  </p>
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="text-cyan-400 font-bold group-hover:underline">Download Video</span>
                <span className="text-slate-500 text-[10px]">Up to 4K MP4</span>
              </div>
            </div>

            {/* 2. AI Video Generator */}
            <div
              onClick={() => handleLaunchTool('ai-video-creator')}
              className="group relative bg-[#121A2D] hover:bg-[#172139] border border-slate-800/80 hover:border-cyan-500/60 rounded-2xl p-3.5 transition-all duration-200 cursor-pointer shadow-lg hover:shadow-cyan-500/10 flex flex-col justify-between"
            >
              <div className="space-y-3">
                {/* Visual Preview Block */}
                <div className="aspect-video w-full rounded-xl overflow-hidden bg-slate-950 relative border border-slate-800 flex items-center justify-center group-hover:scale-[1.02] transition-transform">
                  <img
                    src={aiVideoGenImg}
                    alt="AI Video Generator - Text Prompt to Video"
                    width={768}
                    height={428}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover opacity-90"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/20" />
                  <span className="absolute top-2 right-2 px-2 py-0.5 rounded text-[9px] font-bold bg-cyan-500/20 text-cyan-400 border border-cyan-500/40">
                    NEW
                  </span>
                  <div className="absolute bottom-2 left-2 right-2 text-left bg-black/60 backdrop-blur-md p-1.5 rounded-lg border border-white/10 text-[10px] text-slate-300 truncate font-mono">
                    Text-to-Video Engine
                  </div>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white group-hover:text-cyan-400 transition-colors">
                    AI Video Generator
                  </h3>
                  <p className="text-[11px] text-[#A6B2C8] mt-1 leading-snug">
                    Generate professional videos from text prompts and creative scripts.
                  </p>
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="text-cyan-400 font-bold group-hover:underline">Open Studio</span>
                <span className="text-slate-500 text-[10px]">Instant</span>
              </div>
            </div>

            {/* 2. AI Image to Video */}
            <div
              onClick={() => handleLaunchTool('ai-video-creator')}
              className="group relative bg-[#121A2D] hover:bg-[#172139] border border-slate-800/80 hover:border-violet-500/60 rounded-2xl p-3.5 transition-all duration-200 cursor-pointer shadow-lg hover:shadow-violet-500/10 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="aspect-video w-full rounded-xl overflow-hidden bg-slate-950 relative border border-slate-800 flex items-center justify-center group-hover:scale-[1.02] transition-transform">
                  <img
                    src={aiImageToVideoImg}
                    alt="AI Image to Video - Animate Static Image into Moving Video"
                    width={768}
                    height={428}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover opacity-90"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/20" />
                  <span className="absolute top-2 right-2 px-2 py-0.5 rounded text-[9px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/40">
                    HOT
                  </span>
                  <div className="absolute bottom-2 left-2 right-2 text-left bg-black/60 backdrop-blur-md p-1.5 rounded-lg border border-white/10 text-[10px] text-slate-300 truncate font-mono">
                    Dynamic Camera Motion
                  </div>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white group-hover:text-violet-400 transition-colors">
                    AI Image to Video
                  </h3>
                  <p className="text-[11px] text-[#A6B2C8] mt-1 leading-snug">
                    Turn static images into dynamic cinematic videos with motion effects.
                  </p>
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="text-violet-400 font-bold group-hover:underline">Animate Image</span>
                <span className="text-slate-500 text-[10px]">Ultra HD</span>
              </div>
            </div>

            {/* 4. AI Writer */}
            <div
              onClick={() => handleLaunchTool('ai-writer-audio')}
              className="group relative bg-[#121A2D] hover:bg-[#172139] border border-slate-800/80 hover:border-violet-500/60 rounded-2xl p-3.5 transition-all duration-200 cursor-pointer shadow-lg hover:shadow-violet-500/10 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="aspect-video w-full rounded-xl overflow-hidden bg-slate-950 relative border border-slate-800 flex flex-col items-center justify-center p-4 gap-2 group-hover:scale-[1.02] transition-transform">
                  <div className="w-full max-w-[220px] space-y-1.5 text-left">
                    <div className="h-2 w-3/4 rounded bg-gradient-to-r from-violet-500/70 to-cyan-400/70" />
                    <div className="h-2 w-full rounded bg-slate-800" />
                    <div className="h-2 w-5/6 rounded bg-slate-800" />
                  </div>
                  <div className="text-[10px] font-mono text-violet-300 mt-1">
                    Articles · AI Chat · MP3 Voiceover
                  </div>
                  <span className="absolute top-2 right-2 px-2 py-0.5 rounded text-[9px] font-bold bg-violet-500/20 text-violet-300 border border-violet-500/40">
                    AI
                  </span>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white group-hover:text-violet-400 transition-colors">
                    AI Writer
                  </h3>
                  <p className="text-[11px] text-[#A6B2C8] mt-1 leading-snug">
                    Write articles, captions, and scripts, chat with AI models, and synthesize downloadable MP3/WAV voiceovers.
                  </p>
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="text-violet-400 font-bold group-hover:underline">Open AI Writer</span>
                <span className="text-slate-500 text-[10px]">Text & Voice</span>
              </div>
            </div>

            {/* 5. Video Compressor */}
            <div
              onClick={() => handleLaunchTool('video-compressor')}
              className="group relative bg-[#121A2D] hover:bg-[#172139] border border-slate-800/80 hover:border-cyan-500/60 rounded-2xl p-3.5 transition-all duration-200 cursor-pointer shadow-lg hover:shadow-cyan-500/10 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="aspect-video w-full rounded-xl overflow-hidden bg-slate-950 relative border border-slate-800 flex items-center justify-center p-3 group-hover:scale-[1.02] transition-transform">
                  <div className="flex items-center justify-around w-full">
                    <div className="text-center">
                      <span className="text-xs font-mono font-bold text-red-400">500MB</span>
                      <span className="text-[9px] text-slate-500 block">Original</span>
                    </div>
                    <div className="text-cyan-400 font-bold text-xs uppercase">to</div>
                    <div className="text-center">
                      <span className="text-xs font-mono font-bold text-emerald-400">50MB</span>
                      <span className="text-[9px] text-emerald-500/80 block">90% Saved</span>
                    </div>
                  </div>
                  <span className="absolute top-2 right-2 px-2 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                    FAST
                  </span>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white group-hover:text-cyan-400 transition-colors">
                    Video Compressor
                  </h3>
                  <p className="text-[11px] text-[#A6B2C8] mt-1 leading-snug">
                    Smart compression while maintaining crystal clear visual fidelity.
                  </p>
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="text-cyan-400 font-bold group-hover:underline">Compress Now</span>
                <span className="text-slate-500 text-[10px]">Browser Fast</span>
              </div>
            </div>

            {/* 6. AI Image Studio */}
            <div
              onClick={() => handleLaunchTool('ai-image-studio')}
              className="group relative bg-[#121A2D] hover:bg-[#172139] border border-slate-800/80 hover:border-violet-500/60 rounded-2xl p-3.5 transition-all duration-200 cursor-pointer shadow-lg hover:shadow-violet-500/10 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="aspect-video w-full rounded-xl overflow-hidden bg-slate-950 relative border border-slate-800 flex items-center justify-center p-3 group-hover:scale-[1.02] transition-transform">
                  <img
                    src="https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=480&auto=format&fit=crop&fm=webp&q=75"
                    alt="AI Image Studio"
                    width={480}
                    height={270}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover opacity-80"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/20" />
                  <span className="absolute top-2 right-2 px-2 py-0.5 rounded text-[9px] font-bold bg-violet-500/20 text-violet-300 border border-violet-500/40">
                    HOT
                  </span>
                  <div className="absolute bottom-2 left-2 right-2 text-left bg-black/60 backdrop-blur-md p-1.5 rounded-lg border border-white/10 text-[10px] text-slate-300 truncate font-mono">
                    Text-to-Image Diffusion
                  </div>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white group-hover:text-violet-400 transition-colors">
                    AI Image Studio
                  </h3>
                  <p className="text-[11px] text-[#A6B2C8] mt-1 leading-snug">
                    Generate high-resolution digital artwork, 3D renders, and graphics from text prompts.
                  </p>
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="text-violet-400 font-bold group-hover:underline">Create Image</span>
                <span className="text-slate-500 text-[10px]">High Res</span>
              </div>
            </div>

            {/* 7. Image Compressor */}
            <div
              onClick={() => handleLaunchTool('image-compressor')}
              className="group relative bg-[#121A2D] hover:bg-[#172139] border border-slate-800/80 hover:border-emerald-500/60 rounded-2xl p-3.5 transition-all duration-200 cursor-pointer shadow-lg hover:shadow-emerald-500/10 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="aspect-video w-full rounded-xl overflow-hidden bg-slate-950 relative border border-slate-800 flex items-center justify-center p-3 group-hover:scale-[1.02] transition-transform">
                  <div className="flex items-center justify-around w-full">
                    <div className="text-center">
                      <span className="text-xs font-mono font-bold text-rose-400">8.4MB</span>
                      <span className="text-[9px] text-slate-500 block">Original</span>
                    </div>
                    <div className="text-emerald-400 font-bold text-xs uppercase">to</div>
                    <div className="text-center">
                      <span className="text-xs font-mono font-bold text-emerald-400">420KB</span>
                      <span className="text-[9px] text-emerald-500/80 block">95% Saved</span>
                    </div>
                  </div>
                  <span className="absolute top-2 right-2 px-2 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                    BATCH
                  </span>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white group-hover:text-emerald-400 transition-colors">
                    Image Compressor
                  </h3>
                  <p className="text-[11px] text-[#A6B2C8] mt-1 leading-snug">
                    Compress JPG, PNG, and WebP photos by up to 85% with target KB limit and batch ZIP export.
                  </p>
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="text-emerald-400 font-bold group-hover:underline">Compress Photos</span>
                <span className="text-slate-500 text-[10px]">Batch ZIP</span>
              </div>
            </div>

            {/* 8. AI Image Background Remover */}
            <div
              onClick={() => handleLaunchTool('bg-remover')}
              className="group relative bg-[#121A2D] hover:bg-[#172139] border border-slate-800/80 hover:border-cyan-500/60 rounded-2xl p-3.5 transition-all duration-200 cursor-pointer shadow-lg hover:shadow-cyan-500/10 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="aspect-video w-full rounded-xl overflow-hidden bg-slate-950 relative border border-slate-800 flex items-center justify-center p-3 [background-image:conic-gradient(#1e293b_90deg,#0f172a_90deg_180deg,#1e293b_180deg_270deg,#0f172a_270deg)] [background-size:20px_20px] group-hover:scale-[1.02] transition-transform">
                  <div className="px-4 py-2 rounded-xl bg-black/75 border border-cyan-500/40 backdrop-blur-md text-center">
                    <span className="text-xs font-black text-cyan-300 block">Transparent PNG</span>
                    <span className="text-[9px] text-slate-300">Clean Subject Cutout</span>
                  </div>
                  <span className="absolute top-2 right-2 px-2 py-0.5 rounded text-[9px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                    NEW AI
                  </span>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white group-hover:text-cyan-400 transition-colors">
                    AI Image Background Remover
                  </h3>
                  <p className="text-[11px] text-[#A6B2C8] mt-1 leading-snug">
                    Instantly remove photo backgrounds into clean transparent PNGs or swap in studio colors and AI backdrops.
                  </p>
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="text-cyan-400 font-bold group-hover:underline">Remove Background</span>
                <span className="text-slate-500 text-[10px]">RGBA Cutout</span>
              </div>
            </div>

            {/* 9. AI Image Editor */}
            <div
              onClick={() => handleLaunchTool('ai-image-editor')}
              className="group relative bg-[#121A2D] hover:bg-[#172139] border border-slate-800/80 hover:border-cyan-500/60 rounded-2xl p-3.5 transition-all duration-200 cursor-pointer shadow-lg hover:shadow-cyan-500/10 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="aspect-video w-full rounded-xl overflow-hidden bg-slate-950 relative border border-slate-800 flex flex-col items-center justify-center p-4 gap-1.5 group-hover:scale-[1.02] transition-transform">
                  <div className="text-xs font-bold text-cyan-300">Prompt-Guided Image Edit</div>
                  <div className="text-[10px] font-mono text-slate-400">
                    Outfits · Scenes · Lighting · Retouch
                  </div>
                  <span className="absolute top-2 right-2 px-2 py-0.5 rounded text-[9px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                    AI
                  </span>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white group-hover:text-cyan-400 transition-colors">
                    AI Image Editor
                  </h3>
                  <p className="text-[11px] text-[#A6B2C8] mt-1 leading-snug">
                    Upload a photo and change outfits, swap backgrounds, or transform scenes using text instructions.
                  </p>
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="text-cyan-400 font-bold group-hover:underline">Edit with AI</span>
                <span className="text-slate-500 text-[10px]">Image-to-Image</span>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION D: RECENT USER PROJECTS & COMPLETED JOBS */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-xl font-bold text-white">Recent Projects & Jobs</h2>
              <p className="text-xs text-[#A6B2C8]">Locally stored jobs and rendered outputs</p>
            </div>
            <div className="flex items-center gap-3">
              {jobs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearJobs();
                    addToast('info', 'All recent projects deleted');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-red-950/40 hover:bg-red-900/50 text-red-400 border border-red-800/50 text-xs font-bold transition cursor-pointer"
                >
                  Clear All
                </button>
              )}
              <button
                onClick={() => handleLaunchTool('projects')}
                className="text-xs font-bold text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                View All ({jobs.length})
              </button>
            </div>
          </div>

          {jobs.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {jobs.slice(0, 4).map((job) => (
                <div
                  key={job.id}
                  className="bg-[#121A2D] border border-slate-800 hover:border-slate-700 rounded-2xl p-3.5 space-y-3 transition flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-semibold text-slate-400 truncate max-w-[140px]">
                        {job.type}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-bold">
                        {job.status}
                      </span>
                    </div>
                    <div className="font-bold text-white text-xs truncate" title={job.name}>
                      {job.name}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {formatBytes(job.processedSize || job.compressedSize || job.originalSize)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await downloadMediaJob(job);
                        if (!ok) {
                          addToast('warning', 'File Unavailable', 'This older job file is no longer cached locally.');
                        }
                      }}
                      className="flex-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-400 text-xs font-bold block text-center transition cursor-pointer"
                    >
                      Download
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        removeJob(job.id);
                        addToast('info', 'Project deleted', `${job.name} removed from recent jobs.`);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/50 text-xs font-bold transition cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-8 rounded-2xl bg-[#121A2D]/60 border border-slate-800/80 text-center space-y-3 max-w-xl mx-auto">
              <h3 className="font-bold text-white text-sm">No Recent Projects Yet</h3>
              <p className="text-xs text-[#A6B2C8] leading-relaxed">
                Start by creating an AI video, resizing social media content, or compressing media. Your processed files will appear here automatically.
              </p>
              <button
                onClick={() => handleLaunchTool('ai-video-creator')}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-md transition"
              >
                Create New Project
              </button>
            </div>
          )}
        </section>

        {/* SINGLE NATIVE BANNER AD BLOCK (BELOW DASHBOARD RECENT PROJECTS & JOBS) */}
        <AdsterraPlacement
          type="native"
          placement="home-below-recent"
          label="Sponsored"
        />

        {/* SECTION E: EXPLORE BY CATEGORY */}
        <section className="space-y-4">
          <div className="border-b border-slate-800 pb-3">
            <h2 className="text-xl font-bold text-white">Explore by Category</h2>
            <p className="text-xs text-[#A6B2C8]">Browse focused creative disciplines</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { id: 'ai', name: 'AI Video & Image', count: '4 Tools', tool: 'ai-video-creator' },
              { id: 'ai-writer', name: 'AI Writer & Voice', count: 'Text & TTS', tool: 'ai-writer-audio' },
              { id: 'bg-remove', name: 'AI BG Remover', count: 'Alpha PNG', tool: 'bg-remover' },
              { id: 'social', name: 'Social Resizer', count: '2 Tools', tool: 'social-resizer' },
              { id: 'image-compress', name: 'Image Compressor', count: 'Batch & ZIP', tool: 'image-compressor' },
              { id: 'compression', name: 'Video Compressor', count: 'Up to 80%', tool: 'video-compressor' },
              { id: 'image', name: 'Photo & AI Editor', count: '2 Editors', tool: 'ai-image-editor' },
              { id: 'audio', name: 'Audio Extractor', count: 'MP3 & WAV', tool: 'converter' },
              { id: 'downloader', name: '4K Downloader', count: 'Social Video', tool: 'video-downloader' },
              { id: 'all', name: 'All Media Tools', count: '11 Tools', tool: 'all-tools' },
            ].map((cat) => (
              <button
                key={cat.id}
                onClick={() => handleLaunchTool(cat.tool as ToolId)}
                className="p-4 rounded-2xl bg-[#121A2D] hover:bg-[#172139] border border-slate-800 hover:border-slate-700 transition text-left flex items-center justify-between group"
              >
                <div>
                  <h3 className="font-bold text-xs text-white group-hover:text-cyan-400 transition-colors">
                    {cat.name}
                  </h3>
                  <span className="text-[10px] text-slate-500">{cat.count}</span>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* SECTION F: WHY USE VIDOCLIP */}
        <section className="p-8 rounded-3xl bg-gradient-to-br from-[#121A2D] to-[#0E1425] border border-slate-800 space-y-6">
          <div className="text-center max-w-xl mx-auto space-y-2">
            <h2 className="text-2xl font-black text-white">Why Creators Choose vidoclip</h2>
            <p className="text-xs text-[#A6B2C8]">
              High performance media engineering designed for speed and zero cost
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-2">
            <div className="space-y-2 text-center sm:text-left">
              <span className="px-2.5 py-1 rounded-lg bg-violet-950/60 border border-violet-800/60 text-violet-300 font-bold inline-block text-[10px] uppercase tracking-wider mb-1">
                Fast
              </span>
              <h3 className="font-bold text-sm text-white">Zero-Install Processing</h3>
              <p className="text-xs text-[#A6B2C8] leading-relaxed">
                Processes video, social aspect ratios, and audio tracks directly in your browser without requiring desktop downloads.
              </p>
            </div>

            <div className="space-y-2 text-center sm:text-left">
              <span className="px-2.5 py-1 rounded-lg bg-cyan-950/60 border border-cyan-800/60 text-cyan-300 font-bold inline-block text-[10px] uppercase tracking-wider mb-1">
                Private
              </span>
              <h3 className="font-bold text-sm text-white">Private by Architecture</h3>
              <p className="text-xs text-[#A6B2C8] leading-relaxed">
                Video compression, photo editing, and format conversion run locally or in ephemeral sandboxes with automatic cleanup.
              </p>
            </div>

            <div className="space-y-2 text-center sm:text-left">
              <span className="px-2.5 py-1 rounded-lg bg-pink-950/60 border border-pink-800/60 text-pink-300 font-bold inline-block text-[10px] uppercase tracking-wider mb-1">
                Multi-Ratio
              </span>
              <h3 className="font-bold text-sm text-white">Every Social Platform</h3>
              <p className="text-xs text-[#A6B2C8] leading-relaxed">
                Resize any video or image to 9:16 TikTok/Reels, 1:1 Instagram, 4:5 Portrait, or 16:9 YouTube and download up to 4K Ultra HD.
              </p>
            </div>
          </div>
        </section>

      </div>
    </div>
  );
};
