import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Clipboard,
  Download,
  ExternalLink,
  Film,
  Link2,
  Loader2,
  Music,
  Play,
  Share2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../config/api';
import { formatBytes } from '../../services/videoProcessor';
import {
  getMediaBlob,
  saveBlobToPhoneGallery,
  saveMediaBlob,
  triggerBlobDownload,
} from '../../services/mediaStorage';

interface YouTubeMetadata {
  videoId: string;
  canonicalUrl: string;
  title: string;
  channelName: string;
  channelUrl?: string;
  thumbnail: string;
  duration?: string;
  durationSeconds?: number;
  license?: string;
  dataSource: string;
}

interface YouTubeEligibility {
  directYouTubeStreamExtraction: boolean;
  requiresAuthorizedSource: boolean;
  headline: string;
  explanation: string;
  youtubeStudioUrl: string;
  officialWatchUrl: string;
  supportedMethods: string[];
}

interface ResolutionOption {
  label: string;
  height: number;
  estimatedBytes: number;
  isOriginal: boolean;
}

interface ProbedSource {
  sourceId: string;
  kind: 'video' | 'audio';
  origin: 'upload' | 'authorized-url';
  fileName: string;
  fileSizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  videoCodec: string | null;
  audioCodec: string | null;
  hasVideo: boolean;
  hasAudio: boolean;
  availableResolutions: ResolutionOption[];
}

interface BackendProcessJob {
  jobId: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progress: number;
  stage: string;
  format: 'mp4' | 'webm' | 'mp3';
  targetHeight: number;
  mergedAudio: boolean;
  outputFileName: string;
  outputMimeType: string;
  outputSizeBytes: number;
  durationSec: number;
  sourceTitle?: string;
  storageMode: 'temp-disk' | 'supabase-temp';
  expiresAt: number;
  error?: string;
}

interface DownloadProgressState {
  status: 'idle' | 'downloading' | 'completed' | 'error';
  percent: number;
  receivedBytes: number;
  totalBytes: number;
  speedBps: number;
  blob?: Blob;
  blobUrl?: string;
  filename?: string;
  mimeType?: string;
  error?: string;
}

type SourceTab = 'upload' | 'authorized-url';
type OutputFormat = 'mp4' | 'webm' | 'mp3';

const CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB chunks for Render reliability

function isValidYouTubeUrlClient(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[a-zA-Z0-9_-]{11}$/.test(id);
    }
    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com' ||
      host === 'www.youtube-nocookie.com'
    ) {
      const parts = parsed.pathname.split('/').filter(Boolean);
      const id =
        parts[0] === 'watch' || parsed.searchParams.has('v')
          ? parsed.searchParams.get('v') || ''
          : parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed' || parts[0] === 'v'
            ? parts[1] || ''
            : '';
      return /^[a-zA-Z0-9_-]{11}$/.test(id);
    }
    return false;
  } catch {
    return false;
  }
}

function isSafeExternalHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function formatDurationLabel(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

export const YouTubeDownloader: React.FC = () => {
  const { addToast, addJob, jobs, removeJob, freeMaxVideoUploadMB } = useApp();

  // YouTube URL Lookup State
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [urlValidationError, setUrlValidationError] = useState<string | null>(null);
  const [isAnalyzingUrl, setIsAnalyzingUrl] = useState(false);
  const [metadata, setMetadata] = useState<YouTubeMetadata | null>(null);
  const [eligibility, setEligibility] = useState<YouTubeEligibility | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);

  // Authorized Source State
  const [sourceTab, setSourceTab] = useState<SourceTab>('upload');
  const [isPreparingVideo, setIsPreparingVideo] = useState(false);
  const [videoUploadPercent, setVideoUploadPercent] = useState(0);
  const [isPreparingAudio, setIsPreparingAudio] = useState(false);
  const [audioUploadPercent, setAudioUploadPercent] = useState(0);
  const [primarySource, setPrimarySource] = useState<ProbedSource | null>(null);
  const [mergeAudioSource, setMergeAudioSource] = useState<ProbedSource | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);

  // Authorized Third-Party URL State
  const [thirdPartyUrl, setThirdPartyUrl] = useState('');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);

  // Processing & Format Selection State
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('mp4');
  const [selectedHeight, setSelectedHeight] = useState<number>(0);
  const [activeJob, setActiveJob] = useState<BackendProcessJob | null>(null);
  const [isStartingProcess, setIsStartingProcess] = useState(false);
  const [downloadState, setDownloadState] = useState<DownloadProgressState>({
    status: 'idle',
    percent: 0,
    receivedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
  });

  // Saved IndexedDB previews for Recent Downloads
  const [savedMediaMap, setSavedMediaMap] = useState<
    Record<string, { url: string; blob: Blob; mimeType: string; filename: string }>
  >({});

  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const pollTimerRef = useRef<number | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);

  const recentYouTubeJobs = useMemo(
    () => jobs.filter((j) => j.type === 'youtube_download'),
    [jobs]
  );

  useEffect(() => {
    let cancelled = false;
    const loadSaved = async () => {
      for (const job of recentYouTubeJobs) {
        if (savedMediaMap[job.id]) continue;
        const rec = await getMediaBlob(job.id);
        if (cancelled) return;
        if (rec?.blob) {
          const url = URL.createObjectURL(rec.blob);
          setSavedMediaMap((prev) => ({
            ...prev,
            [job.id]: {
              url,
              blob: rec.blob,
              mimeType: rec.mimeType || job.mimeType || 'video/mp4',
              filename: rec.filename || job.name,
            },
          }));
        }
      }
    };
    void loadSaved();
    return () => {
      cancelled = true;
    };
  }, [recentYouTubeJobs.length]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current);
      if (downloadAbortRef.current) downloadAbortRef.current.abort();
    };
  }, []);

  // Auto-select first available resolution when primarySource updates
  useEffect(() => {
    if (!primarySource) {
      setSelectedHeight(0);
      return;
    }
    if (primarySource.availableResolutions.length > 0) {
      setSelectedHeight(primarySource.availableResolutions[0].height);
    } else {
      setSelectedHeight(primarySource.height || 0);
    }
    if (!primarySource.hasAudio && !mergeAudioSource?.hasAudio && outputFormat === 'mp3') {
      setOutputFormat('mp4');
    }
  }, [primarySource, mergeAudioSource]);

  const handlePasteUrl = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        addToast('info', 'Clipboard is empty', 'Copy a YouTube video link first and tap Paste URL.');
        return;
      }
      setYoutubeUrl(clip.trim());
      setUrlValidationError(null);
      await processYouTubeUrl(clip.trim());
    } catch {
      addToast('info', 'Paste Manually', 'Tap the input box and paste your YouTube URL.');
    }
  };

  const processYouTubeUrl = async (overrideUrl?: string) => {
    const raw = (overrideUrl ?? youtubeUrl).trim();
    if (!raw) {
      setUrlValidationError('Please enter a YouTube video URL.');
      return;
    }
    if (!isValidYouTubeUrlClient(raw)) {
      setUrlValidationError(
        'Enter a valid YouTube link (youtube.com/watch?v=..., youtu.be/..., or youtube.com/shorts/...).'
      );
      return;
    }

    setUrlValidationError(null);
    setIsAnalyzingUrl(true);
    setThumbFailed(false);

    try {
      const res = await apiFetch('/api/youtube-module/analyze-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: raw }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || 'Could not validate this YouTube URL.');
      }

      setMetadata(data.metadata || null);
      setEligibility(data.eligibility || null);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to inspect YouTube link.';
      setUrlValidationError(message);
      addToast('error', 'URL Inspection Failed', message);
    } finally {
      setIsAnalyzingUrl(false);
    }
  };

  const uploadMediaInChunks = async (
    file: File,
    kind: 'video' | 'audio',
    onProgress: (pct: number) => void
  ): Promise<ProbedSource> => {
    const initRes = await apiFetch('/api/youtube-module/upload-init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind,
        fileName: file.name,
        fileSize: file.size,
      }),
    });
    const initData = await initRes.json().catch(() => null);
    if (!initRes.ok || !initData?.uploadId) {
      throw new Error(initData?.error || 'Failed to initialize secure media upload.');
    }

    const uploadId = initData.uploadId as string;
    let offset = 0;

    while (offset < file.size) {
      const slice = file.slice(offset, Math.min(offset + CHUNK_SIZE_BYTES, file.size));
      const buf = await slice.arrayBuffer();
      const chunkRes = await apiFetch(`/api/youtube-module/upload-chunk/${encodeURIComponent(uploadId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: buf,
        timeoutMs: 180_000,
      });
      const chunkData = await chunkRes.json().catch(() => null);
      if (!chunkRes.ok) {
        throw new Error(chunkData?.error || 'Upload interrupted while transferring file chunk.');
      }
      offset += slice.size;
      onProgress(Math.min(95, Math.round((offset / file.size) * 95)));
    }

    const completeRes = await apiFetch(
      `/api/youtube-module/upload-complete/${encodeURIComponent(uploadId)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
        timeoutMs: 60_000,
      }
    );
    const completeData = await completeRes.json().catch(() => null);
    if (!completeRes.ok || !completeData?.source) {
      throw new Error(completeData?.error || 'Media file verification failed.');
    }
    onProgress(100);
    return completeData.source as ProbedSource;
  };

  const handleVideoFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setSourceError(null);
    setIsPreparingVideo(true);
    setVideoUploadPercent(3);
    setActiveJob(null);
    setDownloadState({
      status: 'idle',
      percent: 0,
      receivedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
    });

    try {
      const probed = await uploadMediaInChunks(file, 'video', setVideoUploadPercent);
      setPrimarySource(probed);
      addToast('success', 'Source Video Ready', `${probed.width}x${probed.height} · ${formatBytes(probed.fileSizeBytes)}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to verify uploaded video file.';
      setSourceError(msg);
      addToast('error', 'Upload Failed', msg);
    } finally {
      setIsPreparingVideo(false);
    }
  };

  const handleAudioMergeFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setSourceError(null);
    setIsPreparingAudio(true);
    setAudioUploadPercent(3);

    try {
      const probed = await uploadMediaInChunks(file, 'audio', setAudioUploadPercent);
      setMergeAudioSource(probed);
      addToast('success', 'Audio Track Attached', `${file.name} will be merged with video.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to verify uploaded audio file.';
      setSourceError(msg);
      addToast('error', 'Audio Upload Failed', msg);
    } finally {
      setIsPreparingAudio(false);
    }
  };

  const handlePrepareAuthorizedUrl = async () => {
    const clean = thirdPartyUrl.trim();
    if (!clean) {
      setSourceError('Please paste a direct authorized MP4, WebM, MOV, or audio media URL.');
      return;
    }
    if (!rightsConfirmed) {
      setSourceError('Confirm that you own or hold permission to process this media URL.');
      return;
    }

    setSourceError(null);
    setIsPreparingVideo(true);
    setVideoUploadPercent(15);
    setActiveJob(null);
    setDownloadState({
      status: 'idle',
      percent: 0,
      receivedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
    });

    try {
      const res = await apiFetch('/api/youtube-module/prepare-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: clean,
          kind: 'video',
          rightsConfirmed: true,
        }),
        timeoutMs: 120_000,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.source) {
        throw new Error(data?.error || 'Could not verify or download the supplied media URL.');
      }
      setPrimarySource(data.source as ProbedSource);
      setVideoUploadPercent(100);
      addToast('success', 'Authorized Media Loaded', `${data.source.width}x${data.source.height} probed with FFmpeg.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load third-party media URL.';
      setSourceError(msg);
      addToast('error', 'URL Preparation Failed', msg);
    } finally {
      setIsPreparingVideo(false);
    }
  };

  const pollJobStatus = (jobId: string) => {
    const tick = async () => {
      try {
        const res = await apiFetch(`/api/youtube-module/jobs/${encodeURIComponent(jobId)}`);
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.job) {
          throw new Error(data?.error || 'Lost connection to processing job.');
        }
        const job = data.job as BackendProcessJob;
        setActiveJob(job);

        if (job.status === 'completed') {
          addToast(
            'success',
            'Processing Complete',
            `${job.outputFileName} (${formatBytes(job.outputSizeBytes)}) is ready to download.`
          );
          return;
        }
        if (job.status === 'failed') {
          addToast('error', 'Processing Failed', job.error || 'FFmpeg could not process this file.');
          return;
        }

        pollTimerRef.current = window.setTimeout(() => {
          void tick();
        }, 1200);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to fetch processing progress.';
        setActiveJob((prev) => (prev ? { ...prev, status: 'failed', error: msg } : null));
      }
    };

    pollTimerRef.current = window.setTimeout(() => {
      void tick();
    }, 900);
  };

  const handleStartProcessing = async () => {
    if (!primarySource) {
      setSourceError('Upload a creator media file or attach an authorized direct media URL first.');
      return;
    }

    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }

    setSourceError(null);
    setIsStartingProcess(true);
    setDownloadState({
      status: 'idle',
      percent: 0,
      receivedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
    });

    try {
      const res = await apiFetch('/api/youtube-module/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId: primarySource.sourceId,
          audioSourceId: mergeAudioSource?.sourceId || undefined,
          format: outputFormat,
          targetHeight: outputFormat === 'mp3' ? 0 : selectedHeight,
          title: metadata?.title || primarySource.fileName,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.job) {
        throw new Error(data?.error || 'Could not start FFmpeg processing.');
      }

      const startedJob = data.job as BackendProcessJob;
      setActiveJob(startedJob);
      pollJobStatus(startedJob.jobId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to start processing job.';
      setSourceError(msg);
      addToast('error', 'Processing Error', msg);
    } finally {
      setIsStartingProcess(false);
    }
  };

  const handleCancelJob = async () => {
    if (!activeJob) return;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    try {
      await apiFetch(`/api/youtube-module/jobs/${encodeURIComponent(activeJob.jobId)}`, {
        method: 'DELETE',
      });
    } catch {
      // Ignore cancel cleanup errors
    }
    setActiveJob(null);
  };

  const handleDownloadOutput = async () => {
    if (!activeJob || activeJob.status !== 'completed') return;

    if (downloadAbortRef.current) downloadAbortRef.current.abort();
    const ctrl = new AbortController();
    downloadAbortRef.current = ctrl;

    setDownloadState({
      status: 'downloading',
      percent: 0,
      receivedBytes: 0,
      totalBytes: activeJob.outputSizeBytes || 0,
      speedBps: 0,
      filename: activeJob.outputFileName,
      mimeType: activeJob.outputMimeType,
    });

    try {
      const res = await apiFetch(
        `/api/youtube-module/jobs/${encodeURIComponent(activeJob.jobId)}/download`,
        {
          method: 'GET',
          signal: ctrl.signal,
          timeoutMs: 0,
        }
      );

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || `Download failed (HTTP ${res.status}).`);
      }

      const totalHeader = Number(res.headers.get('content-length') || activeJob.outputSizeBytes || 0);
      if (!res.body) {
        const blob = await res.blob();
        await finalizeDownloadedBlob(blob, activeJob);
        return;
      }

      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      const startTime = performance.now();
      let lastUiUpdate = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          const now = performance.now();
          if (now - lastUiUpdate > 80) {
            lastUiUpdate = now;
            const elapsedSec = Math.max(0.05, (now - startTime) / 1000);
            const speedBps = received / elapsedSec;
            const percent =
              totalHeader > 0 ? Math.min(99, Math.round((received / totalHeader) * 100)) : 50;
            setDownloadState((prev) => ({
              ...prev,
              percent,
              receivedBytes: received,
              totalBytes: totalHeader || received,
              speedBps,
            }));
          }
        }
      }

      const blob = new Blob(chunks as BlobPart[], { type: activeJob.outputMimeType });
      await finalizeDownloadedBlob(blob, activeJob);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'Download interrupted.';
      setDownloadState((prev) => ({ ...prev, status: 'error', error: msg }));
      addToast('error', 'Download Failed', msg);
    }
  };

  const finalizeDownloadedBlob = async (blob: Blob, job: BackendProcessJob) => {
    const blobUrl = URL.createObjectURL(blob);
    setDownloadState({
      status: 'completed',
      percent: 100,
      receivedBytes: blob.size,
      totalBytes: blob.size,
      speedBps: 0,
      blob,
      blobUrl,
      filename: job.outputFileName,
      mimeType: job.outputMimeType,
    });

    const jobId = `yt-${Date.now()}`;
    await saveMediaBlob(jobId, blob, {
      filename: job.outputFileName,
      mimeType: job.outputMimeType,
      title: metadata?.title || job.outputFileName,
      thumbnail: metadata?.thumbnail,
    });
    addJob({
      id: jobId,
      name: job.outputFileName,
      type: 'youtube_download',
      originalSize: primarySource?.fileSizeBytes || blob.size,
      processedSize: blob.size,
      compressedSize: blob.size,
      status: 'completed',
      progress: 100,
      fileName: job.outputFileName,
      mimeType: job.outputMimeType,
      thumbnail: metadata?.thumbnail,
    });

    triggerBlobDownload(blob, job.outputFileName);
    addToast('success', 'Download Saved', `${job.outputFileName} saved to your device.`);
  };

  const selectedResolutionOption = useMemo(() => {
    if (!primarySource) return null;
    return (
      primarySource.availableResolutions.find((r) => r.height === selectedHeight) ||
      primarySource.availableResolutions[0] ||
      null
    );
  }, [primarySource, selectedHeight]);

  const estimatedAudioSizeBytes = useMemo(() => {
    if (!primarySource) return 0;
    const dur = Math.max(primarySource.durationSec, mergeAudioSource?.durationSec || 0, 1);
    return Math.round((192_000 * dur) / 8);
  }, [primarySource, mergeAudioSource]);

  const canExtractMp3 = Boolean(primarySource && (primarySource.hasAudio || mergeAudioSource?.hasAudio));

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6">
      {/* Header */}
      <div className="text-center space-y-2.5 max-w-2xl mx-auto">
        <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white text-balance">
          YouTube Video Downloader &amp; Studio Processor
        </h1>
        <p className="text-xs sm:text-sm text-[#A6B2C8] leading-relaxed">
          Inspect public YouTube video details and process creator uploads or rights-cleared media into MP4, WebM, or MP3 with FFmpeg.
        </p>
      </div>

      {/* Step 1: YouTube URL Input & Action Bar */}
      <section className="rounded-2xl bg-[#121A2D] border border-slate-800 p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1 flex items-center bg-[#080B16] border border-slate-700/80 focus-within:border-cyan-400 rounded-xl transition-colors">
            <input
              type="url"
              value={youtubeUrl}
              onChange={(e) => {
                setYoutubeUrl(e.target.value);
                if (urlValidationError) setUrlValidationError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void processYouTubeUrl();
                }
              }}
              placeholder="https://www.youtube.com/watch?v=..."
              aria-label="YouTube video URL"
              className="w-full bg-transparent px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none"
            />
            {youtubeUrl && (
              <button
                type="button"
                onClick={() => {
                  setYoutubeUrl('');
                  setMetadata(null);
                  setEligibility(null);
                  setUrlValidationError(null);
                }}
                aria-label="Clear URL"
                className="pr-3 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handlePasteUrl()}
              className="flex-1 sm:flex-none px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs sm:text-sm font-semibold text-slate-200 flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Clipboard className="w-4 h-4 text-cyan-400" />
              <span>Paste URL</span>
            </button>

            <button
              type="button"
              onClick={() => void processYouTubeUrl()}
              disabled={isAnalyzingUrl}
              className="flex-1 sm:flex-none px-5 py-3 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-95 disabled:opacity-60 text-xs sm:text-sm font-bold text-white flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-opacity"
            >
              {isAnalyzingUrl ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Inspecting</span>
                </>
              ) : (
                <span>Process Video</span>
              )}
            </button>
          </div>
        </div>

        {urlValidationError && (
          <div
            role="alert"
            className="rounded-xl bg-red-950/50 border border-red-800/70 px-4 py-3 text-xs sm:text-sm text-red-200"
          >
            {urlValidationError}
          </div>
        )}
      </section>

      {/* Authorized Metadata + Eligibility Guidance */}
      {metadata && (
        <section className="rounded-2xl bg-[#121A2D] border border-slate-800 overflow-hidden">
          <div className="grid grid-cols-1 md:grid-cols-12 items-stretch">
            <div className="md:col-span-5 bg-[#080B16] relative min-h-[190px] flex items-center justify-center border-b md:border-b-0 md:border-r border-slate-800">
              {!thumbFailed && metadata.thumbnail ? (
                <img
                  src={metadata.thumbnail}
                  alt={metadata.title}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 p-6 text-slate-500">
                  <Film className="w-8 h-8 text-slate-600" />
                  <span className="text-xs font-medium text-slate-400">Preview Unavailable</span>
                </div>
              )}
              {metadata.duration && (
                <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded bg-black/80 text-white text-xs font-mono tabular-nums">
                  {metadata.duration}
                </span>
              )}
            </div>

            <div className="md:col-span-7 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                  <span>{metadata.dataSource}</span>
                  <span aria-hidden="true">·</span>
                  <span>Channel: {metadata.channelName}</span>
                  {metadata.duration && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Duration {metadata.duration}</span>
                    </>
                  )}
                </div>

                <h2 className="text-base sm:text-lg font-bold text-white leading-snug">
                  {metadata.title}
                </h2>
              </div>

              {eligibility && (
                <div className="space-y-2.5 pt-3 border-t border-slate-800">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-white">{eligibility.headline}</div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {eligibility.explanation}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {isSafeExternalHttpUrl(eligibility.youtubeStudioUrl) && (
                      <a
                        href={eligibility.youtubeStudioUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <span>Open YouTube Studio</span>
                        <ExternalLink className="w-3.5 h-3.5 text-cyan-400" />
                      </a>
                    )}
                    {isSafeExternalHttpUrl(metadata.channelUrl) && (
                      <a
                        href={metadata.channelUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3.5 py-2 rounded-lg bg-[#080B16] hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-300 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <span>View Channel</span>
                        <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Step 2: Authorized Media Input & FFmpeg Workbench */}
      <section className="rounded-2xl bg-[#121A2D] border border-slate-800 p-4 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white">
              Authorized Media Processing (FFmpeg)
            </h2>
            <p className="text-xs text-[#A6B2C8] mt-0.5">
              Supply your YouTube Studio export, creator source file, or rights-cleared direct media link. Max {Math.min(freeMaxVideoUploadMB, 300)} MB.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#080B16] border border-slate-800 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => {
                setSourceTab('upload');
                setSourceError(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                sourceTab === 'upload'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Creator Media File
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceTab('authorized-url');
                setSourceError(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                sourceTab === 'authorized-url'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Authorized Direct URL
            </button>
          </div>
        </div>

        {/* Source Input Area */}
        {sourceTab === 'upload' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Primary Video File */}
            <div className="rounded-xl bg-[#080B16] border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">1. Video Source File</span>
                <span className="text-xs text-slate-400">MP4, WebM, MOV, MKV</span>
              </div>

              <input
                ref={videoInputRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleVideoFileSelected(file);
                }}
              />

              <button
                type="button"
                disabled={isPreparingVideo}
                onClick={() => videoInputRef.current?.click()}
                className="w-full py-3 px-4 rounded-xl border border-dashed border-slate-700 hover:border-cyan-400/70 bg-slate-900/60 hover:bg-slate-900 text-xs font-semibold text-slate-200 flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
              >
                {isPreparingVideo ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                    <span className="tabular-nums">Uploading &amp; probing {videoUploadPercent}%</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4 text-cyan-400" />
                    <span>{primarySource ? 'Replace Source Video' : 'Select Creator Video File'}</span>
                  </>
                )}
              </button>

              {isPreparingVideo && (
                <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] transition-all duration-150"
                    style={{ width: `${videoUploadPercent}%` }}
                  />
                </div>
              )}
            </div>

            {/* Optional Separate Audio Track for Merging */}
            <div className="rounded-xl bg-[#080B16] border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">
                  2. Separate Audio Track (Optional Merge)
                </span>
                {mergeAudioSource && (
                  <button
                    type="button"
                    onClick={() => setMergeAudioSource(null)}
                    className="text-xs font-medium text-red-400 hover:text-red-300 cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>

              <input
                ref={audioInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleAudioMergeFileSelected(file);
                }}
              />

              <button
                type="button"
                disabled={isPreparingAudio}
                onClick={() => audioInputRef.current?.click()}
                className="w-full py-3 px-4 rounded-xl border border-dashed border-slate-700 hover:border-violet-400/70 bg-slate-900/60 hover:bg-slate-900 text-xs font-semibold text-slate-200 flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
              >
                {isPreparingAudio ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
                    <span className="tabular-nums">Uploading audio {audioUploadPercent}%</span>
                  </>
                ) : (
                  <>
                    <Music className="w-4 h-4 text-violet-400" />
                    <span>
                      {mergeAudioSource
                        ? `${mergeAudioSource.fileName} (${formatBytes(mergeAudioSource.fileSizeBytes)})`
                        : 'Attach Audio Track for A/V Merge'}
                    </span>
                  </>
                )}
              </button>

              {isPreparingAudio && (
                <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-violet-500 transition-all duration-150"
                    style={{ width: `${audioUploadPercent}%` }}
                  />
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-xl bg-[#080B16] border border-slate-800 p-4 space-y-3.5">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="flex-1 flex items-center bg-[#121A2D] border border-slate-700/80 focus-within:border-cyan-400 rounded-xl px-3">
                <Link2 className="w-4 h-4 text-slate-400 shrink-0 mr-2" />
                <input
                  type="url"
                  value={thirdPartyUrl}
                  onChange={(e) => setThirdPartyUrl(e.target.value)}
                  placeholder="https://example.com/licensed-video.mp4"
                  className="w-full bg-transparent py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none"
                />
              </div>

              <button
                type="button"
                disabled={isPreparingVideo}
                onClick={() => void handlePrepareAuthorizedUrl()}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {isPreparingVideo ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                    <span>Fetching &amp; Probing</span>
                  </>
                ) : (
                  <span>Load Authorized Media</span>
                )}
              </button>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(e) => setRightsConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
              />
              <span>
                I confirm I own this file or hold written license/rights to download and process it. Direct YouTube scraping links are rejected.
              </span>
            </label>
          </div>
        )}

        {sourceError && (
          <div
            role="alert"
            className="rounded-xl bg-red-950/50 border border-red-800/70 px-4 py-3 text-xs sm:text-sm text-red-200"
          >
            {sourceError}
          </div>
        )}

        {/* Probed Source Info & FFmpeg Export Options */}
        {primarySource && (
          <div className="pt-4 border-t border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
              <div className="font-semibold text-white">
                Source Ready: {primarySource.fileName}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-slate-400 tabular-nums">
                <span>
                  {primarySource.width}x{primarySource.height}
                </span>
                <span aria-hidden="true">·</span>
                <span>{formatDurationLabel(primarySource.durationSec)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(primarySource.fileSizeBytes)}</span>
                {primarySource.videoCodec && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{primarySource.videoCodec.toUpperCase()}</span>
                  </>
                )}
                {mergeAudioSource && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-violet-300">A/V Merge Active</span>
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              {/* Output Format */}
              <div className="md:col-span-4 space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Output Format
                </label>
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#080B16] border border-slate-800">
                  {(['mp4', 'webm', 'mp3'] as OutputFormat[]).map((fmt) => {
                    const disabled = fmt === 'mp3' && !canExtractMp3;
                    return (
                      <button
                        key={fmt}
                        type="button"
                        disabled={disabled}
                        onClick={() => setOutputFormat(fmt)}
                        className={`py-2 px-2 rounded-lg text-xs font-bold uppercase whitespace-nowrap cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                          outputFormat === fmt
                            ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dynamic Resolution Selection */}
              <div className="md:col-span-5 space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  {outputFormat === 'mp3' ? 'Audio Bitrate' : 'Target Resolution'}
                </label>
                {outputFormat === 'mp3' ? (
                  <div className="px-3.5 py-2.5 rounded-xl bg-[#080B16] border border-slate-800 text-xs text-slate-200 tabular-nums flex items-center justify-between">
                    <span>MP3 Stereo · 192 kbps</span>
                    <span className="text-slate-400">~{formatBytes(estimatedAudioSizeBytes)}</span>
                  </div>
                ) : (
                  <select
                    value={selectedHeight}
                    onChange={(e) => setSelectedHeight(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#080B16] border border-slate-800 focus:border-cyan-400 text-xs sm:text-sm text-white focus:outline-none tabular-nums"
                  >
                    {primarySource.availableResolutions.map((opt) => (
                      <option key={opt.height} value={opt.height}>
                        {opt.label} (~{formatBytes(opt.estimatedBytes)})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Start Processing CTA */}
              <div className="md:col-span-3">
                <button
                  type="button"
                  disabled={
                    isStartingProcess ||
                    activeJob?.status === 'queued' ||
                    activeJob?.status === 'processing'
                  }
                  onClick={() => void handleStartProcessing()}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-95 disabled:opacity-60 text-xs sm:text-sm font-bold text-white whitespace-nowrap cursor-pointer flex items-center justify-center gap-2 transition-opacity"
                >
                  {isStartingProcess ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Starting</span>
                    </>
                  ) : (
                    <span>
                      Convert {outputFormat.toUpperCase()}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {outputFormat !== 'mp3' && selectedResolutionOption && (
              <div className="text-xs text-slate-400 tabular-nums">
                Estimated output size: ~{formatBytes(selectedResolutionOption.estimatedBytes)}
                {mergeAudioSource ? ' · Merging uploaded audio track cleanly' : ''}
              </div>
            )}
          </div>
        )}

        {/* Background Processing Progress */}
        {activeJob && (
          <div className="pt-4 border-t border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs sm:text-sm font-bold text-white">
                  {activeJob.outputFileName}
                </div>
                <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2 tabular-nums">
                  <span>{activeJob.stage}</span>
                  {activeJob.outputSizeBytes > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Exact size: {formatBytes(activeJob.outputSizeBytes)}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {(activeJob.status === 'queued' || activeJob.status === 'processing') && (
                  <button
                    type="button"
                    onClick={() => void handleCancelJob()}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 whitespace-nowrap cursor-pointer"
                  >
                    Cancel
                  </button>
                )}

                {activeJob.status === 'completed' && (
                  <button
                    type="button"
                    disabled={downloadState.status === 'downloading'}
                    onClick={() => void handleDownloadOutput()}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs sm:text-sm font-bold text-white inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
                  >
                    {downloadState.status === 'downloading' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span className="tabular-nums">Downloading {downloadState.percent}%</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        <span>Download {activeJob.format.toUpperCase()}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* FFmpeg Processing Progress Bar */}
            {(activeJob.status === 'queued' || activeJob.status === 'processing') && (
              <div className="space-y-1.5">
                <div className="w-full h-2 rounded-full bg-[#080B16] overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] transition-all duration-300"
                    style={{ width: `${activeJob.progress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
                  <span>FFmpeg processing</span>
                  <span>{activeJob.progress}%</span>
                </div>
              </div>
            )}

            {activeJob.status === 'failed' && activeJob.error && (
              <div className="rounded-xl bg-red-950/50 border border-red-800/70 px-4 py-3 text-xs text-red-200">
                {activeJob.error}
              </div>
            )}

            {/* Download Progress & Mobile Gallery Action */}
            {downloadState.status === 'downloading' && (
              <div className="space-y-1.5">
                <div className="w-full h-2 rounded-full bg-[#080B16] overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-150"
                    style={{ width: `${downloadState.percent}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
                  <span>
                    {formatBytes(downloadState.receivedBytes)} /{' '}
                    {formatBytes(downloadState.totalBytes)}
                  </span>
                  <span>
                    {downloadState.speedBps > 0
                      ? `${formatBytes(downloadState.speedBps)}/s`
                      : 'Starting...'}
                  </span>
                </div>
              </div>
            )}

            {downloadState.status === 'completed' && downloadState.blob && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-emerald-300">
                <span className="tabular-nums">
                  Downloaded cleanly ({formatBytes(downloadState.blob.size)})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadState.blob &&
                      triggerBlobDownload(
                        downloadState.blob,
                        downloadState.filename || activeJob.outputFileName
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Save Again
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadState.blob &&
                      void saveBlobToPhoneGallery(
                        downloadState.blob,
                        downloadState.filename || activeJob.outputFileName
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Save to Gallery</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Saved Outputs on This Device */}
      {recentYouTubeJobs.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-bold text-white">
            Saved YouTube Studio Outputs ({recentYouTubeJobs.length})
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {recentYouTubeJobs.map((job) => {
              const media = savedMediaMap[job.id];
              const isAudio = (media?.mimeType || job.mimeType || '').startsWith('audio/');
              return (
                <div
                  key={job.id}
                  className="rounded-2xl bg-[#121A2D] border border-slate-800 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate" title={job.name}>
                        {job.name}
                      </div>
                      <div className="text-xs text-slate-400 tabular-nums mt-0.5">
                        {formatBytes(job.processedSize || job.originalSize)} ·{' '}
                        {new Date(job.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeJob(job.id)}
                      aria-label={`Remove ${job.name}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {media?.url ? (
                    isAudio ? (
                      <audio controls src={media.url} className="w-full h-10" />
                    ) : (
                      <video
                        controls
                        playsInline
                        preload="metadata"
                        src={media.url}
                        className="w-full max-h-48 rounded-xl bg-black"
                      />
                    )
                  ) : (
                    <div className="py-4 rounded-xl bg-[#080B16] border border-slate-800 flex items-center justify-center gap-2 text-xs text-slate-500">
                      <Play className="w-4 h-4" />
                      <span>Output record stored locally</span>
                    </div>
                  )}

                  {media?.blob && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => triggerBlobDownload(media.blob, media.filename)}
                        className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Save to Device</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveBlobToPhoneGallery(media.blob, media.filename)}
                        className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-cyan-300 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>Gallery</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
