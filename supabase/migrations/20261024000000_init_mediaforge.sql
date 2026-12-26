-- Authoritative Vidoclip Supabase Postgres Schema & Security Lockdown
-- Aligned with /supabase_schema.sql (safe and non-destructive to run multiple times).

CREATE TABLE IF NOT EXISTS public.registered_users (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  plan TEXT NOT NULL DEFAULT 'free',
  tools_used_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.registered_users
  ADD COLUMN IF NOT EXISTS password_hash TEXT;

CREATE TABLE IF NOT EXISTS public.tool_usage_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tool_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  action TEXT NOT NULL DEFAULT 'opened',
  user_email TEXT,
  user_name TEXT,
  details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ai_generations (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  tool_type TEXT NOT NULL,
  model_name TEXT NOT NULL,
  provider TEXT,
  license TEXT,
  original_prompt TEXT,
  enhanced_prompt TEXT,
  input_preview TEXT,
  output_url TEXT,
  mime_type TEXT,
  status TEXT NOT NULL DEFAULT 'completed',
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.ai_generations
  ADD COLUMN IF NOT EXISTS mime_type TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.platform_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  admin_username TEXT,
  admin_passcode_hash TEXT,
  is_custom_admin_passcode BOOLEAN NOT NULL DEFAULT FALSE,
  free_max_video_upload_mb INTEGER NOT NULL DEFAULT 300,
  premium_max_video_upload_mb INTEGER NOT NULL DEFAULT 2048,
  is_database_connected BOOLEAN NOT NULL DEFAULT FALSE,
  schema_connected_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS admin_username TEXT;

CREATE TABLE IF NOT EXISTS public.user_sessions (
  sid TEXT PRIMARY KEY,
  sess JSONB NOT NULL,
  expire TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_registered_users_email ON public.registered_users(email);
CREATE INDEX IF NOT EXISTS idx_tool_usage_logs_tool_id ON public.tool_usage_logs(tool_id);
CREATE INDEX IF NOT EXISTS idx_tool_usage_logs_created_at ON public.tool_usage_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_generations_user_id ON public.ai_generations(user_id);
CREATE INDEX IF NOT EXISTS idx_ai_generations_created_at ON public.ai_generations(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expire ON public.user_sessions(expire);

ALTER TABLE public.registered_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_usage_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_generations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow app access to registered_users" ON public.registered_users;
DROP POLICY IF EXISTS "Allow service role access to registered_users" ON public.registered_users;
DROP POLICY IF EXISTS "Service role access registered_users" ON public.registered_users;
CREATE POLICY "Allow service role access to registered_users"
  ON public.registered_users
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Allow app access to tool_usage_logs" ON public.tool_usage_logs;
DROP POLICY IF EXISTS "Allow service role access to tool_usage_logs" ON public.tool_usage_logs;
DROP POLICY IF EXISTS "Service role access tool_usage_logs" ON public.tool_usage_logs;
CREATE POLICY "Allow service role access to tool_usage_logs"
  ON public.tool_usage_logs
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Allow app access to ai_generations" ON public.ai_generations;
DROP POLICY IF EXISTS "Allow service role access to ai_generations" ON public.ai_generations;
DROP POLICY IF EXISTS "Service role access ai_generations" ON public.ai_generations;
CREATE POLICY "Allow service role access to ai_generations"
  ON public.ai_generations
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Allow service role access to platform_settings" ON public.platform_settings;
CREATE POLICY "Allow service role access to platform_settings"
  ON public.platform_settings
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Allow service role access to user_sessions" ON public.user_sessions;
CREATE POLICY "Allow service role access to user_sessions"
  ON public.user_sessions
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.registered_users TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.tool_usage_logs TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.ai_generations TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.platform_settings TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.user_sessions TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

REVOKE ALL ON TABLE public.registered_users FROM anon, authenticated;
REVOKE ALL ON TABLE public.tool_usage_logs FROM anon, authenticated;
REVOKE ALL ON TABLE public.ai_generations FROM anon, authenticated;
REVOKE ALL ON TABLE public.platform_settings FROM anon, authenticated;
REVOKE ALL ON TABLE public.user_sessions FROM anon, authenticated;

-- Harden any legacy starter tables if they were created earlier, without dropping user data
DO $$
BEGIN
  IF to_regclass('public.application_settings') IS NOT NULL THEN
    ALTER TABLE public.application_settings ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Public read app settings" ON public.application_settings;
    REVOKE ALL ON TABLE public.application_settings FROM anon, authenticated;
  END IF;
  IF to_regclass('public.profiles') IS NOT NULL THEN
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
    CREATE POLICY "Users can insert own profile"
      ON public.profiles FOR INSERT WITH CHECK (auth.uid() = id);
  END IF;
  IF to_regclass('public.user_preferences') IS NOT NULL THEN
    ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Users can manage own preferences" ON public.user_preferences;
    CREATE POLICY "Users can manage own preferences"
      ON public.user_preferences FOR ALL
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

INSERT INTO storage.buckets (id, name, public)
VALUES ('vidoclip-outputs', 'vidoclip-outputs', false)
ON CONFLICT (id) DO NOTHING;
