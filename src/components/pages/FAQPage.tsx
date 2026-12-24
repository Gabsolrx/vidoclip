import React, { useState } from 'react';

interface FAQItem {
  question: string;
  answer: string;
  category: 'general' | 'video' | 'image' | 'legal';
}

const FAQS: FAQItem[] = [
  {
    category: 'legal',
    question: 'Is downloading videos from social media legal?',
    answer: 'Downloading videos is lawful when you are saving your own creative content, content licensed under Creative Commons, public domain works, or media where you have express written permission from the copyright owner. vidoclip complies strictly with copyright laws. vidoclip does not bypass DRM, encryption, or private account restrictions.',
  },
  {
    category: 'general',
    question: 'Do I need an account to use the tools?',
    answer: 'Yes. Users must sign up and create a free account the first time they use the website to access all media tools—including social media video downloading, AI video and image creation, social media resizing, photo editing, video and image compression, and format conversion—as well as to save custom presets and maintain recent project history across devices.',
  },
  {
    category: 'video',
    question: 'What are the maximum video upload file sizes?',
    answer: 'For free on-device browser processing, you can upload videos up to 300MB. Pro tier users can upload up to 2GB per video through high-speed server-side encoding queues.',
  },
  {
    category: 'video',
    question: 'Does video compression reduce video quality?',
    answer: 'Any lossy compression balances bit density against resolution. However, vidoclip uses modern variable bitrate algorithms and psychoacoustic audio retention to discard imperceptible data first. With our "Balanced" preset, files typically reduce by 40%–60% with negligible human-perceivable difference.',
  },
  {
    category: 'video',
    question: 'How fast is the video processing?',
    answer: 'Because client-side processing happens directly on your device CPU and GPU without waiting in long cloud upload queues, short clips (1–3 minutes) often compress in 10 to 30 seconds. Speed depends primarily on your device hardware.',
  },
  {
    category: 'general',
    question: 'What video and image formats are supported?',
    answer: 'Video input: MP4, WebM, MOV, and MKV. Video export: WebM and MP4 (subject to browser platform support). Audio extraction: WAV and MP3. Image input & output: JPEG, PNG, and WebP.',
  },
  {
    category: 'legal',
    question: 'What happens to my uploaded files? Are they stored?',
    answer: 'Your privacy is paramount. Client-side jobs are processed directly inside your browser sandbox and are NEVER uploaded to any central server. For any server-assisted jobs, temporary files are held in memory or encrypted scratch volumes and permanently purged within 60 minutes.',
  },
  {
    category: 'general',
    question: 'Does vidoclip work on mobile smartphones (Android & iOS)?',
    answer: 'Yes. vidoclip is engineered with a mobile-first responsive architecture. All tools function smoothly in mobile Chrome, Safari, Firefox, and Samsung Internet on Android phones, iPhones, and tablets.',
  },
  {
    category: 'general',
    question: 'What are the differences between Free and Pro plans?',
    answer: 'Everything is completely free to use for now, and the Pro plan is not available yet. Free users enjoy full access to browser-based and AI tools with a 300MB video limit and batch image compression with ZIP downloads. When Pro becomes available, Pro users will unlock 2GB video uploads, 50-file batch queues with ZIP downloads, priority cloud workers, and no advertisements.',
  },
  {
    category: 'video',
    question: 'Why did my video compression fail or run slowly?',
    answer: 'Very large 4K files on devices with low RAM (such as older phones) can occasionally cause the browser to throttle background tabs. We recommend keeping the vidoclip tab active while encoding, or scaling the resolution down to 720p.',
  },
];

export const FAQPage: React.FC = () => {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  const filtered = FAQS.filter((faq) => {
    const matchesSearch =
      faq.question.toLowerCase().includes(search.toLowerCase()) ||
      faq.answer.toLowerCase().includes(search.toLowerCase());
    const matchesCat = selectedCategory === 'all' || faq.category === selectedCategory;
    return matchesSearch && matchesCat;
  });

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 sm:py-16 space-y-12 animate-in fade-in font-sans">
      
      {/* Header */}
      <div className="text-center space-y-4">
        <div className="inline-block px-3 py-1 rounded-full bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#22D3EE] text-xs font-bold">
          Knowledge Base
        </div>
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#F8FAFC] tracking-tight">
          Frequently Asked Questions
        </h1>
        <p className="text-[#A6B2C8] text-base sm:text-lg max-w-2xl mx-auto">
          Everything you need to know about video compression, photo editing, download permissions, and limits.
        </p>

        {/* Search Input without icon */}
        <div className="max-w-lg mx-auto pt-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search questions (e.g. compression, legality, mobile)..."
            className="w-full px-5 py-3 rounded-2xl border border-white/10 bg-[#0E1425] focus:ring-2 focus:ring-[#8B5CF6]/50 focus:border-[#22D3EE] text-[#F8FAFC] placeholder-[#A6B2C8]/50 text-sm font-medium focus:outline-none"
          />
        </div>

        {/* Category Filters */}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          {[
            { id: 'all', label: 'All Questions' },
            { id: 'video', label: 'Video & Audio' },
            { id: 'image', label: 'Photo Editing' },
            { id: 'legal', label: 'Privacy & Legal' },
          ].map((cat) => (
            <button
              key={cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                selectedCategory === cat.id
                  ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md'
                  : 'bg-[#0E1425] text-[#CBD5E1] border border-white/10 hover:bg-[#172139]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* Accordion FAQ List */}
      <div className="space-y-3">
        {filtered.map((faq, idx) => {
          const isOpen = openIndex === idx;

          return (
            <div
              key={idx}
              className="bg-[#121A2D] rounded-2xl border border-white/10 overflow-hidden shadow-xl transition-all"
            >
              <button
                onClick={() => setOpenIndex(isOpen ? null : idx)}
                className="w-full p-5 text-left flex items-center justify-between gap-4 hover:bg-[#172139]/60 transition-colors cursor-pointer"
              >
                <span className="font-bold text-[#F8FAFC] text-sm sm:text-base">
                  {faq.question}
                </span>
                <span className="text-xs font-black text-[#22D3EE]">
                  {isOpen ? '▲' : '▼'}
                </span>
              </button>

              {isOpen && (
                <div className="px-5 pb-5 text-xs sm:text-sm text-[#A6B2C8] leading-relaxed border-t border-white/10 pt-3 animate-in fade-in">
                  {faq.answer}
                </div>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="py-12 text-center text-[#A6B2C8]">
            No matching questions found for "{search}".
          </div>
        )}
      </div>

    </div>
  );
};
