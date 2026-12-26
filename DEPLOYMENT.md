# Vidoclip Deployment Guide (Vercel Free + Render Free + UptimeRobot Free + Supabase)

This guide walks through deploying **Vidoclip** completely for free with a separated **Vercel** frontend, **Render Free** Node.js backend, **Supabase** Postgres database + private object storage, and **UptimeRobot** 5-minute health checks.

---

## How the Architecture Works

| Layer | Hosting / Service | Root Directory | Purpose |
| :--- | :--- | :--- | :--- |
| **Source Code** | GitHub | Repository root (`.`) | Stores both frontend (`src/`) and backend (`server.ts`, `src/server/`) |
| **Frontend** | Vercel Free Hobby | `.` (default) | Serves the static React/Vite SPA (`dist/`) and handles nested route refreshes via `vercel.json` |
| **Backend API** | Render Free Web Service | `.` (default) | Runs `node dist-server/server.mjs`, AI APIs, FFmpeg tools, auth, and Supabase sync |
| **Database & Storage** | Supabase Free Tier | Managed cloud | Persists users, tool analytics, settings, AI history, and generated files (`vidoclip-outputs` bucket) |
| **Keep-Warm Monitor** | UptimeRobot Free | External | Sends HTTP requests to `https://YOUR-BACKEND.onrender.com/health` every 5 minutes |

> **Honest Note on Render Free Limits:** Render Free Web Services automatically spin down after ~15 minutes with no inbound traffic and can take **30–50 seconds** to wake up on a cold start. Free plans also have a monthly instance-hour allowance (750 hours/month per workspace) and ephemeral container disks. Pinging `/health` every 5 minutes with UptimeRobot helps keep the backend warm during active usage, while Supabase Postgres + Storage ensures your accounts and generated AI outputs are never lost when Render restarts or sleeps.

---

## Step 1: Set Up Supabase Database & Storage Bucket

