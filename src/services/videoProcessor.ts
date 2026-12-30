import { CompressionSettings } from '../types/media';
import { buildApiUrl, getCsrfToken } from '../config/api';

export interface VideoProcessingProgress {
  progress: number; // 0 - 100
  currentPhase: string;
  processedSeconds: number;
  totalSeconds: number;
}

export interface VideoMetadata {
  duration: number; // seconds
  width: number;
  height: number;
  size: number;
  aspectRatio: string;
  mimeType: string;
}

// Extract Video Metadata quickly in browser
export async function extractVideoMetadata(videoFile: File): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    const url = URL.createObjectURL(videoFile);
    video.src = url;

    video.onloadedmetadata = () => {
      const width = video.videoWidth || 1920;
      const height = video.videoHeight || 1080;
      const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
      const divisor = gcd(width, height);
      const aspectRatio = `${width / divisor}:${height / divisor}`;

      resolve({
        duration: video.duration || 1,
        width,
        height,
        size: videoFile.size,
        aspectRatio,
        mimeType: videoFile.type || 'video/mp4',
      });
      URL.revokeObjectURL(url);
    };

    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load video metadata. Format may not be supported by this browser.'));
    };
  });
}

// Format bytes into readable format
export function formatBytes(bytes: number, decimals: number = 2): string {
  if (!+bytes) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

// Format seconds into MM:SS
export function formatSeconds(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function compressVideoServerSyncFallback(
  videoFile: File,
  settings: CompressionSettings,
  onProgress?: (progress: VideoProcessingProgress) => void,
  abortSignal?: AbortSignal,
  authToken?: string | null
): Promise<{
  blob: Blob;
  url: string;
  serverDownloadUrl?: string;
  compressedSize: number;
  duration: number;
  extension: 'mp4';
}> {
  return new Promise((resolve, reject) => {
    const params = new URLSearchParams({
      preset: settings.preset || 'balanced',
      resolutionScale: String(settings.resolutionScale ?? 1.0),
      includeAudio: String(settings.includeAudio ?? true),
      ...(settings.targetBitrateMbps !== undefined &&
      settings.targetBitrateMbps !== null &&
      Number.isFinite(settings.targetBitrateMbps)
        ? { targetBitrateMbps: String(Math.max(0, settings.targetBitrateMbps)) }
        : {}),
      ...(settings.fps ? { fps: String(settings.fps) } : {}),
    });

    const xhr = new XMLHttpRequest();
    xhr.open('POST', buildApiUrl(`/api/media/compress-video?${params.toString()}`), true);
    xhr.withCredentials = true;
    xhr.responseType = 'blob';
    xhr.setRequestHeader('Content-Type', videoFile.type || 'application/octet-stream');
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    const csrfToken = getCsrfToken();
    if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);
    if (authToken) xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);

    const onAbort = () => {
      xhr.abort();
      reject(new Error('Compression cancelled by user'));
    };

    if (abortSignal) {
      if (abortSignal.aborted) {
        reject(new Error('Compression cancelled by user'));
        return;
      }
      abortSignal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        const uploadPct = Math.min(45, Math.round((evt.loaded / evt.total) * 45));
        onProgress({
          progress: uploadPct,
          currentPhase: 'Uploading video for fast H.264 compression...',
          processedSeconds: 0,
          totalSeconds: 100,
        });
      }
    };

    xhr.upload.onload = () => {
      onProgress?.({
        progress: 55,
        currentPhase: 'Fast-encoding H.264 MP4 on server...',
        processedSeconds: 55,
        totalSeconds: 100,
      });
    };

    xhr.onload = async () => {
      if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        const blob = new Blob([xhr.response], { type: 'video/mp4' });
        const url = URL.createObjectURL(blob);
        const dur = Number(xhr.getResponseHeader('X-Video-Duration')) || 10;
        onProgress?.({
          progress: 100,
          currentPhase: 'Compression complete!',
          processedSeconds: dur,
          totalSeconds: dur,
        });
        resolve({ blob, url, compressedSize: blob.size, duration: dur, extension: 'mp4' });
      } else {
        let errMsg = `Server compression failed (HTTP ${xhr.status})`;
        try {
          if (xhr.response instanceof Blob) {
            const json = JSON.parse(await xhr.response.text());
            if (json?.error) errMsg = json.error;
          }
        } catch {
          // ignore
        }
        reject(new Error(errMsg));
      }
    };

    xhr.onerror = () => {
      if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
      reject(new Error('Network error during video compression.'));
    };

    xhr.send(videoFile);
  });
}

