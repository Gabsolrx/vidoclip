import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  ArrowRight,
  Clipboard,
  Download,
  ExternalLink,
  Film,
  ListVideo,
  Loader2,
  Music,
  Play,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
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

type ResultTab = 'video' | 'audio' | 'playlist';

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

function isAudioStream(stream: VideoStreamOption): boolean {
  const fmt = stream.format.toLowerCase();
  const ext = (stream.extension || '').toLowerCase();
  return ext === 'mp3' || ext === 'm4a' || ext === 'ogg' || ext === 'wav' || (!fmt.includes('video') && !fmt.includes('mp4') && fmt.includes('audio'));
}

function formatCompactStreamTitle(stream: VideoStreamOption): { primary: string; secondary: string } {
  const ext = (stream.extension || (isAudioStream(stream) ? 'mp3' : 'mp4')).toLowerCase();
  const q = stream.quality.trim();
  const resMatch = q.match(/(2160|1440|1080|720|480|360|240|144)/);
  if (!isAudioStream(stream) && resMatch) {
    return {
      primary: `${resMatch[1]}.${ext}`,
      secondary: `${q} · ${stream.size}`,
    };
  }
  return {
    primary: `${q}.${ext}`,
    secondary: `${stream.format} · ${stream.size}`,
  };
}

