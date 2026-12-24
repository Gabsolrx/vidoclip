import React from 'react';
import { useApp } from '../../context/AppContext';
import { VidoclipLogo } from './VidoclipLogo';

export const Footer: React.FC = () => {
  const { navigateTo } = useApp();

  return (
    <footer className="bg-[#060913] text-[#A6B2C8] border-t border-slate-800/80 mt-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-10">
          {/* Col 1: Brand */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-center gap-3">
              <VidoclipLogo size="md" />
              <span className="font-extrabold text-xl tracking-tight text-white">
                vido<span className="bg-gradient-to-r from-violet-400 to-cyan-400 bg-clip-text text-transparent">clip</span>
              </span>
            </div>
            <p className="text-sm text-[#A6B2C8] max-w-sm leading-relaxed">
              The all-in-one AI video creator, image generator, social resizer, and media optimization platform. Create, resize, compress, and download content in your browser.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-[#A6B2C8]">
              <span className="px-2.5 py-1 rounded-full bg-[#121A2D] border border-slate-800">
                100% Privacy-First
              </span>
              <span className="px-2.5 py-1 rounded-full bg-[#121A2D] border border-slate-800">
                Global CDN Ready
              </span>
            </div>
          </div>

          {/* Col 2: AI & Video Tools */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">AI & Video Tools</h4>
            <ul className="space-y-2.5 text-xs">
              <li>
                <button onClick={() => navigateTo('ai-video-creator')} className="hover:text-cyan-400 transition-colors">
                  AI Video Creator
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('ai-image-studio')} className="hover:text-cyan-400 transition-colors">
                  AI Image Generator
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('video-compressor')} className="hover:text-cyan-400 transition-colors">
                  Video Compressor
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('video-downloader')} className="hover:text-cyan-400 transition-colors">
                  Social Video Downloader
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('converter')} className="hover:text-cyan-400 transition-colors">
                  Video to MP3 Converter
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('social-resizer')} className="hover:text-cyan-400 transition-colors">
                  TikTok & Reels Resizer
                </button>
              </li>
            </ul>
          </div>

          {/* Col 3: Image & Workspace */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">Image & Workspace</h4>
            <ul className="space-y-2.5 text-xs">
              <li>
                <button onClick={() => navigateTo('bg-remover')} className="hover:text-cyan-400 transition-colors">
                  AI Background Remover
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('ai-image-editor')} className="hover:text-cyan-400 transition-colors">
                  AI Image Editor
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('image-compressor')} className="hover:text-cyan-400 transition-colors">
                  Batch Image Compressor
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('image-editor')} className="hover:text-cyan-400 transition-colors">
                  Photo Editor & Filters
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('all-tools')} className="hover:text-cyan-400 transition-colors">
                  All Tools Directory
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('projects')} className="hover:text-cyan-400 transition-colors">
                  My Projects Library
                </button>
              </li>
            </ul>
          </div>

          {/* Col 4: Platform & Legal */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">Company & Legal</h4>
            <ul className="space-y-2.5 text-xs">
              <li>
                <button onClick={() => navigateTo('pricing')} className="hover:text-cyan-400 transition-colors">
                  Pricing & Creator Pro
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('about')} className="hover:text-cyan-400 transition-colors">
                  About vidoclip
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('faq')} className="hover:text-cyan-400 transition-colors">
                  Help & FAQ
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('contact')} className="hover:text-cyan-400 transition-colors">
                  Contact Support
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('terms')} className="hover:text-cyan-400 transition-colors">
                  Terms of Service
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('privacy')} className="hover:text-cyan-400 transition-colors">
                  Privacy Policy
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('copyright')} className="hover:text-cyan-400 transition-colors">
                  Copyright Policy
                </button>
              </li>
              <li>
                <button onClick={() => navigateTo('admin')} className="hover:text-cyan-400 transition-colors font-semibold text-cyan-400/90">
                  Admin Dashboard
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <p>© {new Date().getFullYear()} vidoclip Studio. All rights reserved.</p>
          <p className="text-center sm:text-right">
            Respect copyright laws. Only process or download content you own or have permission to use.
          </p>
        </div>
      </div>
    </footer>
  );
};
