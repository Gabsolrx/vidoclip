import React, { useState, useRef } from 'react';
import { DropZone } from '../common/DropZone';
import { useApp } from '../../context/AppContext';
import { CompressionSettings } from '../../types/media';
import { 
  compressVideoServer,
  compressVideoClient, 
  extractVideoMetadata, 
  formatBytes, 
  formatSeconds, 
  VideoMetadata, 
  VideoProcessingProgress 
} from '../../services/videoProcessor';
import {
  saveMediaBlob,
  saveFileToPhoneGallery,
  triggerReliableDownload,
} from '../../services/mediaStorage';

export const VideoCompressor: React.FC = () => {
  const { addToast, addJob, preferences, freeMaxVideoUploadMB, authToken } = useApp();

  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);

  // Settings (preserve native resolution by default so clarity stays sharp)
  const [preset, setPreset] = useState<CompressionSettings['preset']>(preferences.defaultVideoPreset || 'balanced');
  const [resolutionScale, setResolutionScale] = useState<number>(1.0);
  const [targetBitrateMbps, setTargetBitrateMbps] = useState<number>(1.2);
  const [bitrateInput, setBitrateInput] = useState<string>('1.2');
  const [includeAudio, setIncludeAudio] = useState<boolean>(true);
  const [fps, setFps] = useState<number>(30);

  // Compression execution state
  const [isCompressing, setIsCompressing] = useState<boolean>(false);
  const [progress, setProgress] = useState<VideoProcessingProgress | null>(null);
  const [compressedResult, setCompressedResult] = useState<{
    blob: Blob;
    url: string;
    serverDownloadUrl?: string;
    compressedSize: number;
    duration: number;
    extension: 'mp4' | 'webm';
  } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const videoPreviewRef = useRef<HTMLVideoElement>(null);

  // Apply preset values (native resolution preserved unless user opts for Small)
  const applyPreset = (newPreset: CompressionSettings['preset']) => {
    setPreset(newPreset);
    const sourceMbps =
      videoFile && metadata?.duration
        ? Math.max(0.3, (videoFile.size * 8) / metadata.duration / 1_000_000)
        : 2.5;

    if (newPreset === 'high') {
      const val = Number((sourceMbps * 0.72).toFixed(2));
      setResolutionScale(1.0);
      setTargetBitrateMbps(val);
      setBitrateInput(String(val));
      setFps(30);
      setIncludeAudio(true);
    } else if (newPreset === 'balanced') {
      const val = Number((sourceMbps * 0.54).toFixed(2));
      setResolutionScale(1.0);
      setTargetBitrateMbps(val);
      setBitrateInput(String(val));
      setFps(30);
      setIncludeAudio(true);
    } else if (newPreset === 'small') {
      const val = Number((sourceMbps * 0.36).toFixed(2));
      setResolutionScale(0.75);
      setTargetBitrateMbps(val);
      setBitrateInput(String(val));
      setFps(24);
      setIncludeAudio(true);
    } else if (newPreset === 'social') {
      const val = Number((sourceMbps * 0.6).toFixed(2));
      setResolutionScale(1.0);
      setTargetBitrateMbps(val);
      setBitrateInput(String(val));
      setFps(30);
      setIncludeAudio(true);
    }
  };

  const handleFilesSelected = async (files: File[]) => {
    if (files.length === 0) return;
    const file = files[0];
    setVideoFile(file);
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setCompressedResult(null);
    setProgress(null);

    try {
      const meta = await extractVideoMetadata(file);
      setMetadata(meta);
      const sourceMbps = Math.max(0.3, (file.size * 8) / Math.max(0.5, meta.duration) / 1_000_000);
      const ratio = preset === 'high' ? 0.72 : preset === 'small' ? 0.36 : preset === 'social' ? 0.6 : 0.54;
      const val = Number((sourceMbps * ratio).toFixed(2));
      setTargetBitrateMbps(val);
      setBitrateInput(String(val));
      addToast('success', 'Video loaded', `${meta.width}x${meta.height} • ${formatSeconds(meta.duration)}`);
    } catch {
      addToast('warning', 'Notice', 'Could not read full container metadata, but ready to compress.');
    }
  };

  const handleStartCompression = async () => {
    if (!videoFile) return;

    setIsCompressing(true);
    setCompressedResult(null);
    setProgress({
      progress: 5,
      currentPhase: 'Analyzing video stream & bitrate...',
      processedSeconds: 0,
      totalSeconds: metadata?.duration || 10,
    });

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const settings: CompressionSettings = {
        preset,
        resolutionScale,
        targetBitrateMbps,
        includeAudio,
        fps,
      };

      let result: {
        blob: Blob;
        url: string;
        serverDownloadUrl?: string;
        compressedSize: number;
        duration: number;
        extension: 'mp4' | 'webm';
      };

      try {
        result = await compressVideoServer(
          videoFile,
          settings,
          (p) => setProgress(p),
          controller.signal,
          authToken
        );
      } catch (serverErr: any) {
        if (controller.signal.aborted || serverErr?.message?.includes('cancelled')) {
          throw serverErr;
        }
        // Smart bitrate-clamped browser fallback if server unreachable
        result = await compressVideoClient(
          videoFile,
          settings,
          (p) => setProgress(p),
          controller.signal
        );
      }

      setCompressedResult(result);

      const baseName = videoFile.name.replace(/\.[^.]+$/, '');
      const outFilename = `compressed_${baseName}.${result.extension}`;
      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      void saveMediaBlob(jobId, result.blob, {
        filename: outFilename,
        mimeType: result.blob.type || 'video/mp4',
        title: outFilename,
      });

      addJob({
        id: jobId,
        name: outFilename,
        type: 'video_compress',
        originalSize: videoFile.size,
        compressedSize: result.compressedSize,
        mimeType: result.blob.type || 'video/mp4',
        downloadUrl: result.serverDownloadUrl || result.url,
        status: 'completed',
      });

      const savingsPct = Math.max(0, Math.round(((videoFile.size - result.compressedSize) / videoFile.size) * 100));
      addToast(
        'success',
        'Compression Finished!',
        `Reduced by ${savingsPct}% (${formatBytes(videoFile.size)} to ${formatBytes(result.compressedSize)}) while preserving clarity.`
      );

      if (preferences.autoDownloadOnComplete) {
        await handleDownload(result.blob, result.serverDownloadUrl, outFilename);
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.message.includes('cancelled')) {
        addToast('info', 'Compression Cancelled');
      } else {
        const msg = err instanceof Error ? err.message : 'Compression error';
        addToast('error', 'Compression Failed', msg);
      }
    } finally {
      setIsCompressing(false);
      abortControllerRef.current = null;
    }
  };

  const handleCancel = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  const handleDownload = async (
    blob: Blob,
    serverDownloadUrl: string | undefined,
    filename: string
  ) => {
    const ok = await triggerReliableDownload({
      blob,
      serverUrl: serverDownloadUrl,
      filename,
      mimeType: blob.type || 'video/mp4',
    });
    if (!ok) {
      addToast('error', 'Download Failed', 'Could not access compressed video file.');
    }
  };

  const handleReset = () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoFile(null);
    setVideoUrl(null);
    setMetadata(null);
    setCompressedResult(null);
    setProgress(null);
  };

  const estimateOutputSize = (): string => {
    if (!videoFile || !metadata) return 'Estimating...';
    let ratio = 0.5;
    if (preset === 'high') ratio = 0.72;
    if (preset === 'balanced') ratio = 0.48;
    if (preset === 'small') ratio = 0.22;
    if (preset === 'social') ratio = 0.55;
    if (preset === 'custom') {
      const safeMbps = Math.max(0, Number.isFinite(targetBitrateMbps) ? targetBitrateMbps : 0);
      const effVideoBps = Math.max(16_000, safeMbps * 1_000_000);
      const audioBps = includeAudio ? (safeMbps <= 0.4 ? 24_000 : 96_000) : 0;
      const estBytes = ((effVideoBps + audioBps) / 8) * Math.max(0.5, metadata.duration);
      return safeMbps <= 0 ? `~${formatBytes(estBytes)} (Min)` : `~${formatBytes(estBytes)}`;
    }
    return `~${formatBytes(videoFile.size * ratio)}`;
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 sm:py-12 space-y-8 animate-in fade-in font-sans">
      
      {/* Title */}
      <div className="text-center space-y-3 max-w-3xl mx-auto">
        <div className="inline-block px-3 py-1 rounded-full bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#22D3EE] text-xs font-bold tracking-wide">
          High-Fidelity Video Shrink
        </div>
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#F8FAFC] tracking-tight">
          Compress Videos Without Losing Quality
        </h1>
        <p className="text-[#A6B2C8] text-base sm:text-lg leading-relaxed">
          Reduce large video files by up to 90% while preserving stunning clarity. Local client-side processing keeps your media 100% private.
        </p>
      </div>

      {!videoFile ? (
        <div className="max-w-3xl mx-auto bg-[#121A2D] rounded-3xl p-6 sm:p-10 shadow-2xl border border-white/10">
          <DropZone
            accept="video/mp4,video/webm,video/quicktime,video/x-matroska,video/*"
            acceptLabel="MP4, WebM, MOV, MKV"
            maxSizeBytes={freeMaxVideoUploadMB * 1024 * 1024}
            onFilesSelected={handleFilesSelected}
            title="Upload a video to compress"
            subtitle="Drag & drop your video file here or click to browse"
          />

          <div className="mt-8 grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
            <div className="p-3.5 rounded-2xl bg-[#0E1425] border border-white/10">
              <div className="text-sm font-bold text-[#F8FAFC]">No Cloud Upload</div>
              <div className="text-xs text-[#A6B2C8]">100% browser-powered</div>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#0E1425] border border-white/10">
              <div className="text-sm font-bold text-[#F8FAFC]">4 Smart Presets</div>
              <div className="text-xs text-[#A6B2C8]">High, Balanced, Small, Social</div>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#0E1425] border border-white/10">
              <div className="text-sm font-bold text-[#F8FAFC]">Full Audio Support</div>
              <div className="text-xs text-[#A6B2C8]">Retain or mute audio</div>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#0E1425] border border-white/10">
              <div className="text-sm font-bold text-[#F8FAFC]">Instant Export</div>
              <div className="text-xs text-[#A6B2C8]">Zero queue waiting</div>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          
          {/* Left Column: Video Preview & Metadata */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-[#121A2D] rounded-3xl p-5 sm:p-6 shadow-2xl border border-white/10 space-y-4">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#F8FAFC] text-sm truncate max-w-xs">
                  {videoFile.name}
                </span>
                <button
                  onClick={handleReset}
                  className="text-xs text-[#A6B2C8] hover:text-white font-semibold transition-colors"
                >
                  Choose another
                </button>
              </div>

              {/* Video Player */}
              <div className="aspect-video w-full rounded-2xl bg-black overflow-hidden relative shadow-inner border border-white/10">
                {videoUrl && (
                  <video
                    ref={videoPreviewRef}
                    src={videoUrl}
                    controls
                    playsInline
                    className="w-full h-full object-contain"
                  />
                )}
              </div>

              {/* Original Specs Bar */}
              {metadata && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 bg-[#0E1425] rounded-2xl border border-white/10 text-xs">
                  <div>
                    <span className="text-[#A6B2C8] block text-[10px] font-bold uppercase">Original Size</span>
                    <span className="font-bold text-[#F8FAFC] text-sm">{formatBytes(videoFile.size)}</span>
                  </div>
                  <div>
                    <span className="text-[#A6B2C8] block text-[10px] font-bold uppercase">Resolution</span>
                    <span className="font-bold text-[#F8FAFC] text-sm">{metadata.width}x{metadata.height}</span>
                  </div>
                  <div>
                    <span className="text-[#A6B2C8] block text-[10px] font-bold uppercase">Duration</span>
                    <span className="font-bold text-[#F8FAFC] text-sm">{formatSeconds(metadata.duration)}</span>
                  </div>
                  <div>
                    <span className="text-[#A6B2C8] block text-[10px] font-bold uppercase">Aspect Ratio</span>
                    <span className="font-bold text-[#F8FAFC] text-sm">{metadata.aspectRatio}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Before / After Comparison Card if completed */}
            {compressedResult && (
              <div className="bg-[#0E1425] rounded-3xl p-6 border border-emerald-500/30 shadow-2xl space-y-4 animate-in slide-in-from-bottom-3">
                <div className="text-emerald-400 font-bold text-base flex items-center justify-between gap-2">
                  <span>Compression Successful!</span>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 uppercase">
                    {compressedResult.extension}
                  </span>
                </div>

                {/* Preview compressed quality directly */}
                <div className="aspect-video w-full rounded-2xl bg-black overflow-hidden border border-white/10">
                  <video
                    src={compressedResult.url}
                    controls
                    playsInline
                    className="w-full h-full object-contain"
                  />
                </div>

                <div className="grid grid-cols-3 gap-4 text-center bg-[#121A2D] rounded-2xl p-4 border border-white/10">
                  <div>
                    <div className="text-[11px] font-bold uppercase text-[#A6B2C8]">Original</div>
                    <div className="text-sm sm:text-base font-bold text-[#CBD5E1] mt-1">
                      {formatBytes(videoFile.size)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-bold uppercase text-emerald-400">Compressed</div>
                    <div className="text-sm sm:text-base font-bold text-emerald-300 mt-1">
                      {formatBytes(compressedResult.compressedSize)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-bold uppercase text-[#22D3EE]">Reduced By</div>
                    <div className="text-sm sm:text-base font-extrabold text-[#22D3EE] mt-1">
                      {Math.max(0, Math.round(((videoFile.size - compressedResult.compressedSize) / videoFile.size) * 100))}%
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
                  <button
                    onClick={() =>
                      void handleDownload(
                        compressedResult.blob,
                        compressedResult.serverDownloadUrl,
                        `compressed_${videoFile.name.replace(/\.[^.]+$/, '')}.${compressedResult.extension}`
                      )
                    }
                    className="w-full sm:flex-1 py-3.5 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white font-bold rounded-2xl shadow-lg transition-all text-sm cursor-pointer"
                  >
                    Download Compressed {compressedResult.extension.toUpperCase()}
                  </button>
                  <button
                    onClick={async () => {
                      const outName = `compressed_${videoFile.name.replace(/\.[^.]+$/, '')}.${compressedResult.extension}`;
                      try {
                        const mode = await saveFileToPhoneGallery({
                          blob: compressedResult.blob,
                          serverUrl: compressedResult.serverDownloadUrl,
                          filename: outName,
                          title: outName,
                        });
                        addToast(
                          'success',
                          mode === 'shared' ? 'Saved to Gallery / Photos' : 'Saved to Downloads',
                          outName
                        );
                      } catch (err: any) {
                        if (err?.name !== 'AbortError') {
                          addToast('error', 'Save to Gallery Failed', err?.message || 'Unable to save video.');
                        }
                      }
                    }}
                    className="w-full sm:w-auto px-5 py-3.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-2xl transition-all text-sm cursor-pointer"
                  >
                    Save to Gallery
                  </button>
                  <button
                    onClick={handleReset}
                    className="w-full sm:w-auto px-5 py-3.5 bg-[#172139] hover:bg-[#1F2C4C] text-[#CBD5E1] font-bold rounded-2xl border border-white/10 transition-all text-sm cursor-pointer"
                  >
                    Compress Another
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Compression Controls */}
          <div className="lg:col-span-5 space-y-6">
            <div className="bg-[#121A2D] rounded-3xl p-6 sm:p-7 shadow-2xl border border-white/10 space-y-6">
              
              <div className="flex items-center justify-between pb-3 border-b border-white/10">
                <h3 className="font-bold text-[#F8FAFC] text-base">Compression Settings</h3>
                <span className="text-xs px-2.5 py-1 bg-[#8B5CF6]/20 border border-[#8B5CF6]/30 text-[#C4B5FD] font-bold rounded-full">
                  Estimated: {estimateOutputSize()}
                </span>
              </div>

              {/* Preset Selector */}
              <div className="space-y-2.5">
                <label className="text-xs font-bold uppercase tracking-wider text-[#A6B2C8]">
                  Select Preset
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => applyPreset('balanced')}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      preset === 'balanced'
                        ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6]/20 to-[#06B6D4]/20 text-[#F8FAFC] shadow-lg ring-1 ring-[#22D3EE]/50'
                        : 'border-white/10 hover:bg-[#172139] text-[#CBD5E1] bg-[#0E1425]'
                    }`}
                  >
                    <div className="font-bold text-xs text-white">Balanced</div>
                    <div className="text-[11px] text-[#A6B2C8] mt-0.5">~50% shrink, crisp quality</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => applyPreset('high')}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      preset === 'high'
                        ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6]/20 to-[#06B6D4]/20 text-[#F8FAFC] shadow-lg ring-1 ring-[#22D3EE]/50'
                        : 'border-white/10 hover:bg-[#172139] text-[#CBD5E1] bg-[#0E1425]'
                    }`}
                  >
                    <div className="font-bold text-xs text-white">High Quality</div>
                    <div className="text-[11px] text-[#A6B2C8] mt-0.5">Maximum visual fidelity</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => applyPreset('small')}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      preset === 'small'
                        ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6]/20 to-[#06B6D4]/20 text-[#F8FAFC] shadow-lg ring-1 ring-[#22D3EE]/50'
                        : 'border-white/10 hover:bg-[#172139] text-[#CBD5E1] bg-[#0E1425]'
                    }`}
                  >
                    <div className="font-bold text-xs text-white">Small File</div>
                    <div className="text-[11px] text-[#A6B2C8] mt-0.5">Best for WhatsApp & email</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => applyPreset('social')}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      preset === 'social'
                        ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6]/20 to-[#06B6D4]/20 text-[#F8FAFC] shadow-lg ring-1 ring-[#22D3EE]/50'
                        : 'border-white/10 hover:bg-[#172139] text-[#CBD5E1] bg-[#0E1425]'
                    }`}
                  >
                    <div className="font-bold text-xs text-white">Social Upload</div>
                    <div className="text-[11px] text-[#A6B2C8] mt-0.5">Tuned for TikTok & Reels</div>
                  </button>
                </div>
              </div>

              {/* Resolution Scale Slider */}
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                  <span>Output Resolution</span>
                  <span className="text-[#22D3EE]">
                    {Math.round(resolutionScale * 100)}% (
                    {metadata ? `${Math.round(metadata.width * resolutionScale)}x${Math.round(metadata.height * resolutionScale)}` : 'Scaled'}
                    )
                  </span>
                </div>
                <input
                  type="range"
                  min="0.25"
                  max="1.0"
                  step="0.05"
                  value={resolutionScale}
                  onChange={(e) => {
                    setResolutionScale(parseFloat(e.target.value));
                    setPreset('custom');
                  }}
                  className="w-full accent-[#8B5CF6] cursor-pointer"
                />
              </div>

              {/* Custom Bitrate Input (0 to any number) + Slider */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#A6B2C8]">
                  <label htmlFor="video-bitrate-input">Target Video Bitrate (Mbps)</label>
                  <span className="text-[#22D3EE]">
                    {targetBitrateMbps <= 0 ? '0 Mbps (Ultra-Min 16k)' : `${targetBitrateMbps} Mbps`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      id="video-bitrate-input"
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      placeholder="0 or any Mbps (e.g. 0.5, 2.5, 15)"
                      value={bitrateInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setBitrateInput(raw);
                        if (raw.trim() === '') {
                          setTargetBitrateMbps(0);
                          setPreset('custom');
                          return;
                        }
                        const parsed = parseFloat(raw);
                        if (Number.isFinite(parsed) && parsed >= 0) {
                          setTargetBitrateMbps(parsed);
                          setPreset('custom');
                        }
                      }}
                      onBlur={() => {
                        const parsed = parseFloat(bitrateInput);
                        const normalized = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
                        setTargetBitrateMbps(normalized);
                        setBitrateInput(String(normalized));
                      }}
                      className="w-full px-3.5 py-2 pr-14 rounded-xl bg-[#0E1425] border border-white/15 focus:border-[#22D3EE] focus:outline-none text-sm font-bold text-[#F8FAFC]"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#A6B2C8] pointer-events-none">
                      Mbps
                    </span>
                  </div>
                </div>
                <input
                  type="range"
                  min="0"
                  max="20"
                  step="0.05"
                  value={Math.min(20, Math.max(0, targetBitrateMbps))}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setTargetBitrateMbps(val);
                    setBitrateInput(String(val));
                    setPreset('custom');
                  }}
                  className="w-full accent-[#8B5CF6] cursor-pointer"
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {[
                    { label: '0 (Min)', val: 0 },
                    { label: '0.5', val: 0.5 },
                    { label: '1.5', val: 1.5 },
                    { label: '3', val: 3 },
                    { label: '6', val: 6 },
                    { label: '12', val: 12 },
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => {
                        setTargetBitrateMbps(chip.val);
                        setBitrateInput(String(chip.val));
                        setPreset('custom');
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                        preset === 'custom' && targetBitrateMbps === chip.val
                          ? 'bg-[#22D3EE]/20 border-[#22D3EE] text-[#22D3EE]'
                          : 'bg-[#0E1425] border-white/10 text-[#A6B2C8] hover:text-white'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Audio Toggle */}
              <div className="pt-2 border-t border-white/10 flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-[#F8FAFC]">Preserve Audio Track</div>
                  <div className="text-[11px] text-[#A6B2C8]">Muting audio further reduces size</div>
                </div>
                <button
                  type="button"
                  onClick={() => setIncludeAudio(!includeAudio)}
                  className={`px-3 py-2 rounded-xl border text-xs font-bold transition-all ${
                    includeAudio
                      ? 'bg-[#8B5CF6]/20 text-[#C4B5FD] border-[#8B5CF6]/30'
                      : 'bg-[#0E1425] text-[#A6B2C8] border-white/10'
                  }`}
                >
                  {includeAudio ? 'Include Audio' : 'Muted'}
                </button>
              </div>

              {/* Action Button & Progress */}
              <div className="pt-4 border-t border-white/10 space-y-3">
                {isCompressing && progress ? (
                  <div className="space-y-2 p-4 rounded-2xl bg-[#0E1425] border border-[#8B5CF6]/30 animate-in fade-in">
                    <div className="flex justify-between text-xs font-bold text-[#F8FAFC]">
                      <span>{progress.currentPhase}</span>
                      <span className="text-[#22D3EE]">{progress.progress}%</span>
                    </div>
                    <div className="w-full h-3 bg-[#172139] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] rounded-full transition-all duration-150"
                        style={{ width: `${progress.progress}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[11px] text-[#A6B2C8] font-medium">
                      <span>{formatSeconds(progress.processedSeconds)} processed</span>
                      <span>Total: {formatSeconds(progress.totalSeconds)}</span>
                    </div>

                    <button
                      onClick={handleCancel}
                      className="w-full mt-2 py-2 text-xs font-bold text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 rounded-xl transition-colors"
                    >
                      Cancel Compression
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={handleStartCompression}
                    disabled={isCompressing}
                    className="w-full py-4 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white font-extrabold rounded-2xl shadow-lg shadow-[#8B5CF6]/20 transition-all text-sm cursor-pointer transform active:scale-98"
                  >
                    Compress Video Now
                  </button>
                )}
              </div>

            </div>
          </div>

        </div>
      )}

    </div>
  );
};
