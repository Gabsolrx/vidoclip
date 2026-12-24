import React, { useState } from 'react';

interface LegalPagesProps {
  initialTab?: 'privacy' | 'terms' | 'copyright';
}

export const LegalPages: React.FC<LegalPagesProps> = ({ initialTab = 'privacy' }) => {
  const [activeTab, setActiveTab] = useState<'privacy' | 'terms' | 'copyright'>(initialTab);

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 sm:py-16 space-y-10 animate-in fade-in font-sans">
      
      {/* Header Tabs - No icons */}
      <div className="flex flex-wrap items-center justify-center gap-2 border-b border-white/10 pb-4">
        <button
          onClick={() => setActiveTab('privacy')}
          className={`px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold transition-all ${
            activeTab === 'privacy'
              ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md'
              : 'bg-[#0E1425] text-[#CBD5E1] border border-white/10 hover:bg-[#172139]'
          }`}
        >
          Privacy Policy
        </button>

        <button
          onClick={() => setActiveTab('terms')}
          className={`px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold transition-all ${
            activeTab === 'terms'
              ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md'
              : 'bg-[#0E1425] text-[#CBD5E1] border border-white/10 hover:bg-[#172139]'
          }`}
        >
          Terms of Service
        </button>

        <button
          onClick={() => setActiveTab('copyright')}
          className={`px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold transition-all ${
            activeTab === 'copyright'
              ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md'
              : 'bg-[#0E1425] text-[#CBD5E1] border border-white/10 hover:bg-[#172139]'
          }`}
        >
          Copyright Policy
        </button>
      </div>

      {/* Privacy Policy */}
      {activeTab === 'privacy' && (
        <div className="bg-[#121A2D] rounded-3xl p-8 sm:p-12 shadow-2xl border border-white/10 space-y-6 text-[#A6B2C8] leading-relaxed text-sm">
          <div className="border-b border-white/10 pb-4 space-y-1">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#F8FAFC]">Privacy Policy</h1>
            <p className="text-xs text-[#A6B2C8]">Last updated: October 2026 • Compliant with NDPR & GDPR standards</p>
          </div>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">1. Client-Side On-Device Processing</h2>
            <p>
              vidoclip is built around a client-first privacy paradigm. Video compression, image editing, color grading, cropping, and audio extraction are executed locally inside your web browser sandbox using HTML5 Canvas, Web Audio API, and WebCodecs.
            </p>
            <p className="font-semibold text-[#22D3EE] bg-[#0E1425] p-3 rounded-xl border border-[#22D3EE]/30">
              Your video files and photographs are not uploaded to, viewed by, or permanently stored on vidoclip servers during standard browser processing.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">2. Server-Assisted Jobs & Automatic Purging</h2>
            <p>
              If you utilize optional cloud-assisted encoding for files exceeding browser memory boundaries, your media files are held in encrypted temporary scratch storage only for the duration required to complete the transcode. All temporary files are permanently and automatically deleted within sixty (60) minutes of processing.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">3. Information We Collect</h2>
            <p>
              First-time users must create a free account before using any tool on the website. When you register an account, we store only your email address, display name, and workspace preferences so you can access the tools and manage your project history. We never sell, rent, or trade your personal information.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">4. Payment Security</h2>
            <p>
              Payments and paid subscriptions are not available right now, as all tools on the website are currently free to use. vidoclip does not collect, process, or store any credit card numbers, billing details, or bank credentials.
            </p>
          </section>
        </div>
      )}

      {/* Terms of Service */}
      {activeTab === 'terms' && (
        <div className="bg-[#121A2D] rounded-3xl p-8 sm:p-12 shadow-2xl border border-white/10 space-y-6 text-[#A6B2C8] leading-relaxed text-sm">
          <div className="border-b border-white/10 pb-4 space-y-1">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#F8FAFC]">Terms of Service</h1>
            <p className="text-xs text-[#A6B2C8]">Effective Date: October 2026</p>
          </div>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">1. Acceptance of Terms</h2>
            <p>
              By accessing and using vidoclip, you confirm that you have read, understood, and agreed to these Terms of Service. If you do not agree with any part of these terms, you must discontinue use immediately.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">2. Permitted Use</h2>
            <p>
              vidoclip provides software utilities for video compression, photo editing, and social media media preparation. You agree to utilize vidoclip only for lawful purposes, and you must possess the necessary rights, licenses, or permissions to process, edit, or convert the media files you supply.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">3. Prohibited Conduct</h2>
            <p>You agree NOT to:</p>
            <ul className="list-disc pl-5 space-y-1 text-xs">
              <li>Submit malware, viruses, or malicious payloads through file uploads.</li>
              <li>Attempt to perform denial-of-service (DoS) attacks or circumvent API rate limits.</li>
              <li>Reverse engineer or compromise server infrastructure.</li>
              <li>Use the service to infringe upon the intellectual property rights of third parties.</li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">4. Disclaimer of Warranties</h2>
            <p>
              vidoclip is provided on an "as is" and "as available" basis without warranties of any kind. While we strive for maximum uptime and visual precision, we cannot guarantee that processing will never be interrupted or that lossy compression will result in zero perceptible artifacts.
            </p>
          </section>
        </div>
      )}

      {/* Copyright Policy */}
      {activeTab === 'copyright' && (
        <div className="bg-[#121A2D] rounded-3xl p-8 sm:p-12 shadow-2xl border border-white/10 space-y-6 text-[#A6B2C8] leading-relaxed text-sm">
          <div className="border-b border-white/10 pb-4 space-y-1">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#F8FAFC]">
              Copyright Policy
            </h1>
            <p className="text-xs text-[#A6B2C8]">Strict Anti-Circumvention & Copyright Compliance</p>
          </div>

          <div className="p-4 rounded-2xl bg-[#0E1425] border border-amber-500/30 text-xs text-amber-200 leading-relaxed">
            <strong className="text-amber-300">Notice on Intellectual Property:</strong> vidoclip provides tools for creator-owned content, Creative Commons media, and authorized public domain material. We strictly respect intellectual property rights, copyright laws, and platform terms of service.
          </div>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">1. Strict Anti-Circumvention Policy</h2>
            <p>
              vidoclip does NOT provide software designed to circumvent technological protection measures (TPMs), digital rights management (DRM), access control systems, encryption mechanisms, or password protections. Any media protected by DRM or subscription paywalls cannot and will not be decrypted or extracted by this software.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">2. User Responsibility & Authorization</h2>
            <p>
              When utilizing the video downloader, AI studio, resizer, compressor, or editor, you represent and warrant that:
            </p>
            <ul className="list-disc pl-5 space-y-1 text-xs">
              <li>You are the original copyright holder of the submitted content; OR</li>
              <li>You have received express authorization or licensing from the copyright holder; OR</li>
              <li>The content has been published under a Creative Commons or public license permitting reproduction and editing; OR</li>
              <li>Your usage constitutes recognized Fair Use under applicable copyright law (e.g. scholarship, commentary, research).</li>
            </ul>
          </section>
        </div>
      )}

    </div>
  );
};
