import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import {
  saveMediaBlob,
  saveFileToPhoneGallery,
  triggerReliableDownload,
  dataUrlToBlobSync,
} from '../../services/mediaStorage';
import { apiFetch } from '../../config/api';

type BackdropMode = 'transparent' | 'color' | 'gradient' | 'template' | 'image' | 'ai';

interface RemovedBgEntry {
  id: string;
  fileName: string;
  originalDataUrl: string;
  cutoutDataUrl: string;
  cutoutServerUrl?: string;
  model: string;
  provider: string;
  license: string;
  width: number;
  height: number;
  timestamp: number;
}

const STUDIO_COLOR_SWATCHES = [
  { label: 'Pure White', hex: '#FFFFFF' },
  { label: 'Studio Black', hex: '#090D16' },
  { label: 'Neutral Grey', hex: '#64748B' },
  { label: 'Soft Light', hex: '#F1F5F9' },
  { label: 'Sky Blue', hex: '#38BDF8' },
  { label: 'Coral Sunset', hex: '#FB7185' },
  { label: 'Emerald Studio', hex: '#10B981' },
  { label: 'Violet Glow', hex: '#7C3AED' },
];

const GRADIENT_PRESETS = [
  { id: 'cyber-dark', label: 'Cyber Dark', stops: ['#0F172A', '#312E81', '#0891B2'] },
  { id: 'warm-sunset', label: 'Warm Sunset', stops: ['#7C2D12', '#EA580C', '#FBBF24'] },
  { id: 'arctic-sky', label: 'Arctic Sky', stops: ['#0C4A6E', '#0284C7', '#BAE6FD'] },
  { id: 'soft-studio', label: 'Soft Studio', stops: ['#E2E8F0', '#F8FAFC', '#CBD5E1'] },
  { id: 'emerald-mist', label: 'Emerald Mist', stops: ['#064E3B', '#059669', '#6EE7B7'] },
];

const BACKGROUND_TEMPLATES = [
  { id: 'studio-photo', label: 'Studio Photography', desc: 'Soft overhead spotlight & cyclorama floor' },
  { id: 'nature-outdoor', label: 'Nature & Outdoor', desc: 'Sunlit mountain horizon & warm sky haze' },
  { id: 'office-business', label: 'Office & Business', desc: 'Architectural daylight & clean executive interior' },
  { id: 'product-podium', label: 'Product Podium', desc: 'Minimalist sunlit studio surface & pedestal' },
];

const BG_MODELS = [
  {
    id: 'rembg/isnet-general-use',
    label: 'rembg ISNet General (Open-Source MIT)',
    license: 'MIT Open Source',
    desc: 'Separate rembg matting service (uses REMBG_SERVICE_URL when configured, or open-source rembg workers).',
  },
  {
    id: 'briaai/RMBG-1.4',
    label: 'BRIA RMBG-1.4 (Dedicated Fast)',
    license: 'BRIA Non-Commercial',
    desc: 'Fast dedicated segmentation worker with reliable alpha transparency.',
  },
];

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for compositing.'));
    img.src = src;
  });
}

