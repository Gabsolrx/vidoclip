import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { saveMediaBlob, saveFileToPhoneGallery, triggerReliableDownload } from '../../services/mediaStorage';
import { AiPromptEnhancer } from '../common/AiPromptEnhancer';
import { apiFetch } from '../../config/api';

interface GeneratedVideoClip {
  id: string;
  mode: 'text-to-video' | 'image-to-video';
  prompt: string;
  model: string;
  provider: string;
  license: string;
  style: string;
  aspectRatio: '9:16' | '16:9' | '1:1' | '4:5';
  resolution: '480p' | '720p';
  duration: number;
  motion: 'zoom-in' | 'zoom-out' | 'pan-right' | 'pan-left' | 'tilt-up' | 'orbit';
  videoUrl: string;
  videoBlob?: Blob;
  serverDownloadUrl?: string;
  filename?: string;
  thumbnailUrl: string;
  sizeBytes: number;
  createdAt: number;
  hasVoiceAudio?: boolean;
  voiceLabel?: string;
  dialogueText?: string;
}

type CharacterVoiceId = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

const CHARACTER_VOICES: { id: CharacterVoiceId; label: string; gender: string; tone: string }[] = [
  { id: 'Kore', label: 'Kore — Warm Female', gender: 'Female', tone: 'Clear, natural presenter' },
  { id: 'Zephyr', label: 'Zephyr — Bright Female', gender: 'Female', tone: 'Friendly, upbeat voice' },
  { id: 'Puck', label: 'Puck — Energetic Male', gender: 'Male', tone: 'Youthful, expressive creator' },
  { id: 'Charon', label: 'Charon — Deep Male', gender: 'Male', tone: 'Rich, cinematic authority' },
  { id: 'Fenrir', label: 'Fenrir — Bold Narrator', gender: 'Male', tone: 'Strong storytelling voice' },
];

const VOICE_STYLES = [
  'Natural, expressive character speaking clearly',
  'Warm, friendly social media presenter',
  'Dramatic cinematic film monologue',
  'Cheerful, upbeat energetic host',
  'Calm, thoughtful storyteller',
  'Clear, authoritative news anchor',
];

const VOICE_LANGUAGES = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'es-ES', label: 'Spanish' },
  { code: 'fr-FR', label: 'French' },
  { code: 'de-DE', label: 'German' },
  { code: 'pt-BR', label: 'Portuguese (BR)' },
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'ja-JP', label: 'Japanese' },
];

const SAMPLE_DIALOGUES = [
  'Hello everyone! Welcome back to my channel. Today I have something amazing to show you.',
  '<breath> Imagine bringing any character to life with a single photo and a real speaking voice!',
  'Hey there! <laugh> Did you expect me to start talking right inside this video?',
];

const VIDEO_MODELS = [
  {
    id: 'Lightricks/LTX-Video-Distilled',
    label: 'LTX-Video Distilled (Free HF Space)',
    license: 'LTX Open License • Free',
    paidProviderRequired: false,
    desc: 'Open-source text-to-video & image-to-video diffusion with automatic cinema-motion fallback.',
  },
  {
    id: 'Wan-AI/Wan2.2-TI2V-5B',
    label: 'Wan 2.2 TI2V 5B (HF Inference Provider)',
    license: 'Apache-2.0 • Requires HF Credits',
    paidProviderRequired: true,
    desc: 'Unified 5B text-to-video and image-to-video model via HF Inference Providers (fal-ai / wavespeed).',
  },
  {
    id: 'Wan-AI/Wan2.1-I2V-14B-720P',
    label: 'Wan 2.1 I2V 14B 720p (HF Provider)',
    license: 'Apache-2.0 • Requires HF Credits',
    paidProviderRequired: true,
    desc: '720p image-to-video animation model via Hugging Face Inference Providers.',
  },
];

const VIDEO_STYLES = [
  { id: 'cinematic', label: 'Cinematic Film', desc: '4K anamorphic lens & dramatic grade' },
  { id: 'cyberpunk', label: 'Neon Cyberpunk', desc: 'Glowing neon reflections & futuristic mood' },
  { id: 'anime', label: 'Anime Studio', desc: 'Vibrant cel-shaded illustration & sky glow' },
  { id: '3d-pixar', label: '3D Animation', desc: 'Soft global illumination & stylized depth' },
  { id: 'documentary', label: 'Nature Realism', desc: 'Crisp natural lighting & organic textures' },
  { id: 'neon-abstract', label: 'Motion Graphics', desc: 'Dynamic glowing geometry & vivid contrast' },
];

const CAMERA_MOTIONS: {
  id: 'zoom-in' | 'zoom-out' | 'pan-right' | 'pan-left' | 'tilt-up' | 'orbit';
  label: string;
  desc: string;
}[] = [
  { id: 'zoom-in', label: 'Slow Push-In', desc: 'Smooth cinematic zoom into focal point' },
  { id: 'zoom-out', label: 'Wide Reveal', desc: 'Pull back to reveal the full scene' },
  { id: 'pan-right', label: 'Pan Left to Right', desc: 'Horizontal tracking camera sweep' },
  { id: 'pan-left', label: 'Pan Right to Left', desc: 'Reverse horizontal tracking glide' },
  { id: 'tilt-up', label: 'Crane Tilt Up', desc: 'Vertical camera rise from ground to sky' },
  { id: 'orbit', label: 'Floating Parallax', desc: 'Gentle 3D orbital camera drift' },
];

const SUBJECT_MOVEMENT_PRESETS = [
  'person walking forward naturally',
  'sports car driving at high speed',
  'person slowly turning their head toward the camera',
  'hair and fabric flowing smoothly in a gentle breeze',
  'cinematic camera zoom in with shallow depth of field',
  'ocean waves, clouds, and tree leaves swaying naturally',
];

const SAMPLE_VIDEO_PROMPTS = [
  'A person walking along a rain-slicked neon street at dusk with hair blowing in the breeze, cinematic 35mm lens',
  'Sleek electric sports car driving smoothly along a coastal cliff highway at sunset, drone tracking shot',
  'Astronaut turning their head toward glowing northern lights across a crystal desert',
];

