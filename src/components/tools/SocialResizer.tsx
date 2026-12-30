import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { DropZone } from '../common/DropZone';
import { SocialPlatformPreset } from '../../types/media';
import { formatBytes } from '../../services/videoProcessor';
import { saveMediaBlob, saveFileToPhoneGallery, triggerReliableDownload } from '../../services/mediaStorage';
import { buildApiUrl, getCsrfToken } from '../../config/api';

const SOCIAL_PRESETS: SocialPlatformPreset[] = [
  {
    id: 'tiktok-reels-9-16',
    name: 'TikTok / Reels / Shorts (9:16)',
    platform: 'TikTok',
    width: 1080,
    height: 1920,
    aspectRatio: '9:16',
    recommendedSizeMB: 25,
    description: 'Full-screen vertical format for TikTok, Instagram Reels, YouTube Shorts, and Stories.',
  },
  {
    id: 'ig-square-1-1',
    name: 'Instagram / Facebook Square (1:1)',
    platform: 'Instagram',
    width: 1080,
    height: 1080,
    aspectRatio: '1:1',
    recommendedSizeMB: 8,
    description: 'Classic square post for Instagram feed, Facebook carousel, and LinkedIn feed.',
  },
  {
    id: 'ig-portrait-4-5',
    name: 'Instagram / Facebook Portrait (4:5)',
    platform: 'Instagram',
    width: 1080,
    height: 1350,
    aspectRatio: '4:5',
    recommendedSizeMB: 10,
    description: 'High-engagement vertical feed post for Instagram and Facebook mobile feeds.',
  },
  {
    id: 'yt-landscape-16-9',
    name: 'YouTube / X Widescreen (16:9)',
    platform: 'YouTube',
    width: 1920,
    height: 1080,
    aspectRatio: '16:9',
    recommendedSizeMB: 50,
    description: 'Standard Full HD 1080p widescreen for YouTube videos, X/Twitter videos, and thumbnails.',
  },
  {
    id: 'threads-portrait-3-4',
    name: 'Threads / RedNote Portrait (3:4)',
    platform: 'Instagram',
    width: 1080,
    height: 1440,
    aspectRatio: '3:4',
    recommendedSizeMB: 12,
    description: 'Tall 3:4 portrait aspect ratio popular on Threads, RedNote, and modern photography feeds.',
  },
  {
    id: 'pinterest-pin-2-3',
    name: 'Pinterest Standard Pin (2:3)',
    platform: 'Pinterest',
    width: 1000,
    height: 1500,
    aspectRatio: '2:3',
    recommendedSizeMB: 10,
    description: 'Optimal 2:3 vertical pin dimensions for Pinterest boards and idea pins.',
  },
  {
    id: 'classic-video-4-3',
    name: 'Classic Social Landscape (4:3)',
    platform: 'Facebook',
    width: 1440,
    height: 1080,
    aspectRatio: '4:3',
    recommendedSizeMB: 20,
    description: 'Classic 4:3 landscape format for social presentations and retro video clips.',
  },
  {
    id: 'fb-link-share-191-1',
    name: 'Facebook / X / LinkedIn Card (1.91:1)',
    platform: 'Facebook',
    width: 1200,
    height: 630,
    aspectRatio: '1.91:1',
    recommendedSizeMB: 5,
    description: 'Universal social share card for Facebook, X (Twitter), and LinkedIn feed posts.',
  },
  {
    id: 'whatsapp-status-9-16',
    name: 'WhatsApp Status HD (9:16)',
    platform: 'WhatsApp',
    width: 720,
    height: 1280,
    aspectRatio: '9:16',
    recommendedSizeMB: 15,
    description: 'Fast-loading 720p vertical format optimized for WhatsApp Status updates.',
  },
  {
    id: 'cinema-ultrawide-21-9',
    name: 'Cinematic Ultrawide (21:9)',
    platform: 'YouTube',
    width: 1920,
    height: 820,
    aspectRatio: '21:9',
    recommendedSizeMB: 30,
    description: 'Widescreen cinema aspect ratio for trailers, banners, and widescreen social headers.',
  },
];

const QUICK_ASPECT_RATIOS = [
  { label: '9:16 Vertical', ratio: '9:16', width: 1080, height: 1920, presetId: 'tiktok-reels-9-16' },
  { label: '1:1 Square', ratio: '1:1', width: 1080, height: 1080, presetId: 'ig-square-1-1' },
  { label: '4:5 Portrait', ratio: '4:5', width: 1080, height: 1350, presetId: 'ig-portrait-4-5' },
  { label: '16:9 Landscape', ratio: '16:9', width: 1920, height: 1080, presetId: 'yt-landscape-16-9' },
  { label: '3:4 Portrait', ratio: '3:4', width: 1080, height: 1440, presetId: 'threads-portrait-3-4' },
  { label: '2:3 Pin', ratio: '2:3', width: 1000, height: 1500, presetId: 'pinterest-pin-2-3' },
  { label: '4:3 Classic', ratio: '4:3', width: 1440, height: 1080, presetId: 'classic-video-4-3' },
  { label: '1.91:1 Share', ratio: '1.91:1', width: 1200, height: 630, presetId: 'fb-link-share-191-1' },
  { label: '21:9 Cinema', ratio: '21:9', width: 1920, height: 820, presetId: 'cinema-ultrawide-21-9' },
];

