import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import {
  saveMediaBlob,
  saveFileToPhoneGallery,
  triggerReliableDownload,
  dataUrlToBlobSync,
} from '../../services/mediaStorage';
import { AiPromptEnhancer } from '../common/AiPromptEnhancer';
import { apiFetch } from '../../config/api';

interface GeneratedVariation {
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  seed: number;
}

interface GeneratedImage {
  id: string;
  prompt: string;
  model: string;
  provider: string;
  license: string;
  commercialUse: boolean;
  style: string;
  aspectRatio: string;
  dataUrl: string;
  serverOutputUrl?: string;
  filename?: string;
  variations: GeneratedVariation[];
  timestamp: number;
}

interface CloudflareQuotaState {
  configured: boolean;
  dailyNeuronLimit: number;
  neuronsUsedToday: number;
  neuronsRemaining: number;
  percentUsed: number;
  exhausted: boolean;
  resetAtUtc: string;
  resetsInLabel: string;
  fairUsePerIpDailyLimit: number;
  fairUsePerAccountDailyLimit: number;
}

const IMAGE_MODELS = [
  {
    id: '@cf/black-forest-labs/flux-1-schnell',
    label: 'FLUX.1 Schnell (Cloudflare Workers AI)',
    license: 'Apache-2.0',
    commercialUse: true,
    isCloudflare: true,
    supportsNegative: true,
    desc: 'Primary free FLUX.1 Schnell via Cloudflare Workers AI (shared 10,000 Neurons/day website pool).',
  },
  {
    id: '@cf/black-forest-labs/flux-2-klein-4b',
    label: 'FLUX.2 Klein 4B (Cloudflare Workers AI)',
    license: 'FLUX.2 Open Weights',
    commercialUse: false,
    isCloudflare: true,
    supportsNegative: true,
    desc: 'Fast 4-step Cloudflare FLUX.2 model with native custom aspect dimensions.',
  },
  {
    id: 'black-forest-labs/FLUX.1-schnell',
    label: 'FLUX.1 Schnell (HF Space)',
    license: 'Apache-2.0',
    commercialUse: true,
    isCloudflare: false,
    supportsNegative: true,
    desc: 'Fast 4-step open-weight fallback on free Hugging Face Spaces.',
  },
  {
    id: 'black-forest-labs/FLUX.1-dev',
    label: 'FLUX.1 Dev',
    license: 'FLUX.1-dev Non-Commercial',
    commercialUse: false,
    isCloudflare: false,
    supportsNegative: true,
    desc: 'High-detail 28-step FLUX diffusion for intricate scenes & lighting.',
  },
  {
    id: 'black-forest-labs/FLUX.1-Krea-dev',
    label: 'FLUX.1 Krea Dev',
    license: 'FLUX.1-dev Non-Commercial',
    commercialUse: false,
    isCloudflare: false,
    supportsNegative: true,
    desc: 'Photorealism-tuned FLUX weights for natural skin & photography.',
  },
  {
    id: 'Qwen/Qwen-Image',
    label: 'Qwen-Image',
    license: 'Apache-2.0',
    commercialUse: true,
    isCloudflare: false,
    supportsNegative: false,
    desc: 'Apache-2.0 open-weight multimodal generator strong at scene text & posters.',
  },
];

const STYLE_PRESETS = [
  { id: 'photorealistic', label: 'Photorealistic 8K', desc: 'Crisp natural lighting & 85mm depth' },
  { id: 'anime', label: 'Anime & Manga', desc: 'Vibrant cel shading & clean linework' },
  { id: 'cinematic-3d', label: 'Cinematic 3D', desc: 'Stylized 3D octane render & soft light' },
  { id: 'cyberpunk', label: 'Cyberpunk Neon', desc: 'Atmospheric nightscape & neon glow' },
  { id: 'fantasy', label: 'Fantasy Concept', desc: 'Painterly ethereal world & light rays' },
  { id: 'vintage', label: 'Vintage 70s Film', desc: '35mm analog film grain & warm tones' },
];