function probeVideoMetadata(
  videoUrl: string,
  captureThumb: boolean
): Promise<{ thumbnailUrl: string; durationSec: number | null }> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.src = videoUrl;
    let detectedDuration: number | null = null;
    const timeout = window.setTimeout(
      () => resolve({ thumbnailUrl: '', durationSec: detectedDuration }),
      4000
    );

    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        detectedDuration = Math.max(1, Math.round(video.duration));
      }
      if (!captureThumb) {
        window.clearTimeout(timeout);
        resolve({ thumbnailUrl: '', durationSec: detectedDuration });
      }
    };

    video.onloadeddata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        detectedDuration = Math.max(1, Math.round(video.duration));
      }
      if (!captureThumb) {
        window.clearTimeout(timeout);
        resolve({ thumbnailUrl: '', durationSec: detectedDuration });
        return;
      }
      try {
        video.currentTime = Math.min(0.4, (video.duration || 1) * 0.15);
      } catch {
        window.clearTimeout(timeout);
        resolve({ thumbnailUrl: '', durationSec: detectedDuration });
      }
    };
    video.onseeked = () => {
      window.clearTimeout(timeout);
      try {
        const c = document.createElement('canvas');
        c.width = video.videoWidth || 640;
        c.height = video.videoHeight || 360;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, c.width, c.height);
          resolve({ thumbnailUrl: c.toDataURL('image/jpeg', 0.82), durationSec: detectedDuration });
          return;
        }
      } catch {
        // ignore
      }
      resolve({ thumbnailUrl: '', durationSec: detectedDuration });
    };
    video.onerror = () => {
      window.clearTimeout(timeout);
      resolve({ thumbnailUrl: '', durationSec: detectedDuration });
    };
  });
}