function drawTemplateBackdrop(ctx: CanvasRenderingContext2D, width: number, height: number, templateId: string) {
  if (templateId === 'studio-photo') {
    const rad = ctx.createRadialGradient(width * 0.5, height * 0.35, width * 0.05, width * 0.5, height * 0.5, Math.max(width, height) * 0.78);
    rad.addColorStop(0, '#E2E8F0');
    rad.addColorStop(0.55, '#94A3B8');
    rad.addColorStop(1, '#334155');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, width, height);
    const floorGrad = ctx.createLinearGradient(0, height * 0.65, 0, height);
    floorGrad.addColorStop(0, 'rgba(15,23,42,0)');
    floorGrad.addColorStop(1, 'rgba(15,23,42,0.45)');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, height * 0.65, width, height * 0.35);
  } else if (templateId === 'nature-outdoor') {
    const sky = ctx.createLinearGradient(0, 0, 0, height * 0.72);
    sky.addColorStop(0, '#0284C7');
    sky.addColorStop(0.55, '#7DD3FC');
    sky.addColorStop(1, '#FDE68A');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    // Soft mountain hills
    ctx.fillStyle = 'rgba(30, 64, 75, 0.38)';
    ctx.beginPath();
    ctx.moveTo(0, height * 0.68);
    ctx.quadraticCurveTo(width * 0.28, height * 0.48, width * 0.56, height * 0.65);
    ctx.quadraticCurveTo(width * 0.8, height * 0.52, width, height * 0.64);
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fill();
    const ground = ctx.createLinearGradient(0, height * 0.64, 0, height);
    ground.addColorStop(0, '#15803D');
    ground.addColorStop(1, '#064E3B');
    ctx.fillStyle = ground;
    ctx.fillRect(0, height * 0.64, width, height * 0.36);
  } else if (templateId === 'office-business') {
    const wall = ctx.createLinearGradient(0, 0, width, height);
    wall.addColorStop(0, '#1E293B');
    wall.addColorStop(0.5, '#334155');
    wall.addColorStop(1, '#0F172A');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, width, height);
    // Bright daylight window panels on right
    const win = ctx.createLinearGradient(width * 0.55, 0, width, height * 0.8);
    win.addColorStop(0, 'rgba(224, 242, 254, 0.75)');
    win.addColorStop(1, 'rgba(148, 163, 184, 0.15)');
    ctx.fillStyle = win;
    ctx.fillRect(width * 0.58, height * 0.08, width * 0.34, height * 0.62);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.lineWidth = Math.max(4, width * 0.01);
    ctx.strokeRect(width * 0.58, height * 0.08, width * 0.34, height * 0.62);
    // Desk floor plane
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, height * 0.74, width, height * 0.26);
  } else {
    // Product Podium
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#F5F5F4');
    bg.addColorStop(1, '#D6D3D1');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    // Warm sunlight beam
    const beam = ctx.createRadialGradient(width * 0.25, height * 0.2, 0, width * 0.35, height * 0.3, width * 0.7);
    beam.addColorStop(0, 'rgba(255, 251, 235, 0.9)');
    beam.addColorStop(1, 'rgba(255, 251, 235, 0)');
    ctx.fillStyle = beam;
    ctx.fillRect(0, 0, width, height);
    // Minimalist marble podium base
    ctx.fillStyle = '#E7E5E4';
    ctx.fillRect(width * 0.16, height * 0.72, width * 0.68, height * 0.28);
    ctx.fillStyle = '#A8A29E';
    ctx.fillRect(width * 0.16, height * 0.72, width * 0.68, Math.max(4, height * 0.015));
  }
}

