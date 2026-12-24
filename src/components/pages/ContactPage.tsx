import React from 'react';

export const ContactPage: React.FC = () => {
  return (
    <div className="max-w-3xl mx-auto px-4 py-8 sm:py-16 space-y-10 animate-in fade-in font-sans">
      {/* Title */}
      <div className="text-center space-y-3 max-w-2xl mx-auto">
        <div className="inline-block px-3 py-1 rounded-full bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#22D3EE] text-xs font-bold">
          Get In Touch
        </div>
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#F8FAFC] tracking-tight">
          We’re Here to Help
        </h1>
        <p className="text-[#A6B2C8] text-base sm:text-lg">
          Have questions or need support? Reach out to us directly via our official contact email below.
        </p>
      </div>

      {/* Single Email Contact Card */}
      <div className="bg-[#121A2D] text-white rounded-3xl p-8 sm:p-10 space-y-6 shadow-2xl border border-white/10 max-w-xl mx-auto text-center">
        <h3 className="text-xl font-bold text-[#F8FAFC]">Contact Channel</h3>

        <div className="p-6 rounded-2xl bg-[#0E1425] border border-white/10 space-y-2">
          <div className="text-[#22D3EE] font-bold uppercase text-xs tracking-wider">
            Official Contact Email
          </div>
          <a
            href="mailto:vidoclip123@gmail.com"
            className="text-white hover:text-[#22D3EE] font-extrabold text-lg sm:text-xl block transition-colors break-all"
          >
            vidoclip123@gmail.com
          </a>
        </div>

        <a
          href="mailto:vidoclip123@gmail.com"
          className="inline-block w-full py-4 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white font-extrabold rounded-2xl shadow-lg shadow-[#8B5CF6]/20 transition-all text-sm"
        >
          Email vidoclip123@gmail.com
        </a>
      </div>
    </div>
  );
};