// Fast server-side FFmpeg compression with real encode progress + signed HTTPS download URL
export async function compressVideoServer(
  videoFile: File,
  settings: CompressionSettings,
  onProgress?: (progress: VideoProcessingProgress) => void,
  abortSignal?: AbortSignal,
  authToken?: string | null
): Promise<{
  blob: Blob;
  url: string;
  serverDownloadUrl?: string;
  compressedSize: number;
  duration: number;
  extension: 'mp4';
}> {
  const params = new URLSearchParams({
    preset: settings.preset || 'balanced',
    resolutionScale: String(settings.resolutionScale ?? 1.0),
    includeAudio: String(settings.includeAudio ?? true),
    ...(settings.targetBitrateMbps !== undefined &&
    settings.targetBitrateMbps !== null &&
    Number.isFinite(settings.targetBitrateMbps)
      ? { targetBitrateMbps: String(Math.max(0, settings.targetBitrateMbps)) }
      : {}),
    ...(settings.fps ? { fps: String(settings.fps) } : {}),
  });

  // 1. Start async FFmpeg compression job with upload progress (0% -> 25%)
  let startResult: { status: number; jobId?: string; error?: string };
  try {
    startResult = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', buildApiUrl(`/api/media/compress-video/start?${params.toString()}`), true);
      xhr.withCredentials = true;
      xhr.responseType = 'json';
      xhr.setRequestHeader('Content-Type', videoFile.type || 'application/octet-stream');
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      const csrfToken = getCsrfToken();
      if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);
      if (authToken) xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);

      const onAbort = () => {
        xhr.abort();
        reject(new Error('Compression cancelled by user'));
      };
      if (abortSignal) {
        if (abortSignal.aborted) {
          reject(new Error('Compression cancelled by user'));
          return;
        }
        abortSignal.addEventListener('abort', onAbort, { once: true });
      }

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && onProgress) {
          const uploadPct = Math.max(1, Math.min(25, Math.round((evt.loaded / evt.total) * 25)));
          onProgress({
            progress: uploadPct,
            currentPhase: `Uploading video (${uploadPct * 4}%)...`,
            processedSeconds: 0,
            totalSeconds: 100,
          });
        }
      };

      xhr.onload = () => {
        if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
        const payload = xhr.response && typeof xhr.response === 'object' ? xhr.response : {};
        resolve({
          status: xhr.status,
          jobId: payload.jobId,
          error: payload.error,
        });
      };

      xhr.onerror = () => {
        if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
        reject(new Error('Network error while uploading video.'));
      };

      xhr.send(videoFile);
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('cancelled')) throw err;
    return compressVideoServerSyncFallback(videoFile, settings, onProgress, abortSignal, authToken);
  }

  if (startResult.status === 404) {
    return compressVideoServerSyncFallback(videoFile, settings, onProgress, abortSignal, authToken);
  }
  if (startResult.status < 200 || startResult.status >= 300 || !startResult.jobId) {
    throw new Error(startResult.error || `Server compression failed (HTTP ${startResult.status})`);
  }

  const jobId = startResult.jobId;
  onProgress?.({
    progress: 26,
    currentPhase: 'Analyzing video & initializing fast FFmpeg threads...',
    processedSeconds: 0,
    totalSeconds: 100,
  });

  // 2. Poll real FFmpeg encode progress (26% -> 95%)
  const startedAt = Date.now();
  while (Date.now() - startedAt < 260_000) {
    if (abortSignal?.aborted) {
      throw new Error('Compression cancelled by user');
    }
    await new Promise((r) => setTimeout(r, 250));
    if (abortSignal?.aborted) {
      throw new Error('Compression cancelled by user');
    }

    const statusRes = await fetch(buildApiUrl(`/api/media/compress-video/status/${encodeURIComponent(jobId)}`), {
      credentials: 'include',
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      signal: abortSignal,
    });

    if (!statusRes.ok) {
      const errJson = await statusRes.json().catch(() => null);
      throw new Error(errJson?.error || `Compression status failed (HTTP ${statusRes.status})`);
    }

    const statusJson = await statusRes.json();
    const mappedPct = Math.min(95, Math.max(26, 25 + Math.round((Number(statusJson.progress) || 0) * 0.7)));
    onProgress?.({
      progress: mappedPct,
      currentPhase: statusJson.phase || 'Fast-encoding MP4...',
      processedSeconds: Number(statusJson.processedSeconds) || 0,
      totalSeconds: Number(statusJson.totalSeconds) || 10,
    });

    if (statusJson.status === 'failed') {
      throw new Error(statusJson.error || 'FFmpeg video compression failed.');
    }

    if (statusJson.status === 'completed' && statusJson.downloadUrl) {
      onProgress?.({
        progress: 97,
        currentPhase: 'Fetching compressed MP4 file...',
        processedSeconds: Number(statusJson.totalSeconds) || 10,
        totalSeconds: Number(statusJson.totalSeconds) || 10,
      });

      const dlUrl = buildApiUrl(statusJson.downloadUrl);
      const fileRes = await fetch(dlUrl, {
        credentials: 'include',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        signal: abortSignal,
      });
      if (!fileRes.ok) {
        throw new Error(`Failed to fetch compressed MP4 (HTTP ${fileRes.status})`);
      }
      const rawBlob = await fileRes.blob();
      const blob = rawBlob.type ? rawBlob : new Blob([rawBlob], { type: 'video/mp4' });
      const url = URL.createObjectURL(blob);
      const duration = Number(statusJson.totalSeconds) || 10;

      onProgress?.({
        progress: 100,
        currentPhase: 'Compression complete!',
        processedSeconds: duration,
        totalSeconds: duration,
      });

      return {
        blob,
        url,
        serverDownloadUrl: statusJson.downloadUrl,
        compressedSize: blob.size,
        duration,
        extension: 'mp4',
      };
    }
  }

  throw new Error('Server video compression timed out. Try Lower/Small preset or shorter clip.');
}

