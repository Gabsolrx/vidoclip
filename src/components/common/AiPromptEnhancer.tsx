import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../config/api';

export interface PromptEnhancementBreakdown {
  mainSubject: string;
  subjectAppearance: string;
  clothing: string;
  environment: string;
  objects: string;
  lighting: string;
  cameraAngle: string;
  composition: string;
  visualStyle: string;
  videoMovement: string;
}

export interface PromptEnhancementResult {
  originalPrompt: string;
  enhancedPrompt: string;
  professionalPrompt: string;
  breakdown: PromptEnhancementBreakdown;
}

interface AiPromptEnhancerProps {
  prompt: string;
  mode: 'image' | 'edit' | 'video';
  style?: string;
  motion?: string;
  onApplyPrompt: (selectedPrompt: string, tier: 'original' | 'enhanced' | 'professional') => void;
}

export const AiPromptEnhancer: React.FC<AiPromptEnhancerProps> = ({
  prompt,
  mode,
  style,
  motion,
  onApplyPrompt,
}) => {
  const { addToast, authToken } = useApp();
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [result, setResult] = useState<PromptEnhancementResult | null>(null);
  const [selectedTier, setSelectedTier] = useState<'original' | 'enhanced' | 'professional'>('enhanced');
  const [editableText, setEditableText] = useState('');

  const handleAnalyzeAndEnhance = async () => {
    const clean = prompt.trim();
    if (!clean) {
      addToast('warning', 'Enter a prompt first', 'Type a short idea above before running the AI Prompt Enhancer.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await apiFetch('/api/ai/prompt-enhance', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ prompt: clean, mode, style, motion }),
      });
      const data = await res.json();
      if (!res.ok || !data?.enhancedPrompt) {
        throw new Error(data?.error || 'Could not enhance prompt.');
      }
      setResult(data);
      setSelectedTier('enhanced');
      setEditableText(data.enhancedPrompt);
      setIsOpen(true);
      addToast('success', 'Prompt Enhanced', 'Choose Original, Enhanced, or Professional and edit freely.');
    } catch (err: unknown) {
      addToast(
        'error',
        'Prompt Enhancement Failed',
        err instanceof Error ? err.message : 'Unable to enhance prompt right now.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleTierSwitch = (tier: 'original' | 'enhanced' | 'professional') => {
    setSelectedTier(tier);
    if (!result) return;
    if (tier === 'original') setEditableText(result.originalPrompt);
    else if (tier === 'enhanced') setEditableText(result.enhancedPrompt);
    else setEditableText(result.professionalPrompt);
  };

  const handleApply = () => {
    if (!editableText.trim()) return;
    onApplyPrompt(editableText.trim(), selectedTier);
    setIsOpen(false);
    addToast('info', `Applied ${selectedTier} prompt`);
  };

  const breakdownRows = result
    ? [
        { label: 'Main Subject', value: result.breakdown.mainSubject },
        { label: 'Appearance', value: result.breakdown.subjectAppearance },
        { label: 'Clothing', value: result.breakdown.clothing },
        { label: 'Environment', value: result.breakdown.environment },
        { label: 'Objects', value: result.breakdown.objects },
        { label: 'Lighting', value: result.breakdown.lighting },
        { label: 'Camera Angle', value: result.breakdown.cameraAngle },
        { label: 'Composition', value: result.breakdown.composition },
        { label: 'Visual Style', value: result.breakdown.visualStyle },
        { label: 'Video Movement', value: result.breakdown.videoMovement },
      ]
    : [];

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleAnalyzeAndEnhance}
          disabled={isLoading}
          className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-gradient-to-r from-cyan-950/90 to-violet-950/90 hover:from-cyan-900/90 hover:to-violet-900/90 text-cyan-300 border border-cyan-500/40 transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {isLoading ? (
            <>
              <span className="w-3 h-3 rounded-full border-2 border-cyan-300 border-t-transparent animate-spin" />
              <span>Analyzing Prompt...</span>
            </>
          ) : (
            <span>AI Prompt Enhancer (Structured)</span>
          )}
        </button>

        {result && (
          <button
            type="button"
            onClick={() => setIsOpen((v) => !v)}
            className="text-[11px] font-semibold text-slate-400 hover:text-cyan-300 cursor-pointer"
          >
            {isOpen ? 'Hide Enhancer Panel' : 'Open Enhanced Tiers'}
          </button>
        )}
      </div>

      {isOpen && result && (
        <div className="rounded-2xl bg-[#080B16] border border-cyan-500/35 p-3.5 space-y-3 shadow-inner">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">
              Choose Prompt Tier & Edit Before Generating
            </span>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'original', label: 'Original' },
                  { id: 'enhanced', label: 'Enhanced' },
                  { id: 'professional', label: 'Professional' },
                ] as const
              ).map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => handleTierSwitch(tier.id)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${
                    selectedTier === tier.id
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/60'
                      : 'bg-[#121A2D] text-slate-400 hover:text-white border border-slate-800'
                  }`}
                >
                  {tier.label}
                </button>
              ))}
            </div>
          </div>

          <textarea
            value={editableText}
            onChange={(e) => setEditableText(e.target.value)}
            rows={3}
            className="w-full bg-[#121A2D] border border-slate-700 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-cyan-400 resize-y leading-relaxed"
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-400">
              Edit above directly, then click Use Selected Prompt.
            </span>
            <button
              type="button"
              onClick={handleApply}
              className="px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-bold transition cursor-pointer"
            >
              Use Selected Prompt
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-slate-800/80">
            {breakdownRows.map((item) => (
              <div
                key={item.label}
                className="px-2.5 py-1.5 rounded-lg bg-[#121A2D]/90 border border-slate-800/80"
              >
                <span className="text-[9px] font-bold uppercase text-cyan-400 block">
                  {item.label}
                </span>
                <span className="text-[10px] text-slate-300 line-clamp-2 leading-snug">
                  {item.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
