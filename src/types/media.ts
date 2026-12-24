export type ToolId =
  | 'home'
  | 'all-tools'
  | 'projects'
  | 'ai-video-creator'
  | 'ai-image-studio'
  | 'ai-image-editor'
  | 'bg-remover'
  | 'ai-writer-audio'
  | 'video-compressor'
  | 'image-compressor'
  | 'image-editor'
  | 'video-downloader'
  | 'converter'
  | 'media-converter'
  | 'social-resizer'
  | 'pricing'
  | 'faq'
  | 'about'
  | 'contact'
  | 'terms'
  | 'privacy'
  | 'dmca'
  | 'copyright'
  | 'admin'
  | 'auth'
  | 'login';

export type Platform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'twitter' | 'direct';

export interface VideoStreamOption {
  quality: string;
  format: string;
  size: string;
  sizeBytes?: number;
  extension: string;
  mimeType?: string;
  url: string;
  requiresAuth?: boolean;
}

export interface YouTubePlaylistItem {
  videoId: string;
  title: string;
  author?: string;
  duration?: string;
  thumbnail: string;
  url: string;
}

export interface VideoAnalysisResult {
  title: string;
  platform: Platform | string;
  videoId?: string;
  playlistId?: string;
  urlType?: 'standard' | 'shorts' | 'playlist';
  isShort?: boolean;
  isPlaylist?: boolean;
  isAuthorized?: boolean;
  duration?: string;
  thumbnail?: string;
  author?: string;
  channelUrl?: string;
  sourceHost?: string;
  originalUrl?: string;
  officialWatchUrl?: string;
  creatorStudioUrl?: string;
  playlistTitle?: string;
  playlistCount?: number;
  playlistItems?: YouTubePlaylistItem[];
  metadata?: {
    views?: string;
    publishedAt?: string;
    license?: string;
    category?: string;
    dataSource?: string;
  };
  isDirectMedia?: boolean;
  availableStreams: VideoStreamOption[];
  streams?: VideoStreamOption[];
  directPreviewUrl?: string;
  legalNotice?: string;
  restrictionNotice?: string;
  message?: string;
}

export interface MediaJob {
  id: string;
  name: string;
  type:
    | 'video-compress'
    | 'video_compress'
    | 'image-compress'
    | 'image_compress'
    | 'image-edit'
    | 'image_edit'
    | 'video-download'
    | 'video_download'
    | 'convert'
    | 'media_convert'
    | 'ai-video'
    | 'ai-image'
    | 'bg-remove'
    | 'social-resize'
    | string;
  originalSize: number;
  processedSize?: number;
  compressedSize?: number;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progress?: number;
  createdAt?: number;
  timestamp: number;
  downloadUrl?: string;
  fileName?: string;
  error?: string;
  mimeType?: string;
  thumbnail?: string;
  duration?: number;
  dimensions?: { width: number; height: number };
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message?: string;
}

export type CompressionPreset = 'high' | 'balanced' | 'small' | 'social' | 'custom';

export interface CompressionSettings {
  preset: CompressionPreset;
  targetSizeMB?: number;
  resolutionScale: number; // 1, 0.75, 0.5, 0.35
  fps: number; // 24, 30, 60
  format?: 'mp4' | 'webm';
  includeAudio: boolean;
  targetBitrateMbps?: number;
}

export interface ImageCompressionSettings {
  quality: number; // 0.1 to 1.0
  format: 'image/jpeg' | 'image/png' | 'image/webp';
  maxWidth?: number;
  maxHeight?: number;
  maintainAspectRatio?: boolean;
}

export interface ImageEditorSettings {
  cropPreset: 'original' | '1:1' | '9:16' | '4:5' | '16:9';
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  brightness: number; // -100 to 100
  contrast: number; // -100 to 100
  saturation: number; // -100 to 100
  blur: number; // 0 to 20
  grayscale: number; // 0 to 100
  sepia: number; // 0 to 100
  invert: number; // 0 to 100
  borderWidth: number;
  borderColor: string;
  exportFormat: 'image/jpeg' | 'image/png' | 'image/webp';
  format?: 'image/jpeg' | 'image/png' | 'image/webp';
  quality: number; // 0.1 to 1.0
  textOverlay?: {
    text: string;
    fontSize: number;
    color: string;
    bgColor: string;
    position: 'top' | 'center' | 'bottom';
  };
  watermark?: {
    enabled: boolean;
    text: string;
    opacity: number;
  };
}

export type ImageEditSettings = ImageEditorSettings;

export interface SocialPlatformPreset {
  id: string;
  name: string;
  platform: 'Instagram' | 'TikTok' | 'YouTube' | 'Facebook' | 'WhatsApp' | 'X / Twitter' | 'LinkedIn' | 'Pinterest';
  width: number;
  height: number;
  aspectRatio: string;
  maxDurationSec?: number;
  recommendedSizeMB: number;
  description: string;
}
