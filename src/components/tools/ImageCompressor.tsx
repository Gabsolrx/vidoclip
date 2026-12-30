import React, { useState, useRef } from 'react';
import { DropZone } from '../common/DropZone';
import { useApp } from '../../context/AppContext';
import { compressSingleImage, createZipArchive } from '../../services/imageProcessor';
import { formatBytes } from '../../services/videoProcessor';
import {
  saveMediaBlob,
  saveFileToPhoneGallery,
  triggerReliableDownload,
} from '../../services/mediaStorage';

interface ImageJobItem {
  id: string;
  file: File;
  originalSize: number;
  originalWidth?: number;
  originalHeight?: number;
  previewUrl: string;
  status: 'pending' | 'compressing' | 'completed' | 'failed';
  compressedBlob?: Blob;
  compressedSize?: number;
  compressedWidth?: number;
  compressedHeight?: number;
  compressedUrl?: string;
  filename: string;
}

const COMPRESSION_PRESETS = [
  { id: 'balanced', label: 'Balanced Web', quality: 0.78, scale: 100, desc: 'Up to 75% smaller with sharp clarity' },
  { id: 'max', label: 'Max Compression', quality: 0.52, scale: 85, desc: 'Smallest file size for email & forms' },
  { id: 'high', label: 'High Quality', quality: 0.9, scale: 100, desc: 'Near-lossless visual fidelity' },
  { id: 'target', label: 'Target KB Limit', quality: 0.75, scale: 100, desc: 'Fit under a specific KB size limit' },
] as const;

