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

interface EditHistoryEntry {
  id: string;
  instruction: string;
  model: string;
  provider: string;
  license: string;
  originalUrl: string;
  editedUrl: string;
  blob?: Blob;
  serverOutputUrl?: string;
  filename?: string;
  timestamp: number;
}

const EDIT_MODELS = [
  {
    id: 'Qwen/Qwen-Image-Edit',
    label: 'Qwen-Image-Edit (Apache-2.0)',
    license: 'Apache-2.0 • Commercial OK',
    desc: 'Instruction-guided true image-to-image editing preserving facial & object identity.',
  },
  {
    id: 'black-forest-labs/FLUX.1-Kontext-dev',
    label: 'FLUX.1 Kontext Dev',
    license: 'FLUX.1-dev Non-Commercial',
    desc: 'Contextual scene transformations, clothing swaps, and environment restyling.',
  },
];

const QUICK_EDIT_INSTRUCTIONS = [
  {
    label: 'Change Clothing & Accessories',
    text: 'Change the person clothing to a tailored charcoal blazer and gold watch, keeping the face and pose identical',
  },
  {
    label: 'Replace Background',
    text: 'Replace the background with a modern sunlit architectural loft interior with soft depth of field',
  },
  {
    label: 'Change Environment',
    text: 'Place the subject outdoors in a golden-hour alpine meadow with soft rim sunlight',
  },
  {
    label: 'Modify Objects / Scenery',
    text: 'Add warm cinematic neon reflections and subtle rain atmosphere around the scene while keeping the subject intact',
  },
  {
    label: 'Enhance Details & Studio Light',
    text: 'Enhance skin texture, sharpen clothing fabric details, and balance studio portrait lighting naturally',
  },
];

// Data URLs are converted synchronously via dataUrlToBlobSync to preserve mobile Share user activation

