import { ToolId } from '../types/media';

export type ToolCategory = 'all' | 'ai' | 'social' | 'video' | 'image' | 'audio' | 'convert';

export interface PlatformTool {
  id: string;
  name: string;
  tagline: string;
  description: string;
  category: Exclude<ToolCategory, 'all'>;
  toolId: ToolId;
  badge?: string;
  features: string[];
  keywords: string[];
  status: 'Active' | 'Pro' | 'New';
  popular?: boolean;
  isAi?: boolean;
}

export const TOOL_CATEGORIES: { id: ToolCategory; label: string }[] = [
  { id: 'all', label: 'All Tools' },
  { id: 'ai', label: 'AI Studio' },
  { id: 'social', label: 'Social Media' },
  { id: 'video', label: 'Video Tools' },
  { id: 'image', label: 'Image Tools' },
  { id: 'audio', label: 'Audio Tools' },
  { id: 'convert', label: 'Converters' },
];

export const TOOL_REGISTRY: PlatformTool[] = [
  {
    id: 'ai-video-creator',
    name: 'AI Video Creator & Image Animator',
    tagline: 'Text prompt to video & uploaded image animation',
    description: 'Turn text prompts or uploaded photos into dynamic animated HD MP4 videos with camera motion, lighting effects, and visual styles.',
    category: 'ai',
    toolId: 'ai-video-creator',
    badge: 'AI',
    features: ['Text to MP4 Video', 'Upload & Animate Image', 'Camera Motion Presets'],
    keywords: ['ai video', 'text to video', 'image to video', 'animate image', 'mp4 generator'],
    status: 'Active',
    popular: true,
    isAi: true,
  },
  {
    id: 'ai-image-studio',
    name: 'AI Image Generator',
    tagline: 'High-resolution text-to-image synthesis',
    description: 'Generate high-resolution illustrations, thumbnails, social banners, and photorealistic visuals from text prompts.',
    category: 'ai',
    toolId: 'ai-image-studio',
    badge: 'AI',
    features: ['Text to HD Artwork', 'FLUX & Qwen Models', 'Structured Prompt Enhancer'],
    keywords: ['ai image', 'text to image', 'art generator', 'thumbnail maker'],
    status: 'Active',
    popular: true,
    isAi: true,
  },
  {
    id: 'ai-image-editor',
    name: 'AI Image Editor',
    tagline: 'Edit photos, clothing & scenes via AI instructions',
    description: 'Upload existing photos and modify outfits, swap backgrounds, change environments, or enhance details while preserving subject identity.',
    category: 'ai',
    toolId: 'ai-image-editor',
    badge: 'AI',
    features: ['True Image-to-Image Edit', 'Qwen-Edit & FLUX Kontext', 'Before/After Comparison'],
    keywords: ['ai image editor', 'edit image prompt', 'change outfit ai', 'swap background', 'image to image'],
    status: 'New',
    popular: true,
    isAi: true,
  },
  {
    id: 'bg-remover',
    name: 'AI Image Background Remover',
    tagline: 'Instant transparent PNG cutout & AI backdrop swap',
    description: 'Automatically isolate people, products, and objects with transparent backgrounds and swap in studio colors or AI-generated scenes.',
    category: 'ai',
    toolId: 'bg-remover',
    badge: 'AI',
    features: ['One-Click Alpha Cutout', 'Transparent PNG Export', 'Studio & AI Backdrops'],
    keywords: ['background remover', 'remove background', 'transparent png', 'cutout', 'ai eraser', 'backdrop'],
    status: 'Active',
    popular: true,
    isAi: true,
  },
  {
    id: 'ai-writer-audio',
    name: 'AI Writer, Chat & Voice Studio',
    tagline: 'Articles, captions, chatbot & text-to-speech audio',
    description: 'Write articles, blog posts, rewrites, summaries, and social captions, chat with AI models, and synthesize downloadable MP3/WAV voiceovers.',
    category: 'ai',
    toolId: 'ai-writer-audio',
    badge: 'AI',
    features: ['Articles & Captions', 'AI Chatbot', 'Text-to-Speech MP3/WAV'],
    keywords: ['ai writer', 'chatbot', 'text generation', 'article', 'captions', 'tts', 'text to speech', 'voice', 'audio'],
    status: 'New',
    popular: true,
    isAi: true,
  },
  {
    id: 'social-resizer',
    name: 'Social Media Video & Image Resizer',
    tagline: 'Resize any image or video to any social aspect ratio',
    description: 'Resize any social media video or photo to 9:16 TikTok/Reels/Shorts, 1:1 Instagram, 4:5 Portrait, 16:9 YouTube, or any custom aspect ratio.',
    category: 'social',
    toolId: 'social-resizer',
    badge: 'POPULAR',
    features: ['Video & Image Resizing', 'Blur Fill / Crop / Pad', 'All Social Aspect Ratios'],
    keywords: ['resize', 'aspect ratio', '9:16', '16:9', '1:1', '4:5', 'tiktok', 'reels', 'youtube', 'instagram'],
    status: 'Active',
    popular: true,
  },
  {
    id: 'video-downloader',
    name: 'Social Video Downloader',
    tagline: 'Download 4K & HD videos from social platforms',
    description: 'Save public videos and audio in 4K Ultra HD, 1080p, 720p, and MP3 directly to your phone gallery or computer.',
    category: 'social',
    toolId: 'video-downloader',
    badge: '4K',
    features: ['4K 2160p & 1080p MP4', 'Facebook, TikTok, Instagram, X', 'Direct Gallery Save'],
    keywords: ['download video', 'facebook', 'tiktok', 'instagram', 'x', 'twitter', '4k', 'mp4'],
    status: 'Active',
    popular: true,
  },
  {
    id: 'video-compressor',
    name: 'Smart Video Compressor',
    tagline: 'Reduce video file size by up to 80%',
    description: 'Shrink MP4, WebM, and MOV file sizes by up to 80% for WhatsApp, Discord, and email without losing visual clarity.',
    category: 'video',
    toolId: 'video-compressor',
    badge: 'FAST',
    features: ['Up to 80% Size Reduction', 'Custom Bitrate & Scale', 'Instant Browser Encoding'],
    keywords: ['compress video', 'shrink video', 'reduce size', 'whatsapp video', 'mp4 compressor'],
    status: 'Active',
    popular: true,
  },
  {
    id: 'image-editor',
    name: 'Pro Photo Editor',
    tagline: 'Crop, filter, adjust lighting, and add watermarks',
    description: 'Crop, resize, rotate, flip, adjust brightness & contrast, apply studio filters, and add custom text overlays or watermarks.',
    category: 'image',
    toolId: 'image-editor',
    features: ['Aspect Ratio Crop', 'Studio Color Filters', 'Text & Watermark Branding'],
    keywords: ['photo editor', 'image editor', 'crop image', 'filters', 'watermark'],
    status: 'Active',
    popular: true,
  },
  {
    id: 'image-compressor',
    name: 'Batch Image Compressor',
    tagline: 'Compress up to 20 images at once with ZIP export',
    description: 'Compress up to 20 JPG, PNG, and WebP photos at once with instant before/after size comparison and one-click ZIP archive download.',
    category: 'image',
    toolId: 'image-compressor',
    features: ['Batch 20 Images', 'WebP / JPG / PNG Output', 'One-Click ZIP Export'],
    keywords: ['compress image', 'batch photo compressor', 'webp optimizer', 'shrink photo'],
    status: 'Active',
    popular: true,
  },
  {
    id: 'video-to-mp3',
    name: 'Video to MP3 / WAV Audio Extractor',
    tagline: 'Extract clean audio tracks from video files',
    description: 'Extract clean, high-bitrate audio tracks from MP4, WebM, and MOV video files directly in your browser.',
    category: 'audio',
    toolId: 'converter',
    features: ['Lossless WAV Extraction', 'Fast Audio Ripping', 'Zero Upload Delay'],
    keywords: ['video to mp3', 'extract audio', 'mp4 to wav', 'audio extractor'],
    status: 'Active',
    popular: true,
  },
  {
    id: 'media-converter',
    name: 'Universal Format Converter',
    tagline: 'Convert video, audio, and image file formats',
    description: 'Convert between MP4, WebM, WAV, JPG, PNG, and WebP formats with batch queue processing.',
    category: 'convert',
    toolId: 'converter',
    features: ['Video, Audio & Image Formats', 'Batch Queue Processing', 'Local Browser Engine'],
    keywords: ['convert', 'format converter', 'webp to png', 'mp4 to webm', 'jpg to webp'],
    status: 'Active',
  },
];

export const ALL_TOOLS_REGISTRY = TOOL_REGISTRY;