1. Open your [Supabase Dashboard](https://supabase.com/dashboard) and select your project (or create a free project).
2. In the left sidebar, click **SQL Editor** -> **New query**.
3. Open `supabase_schema.sql` from this repository, copy its entire contents, paste it into the SQL Editor, and click **Run**.
   - This safely creates `registered_users`, `tool_usage_logs`, `ai_generations`, `platform_settings`, `user_sessions` (for persistent `express-session` login sessions), RLS policies, and the private **`vidoclip-outputs`** storage bucket.
4. Go to **Project Settings** -> **API** (or **Data API / API Keys**) and copy:
   - **Project URL** (`SUPABASE_URL`)
   - **`service_role` secret key** (`SUPABASE_SERVICE_ROLE_KEY`)
   - **`anon` public key** (`SUPABASE_ANON_KEY`)
5. **Never** put `SUPABASE_SERVICE_ROLE_KEY` into Vercel or any `VITE_` variable. It belongs **only** on Render.

---

## Step 2: Push Your Code to GitHub

1. Verify `.env` and `data/` are ignored by `.gitignore` (they are excluded by default so no secrets are ever pushed).
2. Create a new GitHub repository (public or private) and push your code:
   ```bash
   git add .
   git commit -m "Prepare Vidoclip for Vercel + Render + UptimeRobot deployment"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/vidoclip.git
   git push -u origin main
   ```

---

## Step 3: Deploy the Backend on Render Free

You can either click **New -> Blueprint** in Render (it automatically reads `render.yaml`) or create the Web Service manually:

1. Sign in to [Render Dashboard](https://dashboard.render.com/) and click **New +** -> **Web Service**.
2. Connect your GitHub account and select your `vidoclip` repository.
3. Configure the exact settings:
   - **Name**: `vidoclip-backend`
   - **Runtime**: `Node`
   - **Branch**: `main`
   - **Root Directory**: leave empty (`.`)
   - **Build Command**:
     ```bash
     npm install --include=dev --legacy-peer-deps && npm run build:backend
     ```
   - **Start Command**:
     ```bash
     npm start
     ```
   - **Instance Type**: `Free`
   - **Health Check Path**: `/health`
4. Scroll to **Environment Variables** and add these backend variables:

   | Key | Value / Where to Get It |
   | :--- | :--- |
   | `NODE_ENV` | `production` |
   | `SESSION_SECRET` | **Required.** Generate a 64-char random string (`openssl rand -hex 32` or Render's **Generate** button). Never expose on Vercel or GitHub. |
   | `SESSION_COOKIE_SAMESITE` | Optional (`lax` by default; auto-upgrades to `none` with `Secure` over HTTPS cross-origin Vercel <-> Render requests). |
   | `SESSION_COOKIE_DOMAIN` | Optional custom cookie domain (leave unset for `*.onrender.com` <-> `*.vercel.app`). |
   | `FRONTEND_URL` | Temporarily leave blank or set `https://your-app.vercel.app` (we will update & redeploy in Step 5) |
   | `ADDITIONAL_ALLOWED_ORIGINS` | Optional comma-separated extra origins (e.g., Vercel preview URLs or custom domains) |
   | `ADMIN_USERNAME` | Optional admin login username (or configure username + password together on `/admin` during initial setup) |
   | `ADMIN_PASSCODE` | Optional strong admin password (or configure it once from the `/admin` setup screen) |
   | `ADSTERRA_NATIVE_MODE` | `TEST` or `LIVE` — controls Adsterra Native Banner independently (defaults to `TEST` if missing/invalid) |
   | `ADSTERRA_NATIVE_ENABLED` | `true` or `false` — enables/disables Native Banner ads (defaults to `false` if missing/invalid) |
   | `ADSTERRA_BANNER_MODE` | `TEST` or `LIVE` — controls Adsterra Standard Display Banner independently (defaults to `TEST` if missing/invalid) |
   | `ADSTERRA_BANNER_ENABLED` | `true` or `false` — enables/disables Standard Display Banner ads (defaults to `false` if missing/invalid) |
   | `SUPABASE_URL` | From Step 1 |
   | `SUPABASE_SERVICE_ROLE_KEY` | From Step 1 (`service_role` key) |
   | `SUPABASE_ANON_KEY` | From Step 1 (`anon` key) |
   | `CLOUDFLARE_ACCOUNT_ID` | Your Cloudflare Account ID (if using Cloudflare Workers AI) |
   | `CLOUDFLARE_API_TOKEN` | Your Cloudflare API Token |
   | `HF_TOKEN` | Your Hugging Face Token |
   | `POLLINATIONS_API_KEY` | Your Pollinations API key |
   | `REMBG_SERVICE_URL` | Optional custom background-removal service URL |
   | `YOUTUBE_API_KEY` | Optional YouTube Data API v3 key |
   | `YOUTUBE_COOKIES` | Optional server-side cookie secret |

5. Click **Create Web Service** and wait for the build to succeed.
6. Copy your new Render URL from the top of the page, for example:
   `https://vidoclip-backend.onrender.com`
7. Open `https://vidoclip-backend.onrender.com/health` in your browser and confirm you see:
   ```json
   {
     "status": "ok",
     "service": "vidoclip-backend",
     "uptimeSeconds": 12,
     "timestamp": "..."
   }
   ```

---

## Step 4: Deploy the Frontend on Vercel Free

1. Sign in to [Vercel Dashboard](https://vercel.com/dashboard) and click **Add New...** -> **Project**.
2. Import the same `vidoclip` GitHub repository.
3. Configure **Build & Output Settings**:
   - **Framework Preset**: `Vite`
   - **Root Directory**: `./` (leave as repository root)
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
4. Open **Environment Variables** and add your public frontend variable:
   - **Name**: `VITE_API_URL`
     **Value**: `https://vidoclip-backend.onrender.com` *(your exact Render URL from Step 3, with NO trailing slash and NO `/api`)*
   - *(Optional fallback only if you do not set `ADSTERRA_*` on Render)*:
     - `VITE_ADSTERRA_NATIVE_MODE` → `TEST`
     - `VITE_ADSTERRA_NATIVE_ENABLED` → `true`
     - `VITE_ADSTERRA_BANNER_MODE` → `TEST`
     - `VITE_ADSTERRA_BANNER_ENABLED` → `true`
   - **Environments**: Production, Preview, Development
5. Click **Deploy**.
6. Once deployed, copy your live Vercel URL, for example:
   `https://vidoclip.vercel.app`

---

## Step 5: Connect CORS Between Vercel and Render (Crucial!)

Because your Vercel frontend calls your Render backend across domains, Render must explicitly allow your Vercel origin:

1. Go back to **Render Dashboard** -> `vidoclip-backend` -> **Environment**.
2. Set `FRONTEND_URL` to your exact Vercel URL (no trailing slash):
   ```text
   https://vidoclip.vercel.app
   ```
3. If you also test Vercel Preview deployments or a custom domain, add them in `ADDITIONAL_ALLOWED_ORIGINS` separated by commas:
   ```text
   https://vidoclip-git-main-username.vercel.app,https://vidoclip.com
   ```
4. Click **Save Changes**, then trigger **Manual Deploy -> Deploy latest commit** (or allow Render's auto-redeploy) so the backend reloads the updated environment variables.
5. **Important:** Whenever you add or change `VITE_API_URL` on Vercel, you must also go to Vercel **Deployments -> ... -> Redeploy** because Vite embeds `VITE_*` variables at build time.

---

## Step 6: Set Up UptimeRobot Free (5-Minute Pings)

1. Create a free account at [UptimeRobot](https://uptimerobot.com/).
2. Click **+ Add New Monitor**.
3. Configure:
   - **Monitor Type**: `HTTP(s)`
   - **Friendly Name**: `Vidoclip Render Backend`
   - **URL (or IP)**: `https://vidoclip-backend.onrender.com/health`
   - **Monitoring Interval**: `5 minutes` (the shortest interval on the UptimeRobot Free plan)
4. Click **Create Monitor**.
   - Note: UptimeRobot Free uses `HEAD` or `GET` requests depending on configuration; Vidoclip handles both `GET /health` and `HEAD /health` with HTTP `200 OK` and `Cache-Control: no-store`.

---

## Step 7: Test Everything Live

1. **Test Backend Health Endpoints**:
   ```bash
   curl -i https://vidoclip-backend.onrender.com/health
   curl -I https://vidoclip-backend.onrender.com/health
   ```
   Both should return `HTTP/2 200` with `cache-control: no-store, no-cache, ...`.
2. **Test SPA Routing on Vercel**:
   - Visit `https://vidoclip.vercel.app/ai-image-studio`, then press browser **Refresh**.
   - Confirm the page reloads cleanly without a Vercel `404 NOT_FOUND` error (handled by `vercel.json`).
3. **Test End-to-End Sessions, Refresh Persistence & Logout**:
   - Sign up or sign in on your Vercel site; confirm `GET /api/auth/me` returns `authenticated: true` and refreshing the browser keeps you signed in.
   - Trigger a Render manual restart or wait for an idle restart, refresh the browser, and confirm the session persists from Supabase `public.user_sessions`.
   - Click **Sign Out** (and **Sign Out Admin** in `/admin`) and confirm `GET /api/auth/me` returns `authenticated: false` and protected routes return `401`.
   - Generate an AI image or open the Admin Dashboard (`/admin` -> Database tab) and verify Supabase shows connected.

---

## Step 8: Adding a Custom Domain Later

1. In **Vercel** -> Project **Settings -> Domains**, add your domain (e.g., `vidoclip.com` and `www.vidoclip.com`).
2. In **Render** -> `vidoclip-backend` -> **Environment**, update `FRONTEND_URL` to `https://vidoclip.com` and add `https://www.vidoclip.com,https://vidoclip.vercel.app` to `ADDITIONAL_ALLOWED_ORIGINS`.
3. Optionally map `api.vidoclip.com` in Render **Settings -> Custom Domains**, then update `VITE_API_URL=https://api.vidoclip.com` in Vercel and **Redeploy** both services.

---

## Step 9: Troubleshooting Common Errors

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| **`Origin not allowed by Vidoclip CORS policy`** | `FRONTEND_URL` on Render doesn't match the exact Vercel domain | Set `FRONTEND_URL=https://your-exact-site.vercel.app` (exact protocol + domain, no trailing `/`) on Render and redeploy. |
| **`VITE_API_URL is required in production`** | `VITE_API_URL` missing or not baked into Vercel build | Add `VITE_API_URL=https://your-backend.onrender.com` in Vercel Environment Variables and trigger a **Redeploy**. |
| **`404 NOT_FOUND` when refreshing `/ai-image-studio` on Vercel** | Missing SPA rewrite rules | Ensure `vercel.json` is at the repository root and committed to GitHub. |
| **Render deploy fails at startup (`Missing required environment variable SESSION_SECRET`)** | Production security check prevented starting with no secret | Add `SESSION_SECRET` (random 32+ char string) in Render Environment Variables and redeploy. |
| **`Cannot reach the Vidoclip backend server`** | Render Free instance is waking up from sleep, or `VITE_API_URL` is wrong | Wait 30–50 seconds and retry; verify `https://your-backend.onrender.com/health` returns `200 OK`. |
| **Large video upload/compression fails on Render Free** | Render Free provides 512 MB RAM and shorter request limits on heavy FFmpeg transcodes | Keep uploaded videos smaller or use high-speed browser presets where available. |
| **Generated AI image URL returns 404 after Render restart** | `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` not set or `supabase_schema.sql` storage bucket not created | Ensure `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are set on Render and run `supabase_schema.sql` in Supabase SQL Editor. |

---

## Step 10: Adsterra Advertising Configuration Guide (Native + Standard Banner)

Vidoclip supports **two independent Adsterra ad formats** across the site without interrupting creative tools, forms, uploads, downloads, `/auth`, or `/admin`:

1. **Native Banner (`AdsterraNativeBanner`)**: Appears immediately **below Recent Projects & Jobs** on tool pages and on the Home dashboard.
2. **Standard Display Banner (`AdsterraDisplayBanner`)**: Appears cleanly **above the website footer** across eligible pages (adapts to `728×90` desktop, `468×60` tablet, `320×50` mobile).

### Exact Environment Variables

Configure these in **Render** (recommended primary runtime control via `/api/platform/config`) **or** in **Vercel** (`VITE_` prefix) if backend ad variables are left unset:

| Render Backend Secret | Optional Vercel Fallback | Valid Values | Default When Missing/Invalid |
| :--- | :--- | :--- | :--- |
| `ADSTERRA_NATIVE_MODE` | `VITE_ADSTERRA_NATIVE_MODE` | `TEST` or `LIVE` | `TEST` |
| `ADSTERRA_NATIVE_ENABLED` | `VITE_ADSTERRA_NATIVE_ENABLED` | `true` or `false` | `false` (disabled) |
| `ADSTERRA_BANNER_MODE` | `VITE_ADSTERRA_BANNER_MODE` | `TEST` or `LIVE` | `TEST` |
| `ADSTERRA_BANNER_ENABLED` | `VITE_ADSTERRA_BANNER_ENABLED` | `true` or `false` | `false` (disabled) |

> **Important:** You still need to configure these variables yourself in your hosting dashboard (Render / Vercel); they are not pre-configured remotely by this repository. Any missing or unrecognized value defaults strictly to `TEST` mode and disabled (`false`) advertising.

### Common Operations

- **Enable simulated TEST previews right away**:
  Set `ADSTERRA_NATIVE_MODE=TEST`, `ADSTERRA_NATIVE_ENABLED=true`, `ADSTERRA_BANNER_MODE=TEST`, `ADSTERRA_BANNER_ENABLED=true` on Render (or via `/admin` -> **Settings**).
- **Switch ONLY Native Banner or ONLY Standard Banner to `LIVE`**:
  1. Paste your real Adsterra script values at `[NATIVE BANNER ADSTERRA PUBLISHER CODE]` and/or `[STANDARD BANNER ADSTERRA PUBLISHER CODE]` inside `src/config/adsterra.ts` and redeploy the Vercel frontend so the publisher parameters are compiled into the frontend bundle.
  2. Set `ADSTERRA_NATIVE_MODE=LIVE` (while leaving `ADSTERRA_BANNER_MODE=TEST`) or vice versa — each format stays completely independent.
- **Disable either format independently**:
  Set `ADSTERRA_NATIVE_ENABLED=false` or `ADSTERRA_BANNER_ENABLED=false` (or toggle it directly in `/admin` -> **Settings**).
- **When Redeploy / Restart is Required**:
  - **Changing `ADSTERRA_*` on Render**: Triggers/requires a Render restart or manual deploy; Vercel does **not** need to be rebuilt.
  - **Changing `VITE_ADSTERRA_*` or editing publisher codes in `src/config/adsterra.ts`**: Requires a **Vercel Redeploy** because Vite bakes `VITE_*` variables and frontend source code at build time.
  - **Changing settings inside `/admin` -> Settings**: Saves immediately to Supabase `platform_settings` and updates live visitors without rebuilding Vercel or restarting Render.
