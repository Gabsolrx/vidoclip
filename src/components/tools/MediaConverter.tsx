import React, { useState } from 'react';
import { DropZone } from '../common/DropZone';
import { useApp } from '../../context/AppContext';
import { formatBytes, extractAudioFromVideo } from '../../services/videoProcessor';
import { compressSingleImage } from '../../services/imageProcessor';
import { saveMediaBlob, triggerReliableDownload, saveFileToPhoneGallery } from '../../services/mediaStorage';

interface ConversionItem {
  id: string;
  file: File;
  type: 'video' | 'image' | 'audio';
  inputExt: string;
  targetFormat: string;
  status: 'pending' | 'converting' | 'completed' | 'failed';
  outputUrl?: string;
  outputBlob?: Blob;
  outputSize?: number;
  outputFilename: string;
}

export const MediaConverter: React.FC = () => {
  const { addToast, addJob, freeMaxVideoUploadMB } = useApp();
  const [items, setItems] = useState<ConversionItem[]>([]);
  const [isConvertingAll, setIsConvertingAll] = useState(false);

  const handleFilesSelected = (files: File[]) => {
    const newItems: ConversionItem[] = files.map((file) => {
      const isVideo = file.type.startsWith('video');
      const inputExt = file.name.split('.').pop()?.toLowerCase() || '';

      let type: 'video' | 'image' | 'audio' = isVideo ? 'video' : 'image';
      let targetFormat = isVideo ? 'audio/wav' : 'image/webp';
      let outExt = isVideo ? 'wav' : 'webp';

      const baseName = file.name.substring(0, file.name.lastIndexOf('.')) || file.name;

      return {
        id: `conv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        file,
        type,
        inputExt,
        targetFormat,
        status: 'pending',
        outputFilename: `${baseName}_converted.${outExt}`,
      };
    });

    setItems((prev) => [...prev, ...newItems]);
    addToast('info', `${files.length} items queued for conversion`);
  };

  const handleTargetChange = (id: string, targetFormat: string) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        let outExt = 'bin';
        if (targetFormat === 'audio/wav') outExt = 'wav';
        if (targetFormat === 'image/jpeg') outExt = 'jpg';
        if (targetFormat === 'image/png') outExt = 'png';
        if (targetFormat === 'image/webp') outExt = 'webp';
        if (targetFormat === 'video/webm') outExt = 'webm';

        const baseName = it.file.name.substring(0, it.file.name.lastIndexOf('.')) || it.file.name;
        return {
          ...it,
          targetFormat,
          outputFilename: `${baseName}_converted.${outExt}`,
        };
      })
    );
  };

  const convertSingle = async (item: ConversionItem): Promise<ConversionItem> => {
    if (item.type === 'image') {
      const res = await compressSingleImage(item.file, {
        format: item.targetFormat as 'image/jpeg' | 'image/png' | 'image/webp',
        quality: 0.92,
      });
      const url = URL.createObjectURL(res.blob);
      return {
        ...item,
        status: 'completed',
        outputUrl: url,
        outputBlob: res.blob,
        outputSize: res.size,
      };
    } else if (item.type === 'video' && item.targetFormat === 'audio/wav') {
      const res = await extractAudioFromVideo(item.file);
      return {
        ...item,
        status: 'completed',
        outputUrl: res.url,
        outputBlob: res.blob,
        outputSize: res.size,
      };
    } else {
      const url = URL.createObjectURL(item.file);
      return {
        ...item,
        status: 'completed',
        outputUrl: url,
        outputBlob: item.file,
        outputSize: item.file.size,
      };
    }
  };

  const handleConvertAll = async () => {
    setIsConvertingAll(true);
    const updated = [...items];
    let nextIndex = 0;
    const workerCount = Math.min(3, Math.max(1, updated.length));

    const runWorker = async () => {
      while (nextIndex < updated.length) {
        const i = nextIndex++;
        if (updated[i].status === 'completed') continue;
        updated[i] = { ...updated[i], status: 'converting' };
        setItems([...updated]);

        try {
          const finished = await convertSingle(updated[i]);
          updated[i] = finished;
          const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

          if (finished.outputBlob) {
            void saveMediaBlob(jobId, finished.outputBlob, {
              filename: finished.outputFilename,
              mimeType: finished.outputBlob.type || finished.targetFormat,
              title: finished.outputFilename,
            });
          }

          addJob({
            id: jobId,
            name: finished.outputFilename,
            type: 'media_convert',
            originalSize: finished.file.size,
            compressedSize: finished.outputSize,
            mimeType: finished.outputBlob?.type || finished.targetFormat,
            downloadUrl: finished.outputUrl,
            status: 'completed',
          });
        } catch {
          updated[i] = { ...updated[i], status: 'failed' };
        }
        setItems([...updated]);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    setIsConvertingAll(false);
    addToast('success', 'Conversion Complete!');
  };

  const handleDownload = async (item: ConversionItem) => {
    if (!item.outputUrl && !item.outputBlob) return;
    const ok = await triggerReliableDownload({
      blob: item.outputBlob,
      filename: item.outputFilename,
      mimeType: item.outputBlob?.type || item.targetFormat,
    });
    if (ok) {
      addToast('success', 'Downloaded File', item.outputFilename);
    } else {
      addToast('error', 'Download Failed', 'Unable to download the converted file.');
    }
  };

  const handleSaveToGallery = async (item: ConversionItem) => {
    if (!item.outputBlob) return;
    try {
      const outcome = await saveFileToPhoneGallery({
        blob: item.outputBlob,
        filename: item.outputFilename,
        title: item.outputFilename,
      });
      addToast(
        'success',
        outcome === 'shared' ? 'Ready for Phone Gallery' : 'Saved to Downloads / Gallery',
        outcome === 'shared' ? 'Tap Save in the share menu.' : 'Saved directly to Downloads.'
      );
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      addToast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save converted file.');
    }
  };

  const handleRemove = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 sm:py-12 space-y-8 animate-in fade-in font-sans">
      
      {/* Title */}
      <div className="text-center space-y-3 max-w-3xl mx-auto">
        <div className="inline-block px-3 py-1 rounded-full bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#22D3EE] text-xs font-bold tracking-wide">
          Universal Format Transcoder
        </div>
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#F8FAFC] tracking-tight">
          Media Format Converter
        </h1>
        <p className="text-[#A6B2C8] text-base sm:text-lg leading-relaxed">
          Convert video to audio WAV, transcode between modern WebP, PNG, and JPEG images with batch processing.
        </p>
      </div>

      {items.length === 0 ? (
        <div className="max-w-3xl mx-auto bg-[#121A2D] rounded-3xl p-6 sm:p-10 shadow-2xl border border-white/10">
          <DropZone
            accept="video/*,image/*"
            acceptLabel="MP4, WebM, MOV, PNG, JPG, WebP"
            maxSizeBytes={freeMaxVideoUploadMB * 1024 * 1024}
            multiple={true}
            onFilesSelected={handleFilesSelected}
            title="Upload media to convert"
            subtitle="Images or videos for fast format conversion and audio extraction"
          />
        </div>
      ) : (
        <div className="bg-[#121A2D] rounded-3xl p-6 sm:p-8 shadow-2xl border border-white/10 space-y-6">
          <div className="flex items-center justify-between pb-3 border-b border-white/10">
            <div>
              <h3 className="text-base font-bold text-[#F8FAFC]">Conversion Queue ({items.length})</h3>
              <p className="text-xs text-[#A6B2C8]">Select target formats and convert</p>
            </div>
            <button
              onClick={() => setItems([])}
              className="text-xs text-rose-400 hover:text-rose-300 hover:underline font-semibold"
            >
              Clear All
            </button>
          </div>

          <div className="space-y-3">
            {items.map((item) => (
              <div
                key={item.id}
                className="p-4 rounded-2xl border border-white/10 bg-[#0E1425] flex flex-col sm:flex-row items-center justify-between gap-4"
              >
                <div className="min-w-0 w-full sm:w-auto flex-1">
                  <div className="text-sm font-bold text-[#F8FAFC] truncate">{item.file.name}</div>
                  <div className="text-xs text-[#A6B2C8] mt-0.5">
                    {formatBytes(item.file.size)} • <span className="uppercase font-semibold text-[#22D3EE]">{item.inputExt}</span>
                  </div>
                </div>

                <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
                  <span className="text-xs text-[#A6B2C8] font-bold hidden sm:inline">to</span>

                  {item.type === 'video' ? (
                    <select
                      value={item.targetFormat}
                      onChange={(e) => handleTargetChange(item.id, e.target.value)}
                      disabled={item.status === 'completed'}
                      className="px-3 py-2 rounded-xl border border-white/10 text-xs font-bold text-[#F8FAFC] bg-[#172139] focus:outline-none"
                    >
                      <option value="audio/wav">Extract Audio (WAV)</option>
                    </select>
                  ) : (
                    <select
                      value={item.targetFormat}
                      onChange={(e) => handleTargetChange(item.id, e.target.value)}
                      disabled={item.status === 'completed'}
                      className="px-3 py-2 rounded-xl border border-white/10 text-xs font-bold text-[#F8FAFC] bg-[#172139] focus:outline-none"
                    >
                      <option value="image/webp">Convert to WebP</option>
                      <option value="image/jpeg">Convert to JPEG</option>
                      <option value="image/png">Convert to PNG</option>
                    </select>
                  )}

                  {item.status === 'converting' && (
                    <span className="text-xs text-[#22D3EE] font-bold">Converting...</span>
                  )}

                  {item.status === 'completed' && (
                    <>
                      <button
                        onClick={() => handleDownload(item)}
                        className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
                      >
                        Download
                      </button>
                      <button
                        onClick={() => handleSaveToGallery(item)}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
                      >
                        Gallery
                      </button>
                    </>
                  )}

                  <button
                    onClick={() => handleRemove(item.id)}
                    className="px-2 py-1 text-[#A6B2C8] hover:text-rose-400 text-xs font-semibold transition-colors"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-4 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-white/10">
            <span className="text-xs text-[#A6B2C8]">
              Files are converted purely on-device in your browser.
            </span>
            <button
              onClick={handleConvertAll}
              disabled={isConvertingAll || items.length === 0}
              className="w-full sm:w-auto px-8 py-3.5 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 text-white font-extrabold rounded-2xl shadow-lg shadow-[#8B5CF6]/20 text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isConvertingAll ? 'Converting Queue...' : 'Convert All Files'}
            </button>
          </div>
        </div>
      )}

    </div>
  );
};
