import React, { useState, useEffect, useRef } from 'react';
import { DropZone } from '../common/DropZone';
import { useApp } from '../../context/AppContext';
import { ImageEditorSettings } from '../../types/media';
import { processImage, ProcessedImageResult } from '../../services/imageProcessor';
import { formatBytes } from '../../services/videoProcessor';
import {
  saveMediaBlob,
  saveFileToPhoneGallery,
  triggerReliableDownload,
  dataUrlToBlobSync,
} from '../../services/mediaStorage';

export const ImageEditor: React.FC = () => {
  const { addToast, addJob, preferences } = useApp();

  const [imageFile, setImageFile] = useState<File | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [processedResult, setProcessedResult] = useState<ProcessedImageResult | null>(null);
  const [isComparingOriginal, setIsComparingOriginal] = useState(false);
  const decodedImgRef = useRef<{ url: string; img: HTMLImageElement } | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const lastSavedPreviewRef = useRef<string | null>(null);

  // Settings
  const initialSettings: ImageEditorSettings = {
    cropPreset: 'original',
    rotation: 0,
    flipH: false,
    flipV: false,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    blur: 0,
    grayscale: 0,
    sepia: 0,
    invert: 0,
    textOverlay: {
      text: '',
      fontSize: 32,
      color: '#ffffff',
      bgColor: '#9333ea',
      position: 'bottom',
    },
    watermark: {
      enabled: false,
      text: 'vidoclip',
      opacity: 0.6,
    },
    borderWidth: 0,
    borderColor: '#7c3aed',
    exportFormat:
      preferences.defaultImageFormat === 'image/jpeg' || preferences.defaultImageFormat === 'image/png'
        ? preferences.defaultImageFormat
        : 'image/png',
    quality: 0.92,
  };

  const [settings, setSettings] = useState<ImageEditorSettings>(initialSettings);
  const [history, setHistory] = useState<ImageEditorSettings[]>([initialSettings]);
  const [historyIndex, setHistoryIndex] = useState(0);

  const [activeTab, setActiveTab] = useState<'adjust' | 'crop' | 'text' | 'watermark' | 'export'>('adjust');

  useEffect(() => {
    try {
      const pending = sessionStorage.getItem('vidoclip_edit_image');
      if (pending) {
        sessionStorage.removeItem('vidoclip_edit_image');
        const blob = pending.startsWith('data:')
          ? dataUrlToBlobSync(pending, 'image/png')
          : null;
        if (blob) {
          const loadedFile = new File([blob], 'ai_studio_photo.png', { type: blob.type || 'image/png' });
          setImageFile(loadedFile);
          setOriginalUrl(URL.createObjectURL(blob));
        } else {
          setOriginalUrl(pending);
        }
        addToast('info', 'Image loaded into Photo Editor', 'Apply filters, crop, text, or export below.');
      }
    } catch {
      // Ignore storage read issues
    }
  }, []);

  const handleFilesSelected = (files: File[]) => {
    if (files.length === 0) return;
    const file = files[0];
    setImageFile(file);
    const url = URL.createObjectURL(file);
    setOriginalUrl(url);
    setSettings(initialSettings);
    setHistory([initialSettings]);
    setHistoryIndex(0);
    setProcessedResult(null);
  };

  const updateSetting = <K extends keyof ImageEditorSettings>(key: K, value: ImageEditorSettings[K]) => {
    const updated = { ...settings, [key]: value };
    setSettings(updated);

    const newHistory = history.slice(0, historyIndex + 1);
    newHistory.push(updated);
    setHistory(newHistory);
    setHistoryIndex(newHistory.length - 1);
  };

  const handleUndo = () => {
    if (historyIndex > 0) {
      const newIdx = historyIndex - 1;
      setHistoryIndex(newIdx);
      setSettings(history[newIdx]);
    }
  };

  const handleRedo = () => {
    if (historyIndex < history.length - 1) {
      const newIdx = historyIndex + 1;
      setHistoryIndex(newIdx);
      setSettings(history[newIdx]);
    }
  };

  useEffect(() => {
    if (!originalUrl) return;

    let isMounted = true;
    const render = async () => {
      try {
        let cached = decodedImgRef.current?.url === originalUrl ? decodedImgRef.current.img : null;
        if (!cached) {
          cached = await new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Failed to load image source.'));
            img.src = originalUrl;
          });
          decodedImgRef.current = { url: originalUrl, img: cached };
        }
        const result = await processImage(originalUrl, settings, imageFile?.name || 'photo.jpg', cached);
        if (isMounted) {
          const prevUrl = previewUrlRef.current;
          if (prevUrl && prevUrl !== result.dataUrl && prevUrl.startsWith('blob:')) {
            URL.revokeObjectURL(prevUrl);
          }
          previewUrlRef.current = result.dataUrl;
          setProcessedResult(result);
        } else if (result.dataUrl.startsWith('blob:')) {
          URL.revokeObjectURL(result.dataUrl);
        }
      } catch (e) {
        console.warn('Canvas render error', e);
      }
    };

    const timeout = setTimeout(render, 40);
    return () => {
      isMounted = false;
      clearTimeout(timeout);
    };
  }, [originalUrl, settings, imageFile]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current && previewUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const persistEditedToProjects = (result: ProcessedImageResult, blob: Blob) => {
    if (lastSavedPreviewRef.current === result.dataUrl) return;
    lastSavedPreviewRef.current = result.dataUrl;
    const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const mimeType = blob.type || settings.exportFormat || 'image/png';
    void saveMediaBlob(jobId, blob, {
      filename: result.filename,
      mimeType,
      title: result.filename,
    }).catch(() => {});

    addJob({
      id: jobId,
      name: result.filename,
      type: 'image_edit',
      originalSize: imageFile?.size || blob.size,
      compressedSize: result.size,
      mimeType,
      status: 'completed',
    });
  };

  const handleDownload = async () => {
    if (!processedResult) {
      addToast('warning', 'Photo still rendering', 'Please wait a moment and try again.');
      return;
    }

    try {
      const blob = processedResult.blob;
      if (!blob || blob.size === 0) {
        throw new Error('Edited image buffer is empty.');
      }

      persistEditedToProjects(processedResult, blob);

      const ok = await triggerReliableDownload({
        blob,
        filename: processedResult.filename,
        mimeType: blob.type || settings.exportFormat || 'image/png',
      });

      if (ok) {
        addToast('success', 'Photo Downloaded!', `Saved as ${processedResult.filename} (${formatBytes(processedResult.size)})`);
      } else {
        addToast('error', 'Download Failed', 'Unable to save the edited photo.');
      }
    } catch (err: unknown) {
      addToast('error', 'Download Failed', err instanceof Error ? err.message : 'Unable to save the edited photo.');
    }
  };

  const handleSaveToGallery = async () => {
    if (!processedResult) {
      addToast('warning', 'Photo still rendering', 'Please wait a moment and try again.');
      return;
    }
    try {
      const blob = processedResult.blob;
      if (!blob || blob.size === 0) {
        throw new Error('Edited image buffer is empty.');
      }

      persistEditedToProjects(processedResult, blob);

      const res = await saveFileToPhoneGallery({
        blob,
        filename: processedResult.filename,
        title: processedResult.filename,
      });
      addToast(
        'success',
        res === 'shared' ? 'Ready for Phone Gallery' : 'Saved to Downloads & Gallery',
        res === 'shared' ? 'Tap "Save Image" in the share menu.' : 'Saved directly to Downloads and My Projects.'
      );
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      addToast(
        'error',
        'Could Not Save to Gallery',
        err instanceof Error ? err.message : 'Unable to save photo to gallery.'
      );
    }
  };

  const handleReset = () => {
    if (originalUrl) URL.revokeObjectURL(originalUrl);
    if (previewUrlRef.current && previewUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    lastSavedPreviewRef.current = null;
    setImageFile(null);
    setOriginalUrl(null);
    setProcessedResult(null);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 sm:py-12 space-y-8 animate-in fade-in font-sans">
      
      {/* Page Title */}
      <div className="text-center space-y-3 max-w-3xl mx-auto">
        <div className="inline-block px-3 py-1 rounded-full bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#22D3EE] text-xs font-bold tracking-wide">
          Professional Photo Editor
        </div>
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#F8FAFC] tracking-tight">
          Photo Editor
        </h1>
        <p className="text-[#A6B2C8] text-base sm:text-lg leading-relaxed">
          Enhance, crop, rotate, apply visual filters, and brand your photos with captions and watermarks.
        </p>
      </div>

      {!originalUrl ? (
        <div className="max-w-3xl mx-auto bg-[#121A2D] rounded-3xl p-6 sm:p-10 shadow-2xl border border-white/10">
          <DropZone
            accept="image/jpeg,image/png,image/webp,image/avif,image/*"
            acceptLabel="JPEG, PNG, WebP"
            maxSizeBytes={50 * 1024 * 1024}
            onFilesSelected={handleFilesSelected}
            title="Upload an image to edit"
            subtitle="JPG, PNG or WebP files up to 50MB"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          
          {/* Left Canvas Preview Area */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-[#121A2D] rounded-3xl p-5 sm:p-6 shadow-2xl border border-white/10 space-y-4">
              
              {/* Header Bar with Undo / Redo / Compare - Text only */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleUndo}
                    disabled={historyIndex <= 0}
                    className="px-3 py-1.5 rounded-xl border border-white/10 bg-[#0E1425] text-[#CBD5E1] hover:bg-[#172139] disabled:opacity-40 text-xs font-bold transition-colors"
                  >
                    Undo
                  </button>
                  <button
                    onClick={handleRedo}
                    disabled={historyIndex >= history.length - 1}
                    className="px-3 py-1.5 rounded-xl border border-white/10 bg-[#0E1425] text-[#CBD5E1] hover:bg-[#172139] disabled:opacity-40 text-xs font-bold transition-colors"
                  >
                    Redo
                  </button>
                  <button
                    onMouseDown={() => setIsComparingOriginal(true)}
                    onMouseUp={() => setIsComparingOriginal(false)}
                    onTouchStart={() => setIsComparingOriginal(true)}
                    onTouchEnd={() => setIsComparingOriginal(false)}
                    className="px-3 py-1.5 rounded-xl border border-white/10 bg-[#0E1425] text-[#CBD5E1] hover:bg-[#172139] text-xs font-bold transition-colors cursor-pointer"
                  >
                    Hold to Compare
                  </button>
                </div>

                <button
                  onClick={handleReset}
                  className="text-xs text-[#A6B2C8] hover:text-white font-semibold transition-colors"
                >
                  Change Photo
                </button>
              </div>

              {/* Main Preview Screen */}
              <div className="w-full aspect-[4/3] rounded-2xl bg-black border border-white/10 flex items-center justify-center p-3 relative overflow-hidden shadow-inner">
                {isComparingOriginal ? (
                  <div className="relative w-full h-full flex items-center justify-center">
                    <img
                      src={originalUrl}
                      alt="Original"
                      className="max-h-full max-w-full object-contain rounded-lg"
                    />
                    <div className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-black/80 text-white text-[11px] font-bold border border-white/20">
                      Viewing Original
                    </div>
                  </div>
                ) : processedResult ? (
                  <img
                    src={processedResult.dataUrl}
                    alt="Edited"
                    className="max-h-full max-w-full object-contain rounded-lg shadow-2xl transition-all duration-150"
                  />
                ) : (
                  <span className="text-[#22D3EE] text-xs font-bold">Rendering preview...</span>
                )}
              </div>

              {/* Resolution & Size Specs */}
              {processedResult && (
                <div className="flex items-center justify-between text-xs text-[#A6B2C8] px-2 font-medium">
                  <span>
                    Output: <strong className="text-[#F8FAFC]">{processedResult.width} x {processedResult.height} px</strong>
                  </span>
                  <span>
                    Size: <strong className="text-[#22D3EE]">{formatBytes(processedResult.size)}</strong> ({settings.exportFormat.split('/')[1].toUpperCase()})
                  </span>
                </div>
              )}

            </div>

            {/* Quick Export Button Bar */}
            <div className="p-4 bg-[#121A2D] rounded-2xl border border-white/10 shadow-xl flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-[#F8FAFC]">Ready to save?</div>
                <div className="text-[11px] text-[#A6B2C8]">Instant client-side export</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleSaveToGallery}
                  disabled={!processedResult}
                  className="px-4 py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold rounded-xl text-xs transition-all cursor-pointer"
                >
                  Save to Gallery
                </button>
                <button
                  onClick={handleDownload}
                  disabled={!processedResult}
                  className="px-6 py-3 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 disabled:opacity-50 text-white font-bold rounded-xl shadow-lg shadow-[#8B5CF6]/20 text-xs transition-all cursor-pointer"
                >
                  Download Photo
                </button>
              </div>
            </div>
          </div>

          {/* Right Editing Controls Tabs */}
          <div className="lg:col-span-5 space-y-6">
            <div className="bg-[#121A2D] rounded-3xl p-6 sm:p-7 shadow-2xl border border-white/10 space-y-6">
              
              {/* Tab Navigation */}
              <div className="grid grid-cols-5 gap-1 p-1 bg-[#0E1425] rounded-2xl border border-white/5">
                <button
                  onClick={() => setActiveTab('adjust')}
                  className={`py-2 text-xs font-bold rounded-xl transition-all ${
                    activeTab === 'adjust' ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md' : 'text-[#A6B2C8] hover:text-white'
                  }`}
                >
                  Adjust
                </button>
                <button
                  onClick={() => setActiveTab('crop')}
                  className={`py-2 text-xs font-bold rounded-xl transition-all ${
                    activeTab === 'crop' ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md' : 'text-[#A6B2C8] hover:text-white'
                  }`}
                >
                  Crop
                </button>
                <button
                  onClick={() => setActiveTab('text')}
                  className={`py-2 text-xs font-bold rounded-xl transition-all ${
                    activeTab === 'text' ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md' : 'text-[#A6B2C8] hover:text-white'
                  }`}
                >
                  Text
                </button>
                <button
                  onClick={() => setActiveTab('watermark')}
                  className={`py-2 text-xs font-bold rounded-xl transition-all ${
                    activeTab === 'watermark' ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md' : 'text-[#A6B2C8] hover:text-white'
                  }`}
                >
                  Brand
                </button>
                <button
                  onClick={() => setActiveTab('export')}
                  className={`py-2 text-xs font-bold rounded-xl transition-all ${
                    activeTab === 'export' ? 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md' : 'text-[#A6B2C8] hover:text-white'
                  }`}
                >
                  Format
                </button>
              </div>

              {/* Adjust Tab */}
              {activeTab === 'adjust' && (
                <div className="space-y-4">
                  <div className="space-y-3">
                    <div>
                      <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                        <span>Brightness</span>
                        <span className="text-[#22D3EE]">{settings.brightness > 0 ? `+${settings.brightness}` : settings.brightness}</span>
                      </div>
                      <input
                        type="range"
                        min="-50"
                        max="50"
                        value={settings.brightness}
                        onChange={(e) => updateSetting('brightness', parseInt(e.target.value))}
                        className="w-full accent-[#8B5CF6] cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                        <span>Contrast</span>
                        <span className="text-[#22D3EE]">{settings.contrast > 0 ? `+${settings.contrast}` : settings.contrast}</span>
                      </div>
                      <input
                        type="range"
                        min="-50"
                        max="50"
                        value={settings.contrast}
                        onChange={(e) => updateSetting('contrast', parseInt(e.target.value))}
                        className="w-full accent-[#8B5CF6] cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                        <span>Saturation</span>
                        <span className="text-[#22D3EE]">{settings.saturation > 0 ? `+${settings.saturation}` : settings.saturation}</span>
                      </div>
                      <input
                        type="range"
                        min="-50"
                        max="80"
                        value={settings.saturation}
                        onChange={(e) => updateSetting('saturation', parseInt(e.target.value))}
                        className="w-full accent-[#8B5CF6] cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                        <span>Blur</span>
                        <span className="text-[#22D3EE]">{settings.blur}px</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="15"
                        value={settings.blur}
                        onChange={(e) => updateSetting('blur', parseInt(e.target.value))}
                        className="w-full accent-[#8B5CF6] cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                        <span>Grayscale (Black & White)</span>
                        <span className="text-[#22D3EE]">{settings.grayscale}%</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={settings.grayscale}
                        onChange={(e) => updateSetting('grayscale', parseInt(e.target.value))}
                        className="w-full accent-[#8B5CF6] cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                        <span>Sepia (Vintage)</span>
                        <span className="text-[#22D3EE]">{settings.sepia}%</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={settings.sepia}
                        onChange={(e) => updateSetting('sepia', parseInt(e.target.value))}
                        className="w-full accent-[#8B5CF6] cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Rotate and Flip Actions */}
                  <div className="pt-3 border-t border-white/10 flex items-center gap-2">
                    <button
                      onClick={() => {
                        const next = ((settings.rotation + 90) % 360) as 0 | 90 | 180 | 270;
                        updateSetting('rotation', next);
                      }}
                      className="flex-1 py-2.5 rounded-xl border border-white/10 bg-[#0E1425] text-[#CBD5E1] text-xs font-bold hover:bg-[#172139] transition-colors"
                    >
                      Rotate 90°
                    </button>
                    <button
                      onClick={() => updateSetting('flipH', !settings.flipH)}
                      className={`flex-1 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                        settings.flipH ? 'bg-[#8B5CF6]/20 text-[#22D3EE] border-[#8B5CF6]/40' : 'border-white/10 bg-[#0E1425] text-[#CBD5E1] hover:bg-[#172139]'
                      }`}
                    >
                      Flip Horizontal
                    </button>
                  </div>
                </div>
              )}

              {/* Crop Presets Tab */}
              {activeTab === 'crop' && (
                <div className="space-y-4">
                  <label className="text-xs font-bold uppercase tracking-wider text-[#A6B2C8]">
                    Social Media Aspect Ratios
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    {[
                      { id: 'original', name: 'Original', desc: 'No crop' },
                      { id: '1:1', name: 'Square 1:1', desc: 'Instagram Feed' },
                      { id: '4:5', name: 'Portrait 4:5', desc: 'Instagram Post' },
                      { id: '9:16', name: 'Vertical 9:16', desc: 'Stories & TikTok' },
                      { id: '16:9', name: 'Landscape 16:9', desc: 'YouTube & Web' },
                    ].map((c) => (
                      <button
                        key={c.id}
                        onClick={() => updateSetting('cropPreset', c.id as ImageEditorSettings['cropPreset'])}
                        className={`p-3 rounded-2xl border text-left transition-all ${
                          settings.cropPreset === c.id
                            ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6]/20 to-[#06B6D4]/20 text-white shadow-lg ring-1 ring-[#22D3EE]/50'
                            : 'border-white/10 hover:bg-[#172139] text-[#CBD5E1] bg-[#0E1425]'
                        }`}
                      >
                        <div className="font-bold text-xs text-white">{c.name}</div>
                        <div className="text-[11px] text-[#A6B2C8]">{c.desc}</div>
                      </button>
                    ))}
                  </div>

                  {/* Border Options */}
                  <div className="pt-3 border-t border-white/10 space-y-3">
                    <label className="text-xs font-bold uppercase tracking-wider text-[#A6B2C8]">
                      Border Frame
                    </label>
                    <div className="flex items-center gap-3">
                      <div className="flex-1">
                        <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                          <span>Border Width</span>
                          <span className="text-[#22D3EE]">{settings.borderWidth}px</span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="40"
                          value={settings.borderWidth}
                          onChange={(e) => updateSetting('borderWidth', parseInt(e.target.value))}
                          className="w-full accent-[#8B5CF6] cursor-pointer"
                        />
                      </div>
                      <input
                        type="color"
                        value={settings.borderColor}
                        onChange={(e) => updateSetting('borderColor', e.target.value)}
                        className="w-10 h-10 rounded-xl cursor-pointer border border-white/10 bg-transparent p-1 shrink-0"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Text Overlay Tab */}
              {activeTab === 'text' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-[#A6B2C8] mb-1">Overlay Caption</label>
                    <input
                      type="text"
                      placeholder="e.g. Summer Special 50% Off"
                      value={settings.textOverlay?.text || ''}
                      onChange={(e) =>
                        updateSetting('textOverlay', {
                          ...settings.textOverlay!,
                          text: e.target.value,
                        })
                      }
                      className="w-full px-4 py-2.5 rounded-xl border border-white/10 bg-[#0E1425] text-[#F8FAFC] placeholder-[#A6B2C8]/50 text-sm focus:ring-2 focus:ring-[#8B5CF6]/50 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-[#A6B2C8] mb-1">Text Color</label>
                      <input
                        type="color"
                        value={settings.textOverlay?.color || '#ffffff'}
                        onChange={(e) =>
                          updateSetting('textOverlay', {
                            ...settings.textOverlay!,
                            color: e.target.value,
                          })
                        }
                        className="w-full h-10 rounded-xl cursor-pointer border border-white/10 bg-transparent p-1"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-[#A6B2C8] mb-1">Badge Color</label>
                      <input
                        type="color"
                        value={settings.textOverlay?.bgColor || '#9333ea'}
                        onChange={(e) =>
                          updateSetting('textOverlay', {
                            ...settings.textOverlay!,
                            bgColor: e.target.value,
                          })
                        }
                        className="w-full h-10 rounded-xl cursor-pointer border border-white/10 bg-transparent p-1"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#A6B2C8] mb-1">Position</label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['top', 'center', 'bottom'] as const).map((pos) => (
                        <button
                          key={pos}
                          onClick={() =>
                            updateSetting('textOverlay', {
                              ...settings.textOverlay!,
                              position: pos,
                            })
                          }
                          className={`py-2 rounded-xl text-xs font-bold capitalize border transition-all ${
                            settings.textOverlay?.position === pos
                              ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md'
                              : 'bg-[#0E1425] text-[#CBD5E1] border-white/10 hover:bg-[#172139]'
                          }`}
                        >
                          {pos}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Watermark Tab */}
              {activeTab === 'watermark' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-bold text-[#F8FAFC]">Add Watermark</div>
                      <div className="text-[11px] text-[#A6B2C8]">Protect your intellectual property</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.watermark?.enabled || false}
                      onChange={(e) =>
                        updateSetting('watermark', {
                          ...settings.watermark!,
                          enabled: e.target.checked,
                        })
                      }
                      className="w-5 h-5 accent-[#8B5CF6] rounded cursor-pointer"
                    />
                  </div>

                  {settings.watermark?.enabled && (
                    <div className="space-y-3 pt-2">
                      <div>
                        <label className="block text-xs font-bold text-[#A6B2C8] mb-1">Watermark Text</label>
                        <input
                          type="text"
                          value={settings.watermark?.text || ''}
                          onChange={(e) =>
                            updateSetting('watermark', {
                              ...settings.watermark!,
                              text: e.target.value,
                            })
                          }
                          className="w-full px-4 py-2.5 rounded-xl border border-white/10 bg-[#0E1425] text-[#F8FAFC] placeholder-[#A6B2C8]/50 text-sm focus:ring-2 focus:ring-[#8B5CF6]/50 focus:outline-none"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                          <span>Opacity</span>
                          <span className="text-[#22D3EE]">{Math.round((settings.watermark?.opacity || 0.6) * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          min="0.1"
                          max="1.0"
                          step="0.05"
                          value={settings.watermark?.opacity || 0.6}
                          onChange={(e) =>
                            updateSetting('watermark', {
                              ...settings.watermark!,
                              opacity: parseFloat(e.target.value),
                            })
                          }
                          className="w-full accent-[#8B5CF6] cursor-pointer"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Export Format Tab */}
              {activeTab === 'export' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-[#A6B2C8] mb-1">Format</label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'image/webp', label: 'WebP (Best)' },
                        { id: 'image/jpeg', label: 'JPEG' },
                        { id: 'image/png', label: 'PNG' },
                      ].map((fmt) => (
                        <button
                          key={fmt.id}
                          onClick={() => updateSetting('exportFormat', fmt.id as ImageEditorSettings['exportFormat'])}
                          className={`py-2.5 rounded-xl text-xs font-bold border transition-all ${
                            settings.exportFormat === fmt.id
                              ? 'border-[#22D3EE] bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md'
                              : 'bg-[#0E1425] text-[#CBD5E1] border-white/10 hover:bg-[#172139]'
                          }`}
                        >
                          {fmt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs font-bold text-[#A6B2C8]">
                      <span>Quality</span>
                      <span className="text-[#22D3EE]">{Math.round(settings.quality * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="0.3"
                      max="1.0"
                      step="0.02"
                      value={settings.quality}
                      onChange={(e) => updateSetting('quality', parseFloat(e.target.value))}
                      className="w-full accent-[#8B5CF6] cursor-pointer"
                    />
                  </div>
                </div>
              )}

              {/* Bottom Download Button */}
              <button
                onClick={handleDownload}
                disabled={!processedResult}
                className="w-full py-4 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-90 disabled:opacity-50 text-white font-extrabold rounded-2xl shadow-lg shadow-[#8B5CF6]/20 transition-all text-sm cursor-pointer transform active:scale-98"
              >
                Save & Download Photo
              </button>

            </div>
          </div>

        </div>
      )}

    </div>
  );
};