// Client-side Video Compressor fallback (clamped below source bitrate so size never inflates)
export async function compressVideoClient(
  videoFile: File,
  settings: CompressionSettings,
  onProgress?: (progress: VideoProcessingProgress) => void,
  abortSignal?: AbortSignal
): Promise<{ blob: Blob; url: string; compressedSize: number; duration: number; extension: 'webm' | 'mp4' }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = !settings.includeAudio;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';

    const sourceUrl = URL.createObjectURL(videoFile);
    video.src = sourceUrl;

    video.onloadedmetadata = async () => {
      try {
        const originalWidth = video.videoWidth || 1280;
        const originalHeight = video.videoHeight || 720;
        const duration = Math.max(0.5, video.duration || 10);

        // Calculate target dimensions
        const targetWidth = Math.max(320, Math.round((originalWidth * settings.resolutionScale) / 2) * 2);
        const targetHeight = Math.max(240, Math.round((originalHeight * settings.resolutionScale) / 2) * 2);

        // Compute source video bitrate so target NEVER exceeds source bitrate
        const sourceTotalBps = Math.max(150000, Math.round((videoFile.size * 8) / duration));
        const audioReserve = settings.includeAudio ? 64000 : 0;
        let ratio = 0.55;
        if (settings.preset === 'high') ratio = 0.72;
        else if (settings.preset === 'balanced') ratio = 0.54;
        else if (settings.preset === 'small') ratio = 0.35;
        else if (settings.preset === 'social') ratio = 0.60;
        else if (settings.targetBitrateMbps !== undefined && settings.targetBitrateMbps !== null) {
          if (settings.targetBitrateMbps <= 0) {
            ratio = 0.05;
          } else {
            ratio = Math.min(0.85, Math.max(0.05, (settings.targetBitrateMbps * 1000000) / sourceTotalBps));
          }
        }

        const minBps = settings.preset === 'custom' && (settings.targetBitrateMbps ?? 1) <= 0.15 ? 24000 : 120000;
        const videoBitsPerSecond = Math.max(minBps, Math.round(sourceTotalBps * ratio - audioReserve));

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d', { alpha: false });

        if (!ctx) {
          throw new Error('Canvas context could not be created');
        }

        const canvasStream = canvas.captureStream(settings.fps || 30);
        let combinedStream = canvasStream;

        // Attach audio if requested and available
        let audioContext: AudioContext | null = null;
        let audioSource: MediaElementAudioSourceNode | null = null;
        let audioDest: MediaStreamAudioDestinationNode | null = null;

        if (settings.includeAudio) {
          try {
            audioContext = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
            audioSource = audioContext.createMediaElementSource(video);
            audioDest = audioContext.createMediaStreamDestination();
            audioSource.connect(audioDest);
            // also connect to muted destination so it doesn't blare in speakers while processing
            const tracks = [...canvasStream.getVideoTracks(), ...audioDest.stream.getAudioTracks()];
            combinedStream = new MediaStream(tracks);
          } catch {
            console.warn('Audio capture not permitted or supported, continuing with video only');
          }
        }

        // Check supported mime types
        let mimeType = 'video/webm;codecs=vp8,opus';
        if (!MediaRecorder.isTypeSupported(mimeType)) {
          if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9')) {
            mimeType = 'video/webm;codecs=vp9';
          } else if (MediaRecorder.isTypeSupported('video/mp4')) {
            mimeType = 'video/mp4';
          } else {
            mimeType = 'video/webm';
          }
        }

        const recorder = new MediaRecorder(combinedStream, {
          mimeType,
          videoBitsPerSecond,
        });

        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };

        let isCancelled = false;
        if (abortSignal) {
          abortSignal.addEventListener('abort', () => {
            isCancelled = true;
            recorder.stop();
            video.pause();
            URL.revokeObjectURL(sourceUrl);
            reject(new Error('Compression cancelled by user'));
          });
        }

        recorder.onstop = () => {
          if (isCancelled) return;
          const outputBlob = new Blob(chunks, { type: mimeType });
          const url = URL.createObjectURL(outputBlob);
          URL.revokeObjectURL(sourceUrl);
          if (audioContext && audioContext.state !== 'closed') {
            audioContext.close();
          }

          resolve({
            blob: outputBlob,
            url,
            compressedSize: outputBlob.size,
            duration,
            extension: mimeType.includes('mp4') ? 'mp4' : 'webm',
          });
        };

        // Render loop
        video.currentTime = 0;
        await video.play();
        recorder.start(100);

        const renderFrame = () => {
          if (isCancelled || video.paused || video.ended) {
            if (video.ended && recorder.state === 'recording') {
              recorder.stop();
            }
            return;
          }

          ctx.drawImage(video, 0, 0, targetWidth, targetHeight);

          if (onProgress) {
            const current = video.currentTime;
            const pct = Math.min(100, Math.round((current / duration) * 100));
            onProgress({
              progress: pct,
              currentPhase: 'Compressing video stream...',
              processedSeconds: current,
              totalSeconds: duration,
            });
          }

          requestAnimationFrame(renderFrame);
        };

        requestAnimationFrame(renderFrame);
      } catch (err) {
        URL.revokeObjectURL(sourceUrl);
        reject(err);
      }
    };

    video.onerror = () => {
      URL.revokeObjectURL(sourceUrl);
      reject(new Error('Failed to load video. Ensure format is supported.'));
    };
  });
}



