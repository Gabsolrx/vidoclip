import React from 'react';
import { useApp } from '../../context/AppContext';

export const AboutPage: React.FC = () => {
  const { navigateTo } = useApp();

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 sm:py-16 space-y-16 animate-in fade-in font-sans">
      
      {/* Title */}
      <div className="text-center space-y-4 max-w-3xl mx-auto">
        <div className="inline-block px-3 py-1 rounded-full bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#22D3EE] text-xs font-bold">
          Our Mission & Technology
        </div>
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#F8FAFC] tracking-tight">
          Empowering Creators Worldwide with Fast, Private Media Tools
        </h1>
        <p className="text-[#A6B2C8] text-base sm:text-lg leading-relaxed">
          vidoclip was founded with a singular conviction: creators shouldn't need expensive desktop rigs, bloated proprietary software, or unlimited broadband just to download social media videos, generate AI videos and images, animate photos, resize content for social platforms, edit photos, compress videos and images, and convert media formats.
        </p>
      </div>

      {/* Core Values - No icons */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
        <div className="p-8 rounded-3xl bg-[#121A2D] border border-white/10 shadow-xl space-y-4">
          <span className="px-3 py-1 rounded-lg bg-[#8B5CF6]/20 border border-[#8B5CF6]/30 text-[#C4B5FD] text-xs font-bold uppercase">
            Privacy First
          </span>
          <h3 className="text-lg font-bold text-[#F8FAFC]">Privacy by Architecture</h3>
          <p className="text-xs sm:text-sm text-[#A6B2C8] leading-relaxed">
            We prioritize on-device WebCodecs and Canvas execution so your personal clips and photographs never traverse external servers unless specifically instructed.
          </p>
        </div>

        <div className="p-8 rounded-3xl bg-[#121A2D] border border-white/10 shadow-xl space-y-4">
          <span className="px-3 py-1 rounded-lg bg-[#22D3EE]/20 border border-[#22D3EE]/30 text-[#67E8F9] text-xs font-bold uppercase">
            Bandwidth
          </span>
          <h3 className="text-lg font-bold text-[#F8FAFC]">Bandwidth-Conscious</h3>
          <p className="text-xs sm:text-sm text-[#A6B2C8] leading-relaxed">
            Creators everywhere often face steep mobile data costs and bandwidth limits. Our smart compression and on-device processing help creators save hundreds of gigabytes of data every month.
          </p>
        </div>

        <div className="p-8 rounded-3xl bg-[#121A2D] border border-white/10 shadow-xl space-y-4">
          <span className="px-3 py-1 rounded-lg bg-pink-500/20 border border-pink-500/30 text-pink-300 text-xs font-bold uppercase">
            Efficiency
          </span>
          <h3 className="text-lg font-bold text-[#F8FAFC]">Zero-Friction Access</h3>
          <p className="text-xs sm:text-sm text-[#A6B2C8] leading-relaxed">
            No forced credit cards, no mandatory software installers, and no misleading download traps. Pure utility built for high performance.
          </p>
        </div>
      </div>

      {/* Engineering Story */}
      <div className="bg-[#0E1425] border border-white/10 text-white rounded-3xl p-8 sm:p-12 space-y-6 shadow-2xl">
        <div className="inline-block px-3 py-1 rounded-full bg-[#8B5CF6]/20 text-[#22D3EE] text-xs font-bold border border-[#8B5CF6]/30">
          Behind the Technology
        </div>
        <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F8FAFC]">
          How vidoclip Outperforms Traditional Online Converters
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 text-xs sm:text-sm text-[#A6B2C8] leading-relaxed">
          <p>
            Traditional online video converters require users to upload a 500MB video to a cloud server, wait in a slow server queue, and then download the 250MB result back down. That consumes 750MB of internet data and takes 15 minutes.
          </p>
          <p>
            vidoclip performs rendering, cropping, color grading, and stream compression directly on your GPU using HTML5 Canvas and MediaRecorder APIs. Your internet data consumption is ZERO, and processing is nearly instantaneous.
          </p>
        </div>

        <div className="pt-4">
          <button
            onClick={() => navigateTo('video-compressor')}
            className="px-6 py-3 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white font-bold rounded-xl text-xs transition-all shadow-lg shadow-[#8B5CF6]/20 cursor-pointer"
          >
            Try Video Compressor Now
          </button>
        </div>
      </div>

    </div>
  );
};
