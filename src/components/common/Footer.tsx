import React from 'react';
import { useApp } from '../../context/AppContext';
import { VidoclipLogo } from './VidoclipLogo';

export const Footer: React.FC = () => {
  const { navigateTo } = useApp();

  return (
    <footer className="bg-[#060913] text-[#A6B2C8] border-t border-slate-800/80 mt-14">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">
          {/* Brand Summary */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-center gap-3">
              <VidoclipLogo size="md" />
              <span className="font-extrabold text-xl tracking-tight text-white">
                vido<span className="bg-gradient-to-r from-violet-400 to-cyan-400 bg-clip-text text-transparent">clip</span>
              </span>
            </div>
            <p className="text-sm text-[#A6B2C8] max-w-md leading-relaxed">
              The all-in-one AI video creator, image generator, social resizer, and media optimization platform. Create, resize, compress, and download content in your browser.
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1 text-xs text-slate-400">
              <span>Privacy-First Processing</span>
              <span aria-hidden="true">·</span>
              <span>Global CDN Ready</span>
            </div>
          </div>

          {/* Company */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">Company</h4>
            <ul className="space-y-2.5 text-xs">
              <li>
                <button
                  onClick={() => navigateTo('about')}
                  className="hover:text-cyan-400 transition-colors cursor-pointer"
                >
                  About vidoclip
                </button>
              </li>
              <li>
                <button
                  onClick={() => navigateTo('pricing')}
                  className="hover:text-cyan-400 transition-colors cursor-pointer"
                >
                  Pricing &amp; Plans
                </button>
              </li>
              <li>
                <button
                  onClick={() => navigateTo('faq')}
                  className="hover:text-cyan-400 transition-colors cursor-pointer"
                >
                  Help &amp; FAQ
                </button>
              </li>
              <li>
                <button
                  onClick={() => navigateTo('contact')}
                  className="hover:text-cyan-400 transition-colors cursor-pointer"
                >
                  Contact Support
                </button>
              </li>
            </ul>
          </div>

          {/* Legal */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">Legal</h4>
            <ul className="space-y-2.5 text-xs">
              <li>
                <button
                  onClick={() => navigateTo('terms')}
                  className="hover:text-cyan-400 transition-colors cursor-pointer"
                >
                  Terms of Service
                </button>
              </li>
              <li>
                <button
                  onClick={() => navigateTo('privacy')}
                  className="hover:text-cyan-400 transition-colors cursor-pointer"
                >
                  Privacy Policy
                </button>
              </li>
              <li>
                <button
                  onClick={() => navigateTo('copyright')}
                  className="hover:text-cyan-400 transition-colors cursor-pointer"
                >
                  Copyright &amp; DMCA Policy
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