export const AiImageEditor: React.FC = () => {
  const { navigateTo, addJob, addToast, user, authToken } = useApp();

  const [sourceImage, setSourceImage] = useState<string | null>(null);
  const [sourceFileName, setSourceFileName] = useState<string>('source_photo.png');
  const [instruction, setInstruction] = useState('');
  const [enhancedPromptUsed, setEnhancedPromptUsed] = useState<string | undefined>(undefined);
  const [selectedModel, setSelectedModel] = useState<string>('Qwen/Qwen-Image-Edit');
  const [allowPaidProviders, setAllowPaidProviders] = useState(false);

  const [hfTokenConfigured, setHfTokenConfigured] = useState<boolean>(false);
  const [isEditing, setIsEditing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [editedResult, setEditedResult] = useState<EditHistoryEntry | null>(null);
  const [viewMode, setViewMode] = useState<'side-by-side' | 'slider'>('side-by-side');
  const [sliderPos, setSliderPos] = useState(50);
  const [history, setHistory] = useState<EditHistoryEntry[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [pollinationsEditModels, setPollinationsEditModels] = useState<
    Array<{ id: string; label: string; license: string; desc: string; commercialOk: boolean }>
  >([]);

  useEffect(() => {
    try {
      const pending = sessionStorage.getItem('vidoclip_ai_edit_image');
      if (pending) {
        sessionStorage.removeItem('vidoclip_ai_edit_image');
        setSourceImage(pending);
        setSourceFileName('studio_image.png');
        addToast('info', 'Image loaded into AI Image Editor', 'Describe how you want to modify it.');
      }
    } catch {
      // ignore storage access issues
    }

    apiFetch('/api/ai/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setHfTokenConfigured(Boolean(data.hfTokenConfigured));
      })
      .catch(() => {
        // ignore status check failure
      });

    apiFetch('/api/pollinations/models?category=imageEdit')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.configured && Array.isArray(data.models)) {
          setPollinationsEditModels(
            data.models.slice(0, 10).map((m: { id: string; title: string; paidOnly?: boolean; description?: string }) => ({
              id: `pollinations:${m.id}`,
              label: `${m.title} (Pollinations Edit)`,
              license: m.paidOnly ? 'Paid Pollen' : 'Pollinations Free-Tier',
              commercialOk: !m.paidOnly,
              desc: m.description || 'Verified Pollinations /v1/images/edits image-to-image model.',
            }))
          );
        }
      })
      .catch(() => {
        // ignore
      });
  }, [addToast]);

  const loadUploadedImage = (file: File) => {
    if (!file.type.startsWith('image/')) {
      addToast('error', 'Unsupported File', 'Please upload a PNG, JPG, JPEG, or WebP image.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSourceImage(reader.result);
        setSourceFileName(file.name);
        setEditedResult(null);
        setErrorBanner(null);
        addToast('success', 'Source image ready', 'Enter an editing instruction below.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleApplyAiEdit = async () => {
    if (!sourceImage) {
      addToast('warning', 'Upload a photo first', 'Select an image to edit with AI.');
      return;
    }
    const cleanInstruction = instruction.trim();
    if (!cleanInstruction) {
      addToast('warning', 'Enter edit instructions', 'Describe what to change (clothing, background, objects, lighting).');
      return;
    }

    setIsEditing(true);
    setErrorBanner(null);
    setProgress(12);
    setStatusText(`Sending image & instructions to ${selectedModel}...`);

    const timer = window.setInterval(() => {
      setProgress((prev) => (prev >= 88 ? 88 : prev + 9));
    }, 900);

    try {
      const isPollinations = selectedModel.startsWith('pollinations:');
      const apiUrl = isPollinations ? '/api/pollinations/image-edit' : '/api/ai/image-edit';
      const requestModel = isPollinations ? selectedModel.slice('pollinations:'.length) : selectedModel;
      const res = await apiFetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          imageBase64: sourceImage,
          instruction: cleanInstruction,
          model: requestModel,
          allowPaidProviders,
          enhancedPrompt: enhancedPromptUsed,
          userId: user?.email || 'anonymous',
        }),
      });
      const payload = await res.json();
      window.clearInterval(timer);

      if (!res.ok || !payload?.dataUrl) {
        throw new Error(payload?.error || 'Image editing provider returned an error.');
      }

      setProgress(100);
      setStatusText('AI edit completed!');

      const blob = dataUrlToBlobSync(payload.dataUrl, 'image/png');
      const jobId = payload.jobId || `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const slug = sourceFileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
      const filename = `${slug || 'photo'}_ai_edited.png`;
      const serverOutputUrl = typeof payload.outputUrl === 'string' ? payload.outputUrl : undefined;

      const entry: EditHistoryEntry = {
        id: `aiedit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        instruction: cleanInstruction,
        model: payload.model || selectedModel,
        provider: payload.provider || 'HF Space (Free)',
        license: payload.license || 'Apache-2.0',
        originalUrl: sourceImage,
        editedUrl: payload.dataUrl,
        blob,
        serverOutputUrl,
        filename,
        timestamp: Date.now(),
      };

      await saveMediaBlob(jobId, blob, {
        filename,
        mimeType: 'image/png',
        title: cleanInstruction,
        thumbnail: payload.dataUrl,
      });

      addJob({
        id: jobId,
        name: filename,
        type: 'ai-image-edit',
        originalSize: blob.size,
        processedSize: blob.size,
        mimeType: 'image/png',
        status: 'completed',
        downloadUrl: serverOutputUrl || payload.dataUrl,
        thumbnail: payload.dataUrl,
      });

      setEditedResult(entry);
      setHistory((prev) => [entry, ...prev]);
      addToast('success', 'Image Edited Successfully!', `Processed via ${entry.model} and saved to My Projects.`);
    } catch (err: unknown) {
      window.clearInterval(timer);
      const msg = err instanceof Error ? err.message : 'Unable to edit image right now.';
      setErrorBanner(msg);
      addToast('error', 'AI Image Editing Failed', msg);
    } finally {
      setIsEditing(false);
    }
  };

  const handleDownloadPng = async () => {
    if (!editedResult) return;
    const ok = await triggerReliableDownload({
      blob: editedResult.blob,
      dataUrl: editedResult.editedUrl,
      serverUrl: editedResult.serverOutputUrl,
      filename: editedResult.filename || `vidoclip-ai-edit-${Date.now()}.png`,
      mimeType: 'image/png',
    });
    if (ok) {
      addToast('success', 'Downloaded Edited PNG');
    } else {
      addToast('error', 'Download Failed', 'Unable to download the edited image.');
    }
  };

  const handleSaveToGallery = async () => {
    if (!editedResult) return;
    try {
      const res = await saveFileToPhoneGallery({
        blob: editedResult.blob,
        dataUrl: editedResult.editedUrl,
        serverUrl: editedResult.serverOutputUrl,
        filename: editedResult.filename || `vidoclip-ai-edit-${Date.now()}.png`,
        title: editedResult.instruction,
      });
      addToast(
        'success',
        res === 'shared' ? 'Ready for Phone Gallery' : 'Saved to Downloads / Gallery',
        res === 'shared' ? 'Tap "Save Image" in the share menu.' : 'Saved directly to Downloads.'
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

  const handleUseEditedAsNewSource = () => {
    if (!editedResult) return;
    setSourceImage(editedResult.editedUrl);
    setEditedResult(null);
    setInstruction('');
    addToast('info', 'Loaded edited image as base for next refinement');
  };

  const allEditModels = [
    ...EDIT_MODELS.map((m) => ({ ...m, commercialOk: m.id === 'Qwen/Qwen-Image-Edit' })),
    ...pollinationsEditModels,
  ];
  const currentModelMeta = allEditModels.find((m) => m.id === selectedModel) || allEditModels[0];

  return (
    <div className="min-h-screen bg-[#080B16] text-[#F8FAFC] font-[Poppins] py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#121A2D] border border-cyan-500/30 text-xs font-semibold text-cyan-400">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
              <span>AI IMAGE EDITOR • IMAGE-TO-IMAGE</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-white">
              Modify Photos With AI Instructions
            </h1>
            <p className="text-sm text-slate-300 max-w-2xl leading-relaxed">
              Upload any image and change clothing, swap environments, replace backgrounds, or refine lighting using true open-weight Hugging Face image-editing models while preserving subject identity.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigateTo('ai-image-studio')}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#121A2D] hover:bg-slate-800 border border-slate-700 text-slate-300 transition cursor-pointer"
            >
              AI Image Generator
            </button>
            <button
              type="button"
              onClick={() => navigateTo('projects')}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-violet-950/80 hover:bg-violet-900 border border-violet-700/60 text-violet-300 transition cursor-pointer"
            >
              My Projects
            </button>
          </div>
        </div>

        {/* Workspace Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* LEFT PANEL (5 COLS) */}
          <div className="lg:col-span-5 space-y-5">
            {/* 1. Upload Photo */}
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white uppercase tracking-wider">
                  1. Upload Source Photo
                </label>
                {sourceImage && (
                  <button
                    type="button"
                    onClick={() => {
                      setSourceImage(null);
                      setEditedResult(null);
                      setErrorBanner(null);
                    }}
                    className="text-[11px] font-bold text-rose-400 hover:text-rose-300 cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>

              {sourceImage ? (
                <div className="rounded-2xl bg-[#080B16] border border-cyan-500/40 p-3 space-y-2">
                  <div className="aspect-video rounded-xl overflow-hidden bg-slate-950 flex items-center justify-center">
                    <img src={sourceImage} alt={sourceFileName} className="max-h-48 w-auto object-contain" />
                  </div>
                  <div className="flex items-center justify-between text-xs px-1">
                    <span className="text-slate-300 truncate max-w-[200px]">{sourceFileName}</span>
                    <label className="text-cyan-400 hover:text-cyan-300 font-bold cursor-pointer">
                      Replace Photo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) loadUploadedImage(file);
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <label
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) loadUploadedImage(file);
                  }}
                  className={`block border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition space-y-2 ${
                    isDragging
                      ? 'border-cyan-400 bg-cyan-950/20'
                      : 'border-slate-700 hover:border-cyan-400 bg-[#080B16]/70 hover:bg-[#0E1425]'
                  }`}
                >
                  <span className="inline-block px-3.5 py-1.5 rounded-xl bg-cyan-500/15 text-cyan-300 text-xs font-bold border border-cyan-500/30">
                    Upload or Drop Image
                  </span>
                  <p className="text-xs text-slate-300 font-medium">PNG, JPG, JPEG, or WebP up to 25MB</p>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) loadUploadedImage(file);
                    }}
                    className="hidden"
                  />
                </label>
              )}
            </div>

            {/* 2. Edit Instructions & Quick Presets */}
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white uppercase tracking-wider">
                  2. Editing Instruction
                </label>
                {instruction && (
                  <button
                    type="button"
                    onClick={() => setInstruction('')}
                    className="text-[11px] font-bold text-slate-400 hover:text-white cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              <textarea
                value={instruction}
                onChange={(e) => {
                  setInstruction(e.target.value);
                  setEnhancedPromptUsed(undefined);
                }}
                rows={4}
                placeholder="Describe exact edits (e.g. Change the jacket to dark navy denim, replace background with a cozy cafe studio, preserve person face)..."
                className="w-full bg-[#080B16] border border-slate-700 rounded-2xl p-3.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 resize-none leading-relaxed"
              />

              <AiPromptEnhancer
                prompt={instruction}
                mode="edit"
                style="photorealistic"
                onApplyPrompt={(selected) => {
                  setInstruction(selected);
                  setEnhancedPromptUsed(selected);
                }}
              />

              <div className="space-y-1.5 pt-1">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                  Quick Edit Actions:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_EDIT_INSTRUCTIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => setInstruction(item.text)}
                      className="text-[10px] px-2.5 py-1.5 rounded-lg bg-[#0E1425] hover:bg-slate-800 text-slate-200 hover:text-cyan-300 border border-slate-700/80 transition cursor-pointer"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 3. Model Selection & Cost Control */}
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-3 shadow-xl">
              <label className="text-xs font-bold text-white uppercase tracking-wider block">
                3. Open-Source Editing Model
              </label>
              <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                {allEditModels.map((m) => (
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
                          m.commercialOk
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

              <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#080B16] border border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowPaidProviders}
                  onChange={(e) => setAllowPaidProviders(e.target.checked)}
                  className="mt-0.5 accent-cyan-400"
                />
                <div className="text-[10px] leading-relaxed">
                  <span className="font-bold text-slate-200 block">
                    Use Authorized HF Inference Providers ({hfTokenConfigured ? 'HF_TOKEN Ready' : 'Requires HF_TOKEN'})
                  </span>
                  <span className="text-slate-400">
                    Off by default for free usage. Only enables metered Hugging Face Inference Providers if checked.
                  </span>
                </div>
              </label>

              <button
                type="button"
                onClick={handleApplyAiEdit}
                disabled={isEditing || !sourceImage}
                className="w-full py-4 rounded-2xl font-black text-sm text-white bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 shadow-xl shadow-cyan-500/20 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
              >
                {isEditing ? (
                  <>
                    <span className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                    <span>Applying AI Image Edit ({progress}%)...</span>
                  </>
                ) : (
                  <span>Apply AI Edit ({currentModelMeta.label.split(' ')[0]})</span>
                )}
              </button>
            </div>
          </div>

          {/* RIGHT CANVAS (7 COLS) */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-6 shadow-2xl flex flex-col justify-between min-h-[540px]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-4 mb-4">
                <span className="text-xs font-bold text-white flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${editedResult ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                  {editedResult ? `Edited via ${editedResult.model}` : 'Before / After Preview Canvas'}
                </span>

                {editedResult && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setViewMode('side-by-side')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                        viewMode === 'side-by-side'
                          ? 'bg-cyan-950/60 border-cyan-500/50 text-cyan-300'
                          : 'bg-[#080B16] border-slate-700 text-slate-400'
                      }`}
                    >
                      Side by Side
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('slider')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                        viewMode === 'slider'
                          ? 'bg-cyan-950/60 border-cyan-500/50 text-cyan-300'
                          : 'bg-[#080B16] border-slate-700 text-slate-400'
                      }`}
                    >
                      Compare Slider
                    </button>
                  </div>
                )}
              </div>

              {errorBanner && (
                <div className="mb-4 p-3.5 rounded-2xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200 leading-relaxed">
                  <strong className="block text-rose-300 mb-0.5">Provider Notice</strong>
                  {errorBanner}
                </div>
              )}

              <div className="flex-1 flex flex-col items-center justify-center">
                {isEditing ? (
                  <div className="text-center space-y-4 max-w-sm py-12">
                    <div className="w-16 h-16 rounded-full border-4 border-cyan-500/30 border-t-cyan-400 animate-spin mx-auto" />
                    <div>
                      <h4 className="font-bold text-white text-base">Editing Uploaded Photo With AI</h4>
                      <p className="text-xs text-cyan-400 mt-1">{statusText}</p>
                    </div>
                    <div className="w-full bg-[#080B16] rounded-full h-2 overflow-hidden border border-slate-800">
                      <div
                        className="bg-gradient-to-r from-cyan-400 to-violet-500 h-full transition-all duration-300"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>
                ) : editedResult ? (
                  viewMode === 'side-by-side' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                      <div className="space-y-1.5">
                        <span className="text-[10px] font-bold uppercase text-slate-400">Original</span>
                        <div className="rounded-2xl overflow-hidden border border-slate-800 bg-black aspect-square flex items-center justify-center">
                          <img
                            src={editedResult.originalUrl}
                            alt="Original"
                            className="w-full h-full object-contain"
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <span className="text-[10px] font-bold uppercase text-cyan-400">Edited Result</span>
                        <div className="rounded-2xl overflow-hidden border border-cyan-500/40 bg-black aspect-square flex items-center justify-center">
                          <img
                            src={editedResult.editedUrl}
                            alt="Edited result"
                            className="w-full h-full object-contain"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full max-w-[520px] space-y-3">
                      <div className="relative w-full rounded-2xl overflow-hidden border border-slate-700 bg-black">
                        <img
                          src={editedResult.editedUrl}
                          alt="Edited result"
                          className="w-full h-auto max-h-[460px] object-contain mx-auto block"
                        />
                        <div
                          className="absolute inset-0 overflow-hidden pointer-events-none"
                          style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}
                        >
                          <img
                            src={editedResult.originalUrl}
                            alt="Original source"
                            className="w-full h-full object-contain bg-black"
                          />
                        </div>
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 pointer-events-none"
                          style={{ left: `${sliderPos}%` }}
                        />
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-400">
                        <span className="font-bold">Original</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={sliderPos}
                          onChange={(e) => setSliderPos(Number(e.target.value))}
                          className="flex-1 accent-cyan-400 cursor-pointer"
                        />
                        <span className="font-bold text-cyan-400">AI Edit</span>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="text-center space-y-3 max-w-md py-16">
                    <h3 className="font-bold text-white text-base">Upload a Photo to Edit With Text Instructions</h3>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Unlike plain text-to-image generators, AI Image Editor uses dedicated Hugging Face image-to-image models ({EDIT_MODELS.map((m) => m.id.split('/')[1]).join(' & ')}) to modify clothing, objects, lighting, and backgrounds while preserving your subject.
                    </p>
                  </div>
                )}
              </div>

              {editedResult && (
                <div className="mt-6 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-400 truncate max-w-[260px]">
                    {editedResult.provider} • {editedResult.license}
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadPng}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-cyan-600 hover:bg-cyan-500 transition cursor-pointer"
                    >
                      Download PNG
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
                      onClick={handleUseEditedAsNewSource}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-200 bg-[#0E1425] hover:bg-slate-800 border border-slate-700 transition cursor-pointer"
                    >
                      Iterate Further
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          sessionStorage.setItem('vidoclip_animate_image', editedResult.editedUrl);
                          sessionStorage.setItem('vidoclip_animate_prompt', editedResult.instruction);
                        } catch {
                          // ignore
                        }
                        navigateTo('ai-video-creator');
                      }}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold text-violet-300 bg-violet-950/60 hover:bg-violet-900 border border-violet-700/60 transition cursor-pointer"
                    >
                      Animate Video
                    </button>
                  </div>
                </div>
              )}
            </div>

            {history.length > 0 && (
              <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-3 shadow-xl">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white uppercase tracking-wider">
                    Session Image Edits ({history.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setHistory([])}
                    className="px-3 py-1 rounded-lg bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/50 text-[11px] font-bold cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {history.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => setEditedResult(item)}
                      className="p-2 rounded-xl border border-slate-800 hover:border-cyan-400/60 bg-[#0E1425] cursor-pointer space-y-1.5"
                    >
                      <div className="aspect-square rounded-lg overflow-hidden bg-black">
                        <img src={item.editedUrl} alt={item.instruction} className="w-full h-full object-cover" />
                      </div>
                      <p className="text-[10px] text-slate-300 truncate">{item.instruction}</p>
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