export const AiVideoCreator: React.FC = () => {
  const { addToast, addJob, navigateTo, user, authToken } = useApp();

  const [creationMode, setCreationMode] = useState<'text-to-video' | 'image-to-video'>('text-to-video');
  const [prompt, setPrompt] = useState('');
  const [enhancedPromptUsed, setEnhancedPromptUsed] = useState<string | undefined>(undefined);
  const [uploadedImageDataUrl, setUploadedImageDataUrl] = useState<string | null>(null);
  const [uploadedImageName, setUploadedImageName] = useState<string>('');
  const [selectedModel, setSelectedModel] = useState<string>('Lightricks/LTX-Video-Distilled');
  const [allowPaidProviders, setAllowPaidProviders] = useState<boolean>(false);
  const [hfTokenConfigured, setHfTokenConfigured] = useState<boolean>(false);

  const [selectedStyle, setSelectedStyle] = useState('cinematic');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1' | '4:5'>('9:16');
  const [resolution, setResolution] = useState<'480p' | '720p'>('720p');
  const [duration, setDuration] = useState(5);
  const [motion, setMotion] = useState<'zoom-in' | 'zoom-out' | 'pan-right' | 'pan-left' | 'tilt-up' | 'orbit'>('zoom-in');

  // Character Voice & Speaking Video controls
  const [enableVoice, setEnableVoice] = useState<boolean>(true);
  const [voiceSource, setVoiceSource] = useState<'ai-tts' | 'upload-record'>('ai-tts');
  const [dialogueText, setDialogueText] = useState<string>('');
  const [selectedVoice, setSelectedVoice] = useState<CharacterVoiceId>('Kore');
  const [voiceStyle, setVoiceStyle] = useState<string>(VOICE_STYLES[0]);
  const [voiceLanguage, setVoiceLanguage] = useState<string>('en-US');
  const [showCaptions, setShowCaptions] = useState<boolean>(true);
  const [autoMatchAudioDuration, setAutoMatchAudioDuration] = useState<boolean>(true);
  const [isPreviewingVoice, setIsPreviewingVoice] = useState<boolean>(false);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState<string | null>(null);
  const [voicePreviewDuration, setVoicePreviewDuration] = useState<number | null>(null);
  const [customAudioDataUrl, setCustomAudioDataUrl] = useState<string | null>(null);
  const [customAudioMimeType, setCustomAudioMimeType] = useState<string>('audio/webm');
  const [customAudioName, setCustomAudioName] = useState<string>('');
  const [isRecordingMic, setIsRecordingMic] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);

  const [isGenerating, setIsGenerating] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [generationStep, setGenerationStep] = useState('');
  const [progress, setProgress] = useState(0);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [currentVideo, setCurrentVideo] = useState<GeneratedVideoClip | null>(null);
  const [history, setHistory] = useState<GeneratedVideoClip[]>([]);
  const [pollinationsVideoModels, setPollinationsVideoModels] = useState<
    Array<{ id: string; label: string; license: string; paidProviderRequired: boolean; desc: string }>
  >([]);
  const mountedRef = useRef(true);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    try {
      const pendingImage = sessionStorage.getItem('vidoclip_animate_image');
      const pendingPrompt = sessionStorage.getItem('vidoclip_animate_prompt');
      if (pendingImage) {
        sessionStorage.removeItem('vidoclip_animate_image');
        sessionStorage.removeItem('vidoclip_animate_prompt');
        setCreationMode('image-to-video');
        setUploadedImageDataUrl(pendingImage);
        setUploadedImageName('ai_studio_artwork.png');
        if (pendingPrompt) setPrompt(pendingPrompt);
        addToast('info', 'Image loaded for animation', 'Choose camera motion and click Animate to Video.');
      }
    } catch {
      // Ignore storage errors
    }

    apiFetch('/api/ai/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && mountedRef.current) setHfTokenConfigured(Boolean(data.hfTokenConfigured));
      })
      .catch(() => {
        // ignore status error
      });

    apiFetch('/api/pollinations/models?category=video')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.configured && Array.isArray(data.models) && mountedRef.current) {
          setPollinationsVideoModels(
            data.models.slice(0, 8).map((m: { id: string; title: string; paidOnly?: boolean; description?: string }) => ({
              id: `pollinations:${m.id}`,
              label: `${m.title} (Pollinations AI)`,
              license: m.paidOnly ? 'Paid Pollen Credits' : 'Pollinations API',
              paidProviderRequired: Boolean(m.paidOnly),
              desc: m.description || 'Verified Pollinations video model (requires authorized Pollen credits).',
            }))
          );
        }
      })
      .catch(() => {
        // ignore
      });

    return () => {
      mountedRef.current = false;
      if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (recordingStreamRef.current) {
        recordingStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [addToast]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      addToast('error', 'Please upload a valid image file (JPG, PNG, WebP)');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setUploadedImageDataUrl(reader.result);
        setUploadedImageName(file.name);
        setCreationMode('image-to-video');
        addToast('success', 'Image uploaded', 'Ready to animate into an MP4 video.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePreviewVoice = async () => {
    const clean = dialogueText.trim();
    if (!clean) {
      addToast('warning', 'Enter what the character should say first');
      return;
    }
    setIsPreviewingVoice(true);
    try {
      const res = await apiFetch('/api/ai/video-voice-preview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          dialogueText: clean,
          voice: selectedVoice,
          voiceStyle,
          voiceLanguage,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload?.dataUrl) {
        throw new Error(payload?.error || 'Could not generate voice preview.');
      }
      setVoicePreviewUrl(payload.dataUrl);
      setVoicePreviewDuration(Number(payload.durationSec) || null);
      addToast('success', `Voice ready (${selectedVoice})`, `Speech duration: ${payload.durationSec || '?'}s`);
    } catch (err: unknown) {
      addToast('error', 'Voice Preview Failed', err instanceof Error ? err.message : 'Unable to generate speech.');
    } finally {
      setIsPreviewingVoice(false);
    }
  };

  const handleCustomAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('audio/')) {
      addToast('error', 'Please upload a valid audio file (MP3, WAV, M4A, WebM)');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      addToast('error', 'Audio file must be under 20MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomAudioDataUrl(reader.result);
        setCustomAudioMimeType(file.type || 'audio/mpeg');
        setCustomAudioName(file.name);
        setVoiceSource('upload-record');
        setEnableVoice(true);
        addToast('success', 'Character audio loaded', file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleToggleMicRecording = async () => {
    if (isRecordingMic) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      if (recordingTimerRef.current) {
        window.clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      setIsRecordingMic(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      addToast('error', 'Microphone recording not supported', 'Please upload an audio file or type dialogue text.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
      mediaRecorderRef.current = recorder;
      const chunks: Blob[] = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        recordingStreamRef.current = null;
        const blob = new Blob(chunks, { type: preferredMime });
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setCustomAudioDataUrl(reader.result);
            setCustomAudioMimeType(preferredMime);
            setCustomAudioName(`Recorded_Voice_${new Date().toLocaleTimeString()}.webm`);
            addToast('success', 'Voice recording saved', 'Ready to animate character with your voice!');
          }
        };
        reader.readAsDataURL(blob);
      };

      setRecordingSeconds(0);
      setIsRecordingMic(true);
      recorder.start(150);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => {
          if (s >= 24) {
            if (recorder.state !== 'inactive') recorder.stop();
            if (recordingTimerRef.current) {
              window.clearInterval(recordingTimerRef.current);
              recordingTimerRef.current = null;
            }
            setIsRecordingMic(false);
            return 25;
          }
          return s + 1;
        });
      }, 1000);
    } catch {
      addToast('error', 'Microphone permission denied', 'Allow microphone access or upload an audio file instead.');
    }
  };

  const appendMovementHint = (hint: string) => {
    setPrompt((prev) => {
      const base = prev.trim();
      if (!base) return hint.charAt(0).toUpperCase() + hint.slice(1);
      if (base.toLowerCase().includes(hint.toLowerCase())) return base;
      return `${base}, ${hint}`;
    });
  };

  const handleGenerateVideo = async (customPrompt?: string) => {
    const targetPrompt = (customPrompt !== undefined ? customPrompt : prompt).trim();

    if (creationMode === 'image-to-video' && !uploadedImageDataUrl) {
      addToast('warning', 'Please upload an image to animate first');
      return;
    }
    if (creationMode === 'text-to-video' && !targetPrompt) {
      addToast('warning', 'Please enter a video prompt first');
      return;
    }

    const cleanDialogue = enableVoice ? dialogueText.trim() : '';
    const hasCustomVoice = enableVoice && voiceSource === 'upload-record' && Boolean(customAudioDataUrl);
    const hasTtsVoice = enableVoice && voiceSource === 'ai-tts' && Boolean(cleanDialogue);
    const hasVoiceTrack = hasCustomVoice || hasTtsVoice;

    setCurrentVideo(null);
    setErrorBanner(null);
    setIsGenerating(true);
    setProgress(10);
    setGenerationStep(
      hasVoiceTrack
        ? `Synthesizing character speech (${hasCustomVoice ? 'Custom Voice' : selectedVoice}) & queuing video...`
        : `Queuing job with ${selectedModel}...`
    );

    try {
      if (selectedModel.startsWith('pollinations:')) {
        const polModel = selectedModel.slice('pollinations:'.length);
        setGenerationStep(`Generating video via Pollinations (${polModel})...`);
        setProgress(25);
        const polRes = await apiFetch('/api/pollinations/video', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({
            prompt: targetPrompt || `Animated ${uploadedImageName || 'image'}`,
            model: polModel,
            aspectRatio,
            resolution,
            duration,
            allowPaidProviders,
          }),
        });
        const polPayload = await polRes.json();
        if (!polRes.ok || !polPayload?.videoUrl) {
          throw new Error(polPayload?.error || 'Pollinations video generation failed.');
        }

        const dlRes = await apiFetch(polPayload.videoUrl, {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });
        if (!dlRes.ok) {
          throw new Error('Generated Pollinations video could not be downloaded.');
        }
        const videoBlob = await dlRes.blob();
        const mp4Blob = new Blob([videoBlob], { type: 'video/mp4' });
        const videoObjectUrl = URL.createObjectURL(mp4Blob);
        const meta = await probeVideoMetadata(videoObjectUrl, true);
        const thumbUrl = meta.thumbnailUrl;
        const clipTitle = targetPrompt || 'Pollinations AI Video';
        const jobId = polPayload.jobId || `pol-vid-${Date.now()}`;
        const filename = `AI_Video_${clipTitle.slice(0, 22).replace(/[^a-zA-Z0-9]+/g, '_')}.mp4`;
        const serverDownloadUrl = typeof polPayload.videoUrl === 'string' ? polPayload.videoUrl : undefined;
        const newClip: GeneratedVideoClip = {
          id: jobId,
          mode: creationMode,
          prompt: clipTitle,
          model: polPayload.model || polModel,
          provider: polPayload.provider || 'Pollinations AI',
          license: 'Paid Pollen Credits',
          style: selectedStyle,
          aspectRatio,
          resolution,
          duration: polPayload.duration || meta.durationSec || duration,
          motion,
          videoUrl: videoObjectUrl,
          videoBlob: mp4Blob,
          serverDownloadUrl,
          filename,
          thumbnailUrl: thumbUrl,
          sizeBytes: mp4Blob.size,
          createdAt: Date.now(),
        };
        void saveMediaBlob(jobId, mp4Blob, { filename, mimeType: 'video/mp4', title: clipTitle, thumbnail: thumbUrl });
        setCurrentVideo(newClip);
        setHistory((prev) => [newClip, ...prev]);
        addJob({
          id: jobId,
          name: filename,
          type: 'ai-video',
          originalSize: mp4Blob.size,
          processedSize: mp4Blob.size,
          mimeType: 'video/mp4',
          status: 'completed',
          progress: 100,
          createdAt: Date.now(),
          downloadUrl: serverDownloadUrl || videoObjectUrl,
          thumbnail: thumbUrl,
        });
        setProgress(100);
        setGenerationStep('Complete');
        addToast('success', 'Pollinations Video Ready!', `Generated with ${newClip.model}`);
        return;
      }

      const queueRes = await apiFetch('/api/ai/video', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          prompt: targetPrompt || `Animated ${uploadedImageName || 'image'}`,
          ...(creationMode === 'image-to-video' && uploadedImageDataUrl
            ? { imageBase64: uploadedImageDataUrl }
            : {}),
          model: selectedModel,
          style: selectedStyle,
          motion,
          aspectRatio,
          resolution,
          duration,
          allowPaidProviders,
          enhancedPrompt: enhancedPromptUsed,
          userId: user?.email || 'anonymous',
          async: true,
          ...(hasTtsVoice
            ? {
                dialogueText: cleanDialogue,
                voice: selectedVoice,
                voiceStyle,
                voiceLanguage,
                showCaptions,
                autoMatchAudioDuration,
              }
            : {}),
          ...(hasCustomVoice && customAudioDataUrl
            ? {
                customAudioBase64: customAudioDataUrl,
                customAudioMimeType,
                dialogueText: cleanDialogue || undefined,
                showCaptions: Boolean(cleanDialogue && showCaptions),
                autoMatchAudioDuration,
              }
            : {}),
        }),
      });

      const queuePayload = await queueRes.json();
      if (!queueRes.ok || !queuePayload?.jobId) {
        throw new Error(queuePayload?.error || 'Could not queue video generation.');
      }

      const queuedId: string = queuePayload.jobId;
      setActiveJobId(queuedId);

      // Poll /api/ai/status?jobId=... until completed or failed
      let completedJob: any = null;
      const startedAt = Date.now();
      while (Date.now() - startedAt < 180_000) {
        await new Promise((r) => setTimeout(r, 750));
        if (!mountedRef.current) return;

        const pollRes = await apiFetch(`/api/ai/status?jobId=${encodeURIComponent(queuedId)}`, {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });
        if (!pollRes.ok) continue;
        const pollJson = await pollRes.json();
        const job = pollJson?.job;
        if (!job) continue;

        setProgress((prev) => Math.max(prev, Math.min(95, Number(job.progress) || prev + 6)));
        if (job.statusMessage) setGenerationStep(job.statusMessage);

        if (job.status === 'completed') {
          completedJob = job;
          break;
        }
        if (job.status === 'failed') {
          throw new Error(job.errorMessage || 'Video generation failed.');
        }
      }

      if (!completedJob) {
        throw new Error('Video generation timed out while waiting in queue.');
      }

      setProgress(96);
      setGenerationStep('Downloading rendered MP4 stream...');

      const dlRes = await apiFetch(`/api/ai/jobs/${encodeURIComponent(queuedId)}/download`, {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!dlRes.ok) {
        throw new Error('Completed video could not be retrieved from server.');
      }

      const videoBlob = await dlRes.blob();
      const mp4Blob = new Blob([videoBlob], { type: 'video/mp4' });
      const videoObjectUrl = URL.createObjectURL(mp4Blob);
      const useUploadedThumb = creationMode === 'image-to-video' && Boolean(uploadedImageDataUrl);
      const probed = await probeVideoMetadata(videoObjectUrl, !useUploadedThumb);
      const thumbUrl = useUploadedThumb && uploadedImageDataUrl ? uploadedImageDataUrl : probed.thumbnailUrl;
      const actualDurationSec = probed.durationSec ?? duration;

      setProgress(100);
      setGenerationStep('Complete');

      const clipTitle =
        targetPrompt || (uploadedImageName ? `Animated ${uploadedImageName}` : 'Animated Image Video');
      const filename = `AI_Video_${clipTitle.slice(0, 22).replace(/[^a-zA-Z0-9]+/g, '_')}.mp4`;
      const serverDownloadUrl =
        typeof completedJob?.outputUrl === 'string' && completedJob.outputUrl
          ? completedJob.outputUrl
          : `/api/ai/jobs/${encodeURIComponent(queuedId)}/download`;

      const newClip: GeneratedVideoClip = {
        id: `vid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        mode: creationMode,
        prompt: clipTitle,
        model: completedJob.modelName || selectedModel,
        provider: completedJob.provider || 'HF Space',
        license: completedJob.license || 'Open License',
        style: selectedStyle,
        aspectRatio,
        resolution,
        duration: actualDurationSec,
        motion,
        videoUrl: videoObjectUrl,
        videoBlob: mp4Blob,
        serverDownloadUrl,
        filename,
        thumbnailUrl: thumbUrl,
        sizeBytes: mp4Blob.size,
        createdAt: Date.now(),
        hasVoiceAudio: hasVoiceTrack,
        voiceLabel: hasCustomVoice ? 'Custom Voice' : hasTtsVoice ? selectedVoice : undefined,
        dialogueText: cleanDialogue || undefined,
      };

      void saveMediaBlob(queuedId, mp4Blob, {
        filename,
        mimeType: 'video/mp4',
        title: clipTitle,
        thumbnail: thumbUrl,
      });

      setCurrentVideo(newClip);
      setHistory((prev) => [newClip, ...prev]);

      addJob({
        id: queuedId,
        name: filename,
        type: 'ai-video',
        originalSize: mp4Blob.size,
        processedSize: mp4Blob.size,
        mimeType: 'video/mp4',
        status: 'completed',
        progress: 100,
        createdAt: Date.now(),
        downloadUrl: serverDownloadUrl || videoObjectUrl,
        thumbnail: thumbUrl,
      });

      addToast(
        'success',
        hasVoiceTrack ? 'Speaking MP4 Video Created!' : 'MP4 Video Created!',
        `Rendered via ${newClip.model}${hasVoiceTrack ? ` with ${newClip.voiceLabel} voice` : ''} and saved to My Projects.`
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to generate video right now.';
      setErrorBanner(message);
      addToast('error', 'Video Generation Failed', message);
    } finally {
      setIsGenerating(false);
      setActiveJobId(null);
    }
  };

  const buildClipFilename = (clip: GeneratedVideoClip) => {
    const cleanSlug = clip.prompt
      .slice(0, 28)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return clip.filename || `vidoclip_${cleanSlug || 'ai_video'}_${clip.aspectRatio.replace(':', 'x')}.mp4`;
  };

  const handleDownloadMp4 = async (clip: GeneratedVideoClip) => {
    const ok = await triggerReliableDownload({
      blob: clip.videoBlob,
      serverUrl: clip.serverDownloadUrl,
      filename: buildClipFilename(clip),
      mimeType: 'video/mp4',
    });
    if (ok) {
      addToast('success', 'MP4 Video Downloaded', 'Saved directly to your device downloads.');
    } else {
      addToast('error', 'Download Failed', 'Unable to access MP4 video stream.');
    }
  };

  const handleSaveClipToGallery = async (clip: GeneratedVideoClip) => {
    try {
      const outcome = await saveFileToPhoneGallery({
        blob: clip.videoBlob,
        serverUrl: clip.serverDownloadUrl,
        filename: buildClipFilename(clip),
        title: clip.prompt,
      });
      addToast(
        'success',
        outcome === 'shared' ? 'Ready for Phone Gallery' : 'Saved to Downloads',
        outcome === 'shared' ? 'Tap "Save Video" in the share sheet.' : 'Saved to device Downloads folder.'
      );
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      addToast(
        'error',
        'Could Not Save to Gallery',
        err instanceof Error ? err.message : 'Unable to save video to gallery.'
      );
    }
  };

  const allVideoModels = [...VIDEO_MODELS, ...pollinationsVideoModels];
  const selectedModelMeta = allVideoModels.find((m) => m.id === selectedModel) || allVideoModels[0];

  return (
    <div className="min-h-screen bg-[#080B16] text-[#F8FAFC] font-[Poppins] py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-8">
        {/* Top Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800/80 pb-6">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-500/10 border border-violet-500/30 text-violet-300 text-xs font-bold mb-2">
              <span className="w-2 h-2 rounded-full bg-violet-400 animate-pulse" />
              <span>HUGGING FACE AI VIDEO STUDIO</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight">
              AI Video Creator & Image Animator
            </h1>
            <p className="text-xs sm:text-sm text-[#A6B2C8] mt-1">
              Generate MP4 videos from prompts or animate uploaded photos with LTX-Video Distilled (Free) or Wan 2.2 TI2V-5B (Authorized HF Provider) with queued job tracking.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigateTo('home')}
              className="px-4 py-2 rounded-xl bg-[#121A2D] hover:bg-[#172139] text-slate-300 border border-slate-700/80 text-xs font-semibold transition cursor-pointer"
            >
              Back to Home
            </button>
            <button
              type="button"
              onClick={() => navigateTo('projects')}
              className="px-4 py-2 rounded-xl bg-violet-600/20 hover:bg-violet-600/30 text-violet-300 border border-violet-500/40 text-xs font-bold transition cursor-pointer"
            >
              My Projects
            </button>
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="flex flex-wrap items-center gap-3 bg-[#121A2D] p-2 rounded-2xl border border-slate-800 w-fit">
          <button
            type="button"
            onClick={() => setCreationMode('text-to-video')}
            className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition cursor-pointer ${
              creationMode === 'text-to-video'
                ? 'bg-gradient-to-r from-violet-600 to-cyan-500 text-white shadow-lg shadow-violet-600/25'
                : 'text-slate-300 hover:text-white hover:bg-white/5'
            }`}
          >
            Text to Video
          </button>
          <button
            type="button"
            onClick={() => setCreationMode('image-to-video')}
            className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition cursor-pointer ${
              creationMode === 'image-to-video'
                ? 'bg-gradient-to-r from-violet-600 to-cyan-500 text-white shadow-lg shadow-violet-600/25'
                : 'text-slate-300 hover:text-white hover:bg-white/5'
            }`}
          >
            Animate Image to Video
          </button>
        </div>

        {/* Main Studio Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* LEFT PANEL: CONTROLS */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-[#121A2D] border border-slate-800 rounded-2xl p-5 space-y-5 shadow-xl">
              {creationMode === 'image-to-video' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                      Upload Image to Animate
                    </label>
                    {uploadedImageDataUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setUploadedImageDataUrl(null);
                          setUploadedImageName('');
                        }}
                        className="text-[11px] font-bold text-rose-400 hover:text-rose-300 cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>

                  {uploadedImageDataUrl ? (
                    <div className="rounded-xl overflow-hidden border border-cyan-500/40 bg-[#080B16] p-3 space-y-2">
                      <div className="aspect-video w-full rounded-lg overflow-hidden bg-slate-950 flex items-center justify-center">
                        <img
                          src={uploadedImageDataUrl}
                          alt="Uploaded source"
                          className="max-h-48 w-auto object-contain"
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300 px-1">
                        <span className="truncate font-semibold">{uploadedImageName || 'Source image ready'}</span>
                        <label className="text-cyan-400 hover:text-cyan-300 font-bold cursor-pointer">
                          Change Photo
                          <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                        </label>
                      </div>
                    </div>
                  ) : (
                    <label className="block border-2 border-dashed border-slate-700 hover:border-cyan-400 rounded-2xl p-6 text-center cursor-pointer bg-[#0E1425]/70 hover:bg-[#0E1425] transition space-y-2">
                      <span className="inline-block px-3 py-1 rounded-lg bg-cyan-500/15 text-cyan-300 text-xs font-bold border border-cyan-500/30">
                        Select Photo to Animate
                      </span>
                      <p className="text-xs text-slate-300 font-medium">Upload JPG, PNG, or WebP image</p>
                      <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                    </label>
                  )}
                </div>
              )}

              {/* Prompt Input + Enhancer */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    {creationMode === 'image-to-video' ? 'Animation & Movement Prompt' : 'Video Scene Prompt'}
                  </label>
                  {prompt && (
                    <button
                      type="button"
                      onClick={() => {
                        setPrompt('');
                        setEnhancedPromptUsed(undefined);
                      }}
                      className="text-[11px] font-bold text-slate-400 hover:text-white cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <textarea
                  value={prompt}
                  onChange={(e) => {
                    setPrompt(e.target.value);
                    setEnhancedPromptUsed(undefined);
                  }}
                  rows={4}
                  placeholder="Describe the scene and movement (e.g. A person walking down a sunlit boulevard with hair blowing in the wind, smooth cinema push-in)..."
                  className="w-full bg-[#0E1425] border border-slate-700/80 focus:border-violet-400 rounded-xl p-3.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none resize-none leading-relaxed"
                />

                <AiPromptEnhancer
                  prompt={prompt}
                  mode="video"
                  style={selectedStyle}
                  motion={motion}
                  onApplyPrompt={(selected) => {
                    setPrompt(selected);
                    setEnhancedPromptUsed(selected);
                  }}
                />

                <div className="space-y-1.5 pt-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    Add Natural Movement Descriptions:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {SUBJECT_MOVEMENT_PRESETS.map((mv) => (
                      <button
                        key={mv}
                        type="button"
                        onClick={() => appendMovementHint(mv)}
                        className="text-[10px] px-2.5 py-1 rounded-lg bg-[#0E1425] hover:bg-slate-800 text-slate-300 hover:text-cyan-300 border border-slate-800 transition cursor-pointer"
                      >
                        + {mv}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Character Voice & Speaking Animation Panel */}
              <div className="space-y-3 pt-3 border-t border-slate-800/80">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-cyan-300 block">
                      Character Voice & Dialogue
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Make the character in the video speak out loud
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEnableVoice(!enableVoice)}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      enableVoice
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                        : 'bg-[#0E1425] border-slate-700 text-slate-400'
                    }`}
                  >
                    {enableVoice ? 'Voice On' : 'Silent Video'}
                  </button>
                </div>

                {enableVoice && (
                  <div className="space-y-3 p-3.5 rounded-2xl bg-[#0E1425] border border-cyan-500/25">
                    {/* Voice Source Switcher */}
                    <div className="grid grid-cols-2 gap-1.5 bg-[#080B16] p-1 rounded-xl border border-slate-800">
                      <button
                        type="button"
                        onClick={() => setVoiceSource('ai-tts')}
                        className={`py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                          voiceSource === 'ai-tts'
                            ? 'bg-gradient-to-r from-violet-600 to-cyan-500 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        AI Character Voice
                      </button>
                      <button
                        type="button"
                        onClick={() => setVoiceSource('upload-record')}
                        className={`py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                          voiceSource === 'upload-record'
                            ? 'bg-gradient-to-r from-violet-600 to-cyan-500 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Record / Upload Voice
                      </button>
                    </div>

                    {voiceSource === 'ai-tts' ? (
                      <>
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <label className="text-[11px] font-bold text-slate-200">
                              What should the character say?
                            </label>
                            {dialogueText && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDialogueText('');
                                  setVoicePreviewUrl(null);
                                }}
                                className="text-[10px] font-bold text-slate-400 hover:text-white cursor-pointer"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                          <textarea
                            value={dialogueText}
                            onChange={(e) => setDialogueText(e.target.value)}
                            rows={3}
                            placeholder='Type character speech (leave empty for silent video), e.g. "Hey everyone! Welcome to my studio..."'
                            className="w-full bg-[#080B16] border border-slate-700/80 focus:border-cyan-400 rounded-xl p-2.5 text-xs text-white placeholder-slate-500 focus:outline-none resize-none leading-relaxed"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {SAMPLE_DIALOGUES.map((sample, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setDialogueText(sample)}
                                className="text-[10px] px-2 py-0.5 rounded bg-[#121A2D] hover:bg-slate-800 text-slate-300 border border-slate-700/80 cursor-pointer"
                              >
                                Sample {idx + 1}
                              </button>
                            ))}
                            {['<laugh>', '<breath>', '<gasp>'].map((tag) => (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => setDialogueText((prev) => (prev ? `${prev.trim()} ${tag}` : tag))}
                                className="text-[10px] px-2 py-0.5 rounded bg-violet-950/50 hover:bg-violet-900/60 text-violet-300 border border-violet-500/30 cursor-pointer"
                              >
                                + {tag}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[10px] font-bold uppercase text-slate-400 block">
                              Character Voice
                            </label>
                            <select
                              value={selectedVoice}
                              onChange={(e) => setSelectedVoice(e.target.value as CharacterVoiceId)}
                              className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-2.5 py-2 text-xs font-bold text-white"
                            >
                              {CHARACTER_VOICES.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label className="text-[10px] font-bold uppercase text-slate-400 block">
                              Language
                            </label>
                            <select
                              value={voiceLanguage}
                              onChange={(e) => setVoiceLanguage(e.target.value)}
                              className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-2.5 py-2 text-xs font-bold text-white"
                            >
                              {VOICE_LANGUAGES.map((l) => (
                                <option key={l.code} value={l.code}>
                                  {l.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="text-[10px] font-bold uppercase text-slate-400 block">
                            Speaking Tone & Delivery
                          </label>
                          <select
                            value={voiceStyle}
                            onChange={(e) => setVoiceStyle(e.target.value)}
                            className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-2.5 py-2 text-xs font-medium text-white"
                          >
                            {VOICE_STYLES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handlePreviewVoice}
                            disabled={isPreviewingVoice || !dialogueText.trim()}
                            className="px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/40 text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                          >
                            {isPreviewingVoice ? 'Synthesizing Voice...' : 'Preview Character Voice'}
                          </button>
                          {voicePreviewDuration && (
                            <span className="text-[10px] font-mono text-emerald-300">
                              ~{voicePreviewDuration}s audio
                            </span>
                          )}
                        </div>

                        {voicePreviewUrl && (
                          <audio
                            key={voicePreviewUrl}
                            src={voicePreviewUrl}
                            controls
                            autoPlay
                            className="w-full h-9 rounded-lg"
                          />
                        )}
                      </>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleToggleMicRecording}
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                              isRecordingMic
                                ? 'bg-rose-600 border-rose-400 text-white animate-pulse'
                                : 'bg-violet-600/20 hover:bg-violet-600/30 border-violet-500/40 text-violet-200'
                            }`}
                          >
                            {isRecordingMic
                              ? `Stop Recording (${recordingSeconds}s / 25s)`
                              : 'Record Voice With Mic'}
                          </button>

                          <label className="px-3.5 py-2 rounded-xl bg-[#121A2D] hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer">
                            Upload Audio File
                            <input
                              type="file"
                              accept="audio/*"
                              onChange={handleCustomAudioUpload}
                              className="hidden"
                            />
                          </label>
                        </div>

                        {customAudioDataUrl && (
                          <div className="p-2.5 rounded-xl bg-[#080B16] border border-emerald-500/30 space-y-2">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-emerald-300 font-bold truncate">{customAudioName}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setCustomAudioDataUrl(null);
                                  setCustomAudioName('');
                                }}
                                className="text-rose-400 font-bold cursor-pointer"
                              >
                                Remove
                              </button>
                            </div>
                            <audio src={customAudioDataUrl} controls className="w-full h-9" />
                          </div>
                        )}

                        <div className="space-y-1">
                          <label className="text-[10px] font-bold uppercase text-slate-400 block">
                            Optional Captions Text (for subtitles on video)
                          </label>
                          <input
                            type="text"
                            value={dialogueText}
                            onChange={(e) => setDialogueText(e.target.value)}
                            placeholder="Optional spoken transcript to display as captions..."
                            className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500"
                          />
                        </div>
                      </div>
                    )}

                    <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                      <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showCaptions}
                          onChange={(e) => setShowCaptions(e.target.checked)}
                          className="accent-cyan-400"
                        />
                        <span>Show speaking captions (subtitles) on the video</span>
                      </label>
                      <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoMatchAudioDuration}
                          onChange={(e) => setAutoMatchAudioDuration(e.target.checked)}
                          className="accent-cyan-400"
                        />
                        <span>Auto-extend video length so character finishes speaking</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Model & Cost Control */}
              <div className="space-y-2 pt-2 border-t border-slate-800/80">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-300 block">
                  Video Generation Engine
                </label>
                <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                  {allVideoModels.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedModel(m.id)}
                      className={`w-full p-2.5 rounded-xl text-left border transition cursor-pointer ${
                        selectedModel === m.id
                          ? 'bg-violet-950/50 border-violet-400'
                          : 'bg-[#0E1425] border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white">{m.label}</span>
                        <span
                          className={`text-[9px] font-bold px-2 py-0.5 rounded shrink-0 ${
                            m.paidProviderRequired
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                              : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          }`}
                        >
                          {m.license}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 mt-1">{m.desc}</p>
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-slate-400 leading-relaxed pt-1">
                  Video synthesis runs via dedicated video models (LTX-Video / Wan 2.2 / Pollinations), separate from Cloudflare Workers AI image generation. All Pollinations video models currently require paid Pollen credits.
                </p>

                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#080B16] border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowPaidProviders}
                    onChange={(e) => setAllowPaidProviders(e.target.checked)}
                    className="mt-0.5 accent-cyan-400"
                  />
                  <div className="text-[10px] leading-relaxed">
                    <span className="font-bold text-slate-200 block">
                      Authorize Paid Video Credits (HF Wan / Pollinations) ({hfTokenConfigured ? 'HF_TOKEN Ready' : 'Requires Key'})
                    </span>
                    <span className="text-slate-400">
                      Off by default for zero accidental billing. Must be checked to run metered Wan-AI or Pollinations video models.
                    </span>
                  </div>
                </label>
              </div>

              {/* Visual Style */}
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-300 block">
                  Visual Style & Color Grade
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {VIDEO_STYLES.map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => setSelectedStyle(style.id)}
                      className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                        selectedStyle === style.id
                          ? 'bg-violet-600/25 border-violet-400 text-white'
                          : 'bg-[#0E1425] border-slate-800/80 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="font-bold text-xs text-white">{style.label}</div>
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">{style.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Camera Motion Preset */}
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-300 block">
                  Camera Movement
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {CAMERA_MOTIONS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMotion(m.id)}
                      className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                        motion === m.id
                          ? 'bg-cyan-500/20 border-cyan-400 text-white'
                          : 'bg-[#0E1425] border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <div className="font-bold text-xs text-white">{m.label}</div>
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">{m.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Aspect Ratio, Resolution & Duration */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold uppercase text-slate-300 block">Ratio</label>
                  <select
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value as any)}
                    className="w-full bg-[#0E1425] border border-slate-800 rounded-xl px-2.5 py-2 text-xs font-bold text-white"
                  >
                    <option value="9:16">9:16 Vertical</option>
                    <option value="16:9">16:9 Wide</option>
                    <option value="1:1">1:1 Square</option>
                    <option value="4:5">4:5 Feed</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold uppercase text-slate-300 block">Resolution</label>
                  <select
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value as '480p' | '720p')}
                    className="w-full bg-[#0E1425] border border-slate-800 rounded-xl px-2.5 py-2 text-xs font-bold text-white"
                  >
                    <option value="720p">720p HD</option>
                    <option value="480p">480p Fast</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold uppercase text-slate-300 block">Duration</label>
                  <select
                    value={duration}
                    onChange={(e) => setDuration(Number(e.target.value))}
                    className="w-full bg-[#0E1425] border border-slate-800 rounded-xl px-2.5 py-2 text-xs font-bold text-white"
                  >
                    <option value={3}>3 sec</option>
                    <option value={5}>5 sec</option>
                    <option value={8}>8 sec</option>
                    <option value={10}>10 sec</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleGenerateVideo()}
                disabled={isGenerating}
                className="w-full py-4 rounded-xl font-bold text-sm text-white bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-500 hover:from-violet-500 hover:to-cyan-400 shadow-xl shadow-violet-600/25 transition disabled:opacity-50 cursor-pointer"
              >
                {isGenerating
                  ? `Processing Video Queue (${progress}%)...`
                  : creationMode === 'image-to-video'
                  ? `Animate Image (${selectedModelMeta.label.split(' ')[0]})`
                  : `Generate AI Video (${selectedModelMeta.label.split(' ')[0]})`}
              </button>
            </div>
          </div>

          {/* RIGHT PANEL: PLAYER */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-6 min-h-[540px] flex flex-col justify-between relative overflow-hidden shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-4">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      isGenerating ? 'bg-amber-400 animate-ping' : currentVideo ? 'bg-emerald-400' : 'bg-slate-600'
                    }`}
                  />
                  <span className="text-xs font-bold text-slate-300 flex flex-wrap items-center gap-2">
                    <span>
                      {isGenerating
                        ? generationStep
                        : currentVideo
                        ? `${currentVideo.model} • ${currentVideo.resolution} • ${currentVideo.duration}s (${(
                            currentVideo.sizeBytes / 1024
                          ).toFixed(0)} KB)`
                        : 'AI Video Preview Stage'}
                    </span>
                    {!isGenerating && currentVideo?.hasVoiceAudio && (
                      <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 text-[10px] font-bold">
                        Voice: {currentVideo.voiceLabel || 'Enabled'}
                      </span>
                    )}
                  </span>
                </div>

                {activeJobId && (
                  <span className="text-[10px] font-mono text-amber-300 bg-amber-950/50 px-2 py-0.5 rounded border border-amber-500/30">
                    Job: {activeJobId.slice(-8)}
                  </span>
                )}
              </div>

              {errorBanner && (
                <div className="mt-4 p-3.5 rounded-2xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200 leading-relaxed">
                  <strong className="block text-rose-300 mb-0.5">Video Generation Notice</strong>
                  {errorBanner}
                </div>
              )}

              <div className="my-auto py-6 flex items-center justify-center">
                {isGenerating ? (
                  <div className="text-center space-y-4 max-w-md p-8">
                    <div className="w-16 h-16 rounded-2xl bg-violet-500/10 border border-violet-500/30 flex items-center justify-center mx-auto">
                      <div className="w-8 h-8 rounded-full border-3 border-cyan-400 border-t-transparent animate-spin" />
                    </div>
                    <h3 className="text-base font-bold text-white">{generationStep}</h3>
                    <div className="w-64 mx-auto bg-slate-900 rounded-full h-2.5 overflow-hidden border border-slate-800">
                      <div
                        className="bg-gradient-to-r from-violet-500 to-cyan-400 h-full transition-all duration-300"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <p className="text-xs text-slate-400">
                      Polling live server job queue for H.264 MP4 output ({aspectRatio} @ {resolution})...
                    </p>
                  </div>
                ) : currentVideo ? (
                  <div className="w-full flex flex-col items-center space-y-4">
                    <div
                      className={`relative rounded-2xl overflow-hidden border border-slate-700 shadow-2xl bg-black flex items-center justify-center ${
                        currentVideo.aspectRatio === '9:16'
                          ? 'w-full max-w-[300px] aspect-[9/16]'
                          : currentVideo.aspectRatio === '1:1'
                          ? 'w-full max-w-[420px] aspect-square'
                          : currentVideo.aspectRatio === '4:5'
                          ? 'w-full max-w-[360px] aspect-[4/5]'
                          : 'w-full max-w-[600px] aspect-video'
                      }`}
                    >
                      <video
                        key={currentVideo.id}
                        src={currentVideo.videoUrl}
                        poster={currentVideo.thumbnailUrl}
                        controls
                        autoPlay
                        loop
                        playsInline
                        className="w-full h-full object-contain bg-black"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="text-center space-y-4 max-w-md p-8">
                    <h3 className="text-base font-bold text-white">
                      {creationMode === 'image-to-video'
                        ? 'Upload a Photo to Animate With AI'
                        : 'Create Real MP4 Videos From Prompts'}
                    </h3>
                    <p className="text-xs text-[#A6B2C8] leading-relaxed">
                      Enter a descriptive prompt or sample below, select LTX-Video Distilled (Free) or Wan 2.2 TI2V-5B (with authorized HF Provider), and queue a real H.264 MP4 video.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setCreationMode('text-to-video');
                        const sample = SAMPLE_VIDEO_PROMPTS[0];
                        setPrompt(sample);
                        void handleGenerateVideo(sample);
                      }}
                      className="px-4 py-2 rounded-xl bg-violet-600/20 hover:bg-violet-600/30 text-violet-300 border border-violet-500/30 text-xs font-bold transition cursor-pointer"
                    >
                      Try Sample Prompt Video
                    </button>
                  </div>
                )}
              </div>

              {currentVideo && !isGenerating && (
                <div className="border-t border-slate-800/80 pt-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="text-xs text-slate-400 truncate max-w-md">
                    <span className="text-slate-500 font-semibold">Engine: </span>
                    <span className="text-slate-200 font-medium">
                      {currentVideo.provider} ({currentVideo.license})
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-end">
                    <button
                      type="button"
                      onClick={() => handleDownloadMp4(currentVideo)}
                      className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 hover:from-violet-500 hover:to-cyan-400 text-white text-xs font-bold transition shadow-lg cursor-pointer"
                    >
                      Download MP4 Video
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveClipToGallery(currentVideo)}
                      className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
                    >
                      Save to Gallery
                    </button>
                  </div>
                </div>
              )}
            </div>

            {history.length > 0 && (
              <div className="bg-[#121A2D] border border-slate-800 rounded-2xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Generated Videos This Session ({history.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setHistory([]);
                      setCurrentVideo(null);
                    }}
                    className="px-3 py-1 rounded-lg bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/50 text-[11px] font-bold cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {history.map((clip) => (
                    <div
                      key={clip.id}
                      onClick={() => setCurrentVideo(clip)}
                      className={`p-2.5 rounded-xl border text-left transition cursor-pointer space-y-2 ${
                        currentVideo?.id === clip.id
                          ? 'bg-violet-950/40 border-violet-500'
                          : 'bg-[#0E1425] border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="aspect-video rounded-lg overflow-hidden bg-black relative">
                        {clip.thumbnailUrl && (
                          <img src={clip.thumbnailUrl} alt={clip.prompt} className="w-full h-full object-cover opacity-85" />
                        )}
                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[9px] font-mono text-cyan-300">
                          {clip.aspectRatio} • {clip.resolution}
                        </span>
                      </div>
                      <div className="text-xs font-bold text-white truncate">{clip.prompt}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
