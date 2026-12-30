import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { formatBytes } from '../../services/videoProcessor';
import {
  getMediaBlob,
  saveFileToPhoneGallery,
  triggerReliableDownload,
} from '../../services/mediaStorage';

interface HydratedMediaEntry {
  url: string;
  blob: Blob;
  mimeType: string;
  filename: string;
}

export const ProjectsPage: React.FC = () => {
  const { jobs, removeJob, clearJobs, navigateTo, addToast } = useApp();
  const [mediaMap, setMediaMap] = useState<Record<string, HydratedMediaEntry>>({});

  useEffect(() => {
    let cancelled = false;
    const hydrateAll = async () => {
      for (const job of jobs) {
        if (mediaMap[job.id]) continue;
        const record = await getMediaBlob(job.id);
        if (cancelled) return;
        if (record?.blob) {
          const url = URL.createObjectURL(record.blob);
          setMediaMap((prev) => ({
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
    void hydrateAll();
    return () => {
      cancelled = true;
    };
  }, [jobs.length]);

  const handleSaveToDevice = async (jobId: string, fallbackName: string, fallbackUrl?: string) => {
    const entry = mediaMap[jobId];
    const ok = await triggerReliableDownload({
      blob: entry?.blob,
      dataUrl: fallbackUrl?.startsWith('data:') ? fallbackUrl : undefined,
      serverUrl: fallbackUrl && !fallbackUrl.startsWith('data:') && !fallbackUrl.startsWith('blob:') ? fallbackUrl : undefined,
      filename: entry?.filename || fallbackName,
      mimeType: entry?.mimeType,
    });
    if (ok) {
      addToast('success', 'Saved to Device Downloads', fallbackName);
      return;
    }
    addToast('warning', 'Cached media unavailable', 'Please regenerate or re-download this item.');
  };

  const handleSaveToGallery = async (jobId: string, fallbackName: string, fallbackUrl?: string) => {
    const entry = mediaMap[jobId];
    if (!entry?.blob && !fallbackUrl) {
      addToast('warning', 'Cached media unavailable', 'Please regenerate or re-download this item.');
      return;
    }
    try {
      const res = await saveFileToPhoneGallery({
        blob: entry?.blob,
        dataUrl: fallbackUrl?.startsWith('data:') ? fallbackUrl : undefined,
        serverUrl: fallbackUrl && !fallbackUrl.startsWith('data:') && !fallbackUrl.startsWith('blob:') ? fallbackUrl : undefined,
        filename: entry?.filename || fallbackName,
        title: fallbackName,
      });
      addToast(
        'success',
        res === 'shared' ? 'Ready for Phone Gallery' : 'Saved to Downloads / Gallery',
        res === 'shared'
          ? 'Tap "Save Video" or "Save Image" to add it to your Phone Gallery.'
          : `${fallbackName} is saved in your Downloads folder.`
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        addToast('error', 'Save to Gallery Failed', err?.message || 'Unable to save file to gallery.');
      }
    }
  };

  const isVideoJob = (type: string, name: string, mime?: string) => {
    const lowerName = name.toLowerCase();
    if (mime?.startsWith('video/')) return true;
    if (lowerName.endsWith('.mp4') || lowerName.endsWith('.webm') || lowerName.endsWith('.mov')) return true;
    return (
      type === 'video_download' ||
      type === 'video-download' ||
      type === 'video_compress' ||
      type === 'video-compress' ||
      type === 'ai-video' ||
      type === 'social-resize'
    );
  };

  const isAudioJob = (name: string, mime?: string) => {
    const lowerName = name.toLowerCase();
    return Boolean(mime?.startsWith('audio/') || lowerName.endsWith('.mp3') || lowerName.endsWith('.m4a') || lowerName.endsWith('.wav'));
  };

  return (
    <div className="min-h-screen bg-[#080B16] text-[#F8FAFC] font-[Poppins] py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-8">
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800 pb-6">
          <div>
            <div className="inline-flex items-center px-3 py-1 rounded-full bg-[#121A2D] border border-slate-800 text-[11px] font-semibold text-cyan-400 mb-2">
              <span>Media Gallery & Storage</span>
            </div>
            <h1 className="text-3xl font-black text-white tracking-tight">My Projects & Downloaded Gallery</h1>
            <p className="text-xs text-[#A6B2C8] mt-1">
              Persisted downloads, compressed videos, AI artworks, and generated clips ({jobs.length} items)
            </p>
          </div>

          <div className="flex items-center gap-3">
            {jobs.length > 0 && (
              <button
                onClick={clearJobs}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-red-400 bg-red-950/40 border border-red-800/60 hover:bg-red-900/60 transition cursor-pointer"
              >
                Clear Gallery
              </button>
            )}
            <button
              onClick={() => navigateTo('video-downloader')}
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-cyan-300 bg-[#121A2D] hover:bg-slate-800 border border-cyan-500/30 transition cursor-pointer"
            >
              Video Downloader
            </button>
            <button
              onClick={() => navigateTo('ai-video-creator')}
              className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-cyan-500 to-violet-600 hover:from-cyan-400 hover:to-violet-500 shadow-lg shadow-violet-600/25 transition cursor-pointer"
            >
              Create AI Video
            </button>
          </div>
        </div>

        {/* Projects List or Empty State */}
        {jobs.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {jobs.map((job) => {
              const entry = mediaMap[job.id];
              const mediaUrl = entry?.url || job.downloadUrl;
              const isAudio = isAudioJob(job.name, entry?.mimeType || job.mimeType);
              const isVideo = !isAudio && isVideoJob(job.type, job.name, entry?.mimeType || job.mimeType);

              return (
                <div
                  key={job.id}
                  className="bg-[#121A2D] border border-slate-800/80 hover:border-slate-700 rounded-2xl p-4 flex flex-col justify-between shadow-xl space-y-4 group"
                >
                  <div className="space-y-3">
                    {/* Status header */}
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800 uppercase">
                        {job.type}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                        {job.status}
                      </span>
                    </div>

                    {/* Playable Video / Audio / Image Preview */}
                    <div className="aspect-video w-full rounded-xl bg-slate-950 border border-slate-800 relative overflow-hidden flex items-center justify-center">
                      {isAudio && mediaUrl ? (
                        <div className="w-full h-full flex flex-col items-center justify-center p-4 gap-2">
                          {job.thumbnail && (
                            <img src={job.thumbnail} alt={job.name} className="w-16 h-12 object-cover rounded" />
                          )}
                          <audio src={mediaUrl} controls className="w-full" />
                        </div>
                      ) : isVideo && mediaUrl ? (
                        <video
                          src={mediaUrl}
                          poster={job.thumbnail}
                          controls
                          playsInline
                          className="w-full h-full object-contain bg-black"
                        />
                      ) : mediaUrl && !isVideo ? (
                        <img src={mediaUrl} alt={job.name} className="w-full h-full object-cover" />
                      ) : job.thumbnail ? (
                        <img src={job.thumbnail} alt={job.name} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-xs font-bold uppercase text-slate-500">Media</span>
                      )}
                      <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/80 font-mono text-[9px] text-slate-300 pointer-events-none">
                        {formatBytes(job.compressedSize || job.processedSize || job.originalSize)}
                      </span>
                    </div>

                    <div>
                      <h3 className="font-bold text-sm text-white truncate" title={job.name}>
                        {job.name}
                      </h3>
                      <span className="text-[10px] text-slate-500 block mt-0.5">
                        Created: {new Date(job.timestamp).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSaveToDevice(job.id, job.name, job.downloadUrl)}
                      className="flex-1 py-2 px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs text-center shadow-md transition cursor-pointer"
                    >
                      Download
                    </button>
                    {(entry?.blob || (job.downloadUrl && !job.downloadUrl.startsWith('blob:'))) && (
                      <button
                        type="button"
                        onClick={() => handleSaveToGallery(job.id, job.name, job.downloadUrl)}
                        className="py-2 px-2.5 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white font-bold text-xs transition cursor-pointer"
                      >
                        Save to Gallery
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        removeJob(job.id);
                        setMediaMap((prev) => {
                          const next = { ...prev };
                          if (next[job.id]?.url) URL.revokeObjectURL(next[job.id].url);
                          delete next[job.id];
                          return next;
                        });
                      }}
                      className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-red-950/60 text-slate-400 hover:text-red-400 border border-slate-800 text-xs font-bold transition cursor-pointer"
                      title="Delete record"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="py-20 text-center bg-[#121A2D] rounded-3xl border border-slate-800/80 max-w-lg mx-auto space-y-4 p-8">
            <h3 className="font-bold text-lg text-white">No Projects Stored Yet</h3>
            <p className="text-xs text-[#A6B2C8] leading-relaxed">
              When you download videos, generate AI images or videos, resize social clips, or compress media, your files will be saved in this gallery.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                onClick={() => navigateTo('video-downloader')}
                className="px-5 py-2.5 rounded-xl bg-[#0E1425] border border-cyan-500/40 text-cyan-300 font-bold text-xs transition cursor-pointer"
              >
                Open Video Downloader
              </button>
              <button
                onClick={() => navigateTo('ai-video-creator')}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-violet-600 text-white font-bold text-xs shadow-lg transition cursor-pointer"
              >
                Open AI Video Creator
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
