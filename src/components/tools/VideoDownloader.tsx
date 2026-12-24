import React, { useState, useRef, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { Platform, VideoAnalysisResult, VideoStreamOption } from '../../types/media';
import { apiFetch } from '../../config/api';
import { formatBytes } from '../../services/videoProcessor';
import {
  saveMediaBlob,
  getMediaBlob,
  saveBlobToPhoneGallery,
  triggerBlobDownload,
} from '../../services/mediaStorage';

interface ActiveDownloadState {
  streamKey: string;
  status: 'preparing' | 'downloading' | 'saving' | 'completed' | 'error';
  percent: number;
  receivedBytes: number;
  totalBytes: number;
  speedBps: number;
  filename: string;
  blobUrl?: string;
  blob?: Blob;
  mimeType?: string;
  errorMessage?: string;
}

function detectPlatformFromInput(raw: string): Platform | null {
  const lower = raw.toLowerCase();
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'youtube';
  if (lower.includes('tiktok.com')) return 'tiktok';
  if (lower.includes('instagram.com')) return 'instagram';
  if (lower.includes('facebook.com') || lower.includes('fb.watch') || lower.includes('fb.com')) return 'facebook';
  if (lower.includes('x.com') || lower.includes('twitter.com') || lower.includes('t.co/')) return 'twitter';
  if (/\.(mp4|webm|mov|m4a|mp3|ogg|wav)(\?|$)/i.test(lower)) return 'direct';
  if (/^https?:\/\//i.test(lower)) return 'direct';
  return null;
}

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

function buildSafeDownloadName(title: string, quality: string, ext: string): string {
  const base = `${title}_${quality}`
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 72);
  return `${base || 'vidoclip_video'}.${ext.replace(/^\./, '')}`;
}

function getStreamBadge(stream: VideoStreamOption): { label: string; isAudio: boolean; is4k: boolean } {
  const fmt = stream.format.toLowerCase();
  const q = stream.quality.toLowerCase();
  const isAudio =
    stream.extension === 'mp3' ||
    stream.extension === 'm4a' ||
    (!fmt.includes('video') && !fmt.includes('mp4') && fmt.includes('audio'));
  const is4k = q.includes('2160') || q.includes('4k');
  if (isAudio) {
    return { label: (stream.extension || 'AUD').toUpperCase(), isAudio: true, is4k: false };
  }
  if (is4k) return { label: '4K', isAudio: false, is4k: true };
  if (q.includes('1440')) return { label: '2K', isAudio: false, is4k: false };
  if (q.includes('1080')) return { label: 'FHD', isAudio: false, is4k: false };
  if (q.includes('720')) return { label: 'HD', isAudio: false, is4k: false };
  return { label: (stream.extension || 'MP4').toUpperCase(), isAudio: false, is4k: false };
}

export const VideoDownloader: React.FC = () => {
  const { addToast, addJob, jobs, removeJob, navigateTo, authToken, setAuthToken } = useApp();
  const [selectedPlatform, setSelectedPlatform] = useState<Platform>('youtube');
  const [urlInput, setUrlInput] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<VideoAnalysisResult | null>(null);
  const [downloads, setDownloads] = useState<Record<string, ActiveDownloadState>>({});
  const [savedMediaMap, setSavedMediaMap] = useState<Record<string, { url: string; blob: Blob; mimeType: string; filename: string }>>({});
  const abortControllersRef = useRef<Record<string, AbortController>>({});

  const downloadedJobs = jobs.filter(
    (j) => j.type === 'video_download' || j.type === 'video-download'
  );

  // Hydrate persisted blobs from IndexedDB so saved downloads stay playable & saveable across reloads
  useEffect(() => {
    let cancelled = false;
    const loadMissing = async () => {
      for (const job of downloadedJobs) {
        if (savedMediaMap[job.id]) continue;
        const record = await getMediaBlob(job.id);
        if (cancelled) return;
        if (record?.blob) {
          const url = URL.createObjectURL(record.blob);
          setSavedMediaMap((prev) => ({
            ...prev,
            [job.id]: {
              url,
              blob: record.blob,
              mimeType: record.mimeType || job.mimeType || 'video/mp4',
              filename: record.filename || job.name,
            },
          }));
        }
      }
    };
    void loadMissing();
    return () => {
      cancelled = true;
    };
  }, [downloadedJobs.length]);

  const platforms: { id: Platform; name: string; placeholder: string }[] = [
    { id: 'youtube', name: 'YouTube', placeholder: 'https://www.youtube.com/watch?v=..., /shorts/..., or /playlist?list=...' },
    { id: 'tiktok', name: 'TikTok', placeholder: 'https://www.tiktok.com/@user/video/...' },
    { id: 'instagram', name: 'Instagram', placeholder: 'https://www.instagram.com/reel/... or /p/...' },
    { id: 'facebook', name: 'Facebook', placeholder: 'https://www.facebook.com/watch/?v=...' },
    { id: 'twitter', name: 'X / Twitter', placeholder: 'https://x.com/user/status/...' },
    { id: 'direct', name: 'Any / Direct URL', placeholder: 'Paste any social video page or direct MP4/WebM link' },
  ];

  const handleUrlChange = (val: string) => {
    setUrlInput(val);
    const detected = detectPlatformFromInput(val);
    if (detected && detected !== selectedPlatform) {
      setSelectedPlatform(detected);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        handleUrlChange(text.trim());
        addToast('info', 'Pasted from clipboard');
      }
    } catch {
      addToast('warning', 'Clipboard permission', 'Please paste the URL directly into the text field.');
    }
  };

  const triggerDeviceSave = (blobUrl: string, filename: string) => {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleShareToGallery = async (dl: ActiveDownloadState) => {
    if (!dl.blob) return;
    try {
      const result = await saveBlobToPhoneGallery(dl.blob, dl.filename, analysisResult?.title || 'Saved Video');
      if (result === 'shared') {
        addToast('success', 'Ready for Phone Gallery', 'Tap "Save Video" in the share menu to add it to your Gallery.');
      } else {
        addToast('success', 'Saved to Downloads', 'Your file is saved in your Downloads folder and indexed by your Gallery.');
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError' && dl.blobUrl) {
        triggerDeviceSave(dl.blobUrl, dl.filename);
      }
    }
  };

  const handleSavedItemToGallery = async (jobId: string, fallbackName: string) => {
    const media = savedMediaMap[jobId];
    if (!media?.blob) {
      addToast('warning', 'File not cached locally', 'Please re-download from the link above to save again.');
      return;
    }
    try {
      const outcome = await saveBlobToPhoneGallery(media.blob, media.filename || fallbackName, fallbackName);
      addToast(
        'success',
        outcome === 'shared' ? 'Ready for Phone Gallery' : 'Saved to Device Downloads',
        outcome === 'shared'
          ? 'Tap "Save Video" in the share sheet to add to your Phone Gallery.'
          : `${media.filename || fallbackName} saved to your device Downloads folder.`
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        triggerBlobDownload(media.blob, media.filename || fallbackName);
      }
    }
  };

  const analyzeSpecificUrl = async (targetUrl: string) => {
    const clean = targetUrl.trim();
    if (!clean) {
      setAnalyzeError('Please paste a valid video URL first.');
      addToast('error', 'URL is required', 'Please paste a valid video URL first.');
      return;
    }

    Object.values(abortControllersRef.current).forEach((ctrl) => ctrl.abort());
    abortControllersRef.current = {};
    Object.values(downloads).forEach((d) => {
      if (d.blobUrl) URL.revokeObjectURL(d.blobUrl);
    });
    setDownloads({});

    setIsAnalyzing(true);
    setAnalyzeError(null);
    setAnalysisResult(null);

    try {
      const response = await apiFetch('/api/media/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          url: clean,
          platform: detectPlatformFromInput(clean) || selectedPlatform,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Failed to analyze media from this URL.');
      }

      setAnalysisResult(data);
      if (data.platform) {
        setSelectedPlatform(data.platform);
      }
      if (data.availableStreams && data.availableStreams.length > 0) {
        addToast('success', 'Media streams ready', `Found ${data.availableStreams.length} downloadable formats.`);
      } else if (data.platform === 'youtube') {
        addToast('info', 'YouTube video info loaded', 'Direct download is restricted for third-party YouTube videos. See official links below.');
      } else if (data.restrictionNotice) {
        addToast('warning', 'Stream restricted', 'See notice below for details.');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to retrieve video information.';
      setAnalyzeError(message);
      addToast('error', 'Analysis Error', message);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAnalyze = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    await analyzeSpecificUrl(urlInput);
  };

  const handleCancelDownload = (streamKey: string) => {
    const ctrl = abortControllersRef.current[streamKey];
    if (ctrl) {
      ctrl.abort();
      delete abortControllersRef.current[streamKey];
    }
    setDownloads((prev) => {
      const next = { ...prev };
      delete next[streamKey];
      return next;
    });
    addToast('info', 'Download canceled');
  };

  const handleDownload = async (stream: VideoStreamOption, idx: number) => {
    const streamKey = `${stream.quality}-${idx}`;
    const ext =
      stream.extension ||
      (stream.format.toLowerCase().includes('mp3') ? 'mp3' : stream.format.toLowerCase().includes('m4a') ? 'm4a' : 'mp4');
    const mimeType = stream.mimeType || (ext === 'mp3' ? 'audio/mpeg' : ext === 'm4a' ? 'audio/mp4' : 'video/mp4');
    const filename = buildSafeDownloadName(analysisResult?.title || 'vidoclip_video', stream.quality, ext);

    const existing = downloads[streamKey];
    if (existing?.status === 'completed' && existing.blobUrl) {
      triggerDeviceSave(existing.blobUrl, existing.filename);
      addToast('success', 'Saving to device', `Saved ${existing.filename} to your Downloads folder.`);
      return;
    }

    const controller = new AbortController();
    abortControllersRef.current[streamKey] = controller;

    setDownloads((prev) => ({
      ...prev,
      [streamKey]: {
        streamKey,
        status: 'preparing',
        percent: 0,
        receivedBytes: 0,
        totalBytes: stream.sizeBytes || 0,
        speedBps: 0,
        filename,
        mimeType,
      },
    }));

    try {
      const response = await apiFetch(stream.url, {
        method: 'GET',
        signal: controller.signal,
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });

      if (response.status === 401) {
        setAuthToken(null);
      }

      if (!response.ok) {
        let errText = `Download failed (HTTP ${response.status})`;
        try {
          const errJson = await response.json();
          if (errJson?.error) errText = errJson.error;
        } catch {
          // ignore
        }
        throw new Error(errText);
      }

      const contentLengthHeader =
        response.headers.get('content-length') || response.headers.get('x-estimated-content-length');
      const totalBytes = Number(contentLengthHeader) || stream.sizeBytes || 0;
      const contentType = response.headers.get('content-type') || mimeType;

      const disp = response.headers.get('content-disposition');
      let finalFilename = filename;
      if (disp) {
        const match = disp.match(/filename="?([^"]+)"?/i);
        if (match?.[1]) finalFilename = match[1];
      }

      if (!response.body) {
        const blob = await response.blob();
        const blobUrl = URL.createObjectURL(blob);
        triggerDeviceSave(blobUrl, finalFilename);
        const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        await saveMediaBlob(jobId, blob, {
          filename: finalFilename,
          mimeType: contentType,
          title: analysisResult?.title || finalFilename,
          thumbnail: analysisResult?.thumbnail,
        });
        setSavedMediaMap((prev) => ({
          ...prev,
          [jobId]: { url: blobUrl, blob, mimeType: contentType, filename: finalFilename },
        }));
        setDownloads((prev) => ({
          ...prev,
          [streamKey]: {
            streamKey,
            status: 'completed',
            percent: 100,
            receivedBytes: blob.size,
            totalBytes: blob.size,
            speedBps: 0,
            filename: finalFilename,
            blobUrl,
            blob,
            mimeType: contentType,
          },
        }));
        addJob({
          id: jobId,
          name: finalFilename,
          type: 'video_download',
          originalSize: blob.size,
          mimeType: contentType,
          downloadUrl: blobUrl,
          thumbnail: analysisResult?.thumbnail,
          status: 'completed',
        });
        addToast('success', 'Saved to Downloaded Section & Device!', `Saved ${finalFilename} (${formatBytes(blob.size)}) to your device & gallery.`);
        return;
      }

      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      let receivedBytes = 0;
      const startedAt = performance.now();
      let lastUiUpdate = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          receivedBytes += value.byteLength;

          const now = performance.now();
          if (now - lastUiUpdate > 100) {
            lastUiUpdate = now;
            const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
            const speedBps = receivedBytes / elapsedSec;
            const percent =
              totalBytes > 0
                ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100))
                : Math.min(95, Math.round(15 + Math.log10(1 + receivedBytes / 100000) * 35));

            setDownloads((prev) => ({
              ...prev,
              [streamKey]: {
                ...prev[streamKey],
                status: 'downloading',
                percent,
                receivedBytes,
                totalBytes,
                speedBps,
                filename: finalFilename,
              },
            }));
          }
        }
      }

      if (receivedBytes === 0) {
        throw new Error('The remote server returned an empty file. Please try another quality option.');
      }

      setDownloads((prev) => ({
        ...prev,
        [streamKey]: {
          ...prev[streamKey],
          status: 'saving',
          percent: 100,
          receivedBytes,
          totalBytes: receivedBytes,
        },
      }));

      const blob = new Blob(chunks, { type: contentType });
      const blobUrl = URL.createObjectURL(blob);

      // Persist in IndexedDB + trigger device download + register in Saved Gallery / My Projects
      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      await saveMediaBlob(jobId, blob, {
        filename: finalFilename,
        mimeType: contentType,
        title: analysisResult?.title || finalFilename,
        thumbnail: analysisResult?.thumbnail,
      });

      setSavedMediaMap((prev) => ({
        ...prev,
        [jobId]: { url: blobUrl, blob, mimeType: contentType, filename: finalFilename },
      }));

      // Same-origin blob download — stays inside the app & saves directly to Downloads / Phone Gallery
      triggerDeviceSave(blobUrl, finalFilename);

      setDownloads((prev) => ({
        ...prev,
        [streamKey]: {
          streamKey,
          status: 'completed',
          percent: 100,
          receivedBytes: blob.size,
          totalBytes: blob.size,
          speedBps: 0,
          filename: finalFilename,
          blobUrl,
          blob,
          mimeType: contentType,
        },
      }));

      addJob({
        id: jobId,
        name: finalFilename,
        type: 'video_download',
        originalSize: blob.size,
        mimeType: contentType,
        downloadUrl: blobUrl,
        thumbnail: analysisResult?.thumbnail,
        status: 'completed',
      });

      addToast(
        'success',
        'Saved to Downloaded Section & Gallery!',
        `${finalFilename} (${formatBytes(blob.size)}) is saved in Downloaded Videos, Gallery & Downloads.`
      );
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      const errMsg = err instanceof Error ? err.message : 'Download interrupted. Please try again.';
      setDownloads((prev) => ({
        ...prev,
        [streamKey]: {
          ...prev[streamKey],
          status: 'error',
          errorMessage: errMsg,
        },
      }));
      addToast('error', 'Download Failed', errMsg);
    } finally {
      delete abortControllersRef.current[streamKey];
    }
  };

  const canUseWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 sm:py-12 space-y-8 animate-in fade-in font-sans">
      {/* Page Title */}
      <div className="text-center space-y-3 max-w-3xl mx-auto">
        <div className="inline-block px-3 py-1 rounded-full bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#22D3EE] text-xs font-bold tracking-wide">
          Direct Device Media Downloader • Up to 4K Ultra HD
        </div>
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#F8FAFC] tracking-tight">
          Download Videos Directly to Your Device
        </h1>
        <p className="text-[#A6B2C8] text-base sm:text-lg leading-relaxed">
          Paste any public link from YouTube, TikTok, Instagram, Facebook, X/Twitter, or direct video URLs and save up to 4K MP4 or MP3 files straight into your Downloads folder and phone Gallery.
        </p>
      </div>

      {/* Main Downloader Workspace Card */}
      <div className="bg-[#121A2D] rounded-3xl p-6 sm:p-8 shadow-2xl border border-white/10 space-y-6">
        {/* Platform Selection Chips */}
        <div className="space-y-2">
          <label className="text-xs font-bold uppercase tracking-wider text-[#A6B2C8]">
            Select or Auto-Detect Source Platform
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
            {platforms.map((p) => {
              const isSelected = selectedPlatform === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedPlatform(p.id);
                    setAnalysisResult(null);
                  }}
                  className={`p-3 rounded-2xl border font-bold text-xs sm:text-sm transition-all ${
                    isSelected
                      ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-lg shadow-[#8B5CF6]/20'
                      : 'border-white/10 text-[#CBD5E1] bg-[#0E1425] hover:bg-[#172139]'
                  }`}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Input Bar */}
        <form onSubmit={handleAnalyze} className="space-y-3">
          <div className="flex flex-col sm:flex-row items-stretch gap-2.5">
            <div className="flex-1 flex items-center gap-1.5 rounded-2xl border border-white/10 bg-[#0E1425] focus-within:ring-2 focus-within:ring-[#8B5CF6]/40 focus-within:border-[#22D3EE] px-3 py-2 transition-all">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => handleUrlChange(e.target.value)}
                placeholder={platforms.find((p) => p.id === selectedPlatform)?.placeholder}
                className="flex-1 min-w-0 py-2 px-1 bg-transparent text-[#F8FAFC] placeholder-[#A6B2C8]/50 text-sm sm:text-base focus:outline-none"
              />
              {urlInput && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput('');
                    setAnalyzeError(null);
                    setAnalysisResult(null);
                  }}
                  className="px-2 py-1 text-[#A6B2C8] hover:text-white text-xs font-bold shrink-0 rounded-lg hover:bg-white/5 transition-colors"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={handlePaste}
                className="px-3 py-1.5 bg-[#172139] hover:bg-[#1F2C4C] text-[#CBD5E1] text-xs font-bold rounded-xl border border-white/10 transition-colors shrink-0"
              >
                Paste
              </button>
            </div>

            <button
              type="submit"
              disabled={isAnalyzing || !urlInput.trim()}
              className="px-8 py-4 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 disabled:opacity-50 text-white font-bold rounded-2xl shadow-lg shadow-[#8B5CF6]/20 transition-all text-sm sm:text-base shrink-0 cursor-pointer flex items-center justify-center"
            >
              <span>{isAnalyzing ? 'Fetching Video...' : 'Fetch Video'}</span>
            </button>
          </div>
        </form>

        {/* Clear URL / Validation Error Message */}
        {analyzeError && (
          <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-200 text-xs sm:text-sm flex items-start justify-between gap-3">
            <div>
              <span className="font-bold text-red-300 block">Unable to analyze URL</span>
              <span>{analyzeError}</span>
            </div>
            <button
              type="button"
              onClick={() => setAnalyzeError(null)}
              className="text-red-300 hover:text-white text-xs font-bold shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Legal & Anti-DRM Guidance Note */}
        <div className="p-4 rounded-2xl bg-[#0E1425] border border-white/10 text-xs text-[#A6B2C8] leading-relaxed">
          <strong className="text-[#F8FAFC]">Supported Public Media:</strong> Paste a direct MP4/WebM/MP3 link or supported public social link to download right away. For YouTube URLs, vidoclip retrieves public video, Shorts, and playlist metadata and provides official YouTube watch and creator links without bypassing YouTube technical controls.
        </div>

        {/* Results Area */}
        {analysisResult && (
          <div className="p-5 sm:p-6 rounded-2xl bg-[#0E1425] border border-[#8B5CF6]/30 space-y-6 animate-in fade-in duration-300">
            {/* Metadata Preview */}
            <div className="flex flex-col md:flex-row items-start gap-5">
              <div className="w-full md:w-56 h-36 rounded-2xl overflow-hidden bg-black relative shadow-md shrink-0 border border-white/10 flex items-center justify-center">
                {isSafeHttpUrl(analysisResult.thumbnail) ? (
                  <img
                    src={analysisResult.thumbnail}
                    alt={analysisResult.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-xs font-bold uppercase tracking-wider text-[#22D3EE]/70">
                    Media Preview
                  </span>
                )}
                {analysisResult.duration && analysisResult.duration !== '00:00' && (
                  <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/80 text-white text-[10px] font-bold font-mono">
                    {analysisResult.duration}
                  </div>
                )}
              </div>

              <div className="flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  {analysisResult.availableStreams.length > 0 ? (
                    <div className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold">
                      Download Ready
                    </div>
                  ) : (
                    <div className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-bold">
                      Direct Download Unavailable
                    </div>
                  )}
                  {analysisResult.isShort && (
                    <div className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] font-bold">
                      YouTube Shorts
                    </div>
                  )}
                  {analysisResult.isPlaylist && (
                    <div className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-[#22D3EE] text-[11px] font-bold">
                      Playlist {analysisResult.playlistCount ? `• ${analysisResult.playlistCount} videos` : ''}
                    </div>
                  )}
                </div>

                <h3 className="text-lg sm:text-xl font-bold text-[#F8FAFC] leading-snug">
                  {analysisResult.title}
                </h3>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#A6B2C8] font-medium">
                  <span>
                    Channel / Creator:{' '}
                    {isSafeHttpUrl(analysisResult.channelUrl) ? (
                      <a
                        href={analysisResult.channelUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#F8FAFC] hover:text-[#22D3EE] font-semibold underline-offset-2 hover:underline"
                      >
                        {analysisResult.author}
                      </a>
                    ) : (
                      <span className="text-[#F8FAFC] font-semibold">{analysisResult.author}</span>
                    )}
                  </span>
                  <span>
                    • Platform: <span className="uppercase text-[#22D3EE] font-bold">{analysisResult.platform}</span>
                  </span>
                  {analysisResult.duration && analysisResult.duration !== '00:00' && (
                    <span>
                      • Duration: <span className="text-[#F8FAFC] font-mono">{analysisResult.duration}</span>
                    </span>
                  )}
                </div>

                {/* Additional Available YouTube Metadata */}
                {analysisResult.metadata && (
                  <div className="flex flex-wrap gap-2 pt-1 text-[11px] text-[#CBD5E1]">
                    {analysisResult.metadata.views && (
                      <span className="px-2 py-0.5 rounded-lg bg-[#121A2D] border border-white/10">
                        Views: {analysisResult.metadata.views}
                      </span>
                    )}
                    {analysisResult.metadata.publishedAt && (
                      <span className="px-2 py-0.5 rounded-lg bg-[#121A2D] border border-white/10">
                        Published: {analysisResult.metadata.publishedAt}
                      </span>
                    )}
                    {analysisResult.metadata.license && (
                      <span className="px-2 py-0.5 rounded-lg bg-[#121A2D] border border-white/10">
                        {analysisResult.metadata.license}
                      </span>
                    )}
                    {analysisResult.metadata.category && (
                      <span className="px-2 py-0.5 rounded-lg bg-[#121A2D] border border-white/10">
                        {analysisResult.metadata.category}
                      </span>
                    )}
                  </div>
                )}

                <p className="text-xs text-[#A6B2C8] italic pt-1">{analysisResult.legalNotice}</p>
              </div>
            </div>

            {/* YouTube Playlist Items Preview */}
            {analysisResult.playlistItems && analysisResult.playlistItems.length > 0 && (
              <div className="space-y-3 pt-3 border-t border-white/10">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h4 className="text-xs sm:text-sm font-bold text-[#F8FAFC]">
                    Playlist Videos {analysisResult.playlistTitle ? `— ${analysisResult.playlistTitle}` : ''}
                  </h4>
                  <span className="text-[11px] text-[#A6B2C8]">Select any item to inspect its details</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-60 overflow-y-auto pr-1">
                  {analysisResult.playlistItems.map((item) => (
                    <button
                      key={item.videoId}
                      type="button"
                      onClick={() => {
                        setUrlInput(item.url);
                        void analyzeSpecificUrl(item.url);
                      }}
                      className="flex items-center gap-3 p-2.5 rounded-xl bg-[#121A2D] hover:bg-[#172139] border border-white/10 text-left transition cursor-pointer"
                    >
                      <img
                        src={item.thumbnail}
                        alt={item.title}
                        className="w-16 h-10 rounded-lg object-cover bg-black shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#F8FAFC] truncate">{item.title}</div>
                        {item.author && <div className="text-[11px] text-[#A6B2C8] truncate">{item.author}</div>}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Restriction Notice + Official YouTube Options */}
            {analysisResult.restrictionNotice && analysisResult.availableStreams.length === 0 && (
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs sm:text-sm space-y-3">
                <div className="font-bold text-amber-300">
                  Direct Download Restricted on YouTube
                </div>
                <p className="leading-relaxed text-amber-100/90">{analysisResult.restrictionNotice}</p>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {isSafeHttpUrl(analysisResult.officialWatchUrl) && (
                    <a
                      href={analysisResult.officialWatchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 rounded-xl bg-[#121A2D] hover:bg-[#172139] border border-white/15 text-[#F8FAFC] text-xs font-bold transition"
                    >
                      Watch on Official YouTube
                    </a>
                  )}
                  {isSafeHttpUrl(analysisResult.creatorStudioUrl) && (
                    <a
                      href={analysisResult.creatorStudioUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 rounded-xl bg-[#121A2D] hover:bg-[#172139] border border-[#22D3EE]/30 text-[#22D3EE] text-xs font-bold transition"
                    >
                      Open YouTube Studio (Creator Download)
                    </a>
                  )}
                </div>
              </div>
            )}

            {/* Available Streams & Formats with Live Progress */}
            {analysisResult.availableStreams.length > 0 && (
              <div className="space-y-3 pt-4 border-t border-white/10">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h4 className="text-sm font-bold text-[#F8FAFC]">Available Qualities & Formats</h4>
                  <span className="text-[11px] text-[#A6B2C8]">
                    Saves directly to Downloads / Phone Gallery
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  {analysisResult.availableStreams.map((stream, idx) => {
                    const streamKey = `${stream.quality}-${idx}`;
                    const dl = downloads[streamKey];
                    const badge = getStreamBadge(stream);
                    const isBusy =
                      dl && (dl.status === 'preparing' || dl.status === 'downloading' || dl.status === 'saving');

                    return (
                      <div
                        key={streamKey}
                        className="p-4 rounded-2xl bg-[#121A2D] border border-white/10 hover:border-[#8B5CF6]/50 shadow-sm space-y-3 transition-all"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div
                              className={`px-2.5 min-w-[46px] h-10 rounded-xl flex items-center justify-center shrink-0 text-[11px] font-black tracking-wide ${
                                badge.isAudio
                                  ? 'bg-violet-500/15 border border-violet-500/30 text-violet-300'
                                  : badge.is4k
                                  ? 'bg-gradient-to-br from-[#8B5CF6]/30 to-[#22D3EE]/30 border border-[#22D3EE]/50 text-[#22D3EE]'
                                  : 'bg-cyan-500/15 border border-cyan-500/30 text-[#22D3EE]'
                              }`}
                            >
                              {badge.label}
                            </div>
                            <div>
                              <div className="text-sm font-bold text-[#F8FAFC]">{stream.quality}</div>
                              <div className="text-xs text-[#A6B2C8]">
                                {stream.format} • {stream.size}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            {isBusy ? (
                              <button
                                type="button"
                                onClick={() => handleCancelDownload(streamKey)}
                                className="px-3.5 py-2 bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 rounded-xl text-xs font-bold transition"
                              >
                                Cancel
                              </button>
                            ) : dl?.status === 'completed' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => dl.blobUrl && triggerDeviceSave(dl.blobUrl, dl.filename)}
                                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-sm transition cursor-pointer"
                                >
                                  Save to Downloads
                                </button>
                                {canUseWebShare && (
                                  <button
                                    type="button"
                                    onClick={() => handleShareToGallery(dl)}
                                    className="px-4 py-2 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white rounded-xl text-xs font-bold shadow-sm transition cursor-pointer"
                                    title="Save directly to Phone Gallery / Photos"
                                  >
                                    Save to Phone Gallery
                                  </button>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleDownload(stream, idx)}
                                className="px-5 py-2.5 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white rounded-xl text-xs font-bold shadow-sm transition-all cursor-pointer"
                              >
                                Download
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Live Progress Bar & Telemetry */}
                        {dl && (
                          <div className="pt-2 border-t border-white/5 space-y-1.5">
                            {isBusy && (
                              <>
                                <div className="flex items-center justify-between text-[11px] font-medium">
                                  <span className="text-[#22D3EE]">
                                    {dl.status === 'preparing'
                                      ? 'Preparing & encoding media stream...'
                                      : dl.status === 'saving'
                                      ? 'Saving file to your device...'
                                      : `Downloading... ${dl.percent}%`}
                                  </span>
                                  <span className="text-[#A6B2C8] font-mono">
                                    {dl.status === 'preparing' ? (
                                      'Processing...'
                                    ) : (
                                      <>
                                        {formatBytes(dl.receivedBytes)}
                                        {dl.totalBytes > 0 ? ` / ${formatBytes(dl.totalBytes)}` : ''}
                                        {dl.speedBps > 0 ? ` • ${formatBytes(dl.speedBps)}/s` : ''}
                                      </>
                                    )}
                                  </span>
                                </div>
                                <div className="w-full h-2 rounded-full bg-[#080B16] overflow-hidden border border-white/5">
                                  <div
                                    className={`h-full bg-gradient-to-r from-[#8B5CF6] to-[#22D3EE] transition-all duration-150 ${
                                      dl.status === 'preparing' ? 'animate-pulse w-1/3' : ''
                                    }`}
                                    style={dl.status === 'preparing' ? undefined : { width: `${Math.max(5, dl.percent)}%` }}
                                  />
                                </div>
                              </>
                            )}

                            {dl.status === 'completed' && (
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-xs text-emerald-400">
                                  <span className="font-semibold truncate">Saved to Downloads: {dl.filename}</span>
                                  <span className="font-mono text-[11px] text-emerald-300/80 shrink-0 ml-2">
                                    {formatBytes(dl.receivedBytes)} • 100%
                                  </span>
                                </div>
                                <p className="text-[11px] text-[#A6B2C8]">
                                  Android phones automatically show saved MP4 videos in Gallery / Photos (Downloads album). On iPhone/iPad, tap "Save to Phone Gallery" and select "Save Video".
                                </p>
                              </div>
                            )}

                            {dl.status === 'error' && (
                              <div className="flex items-center justify-between text-xs text-red-400">
                                <span>{dl.errorMessage || 'Download failed'}</span>
                                <button
                                  type="button"
                                  onClick={() => handleDownload(stream, idx)}
                                  className="text-[#22D3EE] hover:underline font-bold ml-2 shrink-0"
                                >
                                  Retry
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Downloaded Videos & Saved Gallery Section */}
      <div className="bg-[#121A2D] rounded-3xl p-6 sm:p-8 shadow-2xl border border-white/10 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <h2 className="text-lg sm:text-xl font-black text-[#F8FAFC]">
              Downloaded Videos & Saved Library ({downloadedJobs.length})
            </h2>
            <p className="text-xs text-[#A6B2C8] mt-0.5">
              Completed downloads are stored here and in your Gallery (My Projects) for instant replay or saving to your device.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigateTo('projects')}
            className="px-4 py-2 rounded-xl bg-[#0E1425] hover:bg-[#172139] text-[#22D3EE] border border-[#22D3EE]/30 text-xs font-bold transition cursor-pointer shrink-0"
          >
            Open Full Gallery (My Projects)
          </button>
        </div>

        {downloadedJobs.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {downloadedJobs.map((job) => {
              const saved = savedMediaMap[job.id];
              const isAudio =
                job.name.toLowerCase().endsWith('.mp3') ||
                job.name.toLowerCase().endsWith('.m4a') ||
                job.mimeType?.startsWith('audio/');
              const playbackUrl = saved?.url || job.downloadUrl;

              return (
                <div
                  key={job.id}
                  className="p-4 rounded-2xl bg-[#0E1425] border border-white/10 space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="aspect-video rounded-xl overflow-hidden bg-black border border-white/10 flex items-center justify-center relative">
                      {playbackUrl && !isAudio ? (
                        <video
                          src={playbackUrl}
                          poster={job.thumbnail}
                          controls
                          playsInline
                          className="w-full h-full object-contain bg-black"
                        />
                      ) : playbackUrl && isAudio ? (
                        <div className="w-full h-full flex flex-col items-center justify-center p-4 gap-3 bg-gradient-to-br from-[#121A2D] to-[#080B16]">
                          {job.thumbnail && (
                            <img src={job.thumbnail} alt={job.name} className="w-20 h-14 object-cover rounded-lg opacity-85" />
                          )}
                          <audio src={playbackUrl} controls className="w-full max-w-xs" />
                        </div>
                      ) : job.thumbnail ? (
                        <img src={job.thumbnail} alt={job.name} className="w-full h-full object-cover opacity-80" />
                      ) : (
                        <span className="text-xs font-bold text-slate-500 uppercase">Saved Media</span>
                      )}
                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/80 text-[10px] font-mono text-emerald-300 border border-emerald-500/30">
                        {formatBytes(job.originalSize)}
                      </span>
                    </div>

                    <div>
                      <h3 className="text-sm font-bold text-[#F8FAFC] truncate" title={job.name}>
                        {job.name}
                      </h3>
                      <p className="text-[11px] text-[#A6B2C8] mt-0.5">
                        Saved {new Date(job.timestamp).toLocaleString()}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => {
                        if (saved?.blob) {
                          triggerBlobDownload(saved.blob, saved.filename || job.name);
                          addToast('success', 'Saved to Downloads', `${job.name} saved to your device.`);
                        } else if (playbackUrl) {
                          triggerDeviceSave(playbackUrl, job.name);
                        } else {
                          addToast('warning', 'Cached file expired', 'Please re-download from the link above.');
                        }
                      }}
                      className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
                    >
                      Save to Device
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSavedItemToGallery(job.id, job.name)}
                      className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white text-xs font-bold transition cursor-pointer"
                    >
                      Save to Gallery
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        removeJob(job.id);
                        setSavedMediaMap((prev) => {
                          const next = { ...prev };
                          if (next[job.id]?.url) URL.revokeObjectURL(next[job.id].url);
                          delete next[job.id];
                          return next;
                        });
                        addToast('info', 'Removed from downloaded videos');
                      }}
                      className="px-3 py-2 rounded-xl bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/50 text-xs font-bold transition cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-8 rounded-2xl bg-[#0E1425] border border-white/5 text-center space-y-1.5">
            <div className="text-sm font-bold text-[#F8FAFC]">No Downloaded Videos Yet</div>
            <p className="text-xs text-[#A6B2C8]">
              When you download a video above, it automatically appears right here and in My Projects / Gallery.
            </p>
          </div>
        )}
      </div>

      {/* Feature Explanations cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-6">
        <div className="p-6 rounded-3xl bg-[#121A2D] border border-white/10 shadow-sm space-y-2">
          <div className="w-8 h-8 rounded-xl bg-[#8B5CF6]/20 border border-[#8B5CF6]/30 text-[#C4B5FD] font-bold flex items-center justify-center text-xs">
            1
          </div>
          <h4 className="font-bold text-[#F8FAFC] text-base">Paste Any Social URL</h4>
          <p className="text-xs text-[#A6B2C8] leading-relaxed">
            Copy a public YouTube, TikTok, Instagram, Facebook, X/Twitter, or direct MP4 link and click Analyze Video.
          </p>
        </div>

        <div className="p-6 rounded-3xl bg-[#121A2D] border border-white/10 shadow-sm space-y-2">
          <div className="w-8 h-8 rounded-xl bg-[#22D3EE]/20 border border-[#22D3EE]/30 text-[#67E8F9] font-bold flex items-center justify-center text-xs">
            2
          </div>
          <h4 className="font-bold text-[#F8FAFC] text-base">Choose Quality up to 4K</h4>
          <p className="text-xs text-[#A6B2C8] leading-relaxed">
            Select 2160p 4K Ultra HD, 1080p Full HD, 720p HD, Fast Direct MP4, or MP3/M4A audio with live progress tracking.
          </p>
        </div>

        <div className="p-6 rounded-3xl bg-[#121A2D] border border-white/10 shadow-sm space-y-2">
          <div className="w-8 h-8 rounded-xl bg-violet-500/20 border border-violet-500/30 text-violet-300 font-bold flex items-center justify-center text-xs">
            3
          </div>
          <h4 className="font-bold text-[#F8FAFC] text-base">Save to Downloads & Gallery</h4>
          <p className="text-xs text-[#A6B2C8] leading-relaxed">
            Videos save directly into your phone Downloads folder and can be shared straight into your phone Gallery.
          </p>
        </div>
      </div>
    </div>
  );
};