export const VideoDownloader: React.FC = () => {
  const { addToast, addJob, jobs, removeJob, navigateTo, authToken, setAuthToken } = useApp();
  const [selectedPlatform, setSelectedPlatform] = useState<Platform>('youtube');
  const [urlInput, setUrlInput] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<VideoAnalysisResult | null>(null);
  const [activeTab, setActiveTab] = useState<ResultTab>('video');
  const [thumbFailed, setThumbFailed] = useState(false);
  const [downloads, setDownloads] = useState<Record<string, ActiveDownloadState>>({});
  const [savedMediaMap, setSavedMediaMap] = useState<
    Record<string, { url: string; blob: Blob; mimeType: string; filename: string }>
  >({});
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
    { id: 'youtube', name: 'YouTube', placeholder: 'Paste your video link here (youtube.com, youtu.be, /shorts)' },
    { id: 'tiktok', name: 'TikTok', placeholder: 'Paste TikTok link (tiktok.com/@user/video/...)' },
    { id: 'instagram', name: 'Instagram', placeholder: 'Paste Instagram Reel or Post link' },
    { id: 'facebook', name: 'Facebook', placeholder: 'Paste Facebook Watch or video link' },
    { id: 'twitter', name: 'X / Twitter', placeholder: 'Paste X / Twitter status video link' },
    { id: 'direct', name: 'Direct URL', placeholder: 'Paste any direct MP4, WebM, M4A, or MP3 link' },
  ];

  const { videoStreams, audioStreams } = useMemo(() => {
    const streams = analysisResult?.availableStreams || [];
    const video: { stream: VideoStreamOption; idx: number }[] = [];
    const audio: { stream: VideoStreamOption; idx: number }[] = [];
    streams.forEach((stream, idx) => {
      if (isAudioStream(stream)) {
        audio.push({ stream, idx });
      } else {
        video.push({ stream, idx });
      }
    });
    return { videoStreams: video, audioStreams: audio };
  }, [analysisResult]);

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
    setThumbFailed(false);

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

      const data: VideoAnalysisResult & { error?: string } = await response.json().catch(() => ({} as any));
      if (!response.ok) {
        throw new Error(data.error || 'Failed to analyze media from this URL.');
      }

      setAnalysisResult(data);
      if (data.platform) {
        setSelectedPlatform(data.platform as Platform);
      }

      const streams = data.availableStreams || [];
      const hasVideo = streams.some((s) => !isAudioStream(s));
      const hasAudio = streams.some((s) => isAudioStream(s));
      if (hasVideo) {
        setActiveTab('video');
      } else if (hasAudio) {
        setActiveTab('audio');
      } else if (data.playlistItems && data.playlistItems.length > 0) {
        setActiveTab('playlist');
      } else {
        setActiveTab('video');
      }

      if (streams.length > 0) {
        addToast('success', 'Formats ready', `Found ${streams.length} downloadable formats.`);
      } else if (data.platform === 'youtube') {
        addToast(
          'info',
          'YouTube info loaded',
          'Direct download is restricted for third-party YouTube videos. Official links are below.'
        );
      } else if (data.restrictionNotice) {
        addToast('warning', 'Stream restricted', 'See details below.');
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
        addToast(
          'success',
          'Saved to Downloaded Section & Device!',
          `Saved ${finalFilename} (${formatBytes(blob.size)}) to your device & gallery.`
        );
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

  const displayedStreams = activeTab === 'audio' ? audioStreams : videoStreams;
  const hasPlaylist = Boolean(analysisResult?.playlistItems && analysisResult.playlistItems.length > 0);
  const hasStreams = Boolean(analysisResult?.availableStreams && analysisResult.availableStreams.length > 0);

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 sm:py-14 space-y-10 font-sans">
      {/* Focused Hero Input Section */}
      <section className="space-y-6">
        <div className="text-center space-y-2.5 max-w-2xl mx-auto">
          <h1 className="text-3xl sm:text-4xl font-bold text-[#F8FAFC] tracking-tight">
            Online Video Downloader
          </h1>
          <p className="text-sm sm:text-base text-[#A6B2C8] leading-relaxed">
            Paste a public TikTok, Instagram, Facebook, X/Twitter, or direct media URL to save MP4 or MP3 straight to your device, or inspect public YouTube links.
          </p>
        </div>

        {/* Single High-Contrast Input Box + Attached Right Submit Button */}
        <form onSubmit={handleAnalyze} className="max-w-2xl mx-auto space-y-3">
          <div className="flex items-center gap-1.5 rounded-xl bg-white p-1.5 shadow-xl shadow-black/30 ring-1 ring-white/20 focus-within:ring-2 focus-within:ring-[#22D3EE] transition-shadow">
            <input
              type="url"
              value={urlInput}
              onChange={(e) => handleUrlChange(e.target.value)}
              placeholder={platforms.find((p) => p.id === selectedPlatform)?.placeholder}
              aria-label="Video URL"
              className="flex-1 min-w-0 bg-transparent px-3 py-2.5 text-sm sm:text-base text-slate-900 placeholder-slate-400 focus:outline-none"
            />
            {urlInput ? (
              <button
                type="button"
                onClick={() => {
                  setUrlInput('');
                  setAnalyzeError(null);
                  setAnalysisResult(null);
                }}
                title="Clear URL"
                className="p-2 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePaste}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Clipboard className="w-3.5 h-3.5" />
                <span>Paste</span>
              </button>
            )}
            <button
              type="submit"
              disabled={isAnalyzing || !urlInput.trim()}
              aria-label="Analyze video link"
              className="px-4 sm:px-5 py-2.5 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-95 disabled:opacity-45 text-white font-semibold rounded-lg transition-opacity shrink-0 cursor-pointer flex items-center justify-center"
            >
              {isAnalyzing ? <Loader2 className="w-5 h-5 animate-spin" /> : <ArrowRight className="w-5 h-5" />}
            </button>
          </div>

          {/* Quiet Inline Platform Switcher */}
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs">
            {platforms.map((p) => {
              const isSelected = selectedPlatform === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedPlatform(p.id);
                    setAnalysisResult(null);
                    setAnalyzeError(null);
                  }}
                  className={`pb-0.5 font-medium transition-colors whitespace-nowrap cursor-pointer border-b-2 ${
                    isSelected
                      ? 'text-[#22D3EE] border-[#22D3EE]'
                      : 'text-[#A6B2C8] border-transparent hover:text-[#F8FAFC]'
                  }`}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
        </form>

        {/* Inline Error Message */}
        {analyzeError && (
          <div className="max-w-2xl mx-auto p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-200 text-xs sm:text-sm flex items-start justify-between gap-3">
            <div>
              <span className="font-semibold text-red-300 block">Unable to analyze URL</span>
              <span>{analyzeError}</span>
            </div>
            <button
              type="button"
              onClick={() => setAnalyzeError(null)}
              className="text-red-300 hover:text-white text-xs font-semibold shrink-0 whitespace-nowrap cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}
      </section>

      {/* Streamlined Results Area */}
      {analysisResult && (
        <section className="max-w-2xl mx-auto bg-[#121A2D] rounded-2xl border border-white/10 p-5 sm:p-7 space-y-6">
          {/* Format Tabs & Clean Rows when Streams Exist */}
          {hasStreams && (
            <div className="space-y-4">
              <h2 className="text-center text-base sm:text-lg font-semibold text-[#F8FAFC]">
                Download video as:
              </h2>

              {/* Underline Tabs */}
              <div className="flex items-center justify-center gap-6 border-b border-white/10">
                {videoStreams.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('video')}
                    className={`inline-flex items-center gap-2 pb-2.5 px-2 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                      activeTab === 'video'
                        ? 'text-[#22D3EE] border-[#22D3EE]'
                        : 'text-[#A6B2C8] border-transparent hover:text-[#F8FAFC]'
                    }`}
                  >
                    <Film className="w-4 h-4" />
                    <span>Video</span>
                  </button>
                )}
                {audioStreams.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('audio')}
                    className={`inline-flex items-center gap-2 pb-2.5 px-2 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                      activeTab === 'audio'
                        ? 'text-[#22D3EE] border-[#22D3EE]'
                        : 'text-[#A6B2C8] border-transparent hover:text-[#F8FAFC]'
                    }`}
                  >
                    <Music className="w-4 h-4" />
                    <span>Audio</span>
                  </button>
                )}
                {hasPlaylist && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('playlist')}
                    className={`inline-flex items-center gap-2 pb-2.5 px-2 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                      activeTab === 'playlist'
                        ? 'text-[#22D3EE] border-[#22D3EE]'
                        : 'text-[#A6B2C8] border-transparent hover:text-[#F8FAFC]'
                    }`}
                  >
                    <ListVideo className="w-4 h-4" />
                    <span>Playlist</span>
                  </button>
                )}
              </div>

              {/* Tab Content: Clean Format Rows */}
              {activeTab !== 'playlist' && (
                <div className="divide-y divide-white/10">
                  {displayedStreams.map(({ stream, idx }) => {
                    const streamKey = `${stream.quality}-${idx}`;
                    const dl = downloads[streamKey];
                    const label = formatCompactStreamTitle(stream);
                    const isBusy =
                      dl && (dl.status === 'preparing' || dl.status === 'downloading' || dl.status === 'saving');

                    return (
                      <div key={streamKey} className="py-3.5 first:pt-1 last:pb-1 space-y-2.5">
                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-sm sm:text-base font-semibold text-[#F8FAFC] tabular-nums">
                              {label.primary}
                            </div>
                            <div className="text-xs text-[#A6B2C8] tabular-nums truncate">
                              {label.secondary}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {isBusy ? (
                              <button
                                type="button"
                                onClick={() => handleCancelDownload(streamKey)}
                                className="px-3.5 py-2 bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                              >
                                Cancel
                              </button>
                            ) : dl?.status === 'completed' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => dl.blobUrl && triggerDeviceSave(dl.blobUrl, dl.filename)}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Save</span>
                                </button>
                                {canUseWebShare && (
                                  <button
                                    type="button"
                                    onClick={() => handleShareToGallery(dl)}
                                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white rounded-lg text-xs font-semibold transition-opacity whitespace-nowrap cursor-pointer"
                                    title="Save directly to Phone Gallery"
                                  >
                                    <Share2 className="w-3.5 h-3.5" />
                                    <span>Gallery</span>
                                  </button>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleDownload(stream, idx)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-slate-100 text-slate-900 rounded-lg text-xs sm:text-sm font-semibold shadow-sm transition-colors whitespace-nowrap cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5 text-[#8B5CF6]" />
                                <span>Download</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Inline Slim Progress / Status */}
                        {dl && (
                          <div className="space-y-1.5">
                            {isBusy && (
                              <>
                                <div className="flex items-center justify-between text-[11px] font-medium tabular-nums">
                                  <span className="text-[#22D3EE]">
                                    {dl.status === 'preparing'
                                      ? 'Preparing stream...'
                                      : dl.status === 'saving'
                                      ? 'Saving to device...'
                                      : `Downloading ${dl.percent}%`}
                                  </span>
                                  <span className="text-[#A6B2C8]">
                                    {dl.status === 'preparing' ? (
                                      'Processing'
                                    ) : (
                                      <>
                                        {formatBytes(dl.receivedBytes)}
                                        {dl.totalBytes > 0 ? ` / ${formatBytes(dl.totalBytes)}` : ''}
                                        {dl.speedBps > 0 ? ` · ${formatBytes(dl.speedBps)}/s` : ''}
                                      </>
                                    )}
                                  </span>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-[#080B16] overflow-hidden">
                                  <div
                                    className="h-full bg-gradient-to-r from-[#8B5CF6] to-[#22D3EE] transition-all duration-150"
                                    style={{ width: `${dl.status === 'preparing' ? 28 : Math.max(5, dl.percent)}%` }}
                                  />
                                </div>
                              </>
                            )}

                            {dl.status === 'completed' && (
                              <div className="flex items-center justify-between text-xs text-emerald-400 tabular-nums">
                                <span className="truncate">Saved: {dl.filename}</span>
                                <span className="shrink-0 ml-2">{formatBytes(dl.receivedBytes)} · 100%</span>
                              </div>
                            )}

                            {dl.status === 'error' && (
                              <div className="flex items-center justify-between text-xs text-red-400">
                                <span>{dl.errorMessage || 'Download failed'}</span>
                                <button
                                  type="button"
                                  onClick={() => handleDownload(stream, idx)}
                                  className="text-[#22D3EE] hover:underline font-semibold ml-2 shrink-0 whitespace-nowrap cursor-pointer"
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
              )}
            </div>
          )}

          {/* Thumbnail & Clean Unboxed Metadata Summary */}
          <div className={`flex flex-col items-center text-center gap-4 ${hasStreams ? 'pt-5 border-t border-white/10' : ''}`}>
            <div className="w-full max-w-xs aspect-video rounded-xl overflow-hidden bg-[#080B16] border border-white/10 relative flex items-center justify-center">
              {isSafeHttpUrl(analysisResult.thumbnail) && !thumbFailed ? (
                <img
                  src={analysisResult.thumbnail}
                  alt={analysisResult.title}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="flex flex-col items-center gap-1.5 text-[#A6B2C8]">
                  <Play className="w-7 h-7 text-[#22D3EE]" />
                  <span className="text-xs font-medium">Media Preview</span>
                </div>
              )}
              {analysisResult.duration && analysisResult.duration !== '00:00' && (
                <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-white text-[11px] font-semibold tabular-nums">
                  {analysisResult.duration}
                </span>
              )}
            </div>

            <div className="space-y-1.5 max-w-lg">
              <h3 className="text-base sm:text-lg font-semibold text-[#F8FAFC] leading-snug">
                {analysisResult.title}
              </h3>

              <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[#A6B2C8] tabular-nums">
                {isSafeHttpUrl(analysisResult.channelUrl) ? (
                  <a
                    href={analysisResult.channelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#F8FAFC] hover:text-[#22D3EE] font-medium hover:underline"
                  >
                    {analysisResult.author || 'Creator'}
                  </a>
                ) : (
                  <span className="text-[#F8FAFC] font-medium">{analysisResult.author || 'Creator'}</span>
                )}
                <span>·</span>
                <span className="uppercase text-[#22D3EE] font-semibold">{analysisResult.platform}</span>
                {analysisResult.isShort && (
                  <>
                    <span>·</span>
                    <span>Shorts</span>
                  </>
                )}
                {analysisResult.isPlaylist && (
                  <>
                    <span>·</span>
                    <span>Playlist{analysisResult.playlistCount ? ` (${analysisResult.playlistCount})` : ''}</span>
                  </>
                )}
                {analysisResult.metadata?.views && (
                  <>
                    <span>·</span>
                    <span>{analysisResult.metadata.views} views</span>
                  </>
                )}
                {analysisResult.metadata?.publishedAt && (
                  <>
                    <span>·</span>
                    <span>{analysisResult.metadata.publishedAt}</span>
                  </>
                )}
                {analysisResult.metadata?.license && (
                  <>
                    <span>·</span>
                    <span>{analysisResult.metadata.license}</span>
                  </>
                )}
              </div>

              {analysisResult.legalNotice && (
                <p className="text-[11px] text-[#A6B2C8]/80 pt-1">{analysisResult.legalNotice}</p>
              )}
            </div>
          </div>

          {/* Restriction Notice + Official YouTube Options */}
          {analysisResult.restrictionNotice && !hasStreams && (
            <div className="pt-4 border-t border-white/10 space-y-3 text-center">
              <div className="text-xs sm:text-sm font-semibold text-amber-300">
                Direct Download Restricted on YouTube
              </div>
              <p className="text-xs text-[#A6B2C8] leading-relaxed max-w-lg mx-auto">
                {analysisResult.restrictionNotice}
              </p>

              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                {isSafeHttpUrl(analysisResult.officialWatchUrl) && (
                  <a
                    href={analysisResult.officialWatchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0E1425] hover:bg-[#172139] border border-white/15 text-[#F8FAFC] text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Watch on YouTube</span>
                  </a>
                )}
                {isSafeHttpUrl(analysisResult.creatorStudioUrl) && (
                  <a
                    href={analysisResult.creatorStudioUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0E1425] hover:bg-[#172139] border border-[#22D3EE]/35 text-[#22D3EE] text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>YouTube Studio (Creator)</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {/* YouTube Playlist Items */}
          {hasPlaylist && (activeTab === 'playlist' || !hasStreams) && (
            <div className="space-y-3 pt-4 border-t border-white/10">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs sm:text-sm font-semibold text-[#F8FAFC]">
                  Playlist Videos {analysisResult.playlistTitle ? `— ${analysisResult.playlistTitle}` : ''}
                </h4>
                <span className="text-[11px] text-[#A6B2C8] whitespace-nowrap">Tap to inspect</span>
              </div>
              <div className="divide-y divide-white/10 max-h-64 overflow-y-auto">
                {analysisResult.playlistItems!.map((item) => (
                  <button
                    key={item.videoId}
                    type="button"
                    onClick={() => {
                      setUrlInput(item.url);
                      void analyzeSpecificUrl(item.url);
                    }}
                    className="w-full flex items-center gap-3 py-2.5 hover:bg-white/[0.03] px-1 rounded-lg text-left transition-colors cursor-pointer"
                  >
                    <img
                      src={item.thumbnail}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="w-16 h-10 rounded-md object-cover bg-[#080B16] shrink-0"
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
        </section>
      )}

      {/* Downloaded Videos & Saved Library */}
      <section className="bg-[#121A2D] rounded-2xl p-5 sm:p-7 border border-white/10 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[#F8FAFC] tabular-nums">
              Downloaded Videos ({downloadedJobs.length})
            </h2>
            <p className="text-xs text-[#A6B2C8] mt-0.5">
              Completed files are cached locally for instant playback and saving to your device or Gallery.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigateTo('projects')}
            className="px-3.5 py-2 rounded-lg bg-[#0E1425] hover:bg-[#172139] text-[#22D3EE] border border-[#22D3EE]/30 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Open My Projects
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
                  className="p-4 rounded-xl bg-[#0E1425] border border-white/10 space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-2.5">
                    <div className="aspect-video rounded-lg overflow-hidden bg-black border border-white/10 flex items-center justify-center relative">
                      {playbackUrl && !isAudio ? (
                        <video
                          src={playbackUrl}
                          poster={job.thumbnail}
                          controls
                          playsInline
                          className="w-full h-full object-contain bg-black"
                        />
                      ) : playbackUrl && isAudio ? (
                        <div className="w-full h-full flex flex-col items-center justify-center p-4 gap-3 bg-[#080B16]">
                          {job.thumbnail && (
                            <img
                              src={job.thumbnail}
                              alt={job.name}
                              referrerPolicy="no-referrer"
                              className="w-20 h-14 object-cover rounded-md opacity-85"
                            />
                          )}
                          <audio src={playbackUrl} controls className="w-full max-w-xs" />
                        </div>
                      ) : job.thumbnail ? (
                        <img
                          src={job.thumbnail}
                          alt={job.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover opacity-80"
                        />
                      ) : (
                        <span className="text-xs font-medium text-slate-500">Saved Media</span>
                      )}
                    </div>

                    <div>
                      <h3 className="text-sm font-semibold text-[#F8FAFC] truncate" title={job.name}>
                        {job.name}
                      </h3>
                      <p className="text-[11px] text-[#A6B2C8] mt-0.5 tabular-nums">
                        {formatBytes(job.originalSize)} · Saved {new Date(job.timestamp).toLocaleString()}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-white/10">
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
                      className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Save to Device
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSavedItemToGallery(job.id, job.name)}
                      className="flex-1 py-2 px-3 rounded-lg bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white text-xs font-semibold transition-opacity whitespace-nowrap cursor-pointer"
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
                      aria-label="Delete saved video"
                      className="p-2 rounded-lg bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/50 transition-colors shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="py-6 text-center space-y-1">
            <div className="text-sm font-semibold text-[#F8FAFC]">No Downloaded Videos Yet</div>
            <p className="text-xs text-[#A6B2C8]">
              Downloads completed above appear here and in My Projects for offline replay.
            </p>
          </div>
        )}
      </section>

      {/* Supported Media & How It Works */}
      <section className="space-y-4 pt-2">
        <div className="text-center space-y-1">
          <h3 className="text-sm font-semibold text-[#F8FAFC]">How It Works</h3>
          <p className="text-xs text-[#A6B2C8]">
            Works on Android, iOS, Windows, and macOS browsers for public social links and direct media URLs.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-5 rounded-2xl bg-[#121A2D] border border-white/10 space-y-1.5">
            <div className="text-xs font-bold text-[#22D3EE] tabular-nums">01</div>
            <h4 className="font-semibold text-[#F8FAFC] text-sm">Paste a Public Link</h4>
            <p className="text-xs text-[#A6B2C8] leading-relaxed">
              Paste a TikTok, Instagram, Facebook, X/Twitter, direct MP4/MP3 link, or YouTube URL and submit.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-[#121A2D] border border-white/10 space-y-1.5">
            <div className="text-xs font-bold text-[#22D3EE] tabular-nums">02</div>
            <h4 className="font-semibold text-[#F8FAFC] text-sm">Pick Format & Quality</h4>
            <p className="text-xs text-[#A6B2C8] leading-relaxed">
              Switch between Video and Audio formats up to 4K Ultra HD, 1080p, 720p, or MP3 with live progress.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-[#121A2D] border border-white/10 space-y-1.5">
            <div className="text-xs font-bold text-[#22D3EE] tabular-nums">03</div>
            <h4 className="font-semibold text-[#F8FAFC] text-sm">Save to Device & Gallery</h4>
            <p className="text-xs text-[#A6B2C8] leading-relaxed">
              Files save directly into your Downloads folder and can be shared straight into your phone Gallery.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
