import { ImageEditorSettings } from '../types/media';

export interface ProcessedImageResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  size: number;
  filename: string;
}

export async function processImage(
  imageSource: File | Blob | string,
  settings: ImageEditorSettings,
  originalFilename: string = 'image.jpg',
  cachedImg?: HTMLImageElement | null
): Promise<ProcessedImageResult> {
  return new Promise((resolve, reject) => {
    let createdObjectUrl: string | null = null;
    const renderLoadedImg = (img: HTMLImageElement) => {
      try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas 2D context is unavailable.');
        }

        let srcX = 0;
        let srcY = 0;
        let srcW = img.naturalWidth;
        let srcH = img.naturalHeight;

        // Apply Crop Presets if not 'original'
        if (settings.cropPreset === '1:1') {
          const side = Math.min(srcW, srcH);
          srcX = (srcW - side) / 2;
          srcY = (srcH - side) / 2;
          srcW = side;
          srcH = side;
        } else if (settings.cropPreset === '9:16') {
          const targetRatio = 9 / 16;
          const currentRatio = srcW / srcH;
          if (currentRatio > targetRatio) {
            srcW = srcH * targetRatio;
            srcX = (img.naturalWidth - srcW) / 2;
          } else {
            srcH = srcW / targetRatio;
            srcY = (img.naturalHeight - srcH) / 2;
          }
        } else if (settings.cropPreset === '4:5') {
          const targetRatio = 4 / 5;
          const currentRatio = srcW / srcH;
          if (currentRatio > targetRatio) {
            srcW = srcH * targetRatio;
            srcX = (img.naturalWidth - srcW) / 2;
          } else {
            srcH = srcW / targetRatio;
            srcY = (img.naturalHeight - srcH) / 2;
          }
        } else if (settings.cropPreset === '16:9') {
          const targetRatio = 16 / 9;
          const currentRatio = srcW / srcH;
          if (currentRatio > targetRatio) {
            srcW = srcH * targetRatio;
            srcX = (img.naturalWidth - srcW) / 2;
          } else {
            srcH = srcW / targetRatio;
            srcY = (img.naturalHeight - srcH) / 2;
          }
        }

        // Handle rotation dimensions
        const isRotated90or270 = settings.rotation === 90 || settings.rotation === 270;
        canvas.width = isRotated90or270 ? srcH : srcW;
        canvas.height = isRotated90or270 ? srcW : srcH;

        ctx.save();

        // Transforms: Rotation & Flipping
        ctx.translate(canvas.width / 2, canvas.height / 2);
        if (settings.rotation !== 0) {
          ctx.rotate((settings.rotation * Math.PI) / 180);
        }
        ctx.scale(settings.flipH ? -1 : 1, settings.flipV ? -1 : 1);

        // Apply filters only when non-default (skipping canvas filter pipeline is dramatically faster)
        const hasFilters =
          settings.brightness !== 0 ||
          settings.contrast !== 0 ||
          settings.saturation !== 0 ||
          settings.blur !== 0 ||
          settings.grayscale !== 0 ||
          settings.sepia !== 0 ||
          settings.invert !== 0;

        if (hasFilters) {
          const b = 100 + settings.brightness;
          const c = 100 + settings.contrast;
          const s = 100 + settings.saturation;
          const bl = settings.blur;
          const gr = settings.grayscale;
          const sep = settings.sepia;
          const inv = settings.invert;
          ctx.filter = `brightness(${b}%) contrast(${c}%) saturate(${s}%) blur(${bl}px) grayscale(${gr}%) sepia(${sep}%) invert(${inv}%)`;
        } else {
          ctx.filter = 'none';
        }

        // Draw cropped image segment centered
        ctx.drawImage(
          img,
          srcX,
          srcY,
          srcW,
          srcH,
          -srcW / 2,
          -srcH / 2,
          srcW,
          srcH
        );

        ctx.restore();

        // Reset filter for overlays
        ctx.filter = 'none';

        // Add Border if specified
        if (settings.borderWidth > 0) {
          ctx.lineWidth = settings.borderWidth;
          ctx.strokeStyle = settings.borderColor;
          ctx.strokeRect(
            settings.borderWidth / 2,
            settings.borderWidth / 2,
            canvas.width - settings.borderWidth,
            canvas.height - settings.borderWidth
          );
        }

        // Add Text Overlay
        if (settings.textOverlay && settings.textOverlay.text.trim()) {
          const { text, fontSize, color, bgColor, position } = settings.textOverlay;
          ctx.font = `bold ${fontSize}px 'Poppins', sans-serif`;
          ctx.textAlign = 'center';

          const textMetrics = ctx.measureText(text);
          const padding = 14;
          const boxWidth = textMetrics.width + padding * 2;
          const boxHeight = fontSize * 1.4;

          let yPos = canvas.height / 2;
          if (position === 'top') yPos = boxHeight + 20;
          if (position === 'bottom') yPos = canvas.height - boxHeight - 20;

          // Draw background badge
          if (bgColor && bgColor !== 'transparent') {
            ctx.fillStyle = bgColor;
            ctx.beginPath();
            ctx.roundRect(
              (canvas.width - boxWidth) / 2,
              yPos - boxHeight / 2 - fontSize * 0.25,
              boxWidth,
              boxHeight,
              8
            );
            ctx.fill();
          }

          // Draw text
          ctx.fillStyle = color;
          ctx.fillText(text, canvas.width / 2, yPos + fontSize * 0.1);
        }

        // Add Watermark if enabled
        if (settings.watermark && settings.watermark.enabled && settings.watermark.text) {
          ctx.save();
          ctx.globalAlpha = settings.watermark.opacity;
          ctx.font = `600 ${Math.max(16, canvas.width * 0.03)}px 'Poppins', sans-serif`;
          ctx.fillStyle = '#ffffff';
          ctx.shadowColor = 'rgba(0,0,0,0.6)';
          ctx.shadowBlur = 6;
          ctx.textAlign = 'right';
          ctx.fillText(
            settings.watermark.text,
            canvas.width - 24,
            canvas.height - 24
          );
          ctx.restore();
        }

        // Export to Blob
        canvas.toBlob(
          (blob) => {
            if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
            if (!blob) {
              return reject(new Error('Failed to generate image blob.'));
            }
            const dataUrl = URL.createObjectURL(blob);
            const ext = settings.exportFormat.split('/')[1];
            const base = originalFilename.substring(0, originalFilename.lastIndexOf('.')) || originalFilename;
            const filename = `${base}_edited.${ext}`;

            resolve({
              blob,
              dataUrl,
              width: canvas.width,
              height: canvas.height,
              size: blob.size,
              filename,
            });
          },
          settings.exportFormat,
          settings.quality
        );
      } catch (err) {
        if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
        reject(err);
      }
    };

    if (cachedImg && cachedImg.complete && cachedImg.naturalWidth > 0) {
      renderLoadedImg(cachedImg);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => renderLoadedImg(img);
    img.onerror = () => {
      if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
      reject(new Error('Failed to load image source.'));
    };

    if (typeof imageSource === 'string') {
      img.src = imageSource;
    } else {
      createdObjectUrl = URL.createObjectURL(imageSource);
      img.src = createdObjectUrl;
    }
  });
}

