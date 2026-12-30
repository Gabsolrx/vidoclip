import { apiFetch, buildApiUrl } from '../config/api';

// Persistent client-side IndexedDB media storage for downloaded videos,
// compressed videos, AI generated images, and AI generated videos.

export interface StoredMediaRecord {
  id: string;
  blob: Blob;
  mimeType: string;
  filename: string;
  title?: string;
  thumbnail?: string;
  sizeBytes: number;
  createdAt: number;
}

const DB_NAME = 'vidoclip_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'media_files';

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open media storage.'));
  });
}

export async function saveMediaBlob(
  id: string,
  blob: Blob,
  meta?: {
    filename?: string;
    mimeType?: string;
    title?: string;
    thumbnail?: string;
  }
): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredMediaRecord = {
        id,
        blob,
        mimeType: meta?.mimeType || blob.type || 'application/octet-stream',
        filename: meta?.filename || `vidoclip_${id}`,
        title: meta?.title,
        thumbnail: meta?.thumbnail,
        sizeBytes: blob.size,
        createdAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to save media blob.'));
      };
    });
  } catch (err) {
    console.warn('Media IndexedDB save skipped:', err);
  }
}

export async function getMediaBlob(id: string): Promise<StoredMediaRecord | null> {
  try {
    const db = await openMediaDb();
    return await new Promise<StoredMediaRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredMediaRecord | undefined) || null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('Failed to read media blob.'));
      };
    });
  } catch {
    return null;
  }
}

export async function deleteMediaBlob(id: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore cleanup errors
  }
}

export async function clearAllMediaBlobs(): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore cleanup errors
  }
}

export function inferMimeTypeFromFilename(filename: string, fallback?: string): string {
  if (fallback && fallback !== 'application/octet-stream' && fallback !== '') {
    return fallback;
  }
  const lower = (filename || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.aac')) return 'audio/aac';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.opus')) return 'audio/opus';
  if (lower.endsWith('.zip')) return 'application/zip';
  return 'application/octet-stream';
}

export function dataUrlToBlobSync(dataUrlOrBase64: string, fallbackMime = 'image/png'): Blob {
  if (!dataUrlOrBase64 || dataUrlOrBase64.startsWith('blob:') || /^https?:\/\//i.test(dataUrlOrBase64)) {
    throw new Error('Expected base64 data URI, received URL.');
  }
  const isDataUri = dataUrlOrBase64.startsWith('data:');
  let mime = fallbackMime;
  let b64 = dataUrlOrBase64;
  if (isDataUri) {
    const commaIdx = dataUrlOrBase64.indexOf(',');
    const header = commaIdx > -1 ? dataUrlOrBase64.slice(5, commaIdx) : '';
    const semiIdx = header.indexOf(';');
    if (semiIdx > 0) {
      mime = header.slice(0, semiIdx) || fallbackMime;
    } else if (header && !header.includes('base64')) {
      mime = header;
    }
    b64 = commaIdx > -1 ? dataUrlOrBase64.slice(commaIdx + 1) : '';
  }
  const binary = atob(b64.replace(/\s+/g, ''));
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function isMobileOrEmbeddedBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|wv\)/i.test(ua);
}

function appendDownloadQueryParam(rawUrl: string): string {
  const full = buildApiUrl(rawUrl);
  if (!full || full.startsWith('blob:') || full.startsWith('data:')) return full;
  try {
    const parsed = new URL(full, typeof window !== 'undefined' ? window.location.origin : 'https://vidoclip.com');
    if (parsed.pathname.startsWith('/api/') && !parsed.searchParams.has('download')) {
      parsed.searchParams.set('download', '1');
    }
    return parsed.toString();
  } catch {
    return full.includes('?') ? `${full}&download=1` : `${full}?download=1`;
  }
}

export function triggerUrlDownload(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  // Delay DOM cleanup so iOS Safari / Android Chrome / WebViews don't abort the download prematurely
  setTimeout(() => {
    try {
      link.remove();
    } catch {
      // ignore
    }
  }, 2500);
}

export function triggerBlobDownload(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  triggerUrlDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return url;
}