const ASPECT_RATIOS = [
  { id: '1:1', label: '1:1 Square', iconDesc: 'Instagram & Avatar' },
  { id: '9:16', label: '9:16 Portrait', iconDesc: 'TikTok, Reels, Shorts' },
  { id: '16:9', label: '16:9 Landscape', iconDesc: 'YouTube & Banner' },
  { id: '3:4', label: '3:4 Editorial', iconDesc: 'Poster & Feed' },
  { id: '4:3', label: '4:3 Classic', iconDesc: 'Photo Print & Slide' },
];

const SAMPLE_PROMPTS = [
  'Golden retriever puppy wearing a tiny yellow raincoat splashing in a puddle at sunset, sharp 85mm photo',
  'Majestic snow-capped mountain valley at sunrise with alpine lake reflection and mist, realistic photography',
  'Minimalist luxury espresso bar interior with sunlit oak counters and ceramic pour-over kettle',
];

// Data URLs are converted synchronously via dataUrlToBlobSync to preserve mobile Share user activation

export const AiImageStudio: React.FC = () => {
  const { navigateTo, addJob, addToast, user, authToken } = useApp();

  const [prompt, setPrompt] = useState('');
  const [enhancedPromptUsed, setEnhancedPromptUsed] = useState<string | undefined>(undefined);
  const [negativePrompt, setNegativePrompt] = useState('blurry, distorted, extra limbs, watermark, low resolution');
  const [selectedModel, setSelectedModel] = useState('@cf/black-forest-labs/flux-1-schnell');
  const [selectedStyle, setSelectedStyle] = useState('photorealistic');
  const [selectedRatio, setSelectedRatio] = useState('1:1');
  const [quality, setQuality] = useState<'standard' | '2k'>('standard');
  const [variationsCount, setVariationsCount] = useState<1 | 2>(1);
  const [allowPaidProviders, setAllowPaidProviders] = useState(false);

  const [cloudflareConfigured, setCloudflareConfigured] = useState<boolean | null>(null);
  const [cloudflareQuota, setCloudflareQuota] = useState<CloudflareQuotaState | null>(null);
  const [hfTokenConfigured, setHfTokenConfigured] = useState(false);
  const [freeSpacesOnline, setFreeSpacesOnline] = useState<number | null>(null);
  const [remainingQuota, setRemainingQuota] = useState<number | null>(null);

  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState(0);
  const [progressStatus, setProgressStatus] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [currentImage, setCurrentImage] = useState<GeneratedImage | null>(null);
  const [activeVariationIdx, setActiveVariationIdx] = useState(0);
  const [history, setHistory] = useState<GeneratedImage[]>([]);
  const [pollinationsModels, setPollinationsModels] = useState<
    Array<{
      id: string;
      label: string;
      license: string;
      commercialUse: boolean;
      isCloudflare: boolean;
      isPollinations: boolean;
      paidOnly: boolean;
      supportsNegative: boolean;
      desc: string;
    }>
  >([]);

  useEffect(() => {
    apiFetch('/api/ai/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) {
          const cfReady = Boolean(data.cloudflareConfigured);
          setCloudflareConfigured(cfReady);
          if (data.cloudflareQuota) setCloudflareQuota(data.cloudflareQuota);
          if (!cfReady) {
            setSelectedModel((prev) =>
              prev.startsWith('@cf/') ? 'black-forest-labs/FLUX.1-schnell' : prev
            );
          }
          setHfTokenConfigured(Boolean(data.hfTokenConfigured));
          if (typeof data.freeSpacesOnline === 'number') setFreeSpacesOnline(data.freeSpacesOnline);
          if (typeof data.usage?.remaining === 'number') setRemainingQuota(data.usage.remaining);
        }
      })
      .catch(() => {
        // ignore status check error
      });

    apiFetch('/api/pollinations/models?category=image')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.configured && Array.isArray(data.models)) {
          setPollinationsModels(
            data.models.slice(0, 12).map((m: { id: string; title: string; paidOnly?: boolean; description?: string }) => ({
              id: `pollinations:${m.id}`,
              label: `${m.title} (Pollinations AI)`,
              license: m.paidOnly ? 'Paid Pollen' : 'Pollinations Free-Tier',
              commercialUse: !m.paidOnly,
              isCloudflare: false,
              isPollinations: true,
              paidOnly: Boolean(m.paidOnly),
              supportsNegative: true,
              desc: m.description || 'Live verified Pollinations image generation model.',
            }))
          );
        }
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const allModels = [
    ...IMAGE_MODELS.map((m) => ({ ...m, isPollinations: false, paidOnly: false })),
    ...pollinationsModels,
  ];
  const selectedModelMeta = allModels.find((m) => m.id === selectedModel) || allModels[0];
  const activePreviewUrl =
    currentImage?.variations?.[activeVariationIdx]?.dataUrl || currentImage?.dataUrl || null;

  const handleGenerate = async (overridePrompt?: string) => {
    if (isGenerating) return;
    const activePrompt = (overridePrompt !== undefined ? overridePrompt : prompt).trim();
    if (!activePrompt) {
      addToast('error', 'Please enter a text prompt describing the image you want to create.');
      return;
    }

    if (selectedModelMeta.isCloudflare && cloudflareQuota?.exhausted) {
      const msg = `Shared daily AI allowance (10,000 Neurons/day) is currently exhausted. Resets at ${cloudflareQuota.resetsInLabel}. You can also select an alternative open-source HF model below.`;
      setErrorBanner(msg);
      addToast('warning', 'Daily Allowance Exhausted', msg);
      return;
    }

    setIsGenerating(true);
    setErrorBanner(null);
    setCurrentImage(null);
    setActiveVariationIdx(0);
    setGenerationProgress(15);
    setProgressStatus(`Dispatching prompt to ${selectedModelMeta.label}...`);

    const progressTimer = window.setInterval(() => {
      setGenerationProgress((prev) => {
        if (prev >= 88) return 88;
        const next = prev + 10;
        if (next < 50) {
          setProgressStatus(`Synthesizing ${variationsCount > 1 ? `${variationsCount} variations` : 'artwork'} via ${selectedModelMeta.label}...`);
        } else {
          setProgressStatus('Decoding high-resolution RGBA PNG output...');
        }
        return next;
      });
    }, 700);

    try {
      const isPollinations = selectedModel.startsWith('pollinations:');
      const apiUrl = isPollinations ? '/api/pollinations/image' : '/api/ai/image';
      const requestModel = isPollinations ? selectedModel.slice('pollinations:'.length) : selectedModel;

      const response = await apiFetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          prompt: activePrompt,
          model: requestModel,
          style: selectedStyle,
          aspectRatio: selectedRatio,
          quality,
          negativePrompt: selectedModelMeta.supportsNegative ? negativePrompt : undefined,
          variations: variationsCount,
          allowPaidProviders,
          enhancedPrompt: enhancedPromptUsed,
          userId: user?.email || 'anonymous',
        }),
      });

      const payload = await response.json();
      window.clearInterval(progressTimer);

      if (payload?.cloudflareQuota) {
        setCloudflareQuota(payload.cloudflareQuota);
      }

      if (!response.ok || !payload?.dataUrl) {
        throw new Error(payload?.error || 'Failed to generate image from prompt.');
      }

      if (typeof payload.usage?.remaining === 'number') {
        setRemainingQuota(payload.usage.remaining);
      }

      const vars: GeneratedVariation[] = Array.isArray(payload.variations) && payload.variations.length > 0
        ? payload.variations
        : [{ dataUrl: payload.dataUrl, mimeType: 'image/png', width: 1024, height: 1024, seed: 0 }];

      const jobId = payload.jobId || `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const cleanName = `AI_${activePrompt.slice(0, 24).replace(/[^a-zA-Z0-9]+/g, '_')}.png`;
      const serverOutputUrl = typeof payload.outputUrl === 'string' ? payload.outputUrl : undefined;

      const newImage: GeneratedImage = {
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        prompt: activePrompt,
        model: payload.model || selectedModel,
        provider: payload.provider || 'HF Space (Free)',
        license: payload.license || selectedModelMeta.license,
        commercialUse: Boolean(payload.commercialUse ?? selectedModelMeta.commercialUse),
        style: selectedStyle,
        aspectRatio: selectedRatio,
        dataUrl: payload.dataUrl,
        serverOutputUrl,
        filename: cleanName,
        variations: vars,
        timestamp: Date.now(),
      };

      const blob = dataUrlToBlobSync(payload.dataUrl, 'image/png');

      await saveMediaBlob(jobId, blob, {
        filename: cleanName,
        mimeType: blob.type || 'image/png',
        title: activePrompt,
        thumbnail: payload.dataUrl,
      });

      setGenerationProgress(100);
      setProgressStatus('Artwork ready!');
      setCurrentImage(newImage);
      setHistory((prev) => [newImage, ...prev]);

      addJob({
        id: jobId,
        name: cleanName,
        type: 'ai-image',
        originalSize: blob.size,
        processedSize: blob.size,
        mimeType: blob.type || 'image/png',
        status: 'completed',
        downloadUrl: serverOutputUrl || payload.dataUrl,
        thumbnail: payload.dataUrl,
      });

      addToast('success', 'AI Image created!', `Generated with ${newImage.model} and saved to My Projects.`);
    } catch (err: unknown) {
      window.clearInterval(progressTimer);
      const msg = err instanceof Error ? err.message : 'Unable to generate image right now.';
      setErrorBanner(msg);
      addToast('error', 'Image Generation Failed', msg);
    } finally {
      setIsGenerating(false);
    }
  };

  const getActiveExportDetails = () => {
    if (!activePreviewUrl || !currentImage) return null;
    const isPrimary = activeVariationIdx === 0;
    const filename = isPrimary
      ? currentImage.filename || `vidoclip-ai-${Date.now()}.png`
      : `vidoclip-ai-var${activeVariationIdx + 1}-${Date.now()}.png`;
    let blob: Blob | undefined;
    try {
      if (activePreviewUrl.startsWith('data:')) {
        blob = dataUrlToBlobSync(activePreviewUrl, 'image/png');
      }
    } catch {
      blob = undefined;
    }
    return {
      filename,
      blob,
      dataUrl: activePreviewUrl,
      serverUrl: isPrimary ? currentImage.serverOutputUrl : undefined,
    };
  };

  const handleDownload = async () => {
    const details = getActiveExportDetails();
    if (!details) return;
    const ok = await triggerReliableDownload({
      blob: details.blob,
      dataUrl: details.dataUrl,
      serverUrl: details.serverUrl,
      filename: details.filename,
      mimeType: 'image/png',
    });
    if (ok) {
      addToast('success', 'Downloaded HD PNG');
    } else {
      addToast('error', 'Download Failed', 'Unable to prepare HD PNG download.');
    }
  };

  const handleSaveToGallery = async () => {
    const details = getActiveExportDetails();
    if (!details || !currentImage) return;
    try {
      const res = await saveFileToPhoneGallery({
        blob: details.blob,
        dataUrl: details.dataUrl,
        serverUrl: details.serverUrl,
        filename: details.filename,
        title: currentImage.prompt,
      });
      addToast(
        'success',
        res === 'shared' ? 'Ready for Phone Gallery' : 'Saved to Downloads / Gallery',
        res === 'shared' ? 'Tap "Save Image" in the share menu.' : 'Saved directly to device Downloads.'
      );
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      addToast(
        'error',
        'Could Not Save to Gallery',
        err instanceof Error ? err.message : 'Unable to save image to gallery.'
      );
    }
  };

  return (
    <div className="min-h-screen bg-[#080B16] text-[#F8FAFC] font-[Poppins] py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-8">
        {/* Header Title */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#121A2D] border border-cyan-500/30 text-xs font-semibold text-cyan-400">
                <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                <span>CLOUDFLARE &amp; OPEN-WEIGHT AI IMAGE STUDIO</span>
              </div>
              {cloudflareQuota && (
                <span className="text-[11px] px-2.5 py-1 rounded-full bg-[#121A2D] border border-slate-700 text-slate-300">
                  {cloudflareConfigured
                    ? `Cloudflare Shared Pool: ${cloudflareQuota.neuronsRemaining.toLocaleString()} / ${cloudflareQuota.dailyNeuronLimit.toLocaleString()} Neurons left • Resets ${cloudflareQuota.resetsInLabel}`
                    : `${freeSpacesOnline ?? 0} Free HF Spaces Active • ${remainingQuota !== null ? `${remainingQuota} runs left today` : 'No API key required'}`}
                </span>
              )}
            </div>
            <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-white">
              Create AI Images From Text
            </h1>
            <p className="text-sm text-slate-300 max-w-2xl leading-relaxed">
              Generate high-resolution PNG artwork with Cloudflare Workers AI (FLUX.1 Schnell &amp; FLUX.2 Klein 4B) plus open-weight Hugging Face models—no visitor API key or Cloudflare account required.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigateTo('ai-image-editor')}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#121A2D] hover:bg-slate-800 border border-cyan-500/40 text-cyan-300 transition cursor-pointer"
            >
              AI Image Editor
            </button>
            <button
              type="button"
              onClick={() => navigateTo('projects')}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-violet-950/80 hover:bg-violet-900 border border-violet-700/60 text-violet-300 transition cursor-pointer"
            >
              View in My Projects
            </button>
          </div>
        </div>

        {/* Studio Workspace Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* LEFT COLUMN: CONTROLS (5 COLS) */}
          <div className="lg:col-span-5 space-y-5">
            {/* Prompt Card */}
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white uppercase tracking-wider">
                  1. Text Prompt
                </label>
                {prompt && (
                  <button
                    type="button"
                    onClick={() => {
                      setPrompt('');
                      setEnhancedPromptUsed(undefined);
                    }}
                    className="text-[11px] font-bold text-slate-400 hover:text-white cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              <textarea
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  setEnhancedPromptUsed(undefined);
                }}
                rows={4}
                placeholder="Describe any portrait, product shot, landscape, or artwork..."
                className="w-full bg-[#080B16] border border-slate-700 rounded-2xl p-3.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition resize-none leading-relaxed"
              />

              <AiPromptEnhancer
                prompt={prompt}
                mode="image"
                style={selectedStyle}
                onApplyPrompt={(selected) => {
                  setPrompt(selected);
                  setEnhancedPromptUsed(selected);
                }}
              />

              <div className="space-y-1.5">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                  Quick Sample Prompts:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {SAMPLE_PROMPTS.map((sample, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setPrompt(sample)}
                      className="text-[10px] px-2.5 py-1 rounded-lg bg-[#0E1425] hover:bg-slate-800 text-slate-300 border border-slate-700/80 truncate max-w-full text-left transition cursor-pointer"
                    >
                      {sample.slice(0, 44)}...
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-400">Want to modify an existing photo?</span>
                <button
                  type="button"
                  onClick={() => navigateTo('ai-image-editor')}
                  className="text-cyan-400 hover:text-cyan-300 font-bold cursor-pointer"
                >
                  Open AI Image Editor
                </button>
              </div>
            </div>

            {/* AI Model Selector & Shared Daily Allowance */}
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-3 shadow-xl">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-white uppercase tracking-wider block">
                  2. AI Image Model
                </label>
                {cloudflareQuota && (
                  <span className="text-[10px] font-semibold text-cyan-300">
                    Shared daily pool: 10,000 Neurons (resets 00:00 UTC)
                  </span>
                )}
              </div>

              {cloudflareQuota && (
                <div
                  className={`p-3 rounded-2xl border text-[11px] space-y-1.5 ${
                    cloudflareQuota.exhausted
                      ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                      : 'bg-[#080B16] border-slate-800 text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>
                      {cloudflareQuota.exhausted
                        ? 'Website Shared Cloudflare Pool Exhausted'
                        : 'Shared Daily Cloudflare Free Allowance'}
                    </span>
                    <span className="text-cyan-300">
                      {cloudflareQuota.neuronsUsedToday.toLocaleString()} / {cloudflareQuota.dailyNeuronLimit.toLocaleString()} Neurons
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        cloudflareQuota.exhausted ? 'bg-amber-400' : 'bg-gradient-to-r from-cyan-400 to-violet-500'
                      }`}
                      style={{ width: `${cloudflareQuota.percentUsed}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-slate-400 leading-relaxed">
                    {cloudflareConfigured === false
                      ? 'Cloudflare Workers AI server credentials are not configured yet; using free Hugging Face Spaces until configured. '
                      : ''}
                    Shared across all website visitors (resets {cloudflareQuota.resetsInLabel}). Fair-use cap: up to {cloudflareQuota.fairUsePerIpDailyLimit} Cloudflare images/day per IP ({cloudflareQuota.fairUsePerAccountDailyLimit}/day signed-in).
                  </p>
                </div>
              )}

              <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                {allModels.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedModel(m.id)}
                    className={`w-full p-3 rounded-2xl text-left border transition cursor-pointer ${
                      selectedModel === m.id
                        ? 'bg-cyan-950/50 border-cyan-400'
                        : 'bg-[#0E1425] border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{m.label}</span>
                      <span
                        className={`text-[9px] font-bold px-2 py-0.5 rounded shrink-0 ${
                          m.commercialUse
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        }`}
                      >
                        {m.license}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 mt-1">{m.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Visual Style Presets */}
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-3 shadow-xl">
              <label className="text-xs font-bold text-white uppercase tracking-wider block">
                3. Visual Style Presets
              </label>
              <div className="grid grid-cols-2 gap-2">
                {STYLE_PRESETS.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setSelectedStyle(st.id)}
                    className={`p-3 rounded-2xl text-left border transition cursor-pointer ${
                      selectedStyle === st.id
                        ? 'bg-gradient-to-br from-violet-900/60 to-cyan-900/40 border-cyan-400'
                        : 'bg-[#0E1425] hover:bg-[#172139] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div className="text-xs font-bold text-white">{st.label}</div>
                    <div className="text-[10px] text-slate-400 leading-tight mt-0.5 line-clamp-1">{st.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Aspect Ratio, Quality, Variations & Negative Prompt */}
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
              <div className="space-y-2.5">
                <label className="text-xs font-bold text-white uppercase tracking-wider block">
                  4. Aspect Ratio & Dimensions
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {ASPECT_RATIOS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRatio(r.id)}
                      className={`p-2.5 rounded-2xl text-left border transition cursor-pointer ${
                        selectedRatio === r.id
                          ? 'bg-cyan-950/60 border-cyan-400 text-cyan-300'
                          : 'bg-[#0E1425] hover:bg-[#172139] border-slate-800 text-slate-400'
                      }`}
                    >
                      <div className="text-xs font-bold text-white">{r.label}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{r.iconDesc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-300 uppercase block">Resolution</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setQuality('standard')}
                      className={`py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        quality === 'standard'
                          ? 'bg-cyan-950/60 border-cyan-400 text-cyan-300'
                          : 'bg-[#0E1425] border-slate-800 text-slate-400'
                      }`}
                    >
                      HD
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuality('2k')}
                      className={`py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        quality === '2k'
                          ? 'bg-violet-950/60 border-violet-400 text-violet-300'
                          : 'bg-[#0E1425] border-slate-800 text-slate-400'
                      }`}
                    >
                      2K Studio
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-300 uppercase block">Variations</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setVariationsCount(1)}
                      className={`py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        variationsCount === 1
                          ? 'bg-cyan-950/60 border-cyan-400 text-cyan-300'
                          : 'bg-[#0E1425] border-slate-800 text-slate-400'
                      }`}
                    >
                      1 Image
                    </button>
                    <button
                      type="button"
                      onClick={() => setVariationsCount(2)}
                      className={`py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        variationsCount === 2
                          ? 'bg-violet-950/60 border-violet-400 text-violet-300'
                          : 'bg-[#0E1425] border-slate-800 text-slate-400'
                      }`}
                    >
                      2 Variants
                    </button>
                  </div>
                </div>
              </div>

              {selectedModelMeta.supportsNegative && (
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-400 block">
                    Negative Prompt (Elements to Avoid)
                  </label>
                  <input
                    type="text"
                    value={negativePrompt}
                    onChange={(e) => setNegativePrompt(e.target.value)}
                    placeholder="Elements to avoid (e.g. blurry, watermark, distorted)..."
                    className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                </div>
              )}

              <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#080B16] border border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowPaidProviders}
                  onChange={(e) => setAllowPaidProviders(e.target.checked)}
                  className="mt-0.5 accent-cyan-400"
                />
                <div className="text-[10px] leading-relaxed">
                  <span className="font-bold text-slate-200 block">
                    Authorize Paid Inference / Pollen Models ({hfTokenConfigured ? 'HF_TOKEN Ready' : 'Requires Key'})
                  </span>
                  <span className="text-slate-400">
                    Unchecked by default to prioritize free tiers without consuming paid Hugging Face or Pollen credits.
                  </span>
                </div>
              </label>
            </div>

            <button
              type="button"
              onClick={() => handleGenerate()}
              disabled={isGenerating}
              className="w-full py-4 rounded-2xl font-black text-sm text-white bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 shadow-xl shadow-cyan-500/20 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
            >
              {isGenerating ? (
                <>
                  <span className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                  <span>Generating AI Image ({generationProgress}%)...</span>
                </>
              ) : (
                <span>Generate AI Image ({selectedModelMeta.label})</span>
              )}
            </button>
          </div>

          {/* RIGHT COLUMN: PREVIEW CANVAS (7 COLS) */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-6 shadow-2xl flex flex-col justify-between min-h-[540px]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-4 mb-4">
                <span className="text-xs font-bold text-white flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${currentImage ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                  AI Image Output Canvas
                </span>
                {currentImage && (
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono text-cyan-300 bg-cyan-950/60 px-2 py-0.5 rounded border border-cyan-800/50">
                      {currentImage.model.split('/').pop()} • {currentImage.aspectRatio}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded border ${
                        currentImage.commercialUse
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {currentImage.license}
                    </span>
                  </div>
                )}
              </div>

              {errorBanner && (
                <div className="mb-4 p-3.5 rounded-2xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200 leading-relaxed">
                  <strong className="block text-rose-300 mb-0.5">Provider Notice</strong>
                  {errorBanner}
                </div>
              )}

              <div className="flex-1 flex flex-col items-center justify-center p-2 relative gap-4">
                {isGenerating ? (
                  <div className="text-center space-y-4 max-w-sm">
                    <div className="w-16 h-16 rounded-full border-4 border-cyan-500/30 border-t-cyan-400 animate-spin mx-auto" />
                    <div>
                      <h4 className="font-bold text-white text-base">Generating Image From Prompt</h4>
                      <p className="text-xs text-cyan-400 mt-1">{progressStatus}</p>
                    </div>
                    <div className="w-full bg-[#080B16] rounded-full h-2 overflow-hidden border border-slate-800">
                      <div
                        className="bg-gradient-to-r from-cyan-400 to-violet-500 h-full transition-all duration-300"
                        style={{ width: `${generationProgress}%` }}
                      />
                    </div>
                  </div>
                ) : activePreviewUrl && currentImage ? (
                  <>
                    <div className="relative group max-w-full max-h-[500px] rounded-2xl overflow-hidden shadow-2xl border border-slate-700">
                      <img
                        src={activePreviewUrl}
                        alt={currentImage.prompt}
                        className="w-full h-auto max-h-[500px] object-contain rounded-2xl"
                      />
                    </div>

                    {currentImage.variations.length > 1 && (
                      <div className="flex items-center gap-3 pt-1">
                        {currentImage.variations.map((v, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setActiveVariationIdx(idx)}
                            className={`p-1 rounded-xl border transition cursor-pointer ${
                              activeVariationIdx === idx
                                ? 'border-cyan-400 bg-cyan-950/40'
                                : 'border-slate-800 bg-[#080B16]'
                            }`}
                          >
                            <img src={v.dataUrl} alt={`Variation ${idx + 1}`} className="w-16 h-16 object-cover rounded-lg" />
                            <span className="text-[9px] text-slate-300 block mt-0.5 font-bold">
                              Var #{idx + 1}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-center space-y-4 max-w-md py-16">
                    <div className="space-y-1">
                      <h3 className="font-bold text-white text-base">Your Canvas Is Ready</h3>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Choose Cloudflare Workers AI or an open-weight model on the left, enter or enhance your prompt, and click "Generate AI Image".
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const sample = SAMPLE_PROMPTS[0];
                        setPrompt(sample);
                        void handleGenerate(sample);
                      }}
                      className="px-5 py-2.5 rounded-xl font-bold text-xs bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 transition cursor-pointer"
                    >
                      Try Sample Prompt
                    </button>
                  </div>
                )}
              </div>

              {currentImage && activePreviewUrl && (
                <div className="mt-6 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-400 truncate max-w-[230px]">
                    <span className="text-slate-500 font-bold">Provider: </span>
                    {currentImage.provider}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownload}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-cyan-600 hover:bg-cyan-500 transition cursor-pointer"
                    >
                      Download HD PNG
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveToGallery}
                      className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 transition cursor-pointer"
                    >
                      Save to Gallery
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          sessionStorage.setItem('vidoclip_ai_edit_image', activePreviewUrl);
                        } catch {
                          // ignore
                        }
                        navigateTo('ai-image-editor');
                      }}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold text-cyan-300 bg-cyan-950/50 hover:bg-cyan-900/50 border border-cyan-700/50 transition cursor-pointer"
                    >
                      Edit With AI
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          sessionStorage.setItem('vidoclip_edit_image', activePreviewUrl);
                        } catch {
                          // ignore
                        }
                        navigateTo('image-editor');
                      }}
                      className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-200 bg-[#0E1425] hover:bg-slate-800 border border-slate-700 transition cursor-pointer"
                    >
                      Photo Filters
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          sessionStorage.setItem('vidoclip_animate_image', activePreviewUrl);
                          sessionStorage.setItem('vidoclip_animate_prompt', currentImage.prompt);
                        } catch {
                          // ignore
                        }
                        navigateTo('ai-video-creator');
                      }}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold text-violet-300 bg-violet-950/60 hover:bg-violet-900 border border-violet-700/60 transition cursor-pointer"
                    >
                      Animate to Video
                    </button>
                  </div>
                </div>
              )}
            </div>

            {history.length > 0 && (
              <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-3 shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-white uppercase tracking-wider block">
                      Session Artwork History ({history.length})
                    </span>
                    <span className="text-[10px] text-slate-400">Click to preview or delete</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setHistory([]);
                      setCurrentImage(null);
                      addToast('info', 'Session artwork history cleared');
                    }}
                    className="px-3 py-1 rounded-lg bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/50 text-[11px] font-bold transition cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-1">
                  {history.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => {
                        setCurrentImage(item);
                        setActiveVariationIdx(0);
                      }}
                      className={`p-2 rounded-xl border transition cursor-pointer space-y-2 ${
                        currentImage?.id === item.id
                          ? 'border-cyan-400 bg-cyan-950/30 shadow-md shadow-cyan-400/20'
                          : 'border-slate-800 bg-[#0E1425] hover:border-slate-700'
                      }`}
                    >
                      <div className="aspect-square w-full rounded-lg overflow-hidden bg-black">
                        <img src={item.dataUrl} alt={item.prompt} className="w-full h-full object-cover" />
                      </div>
                      <div className="flex items-center justify-between gap-1 pt-0.5">
                        <span className="text-[10px] text-slate-400 truncate">
                          {item.model.split('/').pop()}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setHistory((prev) => prev.filter((img) => img.id !== item.id));
                            if (currentImage?.id === item.id) setCurrentImage(null);
                          }}
                          className="px-2 py-0.5 rounded bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/50 text-[10px] font-bold cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