// Compress image single or batch helper
export async function compressSingleImage(
  file: File,
  options: {
    format: 'image/jpeg' | 'image/webp' | 'image/png' | 'original';
    quality: number;
    maxWidth?: number;
    scalePercent?: number;
    targetSizeKB?: number;
  }
): Promise<{
  blob: Blob;
  size: number;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  filename: string;
  mimeType: string;
}> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.src = objectUrl;

    img.onload = async () => {
      try {
        const originalWidth = img.naturalWidth || img.width || 1200;
        const originalHeight = img.naturalHeight || img.height || 800;
        let width = originalWidth;
        let height = originalHeight;

        if (options.scalePercent && options.scalePercent < 100) {
          width = Math.max(32, Math.round(width * (options.scalePercent / 100)));
          height = Math.max(32, Math.round(height * (options.scalePercent / 100)));
        }

        if (options.maxWidth && options.maxWidth > 0 && width > options.maxWidth) {
          const ratio = options.maxWidth / width;
          width = options.maxWidth;
          height = Math.max(32, Math.round(height * ratio));
        }

        // Determine initial effective output mimeType
        let targetMime: 'image/jpeg' | 'image/webp' | 'image/png' = 'image/webp';
        if (options.format === 'original') {
          if (file.type === 'image/jpeg' || file.type === 'image/jpg') {
            targetMime = 'image/jpeg';
          } else if (file.type === 'image/png') {
            targetMime = options.quality < 0.9 || (options.targetSizeKB && options.targetSizeKB > 0) ? 'image/webp' : 'image/png';
          } else {
            targetMime = 'image/webp';
          }
        } else {
          targetMime = options.format;
        }

        // Reuse one canvas across quality iterations to avoid DOM/GC overhead
        const workCanvas = document.createElement('canvas');
        const workCtx = workCanvas.getContext('2d');
        if (!workCtx) {
          throw new Error('Unable to create canvas context');
        }
        let lastRenderedKey = '';

        const encodeAtQuality = (
          q: number,
          w: number,
          h: number,
          mime: 'image/jpeg' | 'image/webp' | 'image/png' = targetMime
        ): Promise<Blob> => {
          return new Promise((resBlob, rejBlob) => {
            const renderKey = `${w}x${h}:${mime}`;
            if (lastRenderedKey !== renderKey) {
              if (workCanvas.width !== w) workCanvas.width = w;
              if (workCanvas.height !== h) workCanvas.height = h;
              if (mime === 'image/jpeg') {
                workCtx.fillStyle = '#FFFFFF';
                workCtx.fillRect(0, 0, w, h);
              } else {
                workCtx.clearRect(0, 0, w, h);
              }
              workCtx.drawImage(img, 0, 0, w, h);
              lastRenderedKey = renderKey;
            }
            workCanvas.toBlob(
              (b) => (b ? resBlob(b) : rejBlob(new Error('Compression failed'))),
              mime,
              q
            );
          });
        };

        let finalBlob = await encodeAtQuality(options.quality, width, height, targetMime);

        // If user specified a desired targetSizeKB, search quality and dimensions iteratively to fit under targetBytes
        if (options.targetSizeKB && options.targetSizeKB > 0) {
          const targetBytes = Math.round(options.targetSizeKB * 1024);

          if (finalBlob.size > targetBytes) {
            // Lossless PNG ignores quality; switch to WebP (preserves alpha) so tight KB targets can be achieved
            if (targetMime === 'image/png') {
              targetMime = 'image/webp';
              finalBlob = await encodeAtQuality(Math.min(0.88, options.quality), width, height, targetMime);
            }

            const binarySearchQuality = async (w: number, h: number, maxQ: number): Promise<Blob> => {
              let low = 0.08;
              let high = Math.max(0.12, maxQ);
              let bestUnder: Blob | null = null;
              let smallestSeen = await encodeAtQuality(high, w, h, targetMime);
              if (smallestSeen.size <= targetBytes) {
                return smallestSeen;
              }
              for (let step = 0; step < 6; step++) {
                const mid = (low + high) / 2;
                const candidate = await encodeAtQuality(mid, w, h, targetMime);
                if (candidate.size < smallestSeen.size) smallestSeen = candidate;
                if (candidate.size <= targetBytes) {
                  bestUnder = candidate;
                  if (candidate.size >= targetBytes * 0.9) {
                    return candidate;
                  }
                  low = mid;
                } else {
                  high = mid;
                }
              }
              return bestUnder || smallestSeen;
            };

            finalBlob = await binarySearchQuality(width, height, options.quality);

            // Progressive downscale loop if target KB still requires smaller dimensions
            for (let pass = 0; pass < 4 && finalBlob.size > targetBytes; pass++) {
              const shrinkRatio = Math.max(0.45, Math.min(0.88, Math.sqrt(targetBytes / finalBlob.size) * 0.92));
              const nextW = Math.max(64, Math.round(width * shrinkRatio));
              const nextH = Math.max(64, Math.round(height * shrinkRatio));
              if (nextW === width && nextH === height) break;
              width = nextW;
              height = nextH;
              finalBlob = await binarySearchQuality(width, height, 0.86);
            }
          }
        }

        URL.revokeObjectURL(objectUrl);

        const ext = targetMime === 'image/jpeg' ? 'jpg' : targetMime === 'image/png' ? 'png' : 'webp';
        const dotIdx = file.name.lastIndexOf('.');
        const baseName = dotIdx > 0 ? file.name.substring(0, dotIdx) : file.name;

        resolve({
          blob: finalBlob,
          size: finalBlob.size,
          width,
          height,
          originalWidth,
          originalHeight,
          filename: `${baseName}_compressed.${ext}`,
          mimeType: targetMime,
        });
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Failed to load ${file.name}`));
    };
  });
}

// Batch ZIP Creator
export async function createZipArchive(
  files: { filename: string; blob: Blob }[]
): Promise<Blob> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  files.forEach((f) => {
    zip.file(f.filename, f.blob);
  });
  return await zip.generateAsync({ type: 'blob', compression: 'STORE' });
}
