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

export function triggerBlobDownload(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 15000);
  return url;
}

export async function downloadMediaJob(job: {
  id: string;
  name: string;
  downloadUrl?: string;
}): Promise<boolean> {
  const record = await getMediaBlob(job.id);
  if (record?.blob) {
    triggerBlobDownload(record.blob, record.filename || job.name || 'vidoclip_media');
    return true;
  }

  if (job.downloadUrl && !job.downloadUrl.startsWith('blob:')) {
    const link = document.createElement('a');
    link.href = job.downloadUrl;
    link.download = job.name || 'vidoclip_media';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  }

  return false;
}

export async function saveBlobToPhoneGallery(
  blob: Blob,
  filename: string,
  title?: string
): Promise<'shared' | 'downloaded'> {
  const safeType =
    blob.type && blob.type !== 'application/octet-stream'
      ? blob.type
      : filename.endsWith('.png')
      ? 'image/png'
      : filename.endsWith('.jpg') || filename.endsWith('.jpeg')
      ? 'image/jpeg'
      : filename.endsWith('.mp3')
      ? 'audio/mpeg'
      : 'video/mp4';

  try {
    const file = new File([blob], filename, { type: safeType });
    if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: title || filename,
      });
      return 'shared';
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }
  }

  triggerBlobDownload(blob, filename);
  return 'downloaded';
}