// Extract Audio to WAV format
export async function extractAudioFromVideo(videoFile: File): Promise<{ blob: Blob; url: string; size: number }> {
  const audioContext = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
  const arrayBuffer = await videoFile.arrayBuffer();
  const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

  // Encode PCM audio to WAV format
  const numOfChan = audioBuffer.numberOfChannels;
  const length = audioBuffer.length * numOfChan * 2 + 44;
  const outBuffer = new ArrayBuffer(length);
  const view = new DataView(outBuffer);
  const channels: Float32Array[] = [];
  let sampleRate = audioBuffer.sampleRate;
  let offset = 0;
  let pos = 0;

  function writeString(str: string) {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(pos++, str.charCodeAt(i));
    }
  }

  // RIFF header
  writeString('RIFF');
  view.setUint32(pos, length - 8, true);
  pos += 4;
  writeString('WAVE');
  writeString('fmt ');
  view.setUint32(pos, 16, true);
  pos += 4; // SubChunk1Size (16 for PCM)
  view.setUint16(pos, 1, true);
  pos += 2; // AudioFormat (1 for PCM)
  view.setUint16(pos, numOfChan, true);
  pos += 2; // NumChannels
  view.setUint32(pos, sampleRate, true);
  pos += 4; // SampleRate
  view.setUint32(pos, sampleRate * numOfChan * 2, true);
  pos += 4; // ByteRate
  view.setUint16(pos, numOfChan * 2, true);
  pos += 2; // BlockAlign
  view.setUint16(pos, 16, true);
  pos += 2; // BitsPerSample
  writeString('data');
  view.setUint32(pos, length - pos - 4, true);
  pos += 4;

  for (let i = 0; i < audioBuffer.numberOfChannels; i++) {
    channels.push(audioBuffer.getChannelData(i));
  }

  const frameCount = audioBuffer.length;
  const isLittleEndian = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1;
  if (isLittleEndian) {
    const pcm = new Int16Array(outBuffer, 44);
    let writeIdx = 0;
    if (numOfChan === 1) {
      const ch0 = channels[0];
      for (let s = 0; s < frameCount; s++) {
        const clamped = ch0[s] < -1 ? -1 : ch0[s] > 1 ? 1 : ch0[s];
        pcm[writeIdx++] = clamped < 0 ? (clamped * 32768) | 0 : (clamped * 32767) | 0;
      }
    } else if (numOfChan === 2) {
      const ch0 = channels[0];
      const ch1 = channels[1];
      for (let s = 0; s < frameCount; s++) {
        const c0 = ch0[s] < -1 ? -1 : ch0[s] > 1 ? 1 : ch0[s];
        const c1 = ch1[s] < -1 ? -1 : ch1[s] > 1 ? 1 : ch1[s];
        pcm[writeIdx++] = c0 < 0 ? (c0 * 32768) | 0 : (c0 * 32767) | 0;
        pcm[writeIdx++] = c1 < 0 ? (c1 * 32768) | 0 : (c1 * 32767) | 0;
      }
    } else {
      for (let s = 0; s < frameCount; s++) {
        for (let i = 0; i < numOfChan; i++) {
          const val = channels[i][s];
          const clamped = val < -1 ? -1 : val > 1 ? 1 : val;
          pcm[writeIdx++] = clamped < 0 ? (clamped * 32768) | 0 : (clamped * 32767) | 0;
        }
      }
    }
  } else {
    while (offset < frameCount) {
      for (let i = 0; i < numOfChan; i++) {
        let sample = Math.max(-1, Math.min(1, channels[i][offset]));
        sample = (0.5 + sample < 0 ? sample * 32768 : sample * 32767) | 0;
        view.setInt16(pos, sample, true);
        pos += 2;
      }
      offset++;
    }
  }

  const wavBlob = new Blob([outBuffer], { type: 'audio/wav' });
  const url = URL.createObjectURL(wavBlob);
  void audioContext.close().catch(() => {});

  return { blob: wavBlob, url, size: wavBlob.size };
}