export async function stageBlobForHttpDownload(
  blob: Blob,
  filename: string,
  mimeType?: string
): Promise<string | null> {
  if (blob.size <= 0 || blob.size > 150 * 1024 * 1024) return null;
  try {
    const safeMime = inferMimeTypeFromFilename(filename, mimeType || blob.type);
    const params = new URLSearchParams({
      filename,
      mimeType: safeMime,
    });
    const res = await apiFetch(`/api/media/stage-download?${params.toString()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
      },
      body: blob,
      timeoutMs: 90_000,
    });
    if (!res.ok) return null;
    const payload = await res.json().catch(() => null);
    if (payload?.downloadUrl) {
      return buildApiUrl(payload.downloadUrl);
    }
    return null;
  } catch {
    return null;
  }
}

export async function triggerReliableDownload(options: {
  blob?: Blob | null;
  dataUrl?: string | null;
  serverUrl?: string | null;
  filename: string;
  mimeType?: string;
}): Promise<boolean> {
  const filename = options.filename || 'vidoclip_media';
  const safeMime = inferMimeTypeFromFilename(filename, options.mimeType || options.blob?.type);

  // Materialize inline data: URI synchronously instead of passing huge data: URIs into <a href>
  let localBlob = options.blob || null;
  if (!localBlob && options.dataUrl && options.dataUrl.startsWith('data:')) {
    try {
      localBlob = dataUrlToBlobSync(options.dataUrl, safeMime);
    } catch {
      localBlob = null;
    }
  }

  const validServerUrl =
    options.serverUrl && !options.serverUrl.startsWith('blob:') && !options.serverUrl.startsWith('data:')
      ? appendDownloadQueryParam(options.serverUrl)
      : null;

  // On mobile/Android/iOS/WebViews, real HTTPS Content-Disposition attachment URLs prevent OS DownloadManager "Download failed" errors
  if (isMobileOrEmbeddedBrowser()) {
    if (validServerUrl) {
      triggerUrlDownload(validServerUrl, filename);
      return true;
    }
    if (localBlob) {
      const stagedUrl = await stageBlobForHttpDownload(localBlob, filename, safeMime);
      if (stagedUrl) {
        triggerUrlDownload(stagedUrl, filename);
        return true;
      }
      triggerBlobDownload(localBlob, filename);
      return true;
    }
  }

  // On desktop browsers, instant local blob download avoids an unnecessary network roundtrip
  if (localBlob) {
    triggerBlobDownload(localBlob, filename);
    return true;
  }

  if (validServerUrl) {
    triggerUrlDownload(validServerUrl, filename);
    return true;
  }

  return false;
}

export async function downloadMediaJob(job: {
  id: string;
  name: string;
  downloadUrl?: string;
}): Promise<boolean> {
  const record = await getMediaBlob(job.id);
  if (record?.blob) {
    return await triggerReliableDownload({
      blob: record.blob,
      serverUrl: job.downloadUrl,
      filename: record.filename || job.name || 'vidoclip_media',
      mimeType: record.mimeType,
    });
  }

  if (job.downloadUrl) {
    if (job.downloadUrl.startsWith('data:')) {
      return await triggerReliableDownload({
        dataUrl: job.downloadUrl,
        filename: job.name || 'vidoclip_media',
      });
    }
    if (!job.downloadUrl.startsWith('blob:')) {
      return await triggerReliableDownload({
        serverUrl: job.downloadUrl,
        filename: job.name || 'vidoclip_media',
      });
    }
  }

  return false;
}

async function convertWebpBlobToPng(blob: Blob): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width || 1;
    canvas.height = img.naturalHeight || img.height || 1;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob((out) => resolve(out), 'image/png'));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function saveFileToPhoneGallery(options: {
  blob?: Blob | null;
  dataUrl?: string | null;
  serverUrl?: string | null;
  filename: string;
  title?: string;
}): Promise<'shared' | 'downloaded'> {
  let filename = options.filename || 'vidoclip_media';

  // Materialize blob synchronously so navigator.share keeps transient user-gesture activation
  let localBlob = options.blob || null;
  if (!localBlob && options.dataUrl && options.dataUrl.startsWith('data:')) {
    try {
      localBlob = dataUrlToBlobSync(options.dataUrl, inferMimeTypeFromFilename(filename));
    } catch {
      localBlob = null;
    }
  }

  let safeType = inferMimeTypeFromFilename(filename, localBlob?.type);

  if (localBlob && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      let shareFile = new File([localBlob], filename, { type: safeType });
      if (safeType === 'image/webp' && navigator.canShare && !navigator.canShare({ files: [shareFile] })) {
        const pngBlob = await convertWebpBlobToPng(localBlob);
        if (pngBlob) {
          localBlob = pngBlob;
          safeType = 'image/png';
          filename = filename.replace(/\.webp$/i, '.png');
          if (!filename.toLowerCase().endsWith('.png')) filename = `${filename}.png`;
          shareFile = new File([localBlob], filename, { type: 'image/png' });
        }
      }
      if (!navigator.canShare || navigator.canShare({ files: [shareFile] })) {
        await navigator.share({
          files: [shareFile],
          title: options.title || filename,
        });
        return 'shared';
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw err;
      }
      // Share sheet unavailable on this device/browser; fall through to reliable download
    }
  }

  // If we only had a remote/server URL, fetch blob once for device save or download directly via HTTPS URL
  if (!localBlob && options.serverUrl && !options.serverUrl.startsWith('blob:')) {
    try {
      const res = await fetch(appendDownloadQueryParam(options.serverUrl), { credentials: 'include' });
      if (res.ok) {
        localBlob = await res.blob();
      }
    } catch {
      // Fall back to direct URL download
    }
  }

  const ok = await triggerReliableDownload({
    blob: localBlob,
    dataUrl: options.dataUrl?.startsWith('data:') ? options.dataUrl : undefined,
    serverUrl: options.serverUrl,
    filename,
    mimeType: safeType,
  });
  if (!ok) {
    throw new Error('Could not access media file to save.');
  }
  return 'downloaded';
}

export async function saveBlobToPhoneGallery(
  blob: Blob,
  filename: string,
  title?: string
): Promise<'shared' | 'downloaded'> {
  return await saveFileToPhoneGallery({
    blob,
    filename,
    title,
  });
}