export const BackgroundRemover: React.FC = () => {
  const { navigateTo, addJob, addToast, user, authToken } = useApp();

  const [sourceDataUrl, setSourceDataUrl] = useState<string | null>(null);
  const [sourceFileName, setSourceFileName] = useState<string>('image.png');
  const [cutoutDataUrl, setCutoutDataUrl] = useState<string | null>(null);
  const [cutoutServerUrl, setCutoutServerUrl] = useState<string | null>(null);
  const [cutoutMeta, setCutoutMeta] = useState<{
    model: string;
    provider: string;
    license: string;
    width: number;
    height: number;
  } | null>(null);
  const [renderedPreviewUrl, setRenderedPreviewUrl] = useState<string | null>(null);

  const [selectedModel, setSelectedModel] = useState<string>('rembg/isnet-general-use');
  const [allowPaidProviders, setAllowPaidProviders] = useState(false);
  const [hfTokenConfigured, setHfTokenConfigured] = useState(false);

  const [backdropMode, setBackdropMode] = useState<BackdropMode>('transparent');
  const [solidColor, setSolidColor] = useState<string>('#FFFFFF');
  const [gradientId, setGradientId] = useState<string>('cyber-dark');
  const [templateId, setTemplateId] = useState<string>('studio-photo');
  const [customBackdropUrl, setCustomBackdropUrl] = useState<string | null>(null);
  const [aiBackdropPrompt, setAiBackdropPrompt] = useState<string>(
    'Minimalist luxury studio marble podium with soft sunlit shadows'
  );
  const [isGeneratingBackdrop, setIsGeneratingBackdrop] = useState(false);

  // Subject positioning & size inside canvas
  const [subjectScale, setSubjectScale] = useState<number>(100);
  const [subjectOffsetX, setSubjectOffsetX] = useState<number>(0);
  const [subjectOffsetY, setSubjectOffsetY] = useState<number>(0);

  const [isRemoving, setIsRemoving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [comparePosition, setComparePosition] = useState(50);
  const [isDragging, setIsDragging] = useState(false);

  const [history, setHistory] = useState<RemovedBgEntry[]>([]);
  const imgCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());

  useEffect(() => {
    apiFetch('/api/ai/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setHfTokenConfigured(Boolean(data.hfTokenConfigured));
      })
      .catch(() => {
        // ignore status error
      });
  }, []);

  const compositeOutput = useCallback(async () => {
    if (!cutoutDataUrl) {
      setRenderedPreviewUrl(null);
      return;
    }

    const isDefaultTransform = subjectScale === 100 && subjectOffsetX === 0 && subjectOffsetY === 0;
    if (backdropMode === 'transparent' && isDefaultTransform) {
      setRenderedPreviewUrl(cutoutDataUrl);
      return;
    }

    if ((backdropMode === 'image' || backdropMode === 'ai') && !customBackdropUrl && isDefaultTransform) {
      setRenderedPreviewUrl(cutoutDataUrl);
      return;
    }

    try {
      const getCachedImage = async (src: string) => {
        const hit = imgCacheRef.current.get(src);
        if (hit && hit.complete && hit.naturalWidth > 0) return hit;
        const loaded = await loadImage(src);
        if (imgCacheRef.current.size > 6) imgCacheRef.current.clear();
        imgCacheRef.current.set(src, loaded);
        return loaded;
      };

      const fgImg = await getCachedImage(cutoutDataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = fgImg.naturalWidth || cutoutMeta?.width || 1024;
      canvas.height = fgImg.naturalHeight || cutoutMeta?.height || 1024;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setRenderedPreviewUrl(cutoutDataUrl);
        return;
      }

      if (backdropMode === 'color') {
        ctx.fillStyle = solidColor || '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      } else if (backdropMode === 'gradient') {
        const g = GRADIENT_PRESETS.find((p) => p.id === gradientId) || GRADIENT_PRESETS[0];
        const linear = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
        linear.addColorStop(0, g.stops[0]);
        linear.addColorStop(0.5, g.stops[1]);
        linear.addColorStop(1, g.stops[2]);
        ctx.fillStyle = linear;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      } else if (backdropMode === 'template') {
        drawTemplateBackdrop(ctx, canvas.width, canvas.height, templateId);
      } else if ((backdropMode === 'image' || backdropMode === 'ai') && customBackdropUrl) {
        const bgImg = await getCachedImage(customBackdropUrl);
        const scale = Math.max(
          canvas.width / (bgImg.naturalWidth || 1),
          canvas.height / (bgImg.naturalHeight || 1)
        );
        const drawW = (bgImg.naturalWidth || canvas.width) * scale;
        const drawH = (bgImg.naturalHeight || canvas.height) * scale;
        ctx.drawImage(bgImg, (canvas.width - drawW) / 2, (canvas.height - drawH) / 2, drawW, drawH);
      }

      const scaleFrac = subjectScale / 100;
      const fgW = canvas.width * scaleFrac;
      const fgH = canvas.height * scaleFrac;
      const dx = (canvas.width - fgW) / 2 + (subjectOffsetX / 100) * canvas.width;
      const dy = (canvas.height - fgH) / 2 + (subjectOffsetY / 100) * canvas.height;
      ctx.drawImage(fgImg, dx, dy, fgW, fgH);

      setRenderedPreviewUrl(canvas.toDataURL('image/png'));
    } catch {
      setRenderedPreviewUrl(cutoutDataUrl);
    }
  }, [
    cutoutDataUrl,
    cutoutMeta,
    backdropMode,
    solidColor,
    gradientId,
    templateId,
    customBackdropUrl,
    subjectScale,
    subjectOffsetX,
    subjectOffsetY,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void compositeOutput();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [compositeOutput]);

  const loadSourceFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      addToast('error', 'Unsupported File Type', 'Please upload a PNG, JPG, JPEG, or WebP image.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSourceDataUrl(reader.result);
        setSourceFileName(file.name);
        setCutoutDataUrl(null);
        setCutoutServerUrl(null);
        setCutoutMeta(null);
        setRenderedPreviewUrl(null);
        setErrorBanner(null);
        setBackdropMode('transparent');
        setSubjectScale(100);
        setSubjectOffsetX(0);
        setSubjectOffsetY(0);
        addToast('success', 'Image loaded', 'Click "Remove Background Now" to isolate the subject.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCustomBackdropUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) {
      addToast('error', 'Please select a valid image file for the background.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomBackdropUrl(reader.result);
        setBackdropMode('image');
        addToast('success', 'Custom backdrop applied');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleGenerateAiBackdrop = async () => {
    const cleanPrompt = aiBackdropPrompt.trim();
    if (!cleanPrompt) {
      addToast('warning', 'Enter an AI background scene prompt first.');
      return;
    }

    setIsGeneratingBackdrop(true);
    try {
      const response = await apiFetch('/api/ai/image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          prompt: `${cleanPrompt}, empty background scene for subject placement, balanced studio depth`,
          style: 'photorealistic',
          aspectRatio: '1:1',
          quality: 'standard',
          allowPaidProviders,
          userId: user?.email || 'anonymous',
        }),
      });
      const payload = await response.json();
      if (!response.ok || !payload?.dataUrl) {
        throw new Error(payload?.error || 'Could not generate AI backdrop.');
      }
      setCustomBackdropUrl(payload.dataUrl);
      setBackdropMode('ai');
      addToast('success', 'AI background scene applied!');
    } catch (err: unknown) {
      addToast('error', 'AI Backdrop Failed', err instanceof Error ? err.message : 'Unable to generate scene.');
    } finally {
      setIsGeneratingBackdrop(false);
    }
  };

  const handleRemoveBackground = async () => {
    if (!sourceDataUrl) {
      addToast('warning', 'Please upload an image first.');
      return;
    }

    setIsRemoving(true);
    setErrorBanner(null);
    setProgress(15);
    setCutoutDataUrl(null);
    setCutoutServerUrl(null);
    setRenderedPreviewUrl(null);

    const timer = window.setInterval(() => {
      setProgress((prev) => (prev >= 88 ? 88 : prev + 11));
    }, 550);

    try {
      const response = await apiFetch('/api/ai/background-remove', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          imageBase64: sourceDataUrl,
          model: selectedModel,
          allowPaidProviders,
          userId: user?.email || 'anonymous',
        }),
      });
      const payload = await response.json();
      window.clearInterval(timer);

      if (!response.ok || !payload?.dataUrl) {
        throw new Error(payload?.error || 'Failed to remove image background.');
      }

      const transparentDataUrl: string = payload.dataUrl;
      const serverOutputUrl = typeof payload.outputUrl === 'string' ? payload.outputUrl : null;
      const meta = {
        model: payload.model || selectedModel,
        provider: payload.provider || 'Open-Source Matting',
        license: payload.license || 'MIT / Open Weights',
        width: Number(payload.width) || 1024,
        height: Number(payload.height) || 1024,
      };
      setProgress(100);
      setCutoutDataUrl(transparentDataUrl);
      setCutoutServerUrl(serverOutputUrl);
      setCutoutMeta(meta);
      setRenderedPreviewUrl(transparentDataUrl);
      setComparePosition(50);

      const baseSlug = sourceFileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
      const outputName = `${baseSlug || 'cutout'}_no_bg.png`;
      const blob = dataUrlToBlobSync(transparentDataUrl, 'image/png');
      const jobId = payload.jobId || `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      void saveMediaBlob(jobId, blob, {
        filename: outputName,
        mimeType: 'image/png',
        title: `Background Removed: ${sourceFileName}`,
        thumbnail: transparentDataUrl,
      });

      addJob({
        id: jobId,
        name: outputName,
        type: 'bg-remove',
        originalSize: blob.size,
        processedSize: blob.size,
        mimeType: 'image/png',
        status: 'completed',
        downloadUrl: serverOutputUrl || transparentDataUrl,
        thumbnail: transparentDataUrl,
      });

      const entry: RemovedBgEntry = {
        id: `bg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: outputName,
        originalDataUrl: sourceDataUrl,
        cutoutDataUrl: transparentDataUrl,
        cutoutServerUrl: serverOutputUrl || undefined,
        ...meta,
        timestamp: Date.now(),
      };
      setHistory((prev) => [entry, ...prev]);

      addToast('success', 'Background Removed!', `${meta.width}x${meta.height} transparent PNG ready via ${meta.model}.`);
    } catch (err: unknown) {
      window.clearInterval(timer);
      const msg = err instanceof Error ? err.message : 'Unable to process this image right now.';
      setErrorBanner(msg);
      addToast('error', 'Background Removal Failed', msg);
    } finally {
      setIsRemoving(false);
    }
  };

  const getExportDownloadDetails = () => {
    const activeUrl = renderedPreviewUrl || cutoutDataUrl;
    if (!activeUrl) return null;
    const baseSlug = sourceFileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
    const suffix = backdropMode === 'transparent' ? 'no_bg' : 'custom_bg';
    const filename = `${baseSlug || 'vidoclip'}_${suffix}.png`;
    const isUnmodifiedCutout =
      backdropMode === 'transparent' && subjectScale === 100 && subjectOffsetX === 0 && subjectOffsetY === 0;
    let blob: Blob | undefined;
    try {
      if (activeUrl.startsWith('data:')) {
        blob = dataUrlToBlobSync(activeUrl, 'image/png');
      }
    } catch {
      blob = undefined;
    }
    return {
      activeUrl,
      filename,
      blob,
      serverUrl: isUnmodifiedCutout ? cutoutServerUrl : undefined,
    };
  };

  const handleDownloadPng = async () => {
    const exportInfo = getExportDownloadDetails();
    if (!exportInfo) return;
    const ok = await triggerReliableDownload({
      blob: exportInfo.blob,
      dataUrl: exportInfo.activeUrl,
      serverUrl: exportInfo.serverUrl,
      filename: exportInfo.filename,
      mimeType: 'image/png',
    });
    if (ok) {
      addToast('success', 'PNG Downloaded', 'Retains full original image dimensions.');
    } else {
      addToast('error', 'Download Failed', 'Unable to prepare PNG download.');
    }
  };

  const handleSaveToGallery = async () => {
    const exportInfo = getExportDownloadDetails();
    if (!exportInfo) return;
    try {
      const res = await saveFileToPhoneGallery({
        blob: exportInfo.blob,
        dataUrl: exportInfo.activeUrl,
        serverUrl: exportInfo.serverUrl,
        filename: exportInfo.filename,
        title: sourceFileName,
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
        err instanceof Error ? err.message : 'Unable to save PNG to gallery.'
      );
    }
  };

  const resetPositionAndBackdrop = () => {
    setBackdropMode('transparent');
    setSubjectScale(100);
    setSubjectOffsetX(0);
    setSubjectOffsetY(0);
    addToast('info', 'Reset subject position and background to transparent');
  };

  return (
    <div className="min-h-screen bg-[#080B16] text-[#F8FAFC] font-[Poppins] py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#121A2D] border border-cyan-500/30 text-xs font-semibold text-cyan-400">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
              <span>AI BACKGROUND REMOVER & EDITOR</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-white">
              Remove & Replace Image Backgrounds
            </h1>
            <p className="text-sm text-slate-300 max-w-2xl leading-relaxed">
              Isolate portraits, products, animals, and objects with open-source AI matting while retaining original dimensions. Export transparent PNGs or compose studio, nature, gradient, office, and AI-generated scenes.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigateTo('ai-image-editor')}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#121A2D] hover:bg-slate-800 border border-slate-700 text-slate-300 transition cursor-pointer"
            >
              AI Image Editor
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
          {/* LEFT CONTROLS (5 COLS) */}
          <div className="lg:col-span-5 space-y-5">
            {/* 1. Upload & Model */}
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white uppercase tracking-wider">
                  1. Upload Photo & Matting Engine
                </label>
                {sourceDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setSourceDataUrl(null);
                      setCutoutDataUrl(null);
                      setCutoutServerUrl(null);
                      setCutoutMeta(null);
                      setRenderedPreviewUrl(null);
                      setErrorBanner(null);
                    }}
                    className="text-[11px] font-bold text-rose-400 hover:text-rose-300 cursor-pointer"
                  >
                    Clear Image
                  </button>
                )}
              </div>

              {sourceDataUrl ? (
                <div className="p-3 rounded-2xl bg-[#080B16] border border-cyan-500/40 space-y-3">
                  <div className="aspect-video w-full rounded-xl overflow-hidden bg-slate-950 flex items-center justify-center">
                    <img src={sourceDataUrl} alt={sourceFileName} className="max-h-44 w-auto object-contain" />
                  </div>
                  <div className="flex items-center justify-between text-xs px-1">
                    <span className="text-slate-300 truncate max-w-[200px] font-medium">{sourceFileName}</span>
                    <label className="text-cyan-400 hover:text-cyan-300 font-bold cursor-pointer">
                      Change Photo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) loadSourceFile(f);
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
                    if (file) loadSourceFile(file);
                  }}
                  className={`block border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition space-y-2 ${
                    isDragging
                      ? 'border-cyan-400 bg-cyan-950/20'
                      : 'border-slate-700 hover:border-cyan-400 bg-[#080B16]/70 hover:bg-[#0E1425]'
                  }`}
                >
                  <span className="inline-block px-3.5 py-1.5 rounded-xl bg-cyan-500/15 text-cyan-300 text-xs font-bold border border-cyan-500/30">
                    Choose or Drop Image
                  </span>
                  <p className="text-xs text-slate-300 font-medium">Supports PNG, JPG, JPEG, WEBP up to 25MB</p>
                  <p className="text-[11px] text-slate-500">Preserves hair, edges, fur & original resolution</p>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) loadSourceFile(f);
                    }}
                    className="hidden"
                  />
                </label>
              )}

              <div className="space-y-2">
                {BG_MODELS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedModel(m.id)}
                    className={`w-full p-2.5 rounded-xl text-left border transition cursor-pointer ${
                      selectedModel === m.id
                        ? 'bg-cyan-950/50 border-cyan-400'
                        : 'bg-[#0E1425] border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{m.label}</span>
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold">
                        {m.license}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 mt-0.5">{m.desc}</p>
                  </button>
                ))}
              </div>

              <label className="flex items-start gap-2 p-2.5 rounded-xl bg-[#080B16] border border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowPaidProviders}
                  onChange={(e) => setAllowPaidProviders(e.target.checked)}
                  className="mt-0.5 accent-cyan-400"
                />
                <span className="text-[10px] text-slate-400 leading-relaxed">
                  <strong className="text-slate-200">Optional HF Inference Provider (fal-ai):</strong> Off by default. Uses free open-source Space workers unless enabled ({hfTokenConfigured ? 'HF_TOKEN Ready' : 'Requires HF_TOKEN'}).
                </span>
              </label>

              <button
                type="button"
                onClick={handleRemoveBackground}
                disabled={isRemoving || !sourceDataUrl}
                className="w-full py-4 rounded-2xl font-black text-sm text-white bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 shadow-xl shadow-cyan-500/20 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
              >
                {isRemoving ? (
                  <>
                    <span className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                    <span>Removing Background ({progress}%)...</span>
                  </>
                ) : cutoutDataUrl ? (
                  <span>Re-Run Background Removal</span>
                ) : (
                  <span>Remove Background Now</span>
                )}
              </button>
            </div>

            {/* 2. Background Customization & Subject Transform */}
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white uppercase tracking-wider">
                  2. Background Customization
                </label>
                {cutoutDataUrl && (
                  <button
                    type="button"
                    onClick={resetPositionAndBackdrop}
                    className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300 cursor-pointer"
                  >
                    Reset All
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'transparent', label: 'Transparent' },
                    { id: 'color', label: 'Solid Color' },
                    { id: 'gradient', label: 'Gradient' },
                    { id: 'template', label: 'Templates' },
                    { id: 'image', label: 'Upload BG' },
                    { id: 'ai', label: 'AI Prompt' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setBackdropMode(tab.id)}
                    className={`py-2 px-2 rounded-xl border text-[11px] font-bold transition cursor-pointer ${
                      backdropMode === tab.id
                        ? 'bg-cyan-950/60 border-cyan-400 text-cyan-300'
                        : 'bg-[#0E1425] border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {backdropMode === 'color' && (
                <div className="space-y-2.5 pt-2 border-t border-slate-800/80">
                  <div className="flex flex-wrap gap-2">
                    {STUDIO_COLOR_SWATCHES.map((sw) => (
                      <button
                        key={sw.hex}
                        type="button"
                        onClick={() => setSolidColor(sw.hex)}
                        title={sw.label}
                        className={`w-8 h-8 rounded-lg border-2 transition cursor-pointer ${
                          solidColor.toUpperCase() === sw.hex.toUpperCase()
                            ? 'border-cyan-400 scale-110'
                            : 'border-slate-700 hover:border-slate-500'
                        }`}
                        style={{ backgroundColor: sw.hex }}
                      />
                    ))}
                    <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#080B16] border border-slate-700 text-[11px] text-slate-300 cursor-pointer">
                      <span>Picker</span>
                      <input
                        type="color"
                        value={solidColor}
                        onChange={(e) => setSolidColor(e.target.value)}
                        className="w-5 h-5 bg-transparent border-0 cursor-pointer"
                      />
                    </label>
                  </div>
                </div>
              )}

              {backdropMode === 'gradient' && (
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800/80">
                  {GRADIENT_PRESETS.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setGradientId(g.id)}
                      className={`p-2 rounded-xl border text-left transition cursor-pointer flex items-center gap-2 ${
                        gradientId === g.id ? 'border-cyan-400 bg-cyan-950/40' : 'border-slate-800 bg-[#080B16]'
                      }`}
                    >
                      <span
                        className="w-6 h-6 rounded-md shrink-0 border border-white/10"
                        style={{ background: `linear-gradient(135deg, ${g.stops.join(', ')})` }}
                      />
                      <span className="text-[11px] font-bold text-slate-200">{g.label}</span>
                    </button>
                  ))}
                </div>
              )}

              {backdropMode === 'template' && (
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800/80">
                  {BACKGROUND_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setTemplateId(tpl.id)}
                      className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                        templateId === tpl.id
                          ? 'bg-cyan-950/50 border-cyan-400 text-cyan-200'
                          : 'bg-[#080B16] border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-[11px] font-bold text-white">{tpl.label}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">{tpl.desc}</div>
                    </button>
                  ))}
                </div>
              )}

              {backdropMode === 'image' && (
                <div className="pt-2 border-t border-slate-800/80 space-y-2">
                  <label className="block px-3 py-3 rounded-xl bg-[#080B16] hover:bg-[#0E1425] border border-dashed border-slate-700 text-center text-xs text-slate-300 hover:text-cyan-300 cursor-pointer transition">
                    + Upload Replacement Background Image
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleCustomBackdropUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              )}

              {backdropMode === 'ai' && (
                <div className="pt-2 border-t border-slate-800/80 space-y-2.5">
                  <textarea
                    value={aiBackdropPrompt}
                    onChange={(e) => setAiBackdropPrompt(e.target.value)}
                    rows={2}
                    placeholder="Describe your custom AI replacement background..."
                    className="w-full bg-[#080B16] border border-slate-700 rounded-xl p-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 resize-none"
                  />
                  <button
                    type="button"
                    onClick={handleGenerateAiBackdrop}
                    disabled={isGeneratingBackdrop || !cutoutDataUrl}
                    className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                  >
                    {isGeneratingBackdrop ? 'Generating AI Scene...' : 'Generate & Apply AI Background'}
                  </button>
                </div>
              )}

              {/* Subject Scale & Positioning Controls */}
              {cutoutDataUrl && (
                <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-300">
                    <span>Subject Size & Positioning</span>
                    <span className="font-mono text-cyan-400">
                      {subjectScale}% • X:{subjectOffsetX} Y:{subjectOffsetY}
                    </span>
                  </div>
                  <div className="space-y-1.5 text-[10px] text-slate-400">
                    <label className="flex items-center gap-2">
                      <span className="w-12">Size</span>
                      <input
                        type="range"
                        min={50}
                        max={150}
                        value={subjectScale}
                        onChange={(e) => setSubjectScale(Number(e.target.value))}
                        className="flex-1 accent-cyan-400 cursor-pointer"
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="w-12">Left/Right</span>
                      <input
                        type="range"
                        min={-40}
                        max={40}
                        value={subjectOffsetX}
                        onChange={(e) => setSubjectOffsetX(Number(e.target.value))}
                        className="flex-1 accent-cyan-400 cursor-pointer"
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="w-12">Up/Down</span>
                      <input
                        type="range"
                        min={-40}
                        max={40}
                        value={subjectOffsetY}
                        onChange={(e) => setSubjectOffsetY(Number(e.target.value))}
                        className="flex-1 accent-cyan-400 cursor-pointer"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT CANVAS & COMPARISON (7 COLS) */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-6 shadow-2xl flex flex-col justify-between min-h-[540px]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-4 mb-4">
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${cutoutDataUrl ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                  <span className="text-xs font-bold text-white">
                    {cutoutMeta ? `${cutoutMeta.model} • ${cutoutMeta.width}×${cutoutMeta.height}px` : 'Cutout Compare Canvas'}
                  </span>
                </div>

                {cutoutDataUrl && sourceDataUrl && (
                  <span className="text-[11px] font-semibold text-cyan-300">
                    Compare Slider ({comparePosition}%)
                  </span>
                )}
              </div>

              {errorBanner && (
                <div className="mb-4 p-3.5 rounded-2xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200 leading-relaxed">
                  <strong className="block text-rose-300 mb-0.5">Background Removal Provider Notice</strong>
                  {errorBanner}
                </div>
              )}

              <div className="flex-1 flex flex-col items-center justify-center relative">
                {isRemoving ? (
                  <div className="text-center space-y-4 max-w-sm py-12">
                    <div className="w-16 h-16 rounded-full border-4 border-cyan-500/30 border-t-cyan-400 animate-spin mx-auto" />
                    <div>
                      <h4 className="font-bold text-white text-base">Isolating Subject With AI</h4>
                      <p className="text-xs text-cyan-400 mt-1">
                        Extracting fine hair edges & transparent alpha matte...
                      </p>
                    </div>
                    <div className="w-full bg-[#080B16] rounded-full h-2 overflow-hidden border border-slate-800">
                      <div
                        className="bg-gradient-to-r from-cyan-400 to-violet-500 h-full transition-all duration-300"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>
                ) : renderedPreviewUrl && sourceDataUrl ? (
                  <div className="w-full space-y-3 flex flex-col items-center">
                    <div
                      onPointerDown={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        if (rect.width > 0) {
                          const pct = Math.min(100, Math.max(0, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
                          setComparePosition(pct);
                        }
                      }}
                      onPointerMove={(e) => {
                        if (e.buttons !== 1) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        if (rect.width > 0) {
                          const pct = Math.min(100, Math.max(0, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
                          setComparePosition(pct);
                        }
                      }}
                      className="relative w-full max-w-[540px] rounded-2xl overflow-hidden border border-slate-700 shadow-2xl touch-none select-none cursor-ew-resize [background-image:conic-gradient(#1e293b_90deg,#0f172a_90deg_180deg,#1e293b_180deg_270deg,#0f172a_270deg)] [background-size:24px_24px]"
                    >
                      <img
                        src={renderedPreviewUrl}
                        alt="Background removed result"
                        className="w-full h-auto max-h-[480px] object-contain mx-auto block select-none pointer-events-none"
                      />
                      <div
                        className="absolute inset-0 overflow-hidden pointer-events-none"
                        style={{ clipPath: `inset(0 ${100 - comparePosition}% 0 0)` }}
                      >
                        <img
                          src={sourceDataUrl}
                          alt="Original source"
                          className="w-full h-full object-contain bg-[#080B16]"
                        />
                      </div>
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.8)] pointer-events-none"
                        style={{ left: `${comparePosition}%` }}
                      />
                    </div>
                    <div className="w-full max-w-[420px] flex items-center gap-3 text-[11px] text-slate-400">
                      <span className="font-bold text-slate-300">Before</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={comparePosition}
                        onChange={(e) => setComparePosition(Number(e.target.value))}
                        className="flex-1 accent-cyan-400 cursor-pointer"
                      />
                      <span className="font-bold text-cyan-400">Cutout</span>
                    </div>
                  </div>
                ) : (
                  <div className="text-center space-y-3 max-w-md py-16">
                    <h3 className="font-bold text-white text-base">Upload Any Image to Remove Its Background</h3>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Upload a portrait, product, pet, or vehicle photo to generate a crisp RGBA transparent PNG retaining original dimensions.
                    </p>
                  </div>
                )}
              </div>

              {renderedPreviewUrl && (
                <div className="mt-6 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-400">
                    {cutoutMeta?.provider} • {cutoutMeta?.license}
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
                      onClick={() => {
                        try {
                          sessionStorage.setItem('vidoclip_ai_edit_image', renderedPreviewUrl);
                        } catch {
                          // ignore
                        }
                        navigateTo('ai-image-editor');
                      }}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold text-cyan-300 bg-cyan-950/60 hover:bg-cyan-900/60 border border-cyan-700/50 transition cursor-pointer"
                    >
                      AI Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          sessionStorage.setItem('vidoclip_animate_image', renderedPreviewUrl);
                          sessionStorage.setItem('vidoclip_animate_prompt', `Dynamic showcase of ${sourceFileName}`);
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white uppercase tracking-wider">
                    Session Cutouts ({history.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setHistory([])}
                    className="px-3 py-1 rounded-lg bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/50 text-[11px] font-bold cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-1">
                  {history.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => {
                        setSourceDataUrl(item.originalDataUrl);
                        setSourceFileName(item.fileName);
                        setCutoutDataUrl(item.cutoutDataUrl);
                        setCutoutServerUrl(item.cutoutServerUrl || null);
                        setCutoutMeta({
                          model: item.model,
                          provider: item.provider,
                          license: item.license,
                          width: item.width,
                          height: item.height,
                        });
                      }}
                      className="p-2 rounded-xl border border-slate-800 hover:border-cyan-400/60 bg-[#0E1425] transition cursor-pointer space-y-2"
                    >
                      <div className="aspect-square w-full rounded-lg overflow-hidden [background-image:conic-gradient(#1e293b_90deg,#0f172a_90deg_180deg,#1e293b_180deg_270deg,#0f172a_270deg)] [background-size:16px_16px]">
                        <img src={item.cutoutDataUrl} alt={item.fileName} className="w-full h-full object-contain" />
                      </div>
                      <span className="text-[10px] text-slate-300 truncate block">{item.fileName}</span>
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
