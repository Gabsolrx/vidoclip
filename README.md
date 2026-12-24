# Vidoclip — AI Image, Video & Media Studio

Vidoclip is a full-stack AI creative studio and multimedia toolkit built with React 19, TypeScript, Vite, Tailwind CSS v4, Node.js, Express, and Supabase.

## Key Capabilities

- **AI Image Studio & Editor**: Generate images and run true image-to-image edits via Cloudflare Workers AI, Hugging Face, and Pollinations AI with prompt enhancement.
- **AI Video Creator & Image Animator**: Create AI videos and animate images with async job polling and MP4 downloads.
- **AI Background Remover & Compositor**: Remove image backgrounds and composite cutouts onto solid colors or custom scenes using FFmpeg.
- **AI Writer, Chat & Voice Studio**: Editorial writing, prompt engineering, chat, and text-to-speech audio generation.
- **Media Tools**: Social Media Resizer (9:16, 16:9, 1:1, 4:5), Server/Browser Video Compressor, Batch Image Compressor with ZIP export, Photo Editor, Media Converter, and SSRF-protected Media Analyzer.
- **Accounts, Analytics & Admin Console**: HMAC-signed user & admin sessions, tool analytics, upload limit controls, and Supabase persistence.

---

## Architecture (Split Deployment Ready)

- **Frontend (`dist/`)**: React + Vite SPA deployed independently on **Vercel Free Hobby Plan** (`npm run build`), communicating with the backend via `src/config/api.ts` and `VITE_API_URL`.
- **Backend (`dist-server/server.mjs`)**: Express + TypeScript API server deployed independently on **Render Free Web Service** (`npm run build:backend` -> `npm start`), with bundled `ffmpeg-static` / `ffprobe-static`, strict CORS allowlist, `/health` & `/api/health` (`GET` and `HEAD`), and graceful shutdown.
- **Database & Durable Output Storage**: **Supabase Postgres** (`registered_users`, `tool_usage_logs`, `ai_generations`, `platform_settings`) and **Supabase Storage** (`vidoclip-outputs` private bucket) so user accounts and AI outputs persist across backend restarts.
- **Keep-Warm Monitoring**: **UptimeRobot Free Plan** pinging `GET /health` every 5 minutes.

---

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your local/Supabase/AI keys.
3. Run the unified full-stack development server on port `3000`:
   ```bash
   npm run dev
   ```
   Or run frontend (`5173` with Vite `/api` proxy) and backend (`3000`) separately:
   ```bash
   npm run dev:backend
   npm run dev:frontend
   ```

## Production Build Commands

- **Frontend (Vercel)**:
  ```bash
  npm run build
  ```
- **Backend (Render)**:
  ```bash
  npm run build:backend
  npm start
  ```

See [DEPLOYMENT.md](./DEPLOYMENT.md) for the complete step-by-step guide to deploying on GitHub, Supabase, Render Free, Vercel Free, and UptimeRobot Free.
