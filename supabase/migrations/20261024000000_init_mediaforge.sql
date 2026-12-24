-- MediaForge Production Database Schema
-- Supabase Postgres Migration for User Profiles, Jobs, Preferences, and Settings

-- 1. Profiles Table
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
  display_name TEXT,
  avatar_url TEXT,
  plan_tier TEXT DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro', 'studio')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Processing Jobs Table (Metadata only, no raw heavy video blobs in DB)
CREATE TABLE IF NOT EXISTS public.processing_jobs (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL, -- nullable for anonymous users
  job_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  input_metadata JSONB DEFAULT '{}'::jsonb,
  output_metadata JSONB DEFAULT '{}'::jsonb,
  error_code TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '1 hour')
);

-- 3. User Preferences Table
CREATE TABLE IF NOT EXISTS public.user_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE UNIQUE NOT NULL,
  default_output_format TEXT DEFAULT 'image/webp',
  default_quality_preset TEXT DEFAULT 'balanced',
  auto_download_on_complete BOOLEAN DEFAULT TRUE,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Application Settings Table (Admin-controlled platform configurations)
CREATE TABLE IF NOT EXISTS public.application_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key TEXT UNIQUE NOT NULL,
  setting_value JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Seed default application settings
INSERT INTO public.application_settings (setting_key, setting_value)
VALUES 
  ('max_free_video_mb', '300'::jsonb),
  ('max_pro_video_mb', '2048'::jsonb),
  ('ads_enabled', 'false'::jsonb),
  ('rate_limit_per_min', '60'::jsonb)
ON CONFLICT (setting_key) DO NOTHING;

-- 5. Indexes for fast query lookup
CREATE INDEX IF NOT EXISTS idx_jobs_user_id ON public.processing_jobs(user_id);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON public.processing_jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON public.processing_jobs(created_at DESC);

-- 6. Row Level Security (RLS) Policies
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processing_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_settings ENABLE ROW LEVEL SECURITY;

-- Profiles: Users can view and update their own profile
CREATE POLICY "Users can view own profile" 
ON public.profiles FOR SELECT USING (auth.uid() = id);

CREATE POLICY "Users can update own profile" 
ON public.profiles FOR UPDATE USING (auth.uid() = id);

-- Processing Jobs: Users can view their own jobs
CREATE POLICY "Users can view own processing jobs" 
ON public.processing_jobs FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can insert jobs" 
ON public.processing_jobs FOR INSERT WITH CHECK (auth.uid() = user_id OR user_id IS NULL);

-- Application Settings: Public can read settings, only service_role can update
CREATE POLICY "Public read app settings" 
ON public.application_settings FOR SELECT USING (true);