export const ImageCompressor: React.FC = () => {
  const { addToast, addJob } = useApp();

  const [items, setItems] = useState<ImageJobItem[]>([]);
  const [presetMode, setPresetMode] = useState<'balanced' | 'max' | 'high' | 'target'>('balanced');
  const [quality, setQuality] = useState<number>(0.78);
  const [format, setFormat] = useState<'image/webp' | 'image/jpeg' | 'image/png' | 'original'>('image/webp');
  const [scalePercent, setScalePercent] = useState<number>(100);
  const [maxWidth, setMaxWidth] = useState<number>(0); // 0 = no max width cap
  const [targetSizeKB, setTargetSizeKB] = useState<number>(0); // 0 = disabled
  const [targetSizeUnit, setTargetSizeUnit] = useState<'KB' | 'MB'>('KB');

  const [selectedCompareId, setSelectedCompareId] = useState<string | null>(null);
  const [isCompressingAll, setIsCompressingAll] = useState<boolean>(false);
  const [isCreatingZip, setIsCreatingZip] = useState<boolean>(false);

  const addMoreInputRef = useRef<HTMLInputElement>(null);

  const runCompressionBatch = async (
    batchItems: ImageJobItem[],
    opts: {
      format: 'image/webp' | 'image/jpeg' | 'image/png' | 'original';
      quality: number;
      scalePercent: number;
      maxWidth: number;
      targetSizeKB: number;
    }
  ) => {
    if (batchItems.length === 0) return;
    setIsCompressingAll(true);

    const updated = [...batchItems];
    let nextIndex = 0;
    const workerCount = Math.min(4, updated.length);

    const runWorker = async () => {
      while (nextIndex < updated.length) {
        const i = nextIndex++;
        const item = updated[i];
        updated[i] = { ...item, status: 'compressing' };
        setItems([...updated]);

        try {
          const res = await compressSingleImage(item.file, {
            format: opts.format,
            quality: opts.quality,
            scalePercent: opts.scalePercent,
            maxWidth: opts.maxWidth > 0 ? opts.maxWidth : undefined,
            targetSizeKB: opts.targetSizeKB > 0 ? opts.targetSizeKB : undefined,
          });

          if (item.compressedUrl) {
            URL.revokeObjectURL(item.compressedUrl);
          }
          const compressedUrl = URL.createObjectURL(res.blob);

          updated[i] = {
            ...item,
            status: 'completed',
            compressedBlob: res.blob,
            compressedSize: res.size,
            compressedWidth: res.width,
            compressedHeight: res.height,
            originalWidth: res.originalWidth,
            originalHeight: res.originalHeight,
            compressedUrl,
            filename: res.filename,
          };

          const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          void saveMediaBlob(jobId, res.blob, {
            filename: res.filename,
            mimeType: res.blob.type || 'image/webp',
            title: res.filename,
          });

          addJob({
            id: jobId,
            name: res.filename,
            type: 'image-compress',
            originalSize: item.originalSize,
            processedSize: res.size,
            compressedSize: res.size,
            mimeType: res.blob.type || 'image/webp',
            downloadUrl: compressedUrl,
            status: 'completed',
          });
        } catch {
          updated[i] = { ...item, status: 'failed' };
        }

        setItems([...updated]);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    setIsCompressingAll(false);
    addToast('success', 'Image Compression Complete!', 'Download individual images or all together as a ZIP.');
  };

  const handleFilesSelected = (files: File[]) => {
    const validFiles = files.filter(
      (f) => f.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|avif|bmp|gif)$/i.test(f.name)
    );
    if (validFiles.length === 0) {
      addToast('error', 'Please select valid image files (JPG, PNG, WebP)');
      return;
    }

    const newItems: ImageJobItem[] = validFiles.map((file) => {
      const dotIdx = file.name.lastIndexOf('.');
      const base = dotIdx > 0 ? file.name.substring(0, dotIdx) : file.name;
      const ext = format === 'image/png' ? 'png' : format === 'image/jpeg' ? 'jpg' : 'webp';
      return {
        id: `img-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        file,
        originalSize: file.size,
        previewUrl: URL.createObjectURL(file),
        status: 'pending',
        filename: `${base}_compressed.${ext}`,
      };
    });

    const combined = [...items, ...newItems];
    setItems(combined);
    if (!selectedCompareId && combined.length > 0) {
      setSelectedCompareId(combined[0].id);
    }

    // Automatically compress immediately on upload
    runCompressionBatch(combined, {
      format,
      quality,
      scalePercent,
      maxWidth,
      targetSizeKB,
    });
  };

  const handleCompressAll = () => {
    runCompressionBatch(items, {
      format,
      quality,
      scalePercent,
      maxWidth,
      targetSizeKB,
    });
  };

  const handleSelectPreset = (preset: typeof COMPRESSION_PRESETS[number]) => {
    setPresetMode(preset.id);
    setQuality(preset.quality);
    setScalePercent(preset.scale);
    const nextTargetKB = preset.id === 'target' ? (targetSizeKB > 0 ? targetSizeKB : 200) : 0;
    setTargetSizeKB(nextTargetKB);

    if (items.length > 0) {
      runCompressionBatch(items, {
        format,
        quality: preset.quality,
        scalePercent: preset.scale,
        maxWidth,
        targetSizeKB: nextTargetKB,
      });
    }
  };

  const handleDownloadSingle = async (item: ImageJobItem) => {
    if (!item.compressedBlob) return;
    const ok = await triggerReliableDownload({
      blob: item.compressedBlob,
      filename: item.filename,
      mimeType: item.compressedBlob.type || 'image/webp',
    });
    if (ok) {
      addToast('success', 'Image Downloaded', `Saved ${item.filename}`);
    } else {
      addToast('error', 'Download Failed', 'Could not download compressed image.');
    }
  };

  const handleSaveToGallerySingle = async (item: ImageJobItem) => {
    if (!item.compressedBlob) return;
    try {
      const mode = await saveFileToPhoneGallery({
        blob: item.compressedBlob,
        filename: item.filename,
        title: item.filename,
      });
      addToast(
        'success',
        mode === 'shared' ? 'Saved to Gallery / Photos' : 'Saved to Downloads',
        item.filename
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        addToast('error', 'Save to Gallery Failed', err?.message || 'Unable to save image.');
      }
    }
  };

  const handleDownloadZip = async () => {
    const completed = items.filter((it) => it.status === 'completed' && it.compressedBlob);
    if (completed.length === 0) return;

    setIsCreatingZip(true);
    try {
      const zipBlob = await createZipArchive(
        completed.map((it) => ({
          filename: it.filename,
          blob: it.compressedBlob!,
        }))
      );

      const zipFilename = `vidoclip_compressed_images_${Date.now()}.zip`;
      const ok = await triggerReliableDownload({
        blob: zipBlob,
        filename: zipFilename,
        mimeType: 'application/zip',
      });

      if (ok) {
        addToast('success', 'ZIP Archive Downloaded!', `Packed ${completed.length} compressed images.`);
      } else {
        addToast('error', 'ZIP Download Failed', 'Could not start ZIP download.');
      }
    } catch {
      addToast('error', 'ZIP Error', 'Failed to generate ZIP archive.');
    } finally {
      setIsCreatingZip(false);
    }
  };

  const handleRemove = (id: string) => {
    setItems((prev) => {
      const target = prev.find((it) => it.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        if (target.compressedUrl) URL.revokeObjectURL(target.compressedUrl);
      }
      const next = prev.filter((it) => it.id !== id);
      if (selectedCompareId === id) {
        setSelectedCompareId(next[0]?.id || null);
      }
      return next;
    });
  };

  const handleClearAll = () => {
    items.forEach((it) => {
      URL.revokeObjectURL(it.previewUrl);
      if (it.compressedUrl) URL.revokeObjectURL(it.compressedUrl);
    });
    setItems([]);
    setSelectedCompareId(null);
  };

  const totalOriginal = items.reduce((acc, it) => acc + it.originalSize, 0);
  const completedItems = items.filter((it) => it.status === 'completed' && it.compressedSize);
  const totalCompressed = completedItems.reduce((acc, it) => acc + (it.compressedSize || 0), 0);
  const totalSavings =
    totalOriginal > 0 && completedItems.length > 0
      ? Math.max(0, Math.round(((totalOriginal - totalCompressed) / totalOriginal) * 100))
      : 0;

  const activeCompareItem = items.find((it) => it.id === selectedCompareId) || items[0] || null;

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 sm:py-12 space-y-8 animate-in fade-in font-sans">
      {/* Title */}
      <div className="text-center space-y-3 max-w-3xl mx-auto">
        <div className="inline-block px-3.5 py-1 rounded-full bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#22D3EE] text-xs font-bold tracking-wide">
          Smart Image & Batch Photo Compressor
        </div>
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#F8FAFC] tracking-tight">
          Image Compressor & Size Reducer
        </h1>
        <p className="text-[#A6B2C8] text-sm sm:text-base leading-relaxed">
          Compress JPG, PNG, and WebP photos by up to 85% while keeping sharp visual quality. Set a target KB size, resize dimensions, or batch-compress up to 20 images at once with one-click ZIP download.
        </p>
      </div>

      {items.length === 0 ? (
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="bg-[#121A2D] rounded-3xl p-6 sm:p-10 shadow-2xl border border-white/10">
            <DropZone
              accept="image/jpeg,image/png,image/webp,image/*"
              acceptLabel="JPEG, PNG, WebP"
              maxSizeBytes={50 * 1024 * 1024}
              multiple={true}
              onFilesSelected={handleFilesSelected}
              title="Drop Single or Multiple Images to Compress Immediately"
              subtitle="Supports JPG, PNG, and WebP photos up to 50 MB each"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl bg-[#121A2D] border border-white/10 space-y-1">
              <div className="text-xs font-bold uppercase text-cyan-400">Instant Auto-Compress</div>
              <div className="text-sm font-bold text-white">Up to 85% Size Reduction</div>
              <p className="text-xs text-[#A6B2C8]">
                Images are automatically compressed the moment you select them, ready for instant download.
              </p>
            </div>
            <div className="p-5 rounded-2xl bg-[#121A2D] border border-white/10 space-y-1">
              <div className="text-xs font-bold uppercase text-violet-400">Target KB Limiter</div>
              <div className="text-sm font-bold text-white">Fit Under 50KB, 100KB, or 200KB</div>
              <p className="text-xs text-[#A6B2C8]">
                Ideal for passport portals, job applications, store uploads, and website speed optimization.
              </p>
            </div>
            <div className="p-5 rounded-2xl bg-[#121A2D] border border-white/10 space-y-1">
              <div className="text-xs font-bold uppercase text-emerald-400">Batch ZIP Export</div>
              <div className="text-sm font-bold text-white">Compress 20+ Photos Together</div>
              <p className="text-xs text-[#A6B2C8]">
                Download each optimized photo individually or pack the entire batch into a single ZIP file.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column: Image Queue + Live Visual Comparison */}
          <div className="lg:col-span-8 space-y-6">
            {/* Queue Card */}
            <div className="bg-[#121A2D] rounded-3xl p-5 sm:p-6 shadow-2xl border border-white/10 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div>
                  <h3 className="font-bold text-[#F8FAFC] text-base">
                    Image Queue ({items.length} {items.length === 1 ? 'Photo' : 'Photos'})
                  </h3>
                  <p className="text-xs text-[#A6B2C8]">
                    Original total: {formatBytes(totalOriginal)}
                    {completedItems.length > 0 && (
                      <span className="text-emerald-400 font-bold">
                        {' '}
                        • Compressed total: {formatBytes(totalCompressed)} ({totalSavings}% saved)
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-2.5">
                  <input
                    ref={addMoreInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        handleFilesSelected(Array.from(e.target.files));
                        e.target.value = '';
                      }
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => addMoreInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-xl bg-[#0E1425] hover:bg-[#172139] text-cyan-300 border border-cyan-500/30 text-xs font-bold transition cursor-pointer"
                  >
                    Add More Images
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="px-3 py-2 rounded-xl bg-rose-950/40 hover:bg-rose-900/50 text-rose-300 border border-rose-500/30 text-xs font-bold transition cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>
              </div>

              {/* Items List */}
              <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
                {items.map((item) => {
                  const savings =
                    item.compressedSize && item.originalSize > item.compressedSize
                      ? Math.max(0, Math.round(((item.originalSize - item.compressedSize) / item.originalSize) * 100))
                      : 0;
                  const isSelected = activeCompareItem?.id === item.id;

                  return (
                    <div
                      key={item.id}
                      onClick={() => setSelectedCompareId(item.id)}
                      className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all cursor-pointer ${
                        isSelected
                          ? 'border-[#22D3EE] bg-[#0E1425] ring-1 ring-[#22D3EE]/30'
                          : 'border-white/10 hover:border-[#8B5CF6]/50 bg-[#0E1425]/80'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-14 h-14 rounded-xl bg-black overflow-hidden shrink-0 border border-white/10">
                          <img
                            src={item.compressedUrl || item.previewUrl}
                            alt={item.file.name}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-[#F8FAFC] truncate">{item.file.name}</div>
                          <div className="flex items-center gap-2 mt-0.5 text-xs text-[#A6B2C8] flex-wrap">
                            <span>{formatBytes(item.originalSize)}</span>
                            {item.compressedSize !== undefined && (
                              <>
                                <span>to</span>
                                <span className="font-bold text-emerald-400">
                                  {formatBytes(item.compressedSize)}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[10px] border border-emerald-500/30">
                                  {savings > 0 ? `-${savings}%` : 'Optimized'}
                                </span>
                              </>
                            )}
                            {item.compressedWidth && item.compressedHeight && (
                              <span className="text-[10px] font-mono text-slate-400">
                                ({item.compressedWidth}x{item.compressedHeight}px)
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        {item.status === 'compressing' && (
                          <span className="text-xs text-[#22D3EE] font-bold">Compressing...</span>
                        )}
                        {item.status === 'completed' && item.compressedBlob && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDownloadSingle(item);
                              }}
                              className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
                            >
                              Download
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleSaveToGallerySingle(item);
                              }}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
                            >
                              Gallery
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemove(item.id);
                          }}
                          className="px-2.5 py-1.5 text-[#A6B2C8] hover:text-rose-400 hover:bg-rose-950/30 rounded-xl transition-colors text-xs font-semibold cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Total Savings Banner */}
            {completedItems.length > 0 && (
              <div className="p-5 rounded-3xl bg-[#0E1425] border border-emerald-500/40 text-white shadow-2xl flex flex-col sm:flex-row items-center justify-between gap-4">
                <div>
                  <h4 className="font-extrabold text-base text-emerald-400">
                    {completedItems.length} of {items.length} Images Compressed Ready to Save
                  </h4>
                  <p className="text-xs text-[#CBD5E1] mt-0.5">
                    Total saved: {formatBytes(Math.max(0, totalOriginal - totalCompressed))} ({totalSavings}% reduction)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                  {completedItems.length === 1 ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleDownloadSingle(completedItems[0])}
                        className="flex-1 sm:flex-none px-5 py-3.5 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white font-extrabold rounded-2xl shadow-lg hover:opacity-90 text-xs transition-all cursor-pointer"
                      >
                        Download Compressed Image
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveToGallerySingle(completedItems[0])}
                        className="flex-1 sm:flex-none px-5 py-3.5 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold rounded-2xl shadow-lg text-xs transition-all cursor-pointer"
                      >
                        Save to Gallery
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleDownloadZip()}
                      disabled={isCreatingZip}
                      className="w-full sm:w-auto px-6 py-3.5 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white font-extrabold rounded-2xl shadow-lg hover:opacity-90 text-xs transition-all cursor-pointer shrink-0"
                    >
                      {isCreatingZip ? 'Packing ZIP...' : `Download All (${completedItems.length}) as ZIP`}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Live Side-by-Side Before & After Preview Card */}
            {activeCompareItem && activeCompareItem.compressedUrl && (
              <div className="bg-[#121A2D] rounded-3xl p-5 sm:p-6 shadow-2xl border border-white/10 space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400 block">
                      Quality Inspection Preview
                    </span>
                    <h4 className="text-sm font-bold text-white truncate max-w-md">
                      {activeCompareItem.file.name}
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadSingle(activeCompareItem)}
                    className="px-4 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 text-xs font-bold transition cursor-pointer"
                  >
                    Download This Image
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-[#080B16] rounded-2xl p-3 border border-white/10 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-300">Original Photo</span>
                      <span className="font-mono text-rose-300">{formatBytes(activeCompareItem.originalSize)}</span>
                    </div>
                    <div className="aspect-video rounded-xl overflow-hidden bg-black flex items-center justify-center">
                      <img
                        src={activeCompareItem.previewUrl}
                        alt="Original"
                        className="max-h-56 w-auto object-contain"
                      />
                    </div>
                  </div>

                  <div className="bg-[#080B16] rounded-2xl p-3 border border-emerald-500/30 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-emerald-400">Compressed Output</span>
                      <span className="font-mono text-emerald-300">
                        {formatBytes(activeCompareItem.compressedSize || 0)}
                      </span>
                    </div>
                    <div className="aspect-video rounded-xl overflow-hidden bg-black flex items-center justify-center">
                      <img
                        src={activeCompareItem.compressedUrl}
                        alt="Compressed"
                        className="max-h-56 w-auto object-contain"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Compression Controls */}
          <div className="lg:col-span-4 space-y-6">
            <div className="bg-[#121A2D] rounded-3xl p-6 sm:p-7 shadow-2xl border border-white/10 space-y-6">
              <h3 className="font-bold text-[#F8FAFC] text-base pb-3 border-b border-white/10">
                Compression Settings
              </h3>

              {/* Quick Compression Presets */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-[#A6B2C8]">Compression Mode</label>
                <div className="grid grid-cols-2 gap-2">
                  {COMPRESSION_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectPreset(p)}
                      className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                        presetMode === p.id
                          ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6]/25 to-[#06B6D4]/25 text-white shadow-md'
                          : 'bg-[#0E1425] text-[#CBD5E1] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="text-xs font-bold text-white">{p.label}</div>
                      <div className="text-[10px] text-[#A6B2C8] mt-0.5 line-clamp-1">{p.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Desired Target Size Controls (Presets + Custom KB/MB Input + Slider) */}
              <div className="space-y-3 p-3.5 rounded-2xl bg-[#0E1425] border border-white/10">
                <div className="flex items-center justify-between text-xs font-bold text-[#A6B2C8]">
                  <span>Desired Target File Size</span>
                  <span className="text-[#22D3EE]">
                    {targetSizeKB > 0
                      ? targetSizeKB >= 1024
                        ? `Under ${(targetSizeKB / 1024).toFixed(2).replace(/\.00$/, '')} MB`
                        : `Under ${targetSizeKB} KB`
                      : 'Auto'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: 'Auto', kb: 0 },
                    { label: '50 KB', kb: 50 },
                    { label: '100 KB', kb: 100 },
                    { label: '250 KB', kb: 250 },
                    { label: '500 KB', kb: 500 },
                    { label: '1 MB', kb: 1024 },
                  ].map((opt) => (
                    <button
                      key={opt.kb}
                      type="button"
                      onClick={() => {
                        setTargetSizeKB(opt.kb);
                        if (opt.kb > 0) {
                          setPresetMode('target');
                        }
                      }}
                      className={`py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        targetSizeKB === opt.kb
                          ? 'border-[#22D3EE] bg-cyan-500/20 text-cyan-300'
                          : 'bg-[#121A2D] text-[#CBD5E1] border-white/10 hover:bg-[#172139]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Custom exact desired file size input + KB/MB unit switcher */}
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="number"
                    min={targetSizeUnit === 'MB' ? 0.1 : 10}
                    max={targetSizeUnit === 'MB' ? 20 : 20480}
                    step={targetSizeUnit === 'MB' ? 0.1 : 10}
                    placeholder={targetSizeUnit === 'MB' ? 'e.g. 1.5' : 'Custom KB (e.g. 150)'}
                    value={
                      targetSizeKB > 0
                        ? targetSizeUnit === 'MB'
                          ? Number((targetSizeKB / 1024).toFixed(2))
                          : targetSizeKB
                        : ''
                    }
                    onChange={(e) => {
                      const raw = parseFloat(e.target.value);
                      if (!Number.isFinite(raw) || raw <= 0) {
                        setTargetSizeKB(0);
                        return;
                      }
                      const nextKB =
                        targetSizeUnit === 'MB'
                          ? Math.max(10, Math.round(raw * 1024))
                          : Math.max(10, Math.round(raw));
                      setTargetSizeKB(nextKB);
                      setPresetMode('target');
                    }}
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#080B16] border border-white/15 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                  <div className="flex rounded-xl overflow-hidden border border-white/10 bg-[#080B16] shrink-0">
                    {(['KB', 'MB'] as const).map((unit) => (
                      <button
                        key={unit}
                        type="button"
                        onClick={() => setTargetSizeUnit(unit)}
                        className={`px-3 py-2 text-xs font-bold transition cursor-pointer ${
                          targetSizeUnit === unit
                            ? 'bg-cyan-500/25 text-cyan-300'
                            : 'text-[#A6B2C8] hover:text-white'
                        }`}
                      >
                        {unit}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Continuous slider for fast desired size tuning */}
                <div className="space-y-1">
                  <input
                    type="range"
                    min={15}
                    max={2048}
                    step={5}
                    value={targetSizeKB > 0 ? Math.min(2048, targetSizeKB) : 250}
                    onChange={(e) => {
                      const nextKB = parseInt(e.target.value, 10);
                      setTargetSizeKB(nextKB);
                      setPresetMode('target');
                    }}
                    className="w-full accent-[#22D3EE] cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-[#A6B2C8]">
                    <span>15 KB (Tiny)</span>
                    <span>500 KB</span>
                    <span>2 MB</span>
                  </div>
                </div>
              </div>

              {/* Format selection */}
              <div>
                <label className="block text-xs font-bold text-[#A6B2C8] mb-2">Output Image Format</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'image/webp', label: 'WebP (Smallest)' },
                    { id: 'image/jpeg', label: 'JPG (Universal)' },
                    { id: 'image/png', label: 'PNG (Lossless)' },
                    { id: 'original', label: 'Auto / Original' },
                  ].map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => setFormat(fmt.id as typeof format)}
                      className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        format === fmt.id
                          ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md'
                          : 'bg-[#0E1425] text-[#CBD5E1] border-white/10 hover:bg-[#172139]'
                      }`}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quality Slider */}
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                  <span>Compression Quality</span>
                  <span className="text-[#22D3EE]">{Math.round(quality * 100)}%</span>
                </div>
                <input
                  type="range"
                  min="0.15"
                  max="0.95"
                  step="0.05"
                  value={quality}
                  onChange={(e) => setQuality(parseFloat(e.target.value))}
                  className="w-full accent-[#8B5CF6] cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-[#A6B2C8]">
                  <span>Smallest File</span>
                  <span>Highest Fidelity</span>
                </div>
              </div>

              {/* Resize Scale */}
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                  <span>Resolution Scale</span>
                  <span className="text-[#22D3EE]">{scalePercent}%</span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[100, 75, 50, 25].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setScalePercent(s)}
                      className={`py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        scalePercent === s
                          ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md'
                          : 'bg-[#0E1425] text-[#CBD5E1] border-white/10 hover:bg-[#172139]'
                      }`}
                    >
                      {s}%
                    </button>
                  ))}
                </div>
              </div>

              {/* Max Width Cap */}
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                  <span>Max Width Limit</span>
                  <span className="text-[#22D3EE]">{maxWidth > 0 ? `${maxWidth}px` : 'Original'}</span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { label: 'Original', w: 0 },
                    { label: '1920px', w: 1920 },
                    { label: '1280px', w: 1280 },
                    { label: '800px', w: 800 },
                  ].map((m) => (
                    <button
                      key={m.w}
                      type="button"
                      onClick={() => setMaxWidth(m.w)}
                      className={`py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        maxWidth === m.w
                          ? 'border-[#22D3EE] bg-cyan-500/20 text-cyan-300'
                          : 'bg-[#0E1425] text-[#CBD5E1] border-white/10 hover:bg-[#172139]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-4 border-t border-white/10 space-y-2.5">
                <button
                  type="button"
                  onClick={handleCompressAll}
                  disabled={isCompressingAll || items.length === 0}
                  className="w-full py-4 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white font-extrabold rounded-2xl shadow-lg shadow-[#8B5CF6]/20 transition-all text-sm cursor-pointer disabled:opacity-50"
                >
                  {isCompressingAll ? 'Compressing Images...' : 'Apply & Compress Images'}
                </button>

                {completedItems.length > 0 && (
                  <button
                    type="button"
                    onClick={
                      completedItems.length === 1
                        ? () => handleDownloadSingle(completedItems[0])
                        : handleDownloadZip
                    }
                    disabled={isCreatingZip}
                    className="w-full py-3 bg-[#172139] hover:bg-[#1F2C4C] text-[#CBD5E1] font-bold rounded-2xl border border-white/10 text-xs transition-colors cursor-pointer"
                  >
                    {completedItems.length === 1
                      ? 'Download Compressed Image'
                      : `Download All ${completedItems.length} Images as ZIP`}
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
