import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';

export const PricingPage: React.FC = () => {
  const { addToast, navigateTo, freeMaxVideoUploadMB } = useApp();
  const [currency, setCurrency] = useState<'USD' | 'NGN'>('USD');
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');

  const plans = [
    {
      name: 'Free Starter',
      description: 'Ideal for casual creators and students optimizing social content.',
      priceUSD: 0,
      priceNGN: 0,
      badge: 'Always Free',
      features: [
        `Browser-based video compression (up to ${freeMaxVideoUploadMB} MB)`,
        'Full photo editor with filters & crop presets',
        'Batch image compression up to 10 images at once',
        'Public video stream analyzer & downloader',
        'Direct download without account signup',
        'Standard client-side processing speed',
      ],
      isPopular: false,
      cta: 'Get Started Free',
      planId: 'free',
    },
    {
      name: 'Creator Pro',
      description: 'Built for social media managers, influencers, and active YouTubers.',
      priceUSD: billingCycle === 'monthly' ? 9 : 7,
      priceNGN: billingCycle === 'monthly' ? 7500 : 5800,
      badge: 'Most Popular',
      features: [
        'Large video compression up to 2 GB per file',
        'Batch compression up to 50 photos at once with ZIP download',
        'Fast server-side encoding queue priority',
        'AI video creation & image animation to MP4',
        'Custom watermark branding & saved presets',
        'No advertisements & premium support',
      ],
      isPopular: true,
      cta: 'Not Available Right Now',
      planId: 'pro',
    },
    {
      name: 'Studio Team',
      description: 'For digital agencies, video production houses, and marketing teams.',
      priceUSD: billingCycle === 'monthly' ? 29 : 24,
      priceNGN: billingCycle === 'monthly' ? 24000 : 19500,
      badge: 'Coming Soon',
      features: [
        'Massive file processing up to 10 GB per job',
        'Unlimited batch queues and background processing',
        'Multi-user seats with centralized billing',
        'REST API access for automated media processing',
        'Dedicated server workers with 99.9% uptime SLA',
        'Priority 24/7 dedicated support representative',
      ],
      isPopular: false,
      cta: 'Not Available Right Now',
      planId: 'studio',
    },
  ];

  const handleSelectPlan = (plan: typeof plans[0]) => {
    if (plan.planId === 'free') {
      try {
        sessionStorage.setItem('vidoclip_auth_mode', 'signup');
      } catch {
        // Ignore storage errors
      }
      navigateTo('auth');
    } else {
      addToast(
        'info',
        'Go Pro is not available right now',
        `${plan.name} subscriptions are currently unavailable. Enjoy all core tools for free!`
      );
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 sm:py-16 space-y-16 animate-in fade-in font-sans">
      
      {/* Header */}
      <div className="text-center space-y-4 max-w-3xl mx-auto">
        <div className="inline-block px-3.5 py-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold">
          Go Pro Plans Are Not Available Right Now • All Core Tools Are Currently Free
        </div>
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#F8FAFC] tracking-tight">
          Simple, Transparent Plans for Every Creator
        </h1>
        <p className="text-[#A6B2C8] text-base sm:text-lg">
          Pro upgrades are temporarily unavailable while all core media tools remain unlocked and free to use.
        </p>

        {/* Currency & Billing Toggles */}
        <div className="pt-4 flex flex-wrap items-center justify-center gap-4">
          <div className="p-1 bg-[#0E1425] rounded-2xl flex items-center border border-white/10">
            <button
              onClick={() => setCurrency('USD')}
              className={`px-4 py-1.5 text-xs font-bold rounded-xl transition-all ${
                currency === 'USD' ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md' : 'text-[#A6B2C8] hover:text-white'
              }`}
            >
              USD ($)
            </button>
            <button
              onClick={() => setCurrency('NGN')}
              className={`px-4 py-1.5 text-xs font-bold rounded-xl transition-all ${
                currency === 'NGN' ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md' : 'text-[#A6B2C8] hover:text-white'
              }`}
            >
              NGN (₦)
            </button>
          </div>

          <div className="p-1 bg-[#0E1425] rounded-2xl flex items-center border border-white/10">
            <button
              onClick={() => setBillingCycle('monthly')}
              className={`px-4 py-1.5 text-xs font-bold rounded-xl transition-all ${
                billingCycle === 'monthly' ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md' : 'text-[#A6B2C8] hover:text-white'
              }`}
            >
              Monthly
            </button>
            <button
              onClick={() => setBillingCycle('yearly')}
              className={`px-4 py-1.5 text-xs font-bold rounded-xl transition-all ${
                billingCycle === 'yearly' ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md' : 'text-[#A6B2C8] hover:text-white'
              }`}
            >
              Yearly (Save 20%)
            </button>
          </div>
        </div>
      </div>

      {/* Pricing Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-stretch">
        {plans.map((plan, idx) => {
          const price = currency === 'USD' ? `$${plan.priceUSD}` : `₦${plan.priceNGN.toLocaleString()}`;
          const isUnavailable = plan.planId !== 'free';

          return (
            <div
              key={idx}
              className={`rounded-3xl p-8 flex flex-col justify-between transition-all duration-200 relative ${
                plan.isPopular
                  ? 'bg-gradient-to-b from-[#172139] via-[#121A2D] to-[#0E1425] text-white shadow-2xl border border-slate-700 opacity-85'
                  : 'bg-[#121A2D] text-[#CBD5E1] border border-white/10 shadow-xl'
              }`}
            >
              {plan.isPopular && (
                <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full bg-slate-800 border border-slate-600 text-slate-300 text-xs font-extrabold uppercase tracking-wide shadow-lg">
                  Not Available Right Now
                </div>
              )}

              <div className="space-y-6">
                <div>
                  <h3 className="text-xl font-extrabold text-[#F8FAFC]">
                    {plan.name}
                  </h3>
                  <p className="text-xs mt-1 leading-relaxed text-[#A6B2C8]">
                    {plan.description}
                  </p>
                </div>

                <div className="flex items-baseline gap-1">
                  <span className="text-4xl font-extrabold tracking-tight text-[#F8FAFC]">{price}</span>
                  {plan.priceUSD > 0 && (
                    <span className="text-xs text-[#A6B2C8]">
                      / month
                    </span>
                  )}
                </div>

                <div className="space-y-3 pt-4 border-t border-white/10">
                  <span className="text-xs font-bold uppercase tracking-wider block text-[#22D3EE]">
                    What's included:
                  </span>
                  <ul className="space-y-2.5">
                    {plan.features.map((feat, fIdx) => (
                      <li key={fIdx} className="flex items-start gap-2 text-xs leading-relaxed">
                        <span className="text-[#CBD5E1]">{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="pt-8">
                <button
                  onClick={() => handleSelectPlan(plan)}
                  className={`w-full py-4 rounded-2xl font-extrabold text-sm transition-all shadow-md ${
                    isUnavailable
                      ? 'bg-slate-800/80 text-slate-400 border border-slate-700 cursor-not-allowed'
                      : 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white cursor-pointer'
                  }`}
                >
                  {plan.cta}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Payment Security Note */}
      <div className="p-6 rounded-3xl bg-[#121A2D] border border-white/10 flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-[#A6B2C8]">
        <div>
          <strong className="text-[#F8FAFC] block text-sm">Payments Are Not Available Right Now</strong>
          <span>Paid plans and payment processing are currently unavailable. All core tools are free to use with your account.</span>
        </div>
        <div className="text-[#A6B2C8] text-right">
          No credit card or payment required
        </div>
      </div>

    </div>
  );
};