export const SocialResizer: React.FC = () => {
  const { addToast, addJob, authToken } = useApp();

  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaType, setMediaType] = useState<'image' | 'video'>('image');
  const [sourcePreviewUrl, setSourcePreviewUrl] = useState<string | null>(null);
  const [originalDimensions, setOriginalDimensions] = useState<{ width: number; height: number } | null>(null);

  const [selectedPreset, setSelectedPreset] = useState<SocialPlatformPreset>(SOCIAL_PRESETS[0]);
  const [useCustomSize, setUseCustomSize] = useState(false);
  const [customWidth, setCustomWidth] = useState(1080);
  const [customHeight, setCustomHeight] = useState(1920);

  const [fitMode, setFitMode] = useState<'blur' | 'cover' | 'contain'>('blur');
  const [bgColor, setBgColor] = useState('#000000');
  const [imageFormat, setImageFormat] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');

  // Resized outputs
  const [resizedImageUrl, setResizedImageUrl] = useState<string | null>(null);
  const [resizedImageBlob, setResizedImageBlob] = useState<Blob | null>(null);
  const [resizedImageSize, setResizedImageSize] = useState<number>(0);

  const [resizedVideoUrl, setResizedVideoUrl] = useState<string | null>(null);
  const [resizedVideoBlob, setResizedVideoBlob] = useState<Blob | null>(null);
  const [resizedVideoServerUrl, setResizedVideoServerUrl] = useState<string | null>(null);
  const [resizedVideoSize, setResizedVideoSize] = useState<number>(0);
  const [videoPosterUrl, setVideoPosterUrl] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStep, setProcessingStep] = useState('');
  const [resizeProgress, setResizeProgress] = useState<number>(0);

  const prevImageUrlRef = useRef<string | null>(null);
  const prevVideoUrlRef = useRef<string | null>(null);
  const decodedImgCacheRef = useRef<{ url: string; img: HTMLImageElement } | null>(null);

  const targetWidth = useCustomSize
    ? Math.max(120, Math.min(3840, Math.round(customWidth / 2) * 2))
    : selectedPreset.width;
  const targetHeight = useCustomSize
    ? Math.max(120, Math.min(3840, Math.round(customHeight / 2) * 2))
    : selectedPreset.height;

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      if (sourcePreviewUrl) URL.revokeObjectURL(sourcePreviewUrl);
      if (prevImageUrlRef.current) URL.revokeObjectURL(prevImageUrlRef.current);
      if (prevVideoUrlRef.current) URL.revokeObjectURL(prevVideoUrlRef.current);
    };
  }, [sourcePreviewUrl]);

  const handleFilesSelected = (files: File[]) => {
    if (files.length === 0) return;
    const file = files[0];

    const isVid =
      file.type.startsWith('video/') ||
      /\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(file.name);
    const isImg =
      file.type.startsWith('image/') ||
      /\.(jpg|jpeg|png|webp|gif|bmp|avif)$/i.test(file.name);

    if (!isVid && !isImg) {
      addToast('error', 'Unsupported file format', 'Please upload an image (JPG, PNG, WebP) or video (MP4, WebM, MOV).');
      return;
    }

    if (sourcePreviewUrl) URL.revokeObjectURL(sourcePreviewUrl);
    if (prevImageUrlRef.current) {
      URL.revokeObjectURL(prevImageUrlRef.current);
      prevImageUrlRef.current = null;
    }
    if (prevVideoUrlRef.current) {
      URL.revokeObjectURL(prevVideoUrlRef.current);
      prevVideoUrlRef.current = null;
    }

    const objUrl = URL.createObjectURL(file);
    setMediaFile(file);
    setMediaType(isVid ? 'video' : 'image');
    setSourcePreviewUrl(objUrl);
    setResizedImageUrl(null);
    setResizedImageBlob(null);
    setResizedVideoUrl(null);
    setResizedVideoBlob(null);
    setResizedVideoServerUrl(null);
    setResizedVideoSize(0);
    setVideoPosterUrl(null);
    setResizeProgress(0);
    setOriginalDimensions(null);
    decodedImgCacheRef.current = null;

    if (isVid) {
      const tempVid = document.createElement('video');
      tempVid.preload = 'metadata';
      tempVid.muted = true;
      tempVid.playsInline = true;
      tempVid.src = objUrl;
      tempVid.onloadedmetadata = () => {
        setOriginalDimensions({
          width: tempVid.videoWidth || 1280,
          height: tempVid.videoHeight || 720,
        });
        tempVid.currentTime = Math.min(0.25, (tempVid.duration || 1) * 0.1);
      };
      tempVid.onseeked = () => {
        try {
          const pw = 180;
          const ph = Math.max(100, Math.round((pw * (tempVid.videoHeight || 720)) / Math.max(1, tempVid.videoWidth || 1280)));
          const c = document.createElement('canvas');
          c.width = pw;
          c.height = ph;
          const ctx = c.getContext('2d');
          if (ctx) {
            ctx.drawImage(tempVid, 0, 0, pw, ph);
            setVideoPosterUrl(c.toDataURL('image/jpeg', 0.65));
          }
        } catch {
          // ignore thumbnail fallback
        }
      };
      addToast('info', 'Video loaded for resizing', 'Choose any social aspect ratio and click Resize & Export Video.');
    } else {
      const tempImg = new Image();
      tempImg.onload = () => {
        decodedImgCacheRef.current = { url: objUrl, img: tempImg };
        setOriginalDimensions({
          width: tempImg.naturalWidth || tempImg.width,
          height: tempImg.naturalHeight || tempImg.height,
        });
      };
      tempImg.src = objUrl;
    }
  };

  // Clear previously rendered video whenever target dimensions or fitMode change
  useEffect(() => {
    if (mediaType === 'video' && (resizedVideoUrl || resizedVideoServerUrl)) {
      setResizedVideoUrl(null);
      setResizedVideoBlob(null);
      setResizedVideoServerUrl(null);
      setResizedVideoSize(0);
    }
  }, [targetWidth, targetHeight, fitMode, bgColor, mediaType]);

  // Automatic real-time canvas rendering for Images (cached image + fast 160px offscreen blur buffer)
  useEffect(() => {
    if (!mediaFile || mediaType !== 'image' || !sourcePreviewUrl) return;

    let cancelled = false;
    const renderResizedImage = async () => {
      setIsProcessing(true);
      try {
        let img =
          decodedImgCacheRef.current?.url === sourcePreviewUrl
            ? decodedImgCacheRef.current.img
            : null;

        if (!img) {
          img = new Image();
          await new Promise<void>((resolve, reject) => {
            img!.onload = () => resolve();
            img!.onerror = () => reject(new Error('Failed to decode image'));
            img!.src = sourcePreviewUrl;
          });
          decodedImgCacheRef.current = { url: sourcePreviewUrl, img };
        }

        if (cancelled) return;

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d', { alpha: imageFormat === 'image/png' });
        if (!ctx) throw new Error('Canvas context unavailable');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        // Fill base background color
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const targetRatio = canvas.width / canvas.height;
        const imgW = img.naturalWidth || img.width;
        const imgH = img.naturalHeight || img.height;
        const imgRatio = imgW / Math.max(1, imgH);

        if (fitMode === 'cover') {
          let drawW = canvas.width;
          let drawH = canvas.height;
          let offsetX = 0;
          let offsetY = 0;

          if (imgRatio > targetRatio) {
            drawW = canvas.height * imgRatio;
            offsetX = (canvas.width - drawW) / 2;
          } else {
            drawH = canvas.width / imgRatio;
            offsetY = (canvas.height - drawH) / 2;
          }
          ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
        } else if (fitMode === 'contain') {
          let drawW = canvas.width;
          let drawH = canvas.height;
          let offsetX = 0;
          let offsetY = 0;

          if (imgRatio > targetRatio) {
            drawH = canvas.width / imgRatio;
            offsetY = (canvas.height - drawH) / 2;
          } else {
            drawW = canvas.height * imgRatio;
            offsetX = (canvas.width - drawW) / 2;
          }
          ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
        } else if (fitMode === 'blur') {
          // 1. Fast offscreen 160px blur buffer (>100x faster than full-res 36px Gaussian convolution)
          const blurW = 160;
          const blurH = Math.max(90, Math.round((blurW * canvas.height) / canvas.width));
          const blurCanvas = document.createElement('canvas');
          blurCanvas.width = blurW;
          blurCanvas.height = blurH;
          const bCtx = blurCanvas.getContext('2d', { alpha: false });
          if (bCtx) {
            bCtx.filter = 'blur(8px) brightness(0.68)';
            let bgW = blurW;
            let bgH = blurH;
            if (imgRatio > targetRatio) {
              bgW = blurH * imgRatio;
            } else {
              bgH = blurW / imgRatio;
            }
            bCtx.drawImage(img, (blurW - bgW) / 2 - 8, (blurH - bgH) / 2 - 8, bgW + 16, bgH + 16);
            ctx.drawImage(blurCanvas, 0, 0, canvas.width, canvas.height);
          }

          // 2. Centered sharp foreground image
          let drawW = canvas.width;
          let drawH = canvas.height;
          let offsetX = 0;
          let offsetY = 0;

          if (imgRatio > targetRatio) {
            drawH = canvas.width / imgRatio;
            offsetY = (canvas.height - drawH) / 2;
          } else {
            drawW = canvas.height * imgRatio;
            offsetX = (canvas.width - drawW) / 2;
          }
          ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
        }

        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Failed to encode resized image'))),
            imageFormat,
            0.9
          );
        });

        if (cancelled) return;
        if (prevImageUrlRef.current) {
          URL.revokeObjectURL(prevImageUrlRef.current);
        }
        const newUrl = URL.createObjectURL(blob);
        prevImageUrlRef.current = newUrl;
        setResizedImageUrl(newUrl);
        setResizedImageBlob(blob);
        setResizedImageSize(blob.size);
      } catch (err) {
        console.error(err);
        addToast('error', 'Failed to resize image');
      } finally {
        if (!cancelled) setIsProcessing(false);
      }
    };

    const timer = setTimeout(renderResizedImage, 45);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mediaFile, mediaType, sourcePreviewUrl, targetWidth, targetHeight, fitMode, bgColor, imageFormat, addToast]);

  // Download Resized Image
  const handleDownloadImage = async () => {
    if (!resizedImageBlob || !mediaFile) return;

    const ext = imageFormat === 'image/png' ? 'png' : imageFormat === 'image/webp' ? 'webp' : 'jpg';
    const baseName = mediaFile.name.replace(/\.[^/.]+$/, '') || 'social_image';
    const outName = `${baseName}_${targetWidth}x${targetHeight}.${ext}`;
    const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    await saveMediaBlob(jobId, resizedImageBlob, {
      filename: outName,
      mimeType: imageFormat,
      title: outName,
    });

    addJob({
      id: jobId,
      name: outName,
      type: 'social-resize',
      originalSize: mediaFile.size,
      processedSize: resizedImageSize,
      mimeType: imageFormat,
      status: 'completed',
      progress: 100,
      downloadUrl: resizedImageUrl || undefined,
      fileName: outName,
    });

    const ok = await triggerReliableDownload({
      blob: resizedImageBlob,
      filename: outName,
      mimeType: imageFormat,
    });

    if (ok) {
      addToast('success', `Saved ${targetWidth}x${targetHeight} image`, `Downloaded ${outName}`);
    } else {
      addToast('error', 'Download Failed', 'Could not start image download. Try Save to Gallery.');
    }
  };

  const handleSaveToGallery = async () => {
    if (!mediaFile) return;
    const baseName = mediaFile.name.replace(/\.[^/.]+$/, '') || 'social_media';

    if (mediaType === 'image' && resizedImageBlob) {
      const ext = imageFormat === 'image/png' ? 'png' : imageFormat === 'image/webp' ? 'webp' : 'jpg';
      const outName = `${baseName}_${targetWidth}x${targetHeight}.${ext}`;
      try {
        const result = await saveFileToPhoneGallery({
          blob: resizedImageBlob,
          filename: outName,
          title: outName,
        });
        addToast(
          'success',
          result === 'shared' ? 'Saved to Gallery / Photos' : 'Saved to Downloads',
          outName
        );
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          addToast('error', 'Save to Gallery Failed', err?.message || 'Unable to save resized image.');
        }
      }
      return;
    }

    if (mediaType === 'video' && resizedVideoBlob) {
      const outName = `${baseName}_${targetWidth}x${targetHeight}.mp4`;
      try {
        const result = await saveFileToPhoneGallery({
          blob: resizedVideoBlob,
          serverUrl: resizedVideoServerUrl || undefined,
          filename: outName,
          title: outName,
        });
        addToast(
          'success',
          result === 'shared' ? 'Saved Video to Gallery / Photos' : 'Saved Video to Downloads',
          outName
        );
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          addToast('error', 'Save to Gallery Failed', err?.message || 'Unable to save resized video.');
        }
      }
    }
  };

  // Resize & Download Video via Async Server FFmpeg Endpoint with real progress + fast fallback
  const handleResizeAndDownloadVideo = async () => {
    if (!mediaFile || mediaType !== 'video') return;

    const baseName = mediaFile.name.replace(/\.[^/.]+$/, '') || 'social_video';
    const outName = `${baseName}_${targetWidth}x${targetHeight}.mp4`;

    // If already resized for current settings, trigger reliable download immediately
    if (resizedVideoBlob) {
      const ok = await triggerReliableDownload({
        blob: resizedVideoBlob,
        serverUrl: resizedVideoServerUrl || undefined,
        filename: outName,
        mimeType: 'video/mp4',
      });
      if (ok) {
        addToast('success', 'Resized MP4 Video Downloaded', `Saved ${outName}`);
      } else {
        addToast('error', 'Download Failed', 'Could not start video download.');
      }
      return;
    }

    let encodeW = targetWidth;
    let encodeH = targetHeight;
    const maxVideoDim = 1280;
    if (Math.max(encodeW, encodeH) > maxVideoDim) {
      const scale = maxVideoDim / Math.max(encodeW, encodeH);
      encodeW = Math.round((encodeW * scale) / 2) * 2;
      encodeH = Math.round((encodeH * scale) / 2) * 2;
    }

    setIsProcessing(true);
    setResizeProgress(4);
    setProcessingStep(`Uploading video to resize (${targetWidth}x${targetHeight})...`);

    try {
      const query = new URLSearchParams({
        width: String(encodeW),
        height: String(encodeH),
        fitMode,
        bgColor,
      });

      const csrfToken = getCsrfToken();

      // 1. Start async FFmpeg resize job with real upload progress (0 -> 25%)
      const startRes = await new Promise<{ status: number; jobId?: string; error?: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', buildApiUrl(`/api/media/resize-video/start?${query.toString()}`), true);
        xhr.withCredentials = true;
        xhr.responseType = 'json';
        xhr.setRequestHeader('Content-Type', mediaFile.type || 'application/octet-stream');
        xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
        if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);
        if (authToken) xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);

        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            const pct = Math.max(2, Math.min(25, Math.round((evt.loaded / evt.total) * 25)));
            setResizeProgress(pct);
            setProcessingStep(`Uploading video (${pct * 4}%)...`);
          }
        };
        xhr.onload = () => {
          const payload = xhr.response && typeof xhr.response === 'object' ? xhr.response : {};
          resolve({ status: xhr.status, jobId: payload.jobId, error: payload.error });
        };
        xhr.onerror = () => reject(new Error('Network error while uploading video.'));
        xhr.send(mediaFile);
      });

      let mp4Blob: Blob;
      let serverDownloadUrl: string | undefined;

      if (startRes.status >= 200 && startRes.status < 300 && startRes.jobId) {
        const jobId = startRes.jobId;
        setResizeProgress(26);
        setProcessingStep(`Turbo-resizing to ${targetWidth}x${targetHeight}...`);

        let completedUrl: string | null = null;
        const startedAt = Date.now();
        while (Date.now() - startedAt < 240_000) {
          await new Promise((r) => setTimeout(r, 250));
          const stRes = await fetch(buildApiUrl(`/api/media/compress-video/status/${encodeURIComponent(jobId)}`), {
            credentials: 'include',
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
          });
          if (!stRes.ok) {
            const errJ = await stRes.json().catch(() => null);
            throw new Error(errJ?.error || `Video resize failed (HTTP ${stRes.status})`);
          }
          const stJson = await stRes.json();
          const mapped = Math.min(95, Math.max(26, 25 + Math.round((Number(stJson.progress) || 0) * 0.7)));
          setResizeProgress(mapped);
          if (stJson.phase) setProcessingStep(stJson.phase);
          if (stJson.status === 'failed') {
            throw new Error(stJson.error || 'Video resize failed.');
          }
          if (stJson.status === 'completed' && stJson.downloadUrl) {
            completedUrl = stJson.downloadUrl;
            break;
          }
        }
        if (!completedUrl) throw new Error('Video resize timed out.');

        setResizeProgress(97);
        setProcessingStep('Downloading resized MP4...');
        serverDownloadUrl = completedUrl;
        const dlRes = await fetch(buildApiUrl(completedUrl), {
          credentials: 'include',
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });
        if (!dlRes.ok) throw new Error('Could not download resized video.');
        const raw = await dlRes.blob();
        mp4Blob = raw.type ? raw : new Blob([raw], { type: 'video/mp4' });
      } else if (startRes.status === 404) {
        // Fallback to sync endpoint if needed
        const response = await fetch(buildApiUrl(`/api/media/resize-video?${query.toString()}`), {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': mediaFile.type || 'application/octet-stream',
            'X-Requested-With': 'XMLHttpRequest',
            ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: mediaFile,
        });
        if (!response.ok) {
          const errData = await response.json().catch(() => null);
          throw new Error(errData?.error || 'Failed to resize video');
        }
        const blob = await response.blob();
        mp4Blob = new Blob([blob], { type: 'video/mp4' });
      } else {
        throw new Error(startRes.error || `Failed to resize video (HTTP ${startRes.status})`);
      }

      if (prevVideoUrlRef.current) {
        URL.revokeObjectURL(prevVideoUrlRef.current);
      }
      const videoUrl = URL.createObjectURL(mp4Blob);
      prevVideoUrlRef.current = videoUrl;
      setResizedVideoUrl(videoUrl);
      setResizedVideoBlob(mp4Blob);
      setResizedVideoServerUrl(serverDownloadUrl || null);
      setResizedVideoSize(mp4Blob.size);
      setResizeProgress(100);

      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      void saveMediaBlob(jobId, mp4Blob, {
        filename: outName,
        mimeType: 'video/mp4',
        title: outName,
      });

      addJob({
        id: jobId,
        name: outName,
        type: 'social-resize',
        originalSize: mediaFile.size,
        processedSize: mp4Blob.size,
        mimeType: 'video/mp4',
        status: 'completed',
        progress: 100,
        downloadUrl: serverDownloadUrl || videoUrl,
        fileName: outName,
      });

      await triggerReliableDownload({
        blob: mp4Blob,
        serverUrl: serverDownloadUrl,
        filename: outName,
        mimeType: 'video/mp4',
      });

      addToast('success', 'Video Resized & Downloaded!', `Exported ${outName} (${formatBytes(mp4Blob.size)})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to resize video right now.';
      addToast('error', 'Video Resize Failed', msg);
    } finally {
      setIsProcessing(false);
      setProcessingStep('');
      setResizeProgress(0);
    }
  };

  const activeAspectLabel = useCustomSize
    ? 'Custom'
    : selectedPreset.aspectRatio;

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 sm:py-12 space-y-8">
      {/* Header */}
      <div className="text-center max-w-3xl mx-auto space-y-3">
        <div className="inline-block px-3.5 py-1 rounded-full bg-pink-500/15 text-pink-300 border border-pink-500/30 text-xs font-bold">
          Universal Social Media Image & Video Resizer
        </div>
        <h1 className="text-3xl sm:text-4xl font-extrabold text-[#F8FAFC] tracking-tight">
          Resize Any Image or Video to Any Social Aspect Ratio
        </h1>
        <p className="text-[#A6B2C8] text-sm sm:text-base">
          Convert photos and videos to 9:16 TikTok/Reels/Shorts, 1:1 Instagram Square, 4:5 Portrait, 16:9 YouTube, 2:3 Pinterest, or any custom dimension with Smart Blur Fill, Crop, or Color Padding.
        </p>
      </div>

      {!mediaFile ? (
        <div className="max-w-2xl mx-auto space-y-6">
          <DropZone
            accept="image/*,video/*"
            maxSizeMB={60}
            onFilesSelected={handleFilesSelected}
            title="Drop Any Image or Video to Resize for Social Media"
            subtitle="Supports JPG, PNG, WebP images and MP4, WebM, MOV videos up to 60 MB"
          />

          {/* Supported Aspect Ratios Overview */}
          <div className="bg-[#121A2D] border border-white/10 rounded-3xl p-6 space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-400">
              All Supported Social Media Aspect Ratios
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
              {QUICK_ASPECT_RATIOS.map((item) => (
                <div
                  key={item.ratio}
                  className="p-3 rounded-xl bg-[#0E1425] border border-white/10 text-center space-y-1"
                >
                  <div className="text-sm font-black text-white">{item.ratio}</div>
                  <div className="text-[11px] font-semibold text-cyan-300">{item.label.split(' ')[1]}</div>
                  <div className="text-[10px] font-mono text-[#A6B2C8]">
                    {item.width}x{item.height}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* LEFT: Aspect Ratio & Platform Selector */}
          <div className="lg:col-span-5 bg-[#121A2D] rounded-3xl p-6 shadow-xl border border-white/10 space-y-6">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="font-bold text-[#F8FAFC] text-sm">1. Choose Aspect Ratio or Platform</h3>
                <p className="text-[11px] text-[#A6B2C8]">
                  Loaded: <span className="text-cyan-300 font-semibold uppercase">{mediaType}</span> ({formatBytes(mediaFile.size)}
                  {originalDimensions ? ` • ${originalDimensions.width}x${originalDimensions.height}` : ''})
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMediaFile(null);
                  setResizedImageUrl(null);
                  setResizedVideoUrl(null);
                }}
                className="text-xs font-bold text-rose-400 hover:text-rose-300 cursor-pointer"
              >
                Change File
              </button>
            </div>

            {/* Quick Aspect Ratio Grid */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-[#A6B2C8] block">
                Quick Aspect Ratios
              </label>
              <div className="grid grid-cols-3 gap-2">
                {QUICK_ASPECT_RATIOS.map((ar) => {
                  const isSelected = !useCustomSize && selectedPreset.aspectRatio === ar.ratio && selectedPreset.id === ar.presetId;
                  return (
                    <button
                      key={ar.ratio}
                      type="button"
                      onClick={() => {
                        setUseCustomSize(false);
                        const found = SOCIAL_PRESETS.find((p) => p.id === ar.presetId) || SOCIAL_PRESETS[0];
                        setSelectedPreset(found);
                      }}
                      className={`p-2.5 rounded-xl border text-center transition cursor-pointer ${
                        isSelected
                          ? 'bg-gradient-to-r from-[#8B5CF6]/30 to-[#06B6D4]/30 border-[#22D3EE] text-white shadow-md'
                          : 'bg-[#0E1425] border-white/10 text-[#CBD5E1] hover:border-white/25'
                      }`}
                    >
                      <div className="text-xs font-black text-white">{ar.ratio}</div>
                      <div className="text-[10px] text-[#A6B2C8] truncate">{ar.label.replace(ar.ratio, '').trim()}</div>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setUseCustomSize(true);
                    setCustomWidth(selectedPreset.width);
                    setCustomHeight(selectedPreset.height);
                  }}
                  className={`p-2.5 rounded-xl border text-center transition cursor-pointer ${
                    useCustomSize
                      ? 'bg-gradient-to-r from-[#8B5CF6]/30 to-[#06B6D4]/30 border-[#22D3EE] text-white shadow-md'
                      : 'bg-[#0E1425] border-white/10 text-[#CBD5E1] hover:border-white/25'
                  }`}
                >
                  <div className="text-xs font-black text-white">Custom</div>
                  <div className="text-[10px] text-[#A6B2C8]">Any W x H</div>
                </button>
              </div>
            </div>

            {/* Custom Width x Height Inputs */}
            {useCustomSize && (
              <div className="p-4 rounded-2xl bg-[#0E1425] border border-cyan-500/40 space-y-3">
                <div className="text-xs font-bold text-cyan-300">Custom Target Dimensions (px)</div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-bold uppercase text-[#A6B2C8] block mb-1">Width (px)</label>
                    <input
                      type="number"
                      min={120}
                      max={3840}
                      step={2}
                      value={customWidth}
                      onChange={(e) => setCustomWidth(Number(e.target.value) || 1080)}
                      className="w-full px-3 py-2 rounded-xl bg-[#080B16] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-[#A6B2C8] block mb-1">Height (px)</label>
                    <input
                      type="number"
                      min={120}
                      max={3840}
                      step={2}
                      value={customHeight}
                      onChange={(e) => setCustomHeight(Number(e.target.value) || 1920)}
                      className="w-full px-3 py-2 rounded-xl bg-[#080B16] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Platform Presets List */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-[#A6B2C8] block">
                Social Media Platform Presets
              </label>
              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {SOCIAL_PRESETS.map((p) => {
                  const isSelected = !useCustomSize && selectedPreset.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setUseCustomSize(false);
                        setSelectedPreset(p);
                      }}
                      className={`w-full p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                        isSelected
                          ? 'border-[#22D3EE] bg-[#8B5CF6]/15 ring-2 ring-[#22D3EE]/20'
                          : 'border-white/10 hover:border-white/20 bg-[#0E1425]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#F8FAFC]">{p.name}</span>
                        <span className="px-2 py-0.5 rounded bg-[#121A2D] border border-white/10 text-[10px] font-mono font-bold text-[#22D3EE]">
                          {p.width}x{p.height}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#A6B2C8] mt-1 leading-relaxed">{p.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* RIGHT: Live Preview Stage & Fit Mode Controls */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-[#121A2D] rounded-3xl p-6 shadow-xl border border-white/10 space-y-6">
              {/* Top Info Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-4">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-cyan-400 block">
                    {useCustomSize ? 'Custom Aspect Ratio' : selectedPreset.name}
                  </span>
                  <h3 className="text-base font-extrabold text-white">
                    Target Output: {targetWidth} x {targetHeight} px ({activeAspectLabel})
                  </h3>
                </div>
                <span className="px-3 py-1 rounded-full bg-white/5 border border-white/10 text-xs font-mono text-[#CBD5E1]">
                  {mediaType === 'video' ? 'MP4 Video Export' : imageFormat.replace('image/', '').toUpperCase() + ' Image Export'}
                </span>
              </div>

              {/* Dynamic Aspect Ratio Preview Stage */}
              <div className="bg-[#080B16] rounded-2xl p-4 sm:p-6 flex items-center justify-center min-h-[380px] border border-white/10 relative overflow-hidden">
                <div
                  style={{
                    aspectRatio: `${targetWidth} / ${targetHeight}`,
                    maxHeight: '440px',
                    maxWidth: '100%',
                    backgroundColor: fitMode === 'contain' ? bgColor : '#000000',
                  }}
                  className="relative rounded-xl overflow-hidden shadow-2xl border border-white/20 flex items-center justify-center w-auto h-full mx-auto"
                >
                  {mediaType === 'image' ? (
                    resizedImageUrl ? (
                      <img
                        src={resizedImageUrl}
                        alt="Resized Social Preview"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <div className="p-8 text-xs text-[#A6B2C8]">Rendering preview...</div>
                    )
                  ) : resizedVideoUrl ? (
                    <video
                      key={resizedVideoUrl}
                      src={resizedVideoUrl}
                      controls
                      autoPlay
                      loop
                      playsInline
                      className="w-full h-full object-contain bg-black"
                    />
                  ) : sourcePreviewUrl ? (
                    /* Live Interactive Video Aspect Ratio Simulation before Encoding */
                    <div
                      style={{
                        aspectRatio: `${targetWidth} / ${targetHeight}`,
                        width: targetWidth >= targetHeight ? '520px' : '270px',
                        maxWidth: '100%',
                        backgroundColor: fitMode === 'contain' ? bgColor : '#000000',
                      }}
                      className="relative w-full h-full overflow-hidden flex items-center justify-center"
                    >
                      {fitMode === 'blur' && videoPosterUrl && (
                        <img
                          src={videoPosterUrl}
                          alt=""
                          className="absolute inset-0 w-full h-full object-cover scale-125 blur-xl brightness-50 pointer-events-none"
                        />
                      )}
                      <video
                        src={sourcePreviewUrl}
                        controls
                        loop
                        autoPlay
                        playsInline
                        className={`relative z-10 w-full h-full ${
                          fitMode === 'cover' ? 'object-cover' : 'object-contain'
                        }`}
                      />
                    </div>
                  ) : null}

                  {isProcessing && (
                    <div className="absolute inset-0 z-20 bg-slate-950/85 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center space-y-3">
                      <div className="w-8 h-8 border-3 border-cyan-400 border-t-transparent rounded-full animate-spin" />
                      <div className="text-xs font-bold text-white">
                        {processingStep || 'Resizing media...'}
                      </div>
                      {resizeProgress > 0 && (
                        <div className="w-48 h-2 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] transition-all duration-150"
                            style={{ width: `${resizeProgress}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Fit Mode & Options */}
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-[#A6B2C8] uppercase tracking-wider block mb-2">
                    2. Aspect Ratio Fit Mode
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    {[
                      { id: 'blur', label: 'Blur Background Fill', desc: 'Blurred backdrop + full frame' },
                      { id: 'cover', label: 'Crop to Fill', desc: 'Full bleed center crop' },
                      { id: 'contain', label: 'Solid Color Pad', desc: 'Letterbox with solid color' },
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setFitMode(m.id as 'blur' | 'cover' | 'contain')}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          fitMode === m.id
                            ? 'bg-gradient-to-r from-[#8B5CF6]/30 to-[#06B6D4]/30 text-white border-[#22D3EE] shadow-md'
                            : 'bg-[#0E1425] text-[#CBD5E1] border-white/10 hover:border-white/25'
                        }`}
                      >
                        <div className="text-xs font-bold text-white">{m.label}</div>
                        <div className="text-[10px] text-[#A6B2C8] mt-0.5">{m.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {fitMode === 'contain' && (
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-[#0E1425] border border-white/10">
                    <span className="text-xs font-bold text-[#CBD5E1]">Padding Background Color:</span>
                    <div className="flex items-center gap-2">
                      {['#000000', '#FFFFFF', '#0F172A', '#4F46E5', '#EC4899'].map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setBgColor(c)}
                          style={{ backgroundColor: c }}
                          className={`w-7 h-7 rounded-full border-2 cursor-pointer ${
                            bgColor === c ? 'border-[#22D3EE] scale-110' : 'border-white/20'
                          }`}
                          title={c}
                        />
                      ))}
                      <input
                        type="color"
                        value={bgColor}
                        onChange={(e) => setBgColor(e.target.value)}
                        className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent"
                      />
                    </div>
                  </div>
                )}

                {mediaType === 'image' && (
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-[#0E1425] border border-white/10">
                    <span className="text-xs font-bold text-[#CBD5E1]">Image Export Format:</span>
                    <div className="flex items-center gap-2">
                      {(
                        [
                          { id: 'image/jpeg', label: 'JPG' },
                          { id: 'image/png', label: 'PNG' },
                          { id: 'image/webp', label: 'WebP' },
                        ] as const
                      ).map((fmt) => (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => setImageFormat(fmt.id)}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                            imageFormat === fmt.id
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                              : 'bg-[#121A2D] border-white/10 text-[#A6B2C8] hover:text-white'
                          }`}
                        >
                          {fmt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-2 flex flex-col sm:flex-row gap-3">
                {mediaType === 'image' ? (
                  <>
                    <button
                      type="button"
                      onClick={handleDownloadImage}
                      disabled={isProcessing || !resizedImageUrl}
                      className="flex-1 py-4 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-95 text-white font-extrabold rounded-2xl shadow-lg shadow-[#8B5CF6]/25 transition-all text-sm cursor-pointer disabled:opacity-50"
                    >
                      Download Resized Image ({targetWidth}x{targetHeight}
                      {resizedImageSize ? ` • ${formatBytes(resizedImageSize)}` : ''})
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveToGallery}
                      disabled={isProcessing || !resizedImageBlob}
                      className="px-6 py-4 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold rounded-2xl shadow-lg transition-all text-sm cursor-pointer disabled:opacity-50"
                    >
                      Save to Gallery
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleResizeAndDownloadVideo}
                      disabled={isProcessing}
                      className="flex-1 py-4 bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-95 text-white font-extrabold rounded-2xl shadow-lg shadow-[#8B5CF6]/25 transition-all text-sm cursor-pointer disabled:opacity-50"
                    >
                      {isProcessing
                        ? processingStep || 'Resizing Video...'
                        : resizedVideoUrl
                        ? `Download Resized MP4 Video (${targetWidth}x${targetHeight} • ${formatBytes(resizedVideoSize)})`
                        : `Resize & Download MP4 Video (${targetWidth}x${targetHeight})`}
                    </button>
                    {resizedVideoBlob && (
                      <button
                        type="button"
                        onClick={handleSaveToGallery}
                        disabled={isProcessing}
                        className="px-6 py-4 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold rounded-2xl shadow-lg transition-all text-sm cursor-pointer disabled:opacity-50"
                      >
                        Save to Gallery
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
