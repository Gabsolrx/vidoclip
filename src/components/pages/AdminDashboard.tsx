import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { useAdsterra } from '../../context/AdsterraContext';
import {
  ADSTERRA_PUBLISHER_CODES,
  AdsterraBannerSize,
  AdsterraServerSettings,
} from '../../config/adsterra';
import { AdsterraDisplayBanner, AdsterraNativeBanner } from '../ads/AdsterraManager';
import { apiFetch, setAdminToken, setCsrfToken } from '../../config/api';

interface RegisteredUserRecord {
  id: string;
  fullName: string;
  email: string;
  plan: 'free' | 'pro';
  toolsUsedCount: number;
  createdAt: string;
  lastActiveAt: string;
}

interface ToolUsageSummary {
  toolId: string;
  toolName: string;
  category: string;
  totalUses: number;
  openedCount: number;
  completedCount: number;
  uniqueUsersCount: number;
  percentageShare: number;
  lastUsedAt: string | null;
}

interface ToolUsageEvent {
  id: string;
  toolId: string;
  toolName: string;
  action: 'opened' | 'completed';
  userEmail: string;
  userName: string;
  details?: string;
  createdAt: string;
}

interface AdminDashboardResponse {
  isDatabaseConnected?: boolean;
  isCustomAdminPasscode?: boolean;
  adminUsername?: string | null;
  isEnvAdminUsernameLocked?: boolean;
  isEnvAdminPasscodeLocked?: boolean;
  supabaseConnected: boolean;
  supabaseProjectHost: string | null;
  supabaseStatus?: {
    configured: boolean;
    hasUrl: boolean;
    hasServiceRoleKey: boolean;
    hasAnonKey: boolean;
    usingServiceRole: boolean;
    projectHost: string | null;
    youtubeCookiesConfigured?: boolean;
  };
  schemaConnectedAt: string | null;
  registeredUsers: RegisteredUserRecord[];
  toolUsageAnalysis: ToolUsageSummary[];
  recentUsageEvents: ToolUsageEvent[];
  totals: {
    totalRegisteredUsers: number;
    totalToolUses: number;
    totalCompletedToolJobs: number;
    mostPopularTool: string;
  };
  limits?: {
    freeMaxVideoUploadMB: number;
    premiumMaxVideoUploadMB: number;
    freeMaxImageUploadMB: number;
    rateLimitRequestsPerMin: number;
  };
  advertising?: AdsterraServerSettings;
}

const SUPABASE_SQL_SCHEMA = `-- Run this SQL in your Supabase Project SQL Editor (Safe & Non-Destructive)
CREATE TABLE IF NOT EXISTS public.registered_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  plan TEXT NOT NULL DEFAULT 'free',
  tools_used_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.registered_users
  ADD COLUMN IF NOT EXISTS password_hash TEXT;

CREATE TABLE IF NOT EXISTS public.tool_usage_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
  ad_mode TEXT NOT NULL DEFAULT 'TEST',
  ad_native_mode TEXT NOT NULL DEFAULT 'TEST',
  ad_native_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ad_banner_mode TEXT NOT NULL DEFAULT 'TEST',
  ad_banner_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ad_settings_overridden BOOLEAN NOT NULL DEFAULT FALSE,
  is_database_connected BOOLEAN NOT NULL DEFAULT FALSE,
  schema_connected_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS admin_username TEXT,
  ADD COLUMN IF NOT EXISTS ad_mode TEXT NOT NULL DEFAULT 'TEST',
  ADD COLUMN IF NOT EXISTS ad_native_mode TEXT NOT NULL DEFAULT 'TEST',
  ADD COLUMN IF NOT EXISTS ad_native_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ad_banner_mode TEXT NOT NULL DEFAULT 'TEST',
  ADD COLUMN IF NOT EXISTS ad_banner_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ad_settings_overridden BOOLEAN NOT NULL DEFAULT FALSE;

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
  ON public.registered_users FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Allow app access to tool_usage_logs" ON public.tool_usage_logs;
DROP POLICY IF EXISTS "Allow service role access to tool_usage_logs" ON public.tool_usage_logs;
DROP POLICY IF EXISTS "Service role access tool_usage_logs" ON public.tool_usage_logs;
CREATE POLICY "Allow service role access to tool_usage_logs"
  ON public.tool_usage_logs FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Allow app access to ai_generations" ON public.ai_generations;
DROP POLICY IF EXISTS "Allow service role access to ai_generations" ON public.ai_generations;
DROP POLICY IF EXISTS "Service role access ai_generations" ON public.ai_generations;
CREATE POLICY "Allow service role access to ai_generations"
  ON public.ai_generations FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Allow service role access to platform_settings" ON public.platform_settings;
CREATE POLICY "Allow service role access to platform_settings"
  ON public.platform_settings FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Allow service role access to user_sessions" ON public.user_sessions;
CREATE POLICY "Allow service role access to user_sessions"
  ON public.user_sessions FOR ALL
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

INSERT INTO storage.buckets (id, name, public)
VALUES ('vidoclip-outputs', 'vidoclip-outputs', false)
ON CONFLICT (id) DO NOTHING;`;

export const AdminDashboard: React.FC = () => {
  const { addToast, user, freeMaxVideoUploadMB, setFreeMaxVideoUploadMB, refreshSession } = useApp();
  const {
    nativeMode,
    bannerMode,
    envDefaults: adEnvDefaults,
    hasAdminOverrides: adHasOverrides,
    isSavingAdSettings,
    adSettingsUpdatedAt,
    nativeEnabled: adNativeEnabled,
    bannerEnabled: adBannerEnabled,
    nativeConfigured: adNativeConfigured,
    bannerConfigured: adBannerConfigured,
    isBannerSizeConfigured,
    applyServerAdSettings,
    setNativeMode,
    setBannerMode,
    setNativeEnabled: setAdNativeEnabled,
    setBannerEnabled: setAdBannerEnabled,
    resetAdminOverrides: resetAdOverrides,
  } = useAdsterra();
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authenticatedAdminUsername, setAuthenticatedAdminUsername] = useState<string | null>(null);
  const [adminUsernameInput, setAdminUsernameInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [setupConfirmInput, setSetupConfirmInput] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isCustomPasscodeActive, setIsCustomPasscodeActive] = useState(false);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [needsAdminUsernameSetup, setNeedsAdminUsernameSetup] = useState(false);
  const [isEnvAdminUsernameLocked, setIsEnvAdminUsernameLocked] = useState(false);
  const [isEnvAdminPasscodeLocked, setIsEnvAdminPasscodeLocked] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'users' | 'activity' | 'database' | 'settings'>('overview');
  const [adPreviewBannerSize, setAdPreviewBannerSize] = useState<AdsterraBannerSize>('728x90');
  const [data, setData] = useState<AdminDashboardResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isConnectingSchema, setIsConnectingSchema] = useState(false);
  const [isTestingSupabase, setIsTestingSupabase] = useState(false);
  const [supabaseTestMessage, setSupabaseTestMessage] = useState<string | null>(null);
  const [isSavingQuotas, setIsSavingQuotas] = useState(false);

  // Admin credential change state
  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [newUsernameInput, setNewUsernameInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);

  // SQL Schema visibility is hidden by default until the user clicks to open it
  const [isSchemaVisible, setIsSchemaVisible] = useState(false);

  // Registered users filter & manual add state
  const [userSearch, setUserSearch] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [isAddingUser, setIsAddingUser] = useState(false);

  // Explicit confirmation modal for destructive bulk actions
  const [pendingBulkAction, setPendingBulkAction] = useState<'delete-all-users' | 'reset-all-data' | null>(null);
  const [bulkConfirmInput, setBulkConfirmInput] = useState('');
  const [isExecutingBulkAction, setIsExecutingBulkAction] = useState(false);

  // Tool usage category filter
  const [selectedCategory, setSelectedCategory] = useState<string>('All');

  // Configurable limits state (Free Starter Max Video Upload up to 1000 MB)
  const [freeVideoLimit, setFreeVideoLimit] = useState(freeMaxVideoUploadMB || 300);
  const [proVideoLimit, setProVideoLimit] = useState(2048);

  const isDatabaseConnected = Boolean(
    data?.isDatabaseConnected || data?.schemaConnectedAt || data?.supabaseConnected
  );

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiFetch('/api/platform/config').then((res) => (res.ok ? res.json() : null)),
      apiFetch('/api/auth/me').then((res) => (res.ok ? res.json() : null)),
    ])
      .then(([cfg, authStatus]) => {
        if (cancelled) return;
        if (cfg && typeof cfg.isCustomAdminPasscode === 'boolean') {
          setIsCustomPasscodeActive(cfg.isCustomAdminPasscode);
        }
        if (cfg && typeof cfg.needsAdminSetup === 'boolean') {
          setNeedsAdminSetup(cfg.needsAdminSetup);
        }
        if (cfg && typeof cfg.needsAdminUsernameSetup === 'boolean') {
          setNeedsAdminUsernameSetup(cfg.needsAdminUsernameSetup);
        }
        if (cfg && typeof cfg.isEnvAdminUsernameLocked === 'boolean') {
          setIsEnvAdminUsernameLocked(cfg.isEnvAdminUsernameLocked);
        }
        if (cfg && typeof cfg.isEnvAdminPasscodeLocked === 'boolean') {
          setIsEnvAdminPasscodeLocked(cfg.isEnvAdminPasscodeLocked);
        }
        if (authStatus?.csrfToken) {
          setCsrfToken(authStatus.csrfToken);
        }
        if (authStatus?.admin?.authenticated) {
          if (typeof authStatus.adminToken === 'string' && authStatus.adminToken) {
            setAdminToken(authStatus.adminToken);
          }
          setAuthError(null);
          setIsAuthenticated(true);
          if (typeof authStatus.admin.username === 'string' && authStatus.admin.username) {
            setAuthenticatedAdminUsername(authStatus.admin.username);
          }
        }
      })
      .catch(() => {
        // Ignore config check error
      })
      .finally(() => {
        if (!cancelled) setIsCheckingSession(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const getAdminHeaders = (withJson = false): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (withJson) headers['Content-Type'] = 'application/json';
    return headers;
  };

  const fetchDashboardData = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const res = await apiFetch('/api/admin/dashboard');
      if (res.status === 401) {
        setAdminToken(null);
        setIsAuthenticated(false);
        setData(null);
        setAuthError('Your administrator session could not be verified or has expired. Please sign in again.');
        return;
      }
      if (!res.ok) throw new Error('Failed to load admin dashboard data');
      const payload: AdminDashboardResponse = await res.json();
      setData(payload);
      if (typeof payload.isCustomAdminPasscode === 'boolean') {
        setIsCustomPasscodeActive(payload.isCustomAdminPasscode);
      }
      if (typeof payload.adminUsername === 'string' && payload.adminUsername) {
        setAuthenticatedAdminUsername(payload.adminUsername);
      }
      if (typeof payload.isEnvAdminUsernameLocked === 'boolean') {
        setIsEnvAdminUsernameLocked(payload.isEnvAdminUsernameLocked);
      }
      if (typeof payload.isEnvAdminPasscodeLocked === 'boolean') {
        setIsEnvAdminPasscodeLocked(payload.isEnvAdminPasscodeLocked);
      }
      if (payload.limits && !silent) {
        const loadedFreeLimit = payload.limits.freeMaxVideoUploadMB || 300;
        setFreeVideoLimit(loadedFreeLimit);
        setFreeMaxVideoUploadMB(loadedFreeLimit);
        setProVideoLimit(payload.limits.premiumMaxVideoUploadMB || 2048);
      }
      if (payload.advertising) {
        applyServerAdSettings(payload.advertising);
      }
    } catch {
      if (!silent) {
        addToast('error', 'Unable to load admin dashboard data');
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    fetchDashboardData();

    const handleRealtimeDatabaseEvent = () => {
      fetchDashboardData(true);
    };

    window.addEventListener('vidoclip_db_updated', handleRealtimeDatabaseEvent);
    window.addEventListener('storage', handleRealtimeDatabaseEvent);
    window.addEventListener('focus', handleRealtimeDatabaseEvent);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('vidoclip_db_channel');
        channel.onmessage = () => {
          fetchDashboardData(true);
        };
      }
    } catch {
      // Ignore broadcast channel errors
    }

    const pollInterval = window.setInterval(() => {
      fetchDashboardData(true);
    }, 4000);

    return () => {
      window.removeEventListener('vidoclip_db_updated', handleRealtimeDatabaseEvent);
      window.removeEventListener('storage', handleRealtimeDatabaseEvent);
      window.removeEventListener('focus', handleRealtimeDatabaseEvent);
      window.clearInterval(pollInterval);
      if (channel) {
        channel.close();
      }
    };
  }, [isAuthenticated]);

  const handleInitialSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextUsername = adminUsernameInput.trim();
    const nextPass = pinInput.trim();
    const confirmPass = setupConfirmInput.trim();

    if (!isEnvAdminUsernameLocked) {
      if (!nextUsername || nextUsername.length < 3 || !/^[A-Za-z0-9._@-]+$/.test(nextUsername)) {
        addToast(
          'error',
          'Invalid administrator username',
          'Username must be 3–64 characters using letters, numbers, ., _, @, or -.'
        );
        return;
      }
    }

    if (needsAdminUsernameSetup) {
      if (!nextPass) {
        addToast('error', 'Password required', 'Enter your existing administrator password to register your username.');
        return;
      }
    } else {
      if (!nextPass || nextPass.length < 6) {
        addToast('error', 'Password too short', 'Administrator password must be at least 6 characters long.');
        return;
      }
      if (nextPass !== confirmPass) {
        addToast('error', 'Passwords do not match', 'Please enter the same password in both fields.');
        return;
      }
    }

    setAuthError(null);
    setIsLoggingIn(true);
    try {
      const res = await apiFetch('/api/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: nextUsername,
          passcode: nextPass,
        }),
      });
      const payload = await res.json().catch(() => null);
      if (res.ok && payload?.authenticated) {
        setIsCustomPasscodeActive(true);
        setNeedsAdminSetup(false);
        setNeedsAdminUsernameSetup(false);
        if (typeof payload?.username === 'string' && payload.username) {
          setAuthenticatedAdminUsername(payload.username);
        } else if (nextUsername) {
          setAuthenticatedAdminUsername(nextUsername);
        }
        if (payload?.adminToken) setAdminToken(payload.adminToken);
        if (payload?.csrfToken) setCsrfToken(payload.csrfToken);
        setAdminUsernameInput('');
        setPinInput('');
        setSetupConfirmInput('');
        setShowLoginPassword(false);
        setAuthError(null);
        setIsAuthenticated(true);
        addToast('success', 'Administrator account configured', 'Admin console is now configured and unlocked.');
      } else {
        if (res.status === 409) {
          setNeedsAdminSetup(false);
          setNeedsAdminUsernameSetup(false);
          setSetupConfirmInput('');
          apiFetch('/api/platform/config')
            .then((cfgRes) => (cfgRes.ok ? cfgRes.json() : null))
            .then((cfg) => {
              if (!cfg) return;
              if (typeof cfg.isCustomAdminPasscode === 'boolean') {
                setIsCustomPasscodeActive(cfg.isCustomAdminPasscode);
              }
              if (typeof cfg.needsAdminSetup === 'boolean') {
                setNeedsAdminSetup(cfg.needsAdminSetup);
              }
              if (typeof cfg.needsAdminUsernameSetup === 'boolean') {
                setNeedsAdminUsernameSetup(cfg.needsAdminUsernameSetup);
              }
              if (typeof cfg.isEnvAdminUsernameLocked === 'boolean') {
                setIsEnvAdminUsernameLocked(cfg.isEnvAdminUsernameLocked);
              }
              if (typeof cfg.isEnvAdminPasscodeLocked === 'boolean') {
                setIsEnvAdminPasscodeLocked(cfg.isEnvAdminPasscodeLocked);
              }
            })
            .catch(() => {
              // Ignore config refresh error
            });
        }
        const msg = payload?.error || 'Could not configure administrator credentials.';
        setAuthError(msg);
        addToast('error', 'Setup failed', msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save administrator credentials';
      setAuthError(msg);
      addToast('error', 'Setup failed', msg);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedUsername = adminUsernameInput.trim();
    const cleanedPasscode = pinInput.trim();
    if (!cleanedUsername) {
      setAuthError('Please enter your administrator username.');
      addToast('error', 'Username required', 'Please enter your administrator username.');
      return;
    }
    if (!cleanedPasscode) {
      setAuthError('Please enter your administrator password.');
      addToast('error', 'Password required', 'Please enter your administrator password.');
      return;
    }

    setAuthError(null);
    setIsLoggingIn(true);
    try {
      const res = await apiFetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: cleanedUsername,
          passcode: cleanedPasscode,
        }),
      });
      const payload = await res.json().catch(() => null);
      if (res.ok && payload?.authenticated) {
        if (typeof payload?.isCustomAdminPasscode === 'boolean') {
          setIsCustomPasscodeActive(payload.isCustomAdminPasscode);
        }
        setNeedsAdminSetup(false);
        setNeedsAdminUsernameSetup(false);
        if (typeof payload?.username === 'string' && payload.username) {
          setAuthenticatedAdminUsername(payload.username);
        } else {
          setAuthenticatedAdminUsername(cleanedUsername);
        }
        if (payload?.adminToken) setAdminToken(payload.adminToken);
        if (payload?.csrfToken) setCsrfToken(payload.csrfToken);
        setAdminUsernameInput('');
        setPinInput('');
        setShowLoginPassword(false);
        setAuthError(null);
        setIsAuthenticated(true);
        addToast('success', 'Admin console unlocked');
      } else {
        if (payload?.needsAdminSetup) {
          setNeedsAdminSetup(true);
        }
        if (payload?.needsAdminUsernameSetup) {
          setNeedsAdminUsernameSetup(true);
        }
        if (typeof payload?.isEnvAdminUsernameLocked === 'boolean') {
          setIsEnvAdminUsernameLocked(payload.isEnvAdminUsernameLocked);
        }
        if (typeof payload?.isEnvAdminPasscodeLocked === 'boolean') {
          setIsEnvAdminPasscodeLocked(payload.isEnvAdminPasscodeLocked);
        }
        const msg = payload?.error || 'Invalid administrator username or password.';
        setAuthError(msg);
        addToast('error', 'Authentication failed', msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify administrator credentials';
      setAuthError(msg);
      addToast('error', 'Authentication failed', msg);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleChangeAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const currentPass = currentPasswordInput.trim();
    const nextUser = newUsernameInput.trim();
    const nextPass = newPasswordInput.trim();
    const confirmPass = confirmPasswordInput.trim();

    if (!currentPass) {
      addToast('error', 'Current password required', 'Enter your current administrator password to save changes.');
      return;
    }
    if (!nextUser && !nextPass) {
      addToast('error', 'No changes entered', 'Enter a new username, a new password, or both.');
      return;
    }
    if (nextUser && (nextUser.length < 3 || !/^[A-Za-z0-9._@-]+$/.test(nextUser))) {
      addToast(
        'error',
        'Invalid username',
        'Administrator username must be 3–64 characters using letters, numbers, ., _, @, or -.'
      );
      return;
    }
    if (nextPass) {
      if (nextPass.length < 6) {
        addToast('error', 'Password too short', 'New password must be at least 6 characters long.');
        return;
      }
      if (nextPass !== confirmPass) {
        addToast('error', 'Passwords do not match', 'Please ensure both new password fields match.');
        return;
      }
    }

    setIsUpdatingPassword(true);
    try {
      const res = await apiFetch('/api/admin/password', {
        method: 'POST',
        headers: getAdminHeaders(true),
        body: JSON.stringify({
          currentPasscode: currentPass,
          ...(nextUser ? { newUsername: nextUser } : {}),
          ...(nextPass ? { newPasscode: nextPass } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.success) {
        addToast('error', 'Credential update failed', payload.error || 'Could not update credentials');
        return;
      }

      if (payload.adminToken) {
        setAdminToken(payload.adminToken);
      }
      if (payload.csrfToken) {
        setCsrfToken(payload.csrfToken);
      }
      if (typeof payload.username === 'string' && payload.username) {
        setAuthenticatedAdminUsername(payload.username);
      }
      setCurrentPasswordInput('');
      setNewUsernameInput('');
      setNewPasswordInput('');
      setConfirmPasswordInput('');
      setIsCustomPasscodeActive(Boolean(payload.isCustomAdminPasscode));
      addToast('success', 'Admin credentials updated', 'Your updated administrator login credentials are now active.');
      await fetchDashboardData(true);
    } catch {
      addToast('error', 'Could not update admin dashboard credentials');
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      await apiFetch('/api/admin/logout', { method: 'POST' });
    } catch {
      // Proceed locking the UI even if network fails
    }
    setAdminToken(null);
    setAuthError(null);
    setIsAuthenticated(false);
    setAuthenticatedAdminUsername(null);
    setAdminUsernameInput('');
    setPinInput('');
    setShowLoginPassword(false);
    setData(null);
    await refreshSession();
    addToast('info', 'Admin session ended', 'Admin Console has been locked and logged out.');
  };

  const handleTestSupabase = async () => {
    setIsTestingSupabase(true);
    try {
      const res = await apiFetch('/api/admin/test-supabase', {
        method: 'POST',
        headers: getAdminHeaders(),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result) {
        throw new Error(result?.error || 'Supabase connection test failed');
      }
      setSupabaseTestMessage(result.message || null);
      if (result.tablesReady) {
        addToast('success', 'Supabase Connected', result.message);
      } else {
        addToast('info', 'Supabase Schema Check', result.message);
      }
      await fetchDashboardData(true);
    } catch (err) {
      addToast('error', 'Connection Test Failed', err instanceof Error ? err.message : 'Unable to reach Supabase');
    } finally {
      setIsTestingSupabase(false);
    }
  };

  const handleConnectDatabaseSchema = async () => {
    setIsConnectingSchema(true);
    try {
      const activeFrontendUser = user;

      const res = await apiFetch('/api/admin/connect-schema', {
        method: 'POST',
        headers: getAdminHeaders(true),
        body: JSON.stringify({
          activeUser: activeFrontendUser
            ? {
                name: activeFrontendUser.name,
                email: activeFrontendUser.email,
                plan: activeFrontendUser.plan,
              }
            : null,
        }),
      });
      if (!res.ok) throw new Error('Schema connection failed');
      const result = await res.json();
      setSupabaseTestMessage(result.message || null);
      addToast(
        result.tablesReady ? 'success' : 'info',
        result.tablesReady ? 'Connected & Synced' : 'Schema Update Needed',
        result.message || 'Frontend, backend, database tables, and admin dashboard updated.'
      );
      await fetchDashboardData();
    } catch {
      addToast('error', 'Failed to connect database schema');
    } finally {
      setIsConnectingSchema(false);
    }
  };

  const handleSaveQuotaSettings = async (customFreeLimit?: number, customProLimit?: number) => {
    const nextFree = customFreeLimit ?? freeVideoLimit;
    const nextPro = customProLimit ?? proVideoLimit;
    setIsSavingQuotas(true);
    try {
      const res = await apiFetch('/api/admin/limits', {
        method: 'POST',
        headers: getAdminHeaders(true),
        body: JSON.stringify({
          freeMaxVideoUploadMB: nextFree,
          premiumMaxVideoUploadMB: nextPro,
        }),
      });
      if (!res.ok) throw new Error('Failed to save platform limits');
      const payload = await res.json();
      const savedFree = payload?.limits?.freeMaxVideoUploadMB ?? nextFree;
      const savedPro = payload?.limits?.premiumMaxVideoUploadMB ?? nextPro;
      setFreeVideoLimit(savedFree);
      setProVideoLimit(savedPro);
      setFreeMaxVideoUploadMB(savedFree);
      addToast(
        'success',
        'Platform limits updated',
        `Free Starter Max Video Upload: ${savedFree} MB · Pro limit: ${savedPro} MB`
      );
      await fetchDashboardData(true);
    } catch {
      addToast('error', 'Could not save quota settings');
    } finally {
      setIsSavingQuotas(false);
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserName.trim() || !newUserEmail.trim()) {
      addToast('error', 'Please enter both full name and email address');
      return;
    }

    setIsAddingUser(true);
    try {
      const res = await apiFetch('/api/users/register', {
        method: 'POST',
        headers: getAdminHeaders(true),
        body: JSON.stringify({
          fullName: newUserName.trim(),
          email: newUserEmail.trim(),
          plan: 'free',
        }),
      });
      if (!res.ok) throw new Error('Failed to register user');
      setNewUserName('');
      setNewUserEmail('');
      addToast('success', 'User registered', 'User saved and synced with database.');
      await fetchDashboardData();
    } catch {
      addToast('error', 'Failed to add user');
    } finally {
      setIsAddingUser(false);
    }
  };

  const handleResetSingleUser = async (emailOrId: string, displayName: string) => {
    try {
      const res = await apiFetch(`/api/admin/users/${encodeURIComponent(emailOrId)}/reset`, {
        method: 'POST',
        headers: getAdminHeaders(),
      });
      if (!res.ok) throw new Error('Reset failed');
      addToast('success', 'User usage reset', `Reset tool usage count to 0 for ${displayName}.`);
      await fetchDashboardData();
    } catch {
      addToast('error', 'Could not reset user usage');
    }
  };

  const handleDeleteSingleUser = async (emailOrId: string, displayName: string) => {
    try {
      const res = await apiFetch(`/api/admin/users/${encodeURIComponent(emailOrId)}`, {
        method: 'DELETE',
        headers: getAdminHeaders(),
      });
      if (!res.ok) throw new Error('Delete failed');
      addToast('info', 'User deleted', `${displayName} has been removed.`);
      await fetchDashboardData();
    } catch {
      addToast('error', 'Could not delete user');
    }
  };

  const handleDeleteAllUsers = () => {
    setBulkConfirmInput('');
    setPendingBulkAction('delete-all-users');
  };

  const handleResetSingleTool = async (toolId: string, toolName: string) => {
    try {
      const res = await apiFetch(`/api/admin/tools/${encodeURIComponent(toolId)}/reset`, {
        method: 'POST',
        headers: getAdminHeaders(),
      });
      if (!res.ok) throw new Error('Reset tool failed');
      addToast('success', 'Tool stats reset', `Cleared usage counts for ${toolName}.`);
      await fetchDashboardData();
    } catch {
      addToast('error', 'Could not reset tool stats');
    }
  };

  const handleResetAllTools = async () => {
    try {
      const res = await apiFetch('/api/admin/tools/reset-all', {
        method: 'POST',
        headers: getAdminHeaders(),
      });
      if (!res.ok) throw new Error('Reset all tools failed');
      addToast('info', 'All tool stats reset', 'All tool counters have been reset to zero.');
      await fetchDashboardData();
    } catch {
      addToast('error', 'Could not reset all tool stats');
    }
  };

  const handleDeleteSingleActivity = async (eventId: string) => {
    try {
      const res = await apiFetch(`/api/admin/usage-events/${encodeURIComponent(eventId)}`, {
        method: 'DELETE',
        headers: getAdminHeaders(),
      });
      if (!res.ok) throw new Error('Delete event failed');
      addToast('info', 'Activity item deleted', 'Removed usage log entry.');
      await fetchDashboardData();
    } catch {
      addToast('error', 'Could not delete activity entry');
    }
  };

  const handleClearAllActivity = async () => {
    try {
      const res = await apiFetch('/api/admin/usage-events', {
        method: 'DELETE',
        headers: getAdminHeaders(),
      });
      if (!res.ok) throw new Error('Clear activity failed');
      addToast('info', 'Activity log cleared', 'All tool usage activity records removed.');
      await fetchDashboardData();
    } catch {
      addToast('error', 'Could not clear activity log');
    }
  };

  const handleResetEntireDashboard = () => {
    setBulkConfirmInput('');
    setPendingBulkAction('reset-all-data');
  };

  const handleConfirmBulkAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingBulkAction) return;
    const expectedPhrase =
      pendingBulkAction === 'delete-all-users' ? 'DELETE_ALL_USERS' : 'RESET_ALL_DATA';
    if (bulkConfirmInput.trim() !== expectedPhrase) {
      addToast(
        'error',
        'Confirmation phrase mismatch',
        `Type "${expectedPhrase}" exactly to confirm this irreversible action.`
      );
      return;
    }

    setIsExecutingBulkAction(true);
    try {
      if (pendingBulkAction === 'delete-all-users') {
        const res = await apiFetch('/api/admin/users', {
          method: 'DELETE',
          headers: getAdminHeaders(true),
          body: JSON.stringify({ confirm: 'DELETE_ALL_USERS' }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.error || 'Delete all users failed');
        addToast('info', 'All users deleted', 'Cleared all registered user records.');
      } else {
        const res = await apiFetch('/api/admin/reset-all', {
          method: 'POST',
          headers: getAdminHeaders(true),
          body: JSON.stringify({ confirm: 'RESET_ALL_DATA' }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.error || 'Full reset failed');
        addToast('info', 'Dashboard reset complete', 'All users, tool stats, and activity logs have been reset.');
      }
      setPendingBulkAction(null);
      setBulkConfirmInput('');
      await fetchDashboardData();
    } catch (err) {
      addToast(
        'error',
        pendingBulkAction === 'delete-all-users' ? 'Could not delete all users' : 'Could not reset dashboard',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsExecutingBulkAction(false);
    }
  };

  const handleExportUsersCsv = () => {
    const users = data?.registeredUsers || [];
    if (users.length === 0) {
      addToast('info', 'No registered users to export');
      return;
    }

    const headers = ['Full Name', 'Email Address', 'Plan', 'Tools Used Count', 'Registered At', 'Last Active At'];
    const rows = users.map((u) => [
      `"${u.fullName.replace(/"/g, '""')}"`,
      `"${u.email.replace(/"/g, '""')}"`,
      u.plan,
      String(u.toolsUsedCount),
      u.createdAt,
      u.lastActiveAt,
    ]);
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `vidoclip_registered_users_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    addToast('success', 'CSV exported', `Downloaded ${users.length} registered user records.`);
  };

  const handleCopySql = () => {
    navigator.clipboard.writeText(SUPABASE_SQL_SCHEMA);
    addToast('success', 'SQL schema copied', 'Paste and run in your Supabase SQL Editor.');
  };

  const filteredUsers = useMemo(() => {
    const list = data?.registeredUsers || [];
    const q = userSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (u) => u.fullName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );
  }, [data?.registeredUsers, userSearch]);

  const filteredTools = useMemo(() => {
    const list = data?.toolUsageAnalysis || [];
    if (selectedCategory === 'All') return list;
    return list.filter((t) => t.category === selectedCategory);
  }, [data?.toolUsageAnalysis, selectedCategory]);

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    (data?.toolUsageAnalysis || []).forEach((t) => set.add(t.category));
    return Array.from(set);
  }, [data?.toolUsageAnalysis]);

  const formatDateTime = (iso: string | null) => {
    if (!iso) return 'Never';
    try {
      return new Date(iso).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const activeSectionLabel =
    activeTab === 'overview'
      ? 'Overview & Tool Analytics'
      : activeTab === 'users'
      ? 'Registered Users'
      : activeTab === 'activity'
      ? 'Activity Log'
      : activeTab === 'database'
      ? 'Database & SQL Schema'
      : 'Platform Settings & Advertising';

  const renderUploadQuotasCard = () => (
    <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-6 space-y-5">
      <div className="border-b border-slate-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white">Platform Upload Quotas</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Increase the Free Starter Max Video Upload up to 1000 MB and save to apply across the website.
          </p>
        </div>
        <button
          onClick={() => handleSaveQuotaSettings(300, 2048)}
          disabled={isSavingQuotas}
          className="px-3 py-1.5 rounded-lg bg-[#080B16] hover:bg-slate-800 text-slate-300 border border-slate-800 text-xs font-medium cursor-pointer disabled:opacity-50 self-start sm:self-auto"
        >
          Reset Quotas
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2 p-4 rounded-xl bg-[#080B16] border border-slate-800">
          <div className="flex justify-between text-xs font-semibold text-slate-200">
            <span>Free Starter Max Video Upload</span>
            <span className="font-mono tabular-nums text-cyan-400 text-sm font-bold">
              {freeVideoLimit} MB
            </span>
          </div>
          <input
            type="range"
            min="50"
            max="1000"
            step="50"
            value={freeVideoLimit}
            onChange={(e) => setFreeVideoLimit(parseInt(e.target.value, 10))}
            className="w-full accent-cyan-400 cursor-pointer"
          />
          <div className="flex justify-between text-[11px] text-slate-400 font-mono tabular-nums">
            <span>50 MB</span>
            <span>300 MB</span>
            <span>500 MB</span>
            <span>1000 MB</span>
          </div>
        </div>

        <div className="space-y-2 p-4 rounded-xl bg-[#080B16] border border-slate-800">
          <div className="flex justify-between text-xs font-semibold text-slate-200">
            <span>Creator Pro Max Video Upload (When Available)</span>
            <span className="font-mono tabular-nums text-cyan-400 text-sm font-bold">
              {proVideoLimit} MB
            </span>
          </div>
          <input
            type="range"
            min="1000"
            max="5000"
            step="250"
            value={proVideoLimit}
            onChange={(e) => setProVideoLimit(parseInt(e.target.value, 10))}
            className="w-full accent-cyan-400 cursor-pointer"
          />
          <div className="flex justify-between text-[11px] text-slate-400 font-mono tabular-nums">
            <span>1000 MB</span>
            <span>3000 MB</span>
            <span>5000 MB</span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 pt-1">
        <span className="text-xs text-slate-400">
          Active Free Starter Upload Limit: <strong className="text-cyan-400 font-mono">{freeMaxVideoUploadMB} MB</strong>
        </span>
        <button
          onClick={() => handleSaveQuotaSettings()}
          disabled={isSavingQuotas}
          className="px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold rounded-lg text-xs transition-colors cursor-pointer disabled:opacity-50"
        >
          {isSavingQuotas ? 'Saving...' : 'Save Quota Settings'}
        </button>
      </div>
    </div>
  );

  const renderAdminPasswordSettingsCard = () => (
    <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-6 space-y-5">
      <div className="border-b border-slate-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white">Admin Account Credentials</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Update the administrator username and password required to unlock this Admin Console at <code className="text-cyan-400 font-mono">/admin</code>.
          </p>
        </div>
        <div className="text-xs text-slate-300 font-mono">
          Active username:{' '}
          <span className="text-emerald-400 font-semibold">
            {authenticatedAdminUsername || 'Configured'}
          </span>
        </div>
      </div>

      {(isEnvAdminUsernameLocked || isEnvAdminPasscodeLocked) && (
        <div className="p-3.5 rounded-lg bg-[#080B16] border border-slate-800 text-xs text-slate-300">
          {isEnvAdminUsernameLocked && isEnvAdminPasscodeLocked
            ? 'ADMIN_USERNAME and ADMIN_PASSCODE are locked via backend environment secrets. Update them in your Render environment variables.'
            : isEnvAdminUsernameLocked
            ? 'ADMIN_USERNAME is locked via a backend environment secret. You can still update your password below.'
            : 'ADMIN_PASSCODE is locked via a backend environment secret. You can still update your username below.'}
        </div>
      )}

      <form onSubmit={handleChangeAdminPassword} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-300">
              Current Password
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentPasswordInput}
              onChange={(e) => setCurrentPasswordInput(e.target.value)}
              placeholder="Verify current password"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080B16] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-300">
              New Username (optional)
            </label>
            <input
              type="text"
              autoComplete="username"
              disabled={isEnvAdminUsernameLocked}
              value={newUsernameInput}
              onChange={(e) => setNewUsernameInput(e.target.value)}
              placeholder={
                isEnvAdminUsernameLocked
                  ? 'Locked by ADMIN_USERNAME'
                  : authenticatedAdminUsername || 'e.g. vidoclip_admin'
              }
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080B16] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-50"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-300">
              New Password (optional)
            </label>
            <div className="relative">
              <input
                type={showNewPassword ? 'text' : 'password'}
                minLength={6}
                disabled={isEnvAdminPasscodeLocked}
                value={newPasswordInput}
                onChange={(e) => setNewPasswordInput(e.target.value)}
                placeholder={isEnvAdminPasscodeLocked ? 'Locked by ADMIN_PASSCODE' : 'At least 6 characters'}
                className="w-full pl-3.5 pr-12 py-2.5 rounded-lg bg-[#080B16] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((prev) => !prev)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400 hover:text-white cursor-pointer"
              >
                {showNewPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-300">
              Confirm New Password
            </label>
            <input
              type={showNewPassword ? 'text' : 'password'}
              minLength={6}
              disabled={isEnvAdminPasscodeLocked || !newPasswordInput}
              value={confirmPasswordInput}
              onChange={(e) => setConfirmPasswordInput(e.target.value)}
              placeholder="Re-enter new password"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080B16] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-50"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isUpdatingPassword || (isEnvAdminUsernameLocked && isEnvAdminPasscodeLocked)}
            className="px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold rounded-lg text-xs transition-colors cursor-pointer disabled:opacity-50"
          >
            {isUpdatingPassword ? 'Saving Credentials...' : 'Save Admin Credentials'}
          </button>
        </div>
      </form>
    </div>
  );

  if (isCheckingSession) {
    return (
      <div className="min-h-screen w-full overflow-x-hidden bg-[#080B16] flex items-center justify-center px-4 py-12 font-[Poppins]">
        <div className="w-full max-w-md min-w-0 bg-[#0F172A] rounded-2xl p-6 sm:p-8 border border-slate-800 text-center space-y-2">
          <p className="text-xs font-semibold text-cyan-400">Vidoclip Administration</p>
          <p className="text-sm text-slate-300">Verifying administrator session...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    const isSetupFlow = needsAdminSetup || needsAdminUsernameSetup;
    return (
      <div className="min-h-screen w-full overflow-x-hidden bg-[#080B16] flex items-center justify-center px-4 py-12 font-[Poppins]">
        <div className="w-full max-w-md min-w-0 bg-[#0F172A] rounded-2xl p-6 sm:p-8 border border-slate-800 space-y-6 shadow-2xl">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 text-cyan-400">
              <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
              <span className="text-xs font-semibold tracking-wide">Vidoclip Administration</span>
            </div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              {needsAdminUsernameSetup
                ? 'Register Admin Username'
                : needsAdminSetup
                ? 'Initial Admin Setup'
                : 'Admin Console Sign In'}
            </h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              {needsAdminUsernameSetup
                ? 'Your administrator password is already set. Choose an administrator username and confirm with your existing password to enable username + password sign in.'
                : needsAdminSetup
                ? 'Create your administrator username and strong password (minimum 6 characters), or configure ADMIN_USERNAME and ADMIN_PASSCODE in server environment variables.'
                : 'Sign in with your administrator username and password to access platform analytics, user management, upload quotas, and database controls.'}
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 leading-relaxed"
            >
              <span className="font-semibold text-rose-300">Sign-in error:</span> {authError}
            </div>
          )}

          {isSetupFlow ? (
            <form onSubmit={handleInitialSetup} className="space-y-4">
              {!isEnvAdminUsernameLocked ? (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-300">
                    Administrator Username
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={64}
                    autoComplete="username"
                    value={adminUsernameInput}
                    onChange={(e) => setAdminUsernameInput(e.target.value)}
                    placeholder="Choose username (e.g. vidoclip_admin)"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-700 bg-[#080B16] text-white placeholder-slate-500 focus:border-cyan-400 text-sm focus:outline-none"
                  />
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-[#080B16] border border-slate-800 text-xs text-slate-300">
                  Administrator username is configured via server environment (<code className="text-cyan-400 font-mono">ADMIN_USERNAME</code>).
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  {needsAdminUsernameSetup ? 'Existing Administrator Password' : 'Create Administrator Password'}
                </label>
                <div className="relative">
                  <input
                    type={showLoginPassword ? 'text' : 'password'}
                    required
                    minLength={needsAdminUsernameSetup ? 1 : 6}
                    autoComplete={needsAdminUsernameSetup ? 'current-password' : 'new-password'}
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder={needsAdminUsernameSetup ? 'Enter existing admin password' : 'Minimum 6 characters'}
                    className="w-full pl-4 pr-14 py-2.5 rounded-xl border border-slate-700 bg-[#080B16] text-white placeholder-slate-500 focus:border-cyan-400 text-sm focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((prev) => !prev)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showLoginPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              {!needsAdminUsernameSetup && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-300">
                    Confirm Administrator Password
                  </label>
                  <input
                    type={showLoginPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={setupConfirmInput}
                    onChange={(e) => setSetupConfirmInput(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-700 bg-[#080B16] text-white placeholder-slate-500 focus:border-cyan-400 text-sm focus:outline-none"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={isLoggingIn}
                className="w-full py-2.5 px-4 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold rounded-xl text-sm transition-colors cursor-pointer disabled:opacity-50"
              >
                {isLoggingIn
                  ? 'Configuring...'
                  : needsAdminUsernameSetup
                  ? 'Save Username & Unlock Console'
                  : 'Create Admin Account & Unlock'}
              </button>
              {needsAdminUsernameSetup && (
                <div className="p-3 rounded-xl bg-[#080B16] border border-cyan-500/25 text-[11px] text-slate-300 leading-relaxed">
                  <span className="font-semibold text-cyan-300">Forgot your earlier password?</span>{' '}
                  Set both <code className="text-cyan-300 font-mono">ADMIN_USERNAME</code> and{' '}
                  <code className="text-cyan-300 font-mono">ADMIN_PASSCODE</code> in Render Environment Variables (or AI Studio Secrets) to override the older saved password immediately.
                </div>
              )}
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Username
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={adminUsernameInput}
                  onChange={(e) => setAdminUsernameInput(e.target.value)}
                  placeholder="Enter administrator username"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-700 bg-[#080B16] text-white placeholder-slate-500 focus:border-cyan-400 text-sm focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showLoginPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder="Enter administrator password"
                    className="w-full pl-4 pr-14 py-2.5 rounded-xl border border-slate-700 bg-[#080B16] text-white placeholder-slate-500 focus:border-cyan-400 text-sm focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((prev) => !prev)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showLoginPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoggingIn}
                className="w-full py-2.5 px-4 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold rounded-xl text-sm transition-colors cursor-pointer disabled:opacity-50"
              >
                {isLoggingIn ? 'Signing In...' : 'Sign In to Admin Console'}
              </button>
              {(isEnvAdminUsernameLocked || isEnvAdminPasscodeLocked) && (
                <div className="p-3 rounded-xl bg-[#080B16] border border-cyan-500/25 text-[11px] text-slate-300 leading-relaxed">
                  <span className="font-semibold text-cyan-300">Server Secret Active:</span>{' '}
                  {isEnvAdminUsernameLocked && isEnvAdminPasscodeLocked
                    ? 'Sign-in is controlled by ADMIN_USERNAME and ADMIN_PASSCODE in your backend Secrets / Render Environment Variables (overriding any password saved earlier in the console).'
                    : isEnvAdminUsernameLocked
                    ? 'Your username is controlled by ADMIN_USERNAME in your backend Secrets / Render Environment Variables.'
                    : 'Your password is controlled by ADMIN_PASSCODE in your backend Secrets / Render Environment Variables (overriding any password saved earlier in the console).'}
                </div>
              )}
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Restricted administrator portal protected by server-side credential verification{isCustomPasscodeActive ? ' and signed HTTP-only sessions' : ''}.
              </p>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-[#080B16] text-slate-100 font-[Poppins]">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Top Bar Contract: Breadcrumb trail on left, primary actions on right */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-800">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>Admin Console</span>
              {authenticatedAdminUsername && (
                <>
                  <span aria-hidden="true">/</span>
                  <span className="text-cyan-400 font-mono">{authenticatedAdminUsername}</span>
                </>
              )}
              <span aria-hidden="true">/</span>
              <span className="text-slate-200 font-medium">{activeSectionLabel}</span>
              <span aria-hidden="true">·</span>
              <span className={isDatabaseConnected ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
                {data?.supabaseConnected
                  ? `Connected (${data.supabaseProjectHost || 'Supabase'})`
                  : isDatabaseConnected
                  ? 'Connected (Frontend · Backend · Database Tables)'
                  : 'Database Standby'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Platform Administration & Analytics
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              onClick={handleConnectDatabaseSchema}
              disabled={isConnectingSchema}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                isDatabaseConnected
                  ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40'
                  : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
              }`}
            >
              {isConnectingSchema
                ? 'Connecting...'
                : isDatabaseConnected
                ? 'Connected'
                : 'Connect Database Schema'}
            </button>
            <button
              onClick={() => fetchDashboardData()}
              disabled={isLoading}
              className="px-3.5 py-2 bg-[#0F172A] hover:bg-slate-800 text-slate-200 border border-slate-800 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {isLoading ? 'Refreshing...' : 'Refresh'}
            </button>
            <button
              onClick={handleResetEntireDashboard}
              className="px-3.5 py-2 bg-[#0F172A] hover:bg-rose-950/50 text-rose-300 border border-slate-800 hover:border-rose-800/60 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Reset All Data
            </button>
            <button
              onClick={handleAdminLogout}
              className="px-3.5 py-2 bg-[#0F172A] hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-800 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Sign Out Admin
            </button>
          </div>
        </div>

        {/* Workspace Layout: Sidebar Navigation (240px on desktop) + Main Content Viewport */}
        <div className="pt-6 grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-8 items-start">
          {/* Sidebar Navigation */}
          <aside className="bg-[#0F172A] border border-slate-800 rounded-xl p-3 space-y-6">
            <nav className="flex flex-wrap lg:flex-col gap-1.5">
              <button
                onClick={() => setActiveTab('overview')}
                className={`w-auto lg:w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-between gap-2 ${
                  activeTab === 'overview'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <span>Tool Usage Analysis</span>
                <span className="font-mono tabular-nums text-[11px]">8</span>
              </button>

              <button
                onClick={() => setActiveTab('users')}
                className={`w-auto lg:w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-between gap-2 ${
                  activeTab === 'users'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <span>Registered Users</span>
                <span className="font-mono tabular-nums text-[11px]">
                  {data?.totals.totalRegisteredUsers ?? 0}
                </span>
              </button>

              <button
                onClick={() => setActiveTab('activity')}
                className={`w-auto lg:w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-between gap-2 ${
                  activeTab === 'activity'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <span>Usage Activity Log</span>
                <span className="font-mono tabular-nums text-[11px]">
                  {(data?.recentUsageEvents || []).length}
                </span>
              </button>

              <button
                onClick={() => setActiveTab('database')}
                className={`w-auto lg:w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-between gap-2 ${
                  activeTab === 'database'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <span>Database</span>
                <span className="font-mono tabular-nums text-[11px]">SQL</span>
              </button>

              <button
                onClick={() => setActiveTab('settings')}
                className={`w-auto lg:w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-between gap-2 ${
                  activeTab === 'settings'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <span>Settings &amp; Ads</span>
                <span className="font-mono tabular-nums text-[11px]">
                  {nativeMode === 'LIVE' || bannerMode === 'LIVE' ? 'LIVE' : 'TEST'}
                </span>
              </button>
            </nav>

            <div className="hidden lg:block pt-4 border-t border-slate-800 px-2 space-y-2 text-xs">
              <div className="text-slate-400 font-medium">Database Connection</div>
              <div className={isDatabaseConnected ? 'text-emerald-400 font-semibold' : 'text-slate-200 font-semibold'}>
                {isDatabaseConnected ? 'Connected' : 'Ready to Connect'}
              </div>
              {data?.schemaConnectedAt && (
                <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                  Synced {formatDateTime(data.schemaConnectedAt)}
                </div>
              )}
              <button
                onClick={() => {
                  setActiveTab('database');
                  setIsSchemaVisible(true);
                }}
                className="text-cyan-400 hover:underline text-xs font-medium pt-1 inline-block cursor-pointer"
              >
                Open SQL Schema
              </button>
            </div>
          </aside>

          {/* Main Content Viewport */}
          <div className="space-y-6 min-w-0">
            {/* Quick Adsterra TEST / LIVE Switcher Strip (always visible across mobile & desktop) */}
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-white">Adsterra Advertising Mode</span>
                  <span
                    className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                      nativeMode === 'LIVE' || bannerMode === 'LIVE'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-400/20 text-amber-300 border border-amber-400/30'
                    }`}
                  >
                    Native: {nativeMode} ({adNativeEnabled ? 'ON' : 'OFF'}) · Banner: {bannerMode} ({adBannerEnabled ? 'ON' : 'OFF'})
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  Switch Native Ads or Standard Display Banner Ads between TEST and LIVE mode directly here.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center rounded-lg bg-[#080B16] border border-slate-800 p-0.5">
                  <span className="px-2 text-[10px] font-semibold text-slate-400">Native:</span>
                  <button
                    type="button"
                    disabled={isSavingAdSettings}
                    onClick={async () => {
                      const res = await setNativeMode('TEST');
                      if (res.success) {
                        addToast('info', 'Native Banner set to TEST MODE');
                      } else {
                        addToast('error', 'Failed to switch Native mode', res.error);
                      }
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                      nativeMode === 'TEST'
                        ? 'bg-amber-400 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    TEST
                  </button>
                  <button
                    type="button"
                    disabled={isSavingAdSettings}
                    onClick={async () => {
                      const res = await setNativeMode('LIVE');
                      if (res.success) {
                        addToast('success', 'Native Banner set to LIVE MODE');
                      } else {
                        addToast('error', 'Failed to switch Native mode', res.error);
                      }
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                      nativeMode === 'LIVE'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    LIVE
                  </button>
                </div>

                <div className="inline-flex items-center rounded-lg bg-[#080B16] border border-slate-800 p-0.5">
                  <span className="px-2 text-[10px] font-semibold text-slate-400">Banner:</span>
                  <button
                    type="button"
                    disabled={isSavingAdSettings}
                    onClick={async () => {
                      const res = await setBannerMode('TEST');
                      if (res.success) {
                        addToast('info', 'Standard Banner set to TEST MODE');
                      } else {
                        addToast('error', 'Failed to switch Banner mode', res.error);
                      }
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                      bannerMode === 'TEST'
                        ? 'bg-amber-400 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    TEST
                  </button>
                  <button
                    type="button"
                    disabled={isSavingAdSettings}
                    onClick={async () => {
                      const res = await setBannerMode('LIVE');
                      if (res.success) {
                        addToast('success', 'Standard Banner set to LIVE MODE');
                      } else {
                        addToast('error', 'Failed to switch Banner mode', res.error);
                      }
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                      bannerMode === 'LIVE'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    LIVE
                  </button>
                </div>

                {activeTab !== 'settings' && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('settings')}
                    className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    All Ad Settings &amp; Previews
                  </button>
                )}
              </div>
            </div>

            {/* KPI Metric Strip - Single elevation, tabular numerals */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-400 font-medium">Registered Users</span>
                  {(data?.totals.totalRegisteredUsers ?? 0) > 0 && (
                    <button
                      onClick={handleDeleteAllUsers}
                      className="text-[11px] text-rose-400 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="text-2xl font-bold text-white font-mono tabular-nums">
                  {data?.totals.totalRegisteredUsers ?? 0}
                </div>
                <p className="text-[11px] text-slate-400">
                  Full name · Email records
                </p>
              </div>

              <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-400 font-medium">Total Tool Usages</span>
                  {(data?.totals.totalToolUses ?? 0) > 0 && (
                    <button
                      onClick={handleResetAllTools}
                      className="text-[11px] text-rose-400 hover:underline cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>
                <div className="text-2xl font-bold text-white font-mono tabular-nums">
                  {data?.totals.totalToolUses ?? 0}
                </div>
                <p className="text-[11px] text-slate-400">
                  Tool opens · Completed jobs
                </p>
              </div>

              <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 space-y-1">
                <span className="text-xs text-slate-400 font-medium block">Completed Jobs</span>
                <div className="text-2xl font-bold text-emerald-400 font-mono tabular-nums">
                  {data?.totals.totalCompletedToolJobs ?? 0}
                </div>
                <p className="text-[11px] text-slate-400">
                  Processed media exports
                </p>
              </div>

              <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 space-y-1">
                <span className="text-xs text-slate-400 font-medium block">Top Used Tool</span>
                <div className="text-sm font-bold text-cyan-400 truncate pt-1">
                  {data?.totals.mostPopularTool || 'No tool usage yet'}
                </div>
                <p className="text-[11px] text-slate-400">
                  Highest platform share
                </p>
              </div>
            </div>

            {/* VIEW 1: OVERVIEW & TOOL USAGE ANALYSIS */}
            {activeTab === 'overview' && (
              <div className="space-y-6">
                {/* Per-Tool Usage Analysis Table */}
                <div className="bg-[#0F172A] border border-slate-800 rounded-xl overflow-hidden">
                  <div className="p-5 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h2 className="text-base font-bold text-white">
                        Usage Analysis of Each Tool
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Track opens, completed jobs, unique users, and reset individual tool metrics at any time.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Segmented Category Filter */}
                      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#080B16] border border-slate-800 rounded-lg">
                        {categories.map((cat) => (
                          <button
                            key={cat}
                            onClick={() => setSelectedCategory(cat)}
                            className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                              selectedCategory === cat
                                ? 'bg-cyan-500 text-slate-950 font-semibold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>

                      <button
                        onClick={handleResetAllTools}
                        className="px-3 py-1.5 rounded-lg bg-[#080B16] hover:bg-rose-950/50 text-rose-300 border border-slate-800 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Reset All Tools
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#080B16] text-slate-400 font-semibold border-b border-slate-800">
                        <tr>
                          <th className="py-3 px-4">Tool Name</th>
                          <th className="py-3 px-4">Category</th>
                          <th className="py-3 px-4 text-right">Opens</th>
                          <th className="py-3 px-4 text-right">Completed</th>
                          <th className="py-3 px-4 text-right">Total Uses</th>
                          <th className="py-3 px-4 text-right">Unique Users</th>
                          <th className="py-3 px-4 min-w-[170px]">Usage Share</th>
                          <th className="py-3 px-4">Last Used</th>
                          <th className="py-3 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {filteredTools.map((tool) => (
                          <tr key={tool.toolId} className="hover:bg-slate-800/30 transition-colors">
                            <td className="py-3 px-4 font-semibold text-white whitespace-nowrap">
                              {tool.toolName}
                            </td>
                            <td className="py-3 px-4 text-slate-400 whitespace-nowrap">
                              {tool.category}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                              {tool.openedCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-400 font-semibold">
                              {tool.completedCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-white font-bold">
                              {tool.totalUses}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-cyan-400">
                              {tool.uniqueUsersCount}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2.5">
                                <div className="w-24 h-1.5 rounded-full bg-[#080B16] overflow-hidden border border-slate-800 shrink-0">
                                  <div
                                    className="h-full bg-cyan-400 transition-all duration-300"
                                    style={{
                                      width: `${
                                        tool.totalUses === 0
                                          ? 0
                                          : Math.max(4, Math.min(100, tool.percentageShare))
                                      }%`,
                                    }}
                                  />
                                </div>
                                <span className="font-mono tabular-nums text-[11px] text-slate-300">
                                  {tool.percentageShare}%
                                </span>
                              </div>
                            </td>
                            <td className="py-3 px-4 text-slate-400 font-mono tabular-nums text-[11px] whitespace-nowrap">
                              {formatDateTime(tool.lastUsedAt)}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <button
                                onClick={() => handleResetSingleTool(tool.toolId, tool.toolName)}
                                className="px-2.5 py-1 rounded bg-[#080B16] hover:bg-rose-950/60 text-slate-300 hover:text-rose-300 border border-slate-800 text-[11px] font-medium transition-colors cursor-pointer"
                              >
                                Reset
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Split Grid: Registered Users Preview & Recent Activity Preview */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Registered Users Quick List */}
                  <div className="bg-[#0F172A] border border-slate-800 rounded-xl overflow-hidden">
                    <div className="p-5 border-b border-slate-800 flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-white">Latest Registered Users</h3>
                        <p className="text-xs text-slate-400">
                          Full name and email synced on registration
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {(data?.registeredUsers || []).length > 0 && (
                          <button
                            onClick={handleDeleteAllUsers}
                            className="px-2.5 py-1 rounded bg-[#080B16] hover:bg-rose-950/50 text-rose-300 border border-slate-800 text-[11px] font-medium cursor-pointer"
                          >
                            Delete All
                          </button>
                        )}
                        <button
                          onClick={() => setActiveTab('users')}
                          className="px-2.5 py-1 rounded bg-[#080B16] hover:bg-slate-800 text-cyan-400 border border-slate-800 text-[11px] font-medium cursor-pointer"
                        >
                          Manage All
                        </button>
                      </div>
                    </div>

                    {(data?.registeredUsers || []).length === 0 ? (
                      <div className="p-8 text-center space-y-2">
                        <p className="text-xs text-slate-400">No registered users yet.</p>
                        <button
                          onClick={() => setActiveTab('users')}
                          className="text-xs text-cyan-400 hover:underline font-medium cursor-pointer"
                        >
                          Add First Registered User
                        </button>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-800/80">
                        {(data?.registeredUsers || []).slice(0, 6).map((u) => (
                          <div
                            key={u.id}
                            className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-800/20"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-white truncate">
                                {u.fullName}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate font-mono">
                                {u.email} · {u.toolsUsedCount} uses
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                onClick={() => handleResetSingleUser(u.email, u.fullName)}
                                className="px-2 py-1 rounded bg-[#080B16] hover:bg-slate-800 text-slate-300 border border-slate-800 text-[11px] cursor-pointer"
                              >
                                Reset
                              </button>
                              <button
                                onClick={() => handleDeleteSingleUser(u.email, u.fullName)}
                                className="px-2 py-1 rounded bg-[#080B16] hover:bg-rose-950/60 text-rose-300 border border-slate-800 text-[11px] cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Recent Tool Activity Quick List */}
                  <div className="bg-[#0F172A] border border-slate-800 rounded-xl overflow-hidden">
                    <div className="p-5 border-b border-slate-800 flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-white">Recent Tool Usage Activity</h3>
                        <p className="text-xs text-slate-400">
                          Individual tool opens and completed jobs
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {(data?.recentUsageEvents || []).length > 0 && (
                          <button
                            onClick={handleClearAllActivity}
                            className="px-2.5 py-1 rounded bg-[#080B16] hover:bg-rose-950/50 text-rose-300 border border-slate-800 text-[11px] font-medium cursor-pointer"
                          >
                            Clear All
                          </button>
                        )}
                        <button
                          onClick={() => setActiveTab('activity')}
                          className="px-2.5 py-1 rounded bg-[#080B16] hover:bg-slate-800 text-cyan-400 border border-slate-800 text-[11px] font-medium cursor-pointer"
                        >
                          View All
                        </button>
                      </div>
                    </div>

                    {(data?.recentUsageEvents || []).length === 0 ? (
                      <div className="p-8 text-center">
                        <p className="text-xs text-slate-400">
                          No tool usage activity recorded yet.
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-800/80">
                        {(data?.recentUsageEvents || []).slice(0, 6).map((evt) => (
                          <div
                            key={evt.id}
                            className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-800/20"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-white truncate">
                                {evt.toolName}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate">
                                {evt.userName} ·{' '}
                                <span
                                  className={
                                    evt.action === 'completed'
                                      ? 'text-emerald-400 font-medium'
                                      : 'text-cyan-400'
                                  }
                                >
                                  {evt.action === 'completed' ? 'Completed' : 'Opened'}
                                </span>{' '}
                                · <span className="font-mono tabular-nums">{formatDateTime(evt.createdAt)}</span>
                              </div>
                            </div>
                            <button
                              onClick={() => handleDeleteSingleActivity(evt.id)}
                              className="px-2 py-1 rounded bg-[#080B16] hover:bg-rose-950/60 text-rose-300 border border-slate-800 text-[11px] shrink-0 cursor-pointer"
                            >
                              Delete
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* VIEW 2: REGISTERED USERS DIRECTORY */}
            {activeTab === 'users' && (
              <div className="space-y-6">
                {/* Add Registered User Form */}
                <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 space-y-4">
                  <div>
                    <h2 className="text-sm font-bold text-white">Add Registered User</h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Users are stored automatically when signing up on the website, or you can add a user record directly below.
                    </p>
                  </div>

                  <form onSubmit={handleAddUser} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="text"
                      required
                      value={newUserName}
                      onChange={(e) => setNewUserName(e.target.value)}
                      placeholder="Full Name (e.g. Jane Doe)"
                      className="px-3.5 py-2.5 rounded-lg bg-[#080B16] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                    />
                    <input
                      type="email"
                      required
                      value={newUserEmail}
                      onChange={(e) => setNewUserEmail(e.target.value)}
                      placeholder="Email Address (e.g. jane@example.com)"
                      className="px-3.5 py-2.5 rounded-lg bg-[#080B16] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                    />
                    <button
                      type="submit"
                      disabled={isAddingUser}
                      className="py-2.5 px-4 rounded-lg font-semibold text-xs text-slate-950 bg-cyan-500 hover:bg-cyan-400 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isAddingUser ? 'Saving...' : 'Register User'}
                    </button>
                  </form>
                </div>

                {/* Registered Users Data Grid */}
                <div className="bg-[#0F172A] border border-slate-800 rounded-xl overflow-hidden">
                  <div className="p-5 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h2 className="text-base font-bold text-white">
                        Registered Users ({filteredUsers.length})
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Full Name and Email records stored in the <code className="text-cyan-400 font-mono">registered_users</code> table.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder="Filter by name or email..."
                        className="px-3 py-1.5 rounded-lg bg-[#080B16] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 min-w-[200px]"
                      />
                      <button
                        onClick={handleExportUsersCsv}
                        className="px-3 py-1.5 rounded-lg bg-[#080B16] hover:bg-slate-800 text-cyan-400 border border-slate-800 text-xs font-medium transition-colors cursor-pointer"
                      >
                        Export CSV
                      </button>
                      {(data?.registeredUsers || []).length > 0 && (
                        <button
                          onClick={handleDeleteAllUsers}
                          className="px-3 py-1.5 rounded-lg bg-[#080B16] hover:bg-rose-950/60 text-rose-300 border border-slate-800 text-xs font-medium transition-colors cursor-pointer"
                        >
                          Delete All Users
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#080B16] text-slate-400 font-semibold border-b border-slate-800">
                        <tr>
                          <th className="py-3 px-4">Full Name</th>
                          <th className="py-3 px-4">Email Address</th>
                          <th className="py-3 px-4">Plan</th>
                          <th className="py-3 px-4 text-right">Tools Used</th>
                          <th className="py-3 px-4">Registered</th>
                          <th className="py-3 px-4">Last Active</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {filteredUsers.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-10 px-4 text-center text-slate-400">
                              No registered users found.
                            </td>
                          </tr>
                        ) : (
                          filteredUsers.map((u) => (
                            <tr key={u.id} className="hover:bg-slate-800/30 transition-colors">
                              <td className="py-3 px-4 font-semibold text-white whitespace-nowrap">
                                {u.fullName}
                              </td>
                              <td className="py-3 px-4 font-mono text-cyan-400 whitespace-nowrap">
                                {u.email}
                              </td>
                              <td className="py-3 px-4 text-slate-300 capitalize whitespace-nowrap">
                                {u.plan}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-400">
                                {u.toolsUsedCount}
                              </td>
                              <td className="py-3 px-4 text-slate-400 font-mono tabular-nums text-[11px] whitespace-nowrap">
                                {formatDateTime(u.createdAt)}
                              </td>
                              <td className="py-3 px-4 text-slate-400 font-mono tabular-nums text-[11px] whitespace-nowrap">
                                {formatDateTime(u.lastActiveAt)}
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    onClick={() => handleResetSingleUser(u.email, u.fullName)}
                                    className="px-2.5 py-1 rounded bg-[#080B16] hover:bg-slate-800 text-slate-300 border border-slate-800 text-[11px] font-medium transition-colors cursor-pointer"
                                  >
                                    Reset Usage
                                  </button>
                                  <button
                                    onClick={() => handleDeleteSingleUser(u.email, u.fullName)}
                                    className="px-2.5 py-1 rounded bg-[#080B16] hover:bg-rose-950/60 text-rose-300 border border-slate-800 text-[11px] font-medium transition-colors cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* VIEW 3: USAGE ACTIVITY LOG */}
            {activeTab === 'activity' && (
              <div className="bg-[#0F172A] border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-5 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-bold text-white">
                      Tool Usage Activity Log ({(data?.recentUsageEvents || []).length})
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Complete stream of tool opens and completed jobs. Delete individual log items or clear the entire history.
                    </p>
                  </div>

                  {(data?.recentUsageEvents || []).length > 0 && (
                    <button
                      onClick={handleClearAllActivity}
                      className="px-3.5 py-1.5 rounded-lg bg-[#080B16] hover:bg-rose-950/60 text-rose-300 border border-slate-800 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Clear All Activity
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#080B16] text-slate-400 font-semibold border-b border-slate-800">
                      <tr>
                        <th className="py-3 px-4">Tool</th>
                        <th className="py-3 px-4">Action</th>
                        <th className="py-3 px-4">User Name</th>
                        <th className="py-3 px-4">User Email</th>
                        <th className="py-3 px-4">Details</th>
                        <th className="py-3 px-4">Timestamp</th>
                        <th className="py-3 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {(data?.recentUsageEvents || []).length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-10 px-4 text-center text-slate-400">
                            No tool usage events recorded yet.
                          </td>
                        </tr>
                      ) : (
                        (data?.recentUsageEvents || []).map((evt) => (
                          <tr key={evt.id} className="hover:bg-slate-800/30 transition-colors">
                            <td className="py-3 px-4 font-semibold text-white whitespace-nowrap">
                              {evt.toolName}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={
                                  evt.action === 'completed'
                                    ? 'text-emerald-400 font-semibold'
                                    : 'text-cyan-400 font-medium'
                                }
                              >
                                {evt.action === 'completed' ? 'Job Completed' : 'Tool Opened'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-slate-200 whitespace-nowrap">
                              {evt.userName}
                            </td>
                            <td className="py-3 px-4 font-mono text-slate-400 whitespace-nowrap">
                              {evt.userEmail}
                            </td>
                            <td className="py-3 px-4 text-slate-400 truncate max-w-xs">
                              {evt.details || '—'}
                            </td>
                            <td className="py-3 px-4 text-slate-400 font-mono tabular-nums text-[11px] whitespace-nowrap">
                              {formatDateTime(evt.createdAt)}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <button
                                onClick={() => handleDeleteSingleActivity(evt.id)}
                                className="px-2.5 py-1 rounded bg-[#080B16] hover:bg-rose-950/60 text-rose-300 border border-slate-800 text-[11px] font-medium transition-colors cursor-pointer"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* VIEW 4: DATABASE CONNECTION & COLLAPSIBLE SQL SCHEMA */}
            {activeTab === 'database' && (
              <div className="space-y-6">
                {/* Database Schema Connection & Hidden-by-Default SQL Viewer */}
                <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-6 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
                    <div className="space-y-1">
                      <h2 className="text-base font-bold text-white">
                        Supabase Database Schema & Website Connection
                      </h2>
                      <p className="text-xs text-slate-400">
                        Click <strong>Connect Database Schema</strong> to bind the frontend, backend, database tables, and admin dashboard together so every registered user, settings update, and tool action saves to the database and reflects here.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <button
                        onClick={handleConnectDatabaseSchema}
                        disabled={isConnectingSchema}
                        className={`px-4 py-2 rounded-lg font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                          isDatabaseConnected
                            ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40'
                            : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                        }`}
                      >
                        {isConnectingSchema
                          ? 'Connecting...'
                          : isDatabaseConnected
                          ? 'Connected'
                          : 'Connect Database Schema'}
                      </button>

                      <button
                        onClick={handleTestSupabase}
                        disabled={isTestingSupabase}
                        className="px-4 py-2 rounded-lg bg-[#080B16] hover:bg-slate-800 text-cyan-300 border border-cyan-500/40 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        {isTestingSupabase ? 'Testing...' : 'Test Connection'}
                      </button>

                      <button
                        onClick={() => setIsSchemaVisible((prev) => !prev)}
                        className="px-4 py-2 rounded-lg bg-[#080B16] hover:bg-slate-800 text-slate-200 border border-slate-700 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {isSchemaVisible ? 'Hide SQL Schema' : 'Open SQL Schema to Copy'}
                      </button>
                    </div>
                  </div>

                  {/* Connection Summary Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div className="p-4 rounded-lg bg-[#080B16] border border-slate-800 space-y-1">
                      <span className="text-slate-400">01. Connection Status</span>
                      <div className={data?.supabaseConnected ? 'font-semibold text-emerald-400' : 'font-semibold text-white'}>
                        {data?.supabaseConnected
                          ? `Supabase Active (${data.supabaseProjectHost})`
                          : data?.supabaseStatus?.configured
                          ? `Secrets Detected (${data.supabaseStatus.projectHost || 'Supabase'}) · Run SQL`
                          : isDatabaseConnected
                          ? 'Local Store Active (Run SQL / Add Secrets)'
                          : 'Not Connected Yet'}
                      </div>
                    </div>

                    <div className="p-4 rounded-lg bg-[#080B16] border border-slate-800 space-y-1">
                      <span className="text-slate-400">02. Target Tables</span>
                      <div className="font-mono text-cyan-400">
                        registered_users · tool_usage_logs · ai_generations · platform_settings
                      </div>
                    </div>

                    <div className="p-4 rounded-lg bg-[#080B16] border border-slate-800 space-y-1">
                      <span className="text-slate-400">03. Secret Detection</span>
                      <div className="font-mono text-[11px] text-slate-300 space-y-0.5">
                        <div>
                          URL: {data?.supabaseStatus?.hasUrl ? 'Set' : 'Missing'} · Service Role:{' '}
                          {data?.supabaseStatus?.hasServiceRoleKey ? 'Set' : 'Missing'} · Anon:{' '}
                          {data?.supabaseStatus?.hasAnonKey ? 'Set' : 'Missing'}
                        </div>
                        <div className="text-slate-400">
                          YouTube Cookies: {data?.supabaseStatus?.youtubeCookiesConfigured ? 'Set' : 'Not set'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {supabaseTestMessage && (
                    <div className="p-3.5 rounded-lg bg-[#080B16] border border-cyan-500/30 text-xs text-slate-200">
                      {supabaseTestMessage}
                    </div>
                  )}

                  {/* Collapsible SQL Schema Box - Only visible when button is clicked */}
                  {isSchemaVisible && (
                    <div className="pt-2 space-y-3 animate-in fade-in duration-150">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-300">
                          Supabase SQL Editor Script (Non-Destructive)
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={handleCopySql}
                            className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer"
                          >
                            Copy SQL Schema
                          </button>
                          <button
                            onClick={() => setIsSchemaVisible(false)}
                            className="px-3 py-1.5 rounded-lg bg-[#080B16] hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-800 text-xs cursor-pointer"
                          >
                            Close
                          </button>
                        </div>
                      </div>

                      <pre className="p-4 rounded-xl bg-[#080B16] border border-slate-800 text-[11px] font-mono text-cyan-300 overflow-x-auto leading-relaxed">
                        {SUPABASE_SQL_SCHEMA}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* VIEW 5: UNIFIED SETTINGS MANAGEMENT PAGE (ADVERTISING, QUOTAS & ADMIN CREDENTIALS) */}
            {activeTab === 'settings' && (
              <div className="space-y-6">
                {/* 1. Advertising & Adsterra Settings */}
                <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-6 space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
                    <div>
                      <h2 className="text-base font-bold text-white">
                        Advertising & Adsterra Controls
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Independently switch Native Banner Ads and Standard Display Banner Ads between TEST and LIVE, enable or disable each format, inspect publisher readiness, and preview placements.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
                      {adHasOverrides && (
                        <button
                          type="button"
                          disabled={isSavingAdSettings}
                          onClick={async () => {
                            const res = await resetAdOverrides();
                            if (res.success) {
                              addToast('info', 'Advertising settings reset', 'Restored backend/environment defaults.');
                            } else {
                              addToast('error', 'Reset failed', res.error);
                            }
                          }}
                          className="px-3.5 py-1.5 rounded-lg bg-[#080B16] hover:bg-slate-800 text-cyan-300 border border-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {isSavingAdSettings ? 'Saving...' : 'Reset to Env Defaults'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Independent Format Mode & Activation Cards */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* 1A. Native Banner Controls */}
                    <div className="p-4 rounded-xl bg-[#080B16] border border-slate-800 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-bold text-white">Native Banner Ads</h3>
                          <p className="text-[11px] text-slate-400">
                            Below Recent Projects &amp; Jobs across tools &amp; dashboard
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono text-[11px] font-bold ${
                              nativeMode === 'LIVE' ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {nativeMode}
                          </span>
                          <span className="text-slate-600">|</span>
                          <span
                            className={`font-mono text-[11px] font-bold ${
                              adNativeEnabled ? 'text-cyan-400' : 'text-slate-500'
                            }`}
                          >
                            {adNativeEnabled ? 'ENABLED' : 'DISABLED'}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isSavingAdSettings}
                          onClick={async () => {
                            const res = await setNativeMode('TEST');
                            if (res.success) {
                              addToast('info', 'Native Banner set to TEST MODE', 'Simulated native grid shown with zero external scripts.');
                            } else {
                              addToast('error', 'Failed to switch Native Banner mode', res.error);
                            }
                          }}
                          className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                            nativeMode === 'TEST'
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-[#0F172A] text-slate-300 border border-slate-800 hover:text-white'
                          }`}
                        >
                          Native TEST MODE
                        </button>
                        <button
                          type="button"
                          disabled={isSavingAdSettings}
                          onClick={async () => {
                            const res = await setNativeMode('LIVE');
                            if (!res.success) {
                              addToast('error', 'Failed to switch Native Banner mode', res.error);
                              return;
                            }
                            if (!adNativeConfigured) {
                              addToast(
                                'warning',
                                'Native LIVE MODE saved (Code Pending)',
                                'Insert your real Native Banner script at [NATIVE BANNER ADSTERRA PUBLISHER CODE] in src/config/adsterra.ts.'
                              );
                            } else {
                              addToast('success', 'Native Banner LIVE MODE active', 'Configured Native Banner script is now active.');
                            }
                          }}
                          className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                            nativeMode === 'LIVE'
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-[#0F172A] text-slate-300 border border-slate-800 hover:text-white'
                          }`}
                        >
                          Native LIVE MODE
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={isSavingAdSettings}
                        onClick={async () => {
                          const nextState = !adNativeEnabled;
                          const res = await setAdNativeEnabled(nextState);
                          if (res.success) {
                            addToast('info', `Native Banner ${nextState ? 'enabled' : 'disabled'}`);
                          } else {
                            addToast('error', 'Failed to update Native Banner setting', res.error);
                          }
                        }}
                        className={`w-full py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          adNativeEnabled
                            ? 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                            : 'bg-[#0F172A] hover:bg-slate-800 text-slate-300 border border-slate-700'
                        }`}
                      >
                        {adNativeEnabled ? 'Disable Native Banner' : 'Enable Native Banner'}
                      </button>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1 border-t border-slate-800/80">
                        <span>
                          Publisher code:{' '}
                          <span className={adNativeConfigured ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
                            {adNativeConfigured ? 'Configured' : 'Not Configured'}
                          </span>
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          ADSTERRA_NATIVE_MODE / _ENABLED
                        </span>
                      </div>
                    </div>

                    {/* 1B. Standard Display Banner Controls */}
                    <div className="p-4 rounded-xl bg-[#080B16] border border-slate-800 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-bold text-white">Standard Display Banner Ads</h3>
                          <p className="text-[11px] text-slate-400">
                            Responsive showcase positioned above the website footer
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono text-[11px] font-bold ${
                              bannerMode === 'LIVE' ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {bannerMode}
                          </span>
                          <span className="text-slate-600">|</span>
                          <span
                            className={`font-mono text-[11px] font-bold ${
                              adBannerEnabled ? 'text-cyan-400' : 'text-slate-500'
                            }`}
                          >
                            {adBannerEnabled ? 'ENABLED' : 'DISABLED'}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isSavingAdSettings}
                          onClick={async () => {
                            const res = await setBannerMode('TEST');
                            if (res.success) {
                              addToast('info', 'Standard Banner set to TEST MODE', 'Simulated banner preview shown with zero external scripts.');
                            } else {
                              addToast('error', 'Failed to switch Standard Banner mode', res.error);
                            }
                          }}
                          className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                            bannerMode === 'TEST'
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-[#0F172A] text-slate-300 border border-slate-800 hover:text-white'
                          }`}
                        >
                          Banner TEST MODE
                        </button>
                        <button
                          type="button"
                          disabled={isSavingAdSettings}
                          onClick={async () => {
                            const res = await setBannerMode('LIVE');
                            if (!res.success) {
                              addToast('error', 'Failed to switch Standard Banner mode', res.error);
                              return;
                            }
                            if (!adBannerConfigured) {
                              addToast(
                                'warning',
                                'Banner LIVE MODE saved (Code Pending)',
                                'Insert your real Standard Banner script at [STANDARD BANNER ADSTERRA PUBLISHER CODE] in src/config/adsterra.ts.'
                              );
                            } else {
                              addToast('success', 'Standard Banner LIVE MODE active', 'Configured display banner slots are now active.');
                            }
                          }}
                          className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                            bannerMode === 'LIVE'
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-[#0F172A] text-slate-300 border border-slate-800 hover:text-white'
                          }`}
                        >
                          Banner LIVE MODE
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={isSavingAdSettings}
                        onClick={async () => {
                          const nextState = !adBannerEnabled;
                          const res = await setAdBannerEnabled(nextState);
                          if (res.success) {
                            addToast('info', `Standard Banner ${nextState ? 'enabled' : 'disabled'}`);
                          } else {
                            addToast('error', 'Failed to update Standard Banner setting', res.error);
                          }
                        }}
                        className={`w-full py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          adBannerEnabled
                            ? 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                            : 'bg-[#0F172A] hover:bg-slate-800 text-slate-300 border border-slate-700'
                        }`}
                      >
                        {adBannerEnabled ? 'Disable Standard Banner' : 'Enable Standard Banner'}
                      </button>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1 border-t border-slate-800/80">
                        <span>
                          Publisher code:{' '}
                          <span className={adBannerConfigured ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
                            {adBannerConfigured ? 'Configured' : 'Not Configured'}
                          </span>
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          ADSTERRA_BANNER_MODE / _ENABLED
                        </span>
                      </div>
                    </div>
                  </div>

                  {adSettingsUpdatedAt && (
                    <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                      Last saved: {formatDateTime(adSettingsUpdatedAt)}
                      {adHasOverrides ? ' · Admin Settings override active' : ` · Env defaults: Native ${adEnvDefaults.nativeMode}/${adEnvDefaults.nativeEnabled ? 'ON' : 'OFF'}, Banner ${adEnvDefaults.bannerMode}/${adEnvDefaults.bannerEnabled ? 'ON' : 'OFF'}`}
                    </p>
                  )}

                  {/* Configured Ad Codes Readiness Table (Admin Only) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-slate-200">
                        Configured Advertising Codes (Admin Only)
                      </h3>
                      <span className="text-[11px] text-slate-400">
                        Never exposed to ordinary website visitors
                      </span>
                    </div>
                    <div className="overflow-x-auto border border-slate-800 rounded-xl">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#080B16] text-slate-400 border-b border-slate-800">
                          <tr>
                            <th className="py-2.5 px-4">Ad Format / Placement</th>
                            <th className="py-2.5 px-4">Mode &amp; Status</th>
                            <th className="py-2.5 px-4">Dimensions</th>
                            <th className="py-2.5 px-4">Publisher Code</th>
                            <th className="py-2.5 px-4">Placement Policy</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/80">
                          <tr>
                            <td className="py-2.5 px-4 font-semibold text-white">Native Banner</td>
                            <td className="py-2.5 px-4 font-mono text-cyan-400">
                              {nativeMode} · {adNativeEnabled ? 'ON' : 'OFF'}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-slate-300">Responsive Grid (1/page)</td>
                            <td className="py-2.5 px-4">
                              <span className={adNativeConfigured ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
                                {adNativeConfigured ? 'Configured' : 'Not Configured'}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-slate-400">
                              Below Recent Projects &amp; Jobs on all tool pages &amp; Home dashboard
                            </td>
                          </tr>
                          {(Object.keys(ADSTERRA_PUBLISHER_CODES.banners) as AdsterraBannerSize[]).map((sizeKey) => {
                            const spec = ADSTERRA_PUBLISHER_CODES.banners[sizeKey];
                            const ready = isBannerSizeConfigured(sizeKey);
                            return (
                              <tr key={sizeKey}>
                                <td className="py-2.5 px-4 font-semibold text-white">
                                  Standard Banner · {spec.label}
                                </td>
                                <td className="py-2.5 px-4 font-mono text-cyan-400">
                                  {bannerMode} · {adBannerEnabled ? 'ON' : 'OFF'}
                                </td>
                                <td className="py-2.5 px-4 font-mono tabular-nums text-slate-300">
                                  {spec.width} × {spec.height}
                                </td>
                                <td className="py-2.5 px-4">
                                  <span className={ready ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
                                    {ready ? 'Configured' : 'Not Configured'}
                                  </span>
                                </td>
                                <td className="py-2.5 px-4 text-slate-400">{spec.placementContext}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Interactive Placement Previews Inside Settings */}
                  <div className="pt-2 border-t border-slate-800 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-white">
                          Advertisement Placement Previews (Native: {nativeMode} · Banner: {bannerMode})
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Preview Standard Display Banner sizes and Native Banner output directly inside Settings.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 bg-[#080B16] p-1 rounded-lg border border-slate-800">
                        {(['728x90', '468x60', '320x50', '300x250'] as AdsterraBannerSize[]).map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setAdPreviewBannerSize(sz)}
                            className={`px-2.5 py-1 rounded text-[11px] font-mono font-semibold cursor-pointer ${
                              adPreviewBannerSize === sz
                                ? 'bg-cyan-500 text-slate-950'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            {sz.replace('x', '×')}
                          </button>
                        ))}
                      </div>
                    </div>

                    {adBannerEnabled ? (
                      <AdsterraDisplayBanner
                        size={adPreviewBannerSize}
                        placement={`admin-preview-${adPreviewBannerSize}`}
                        isAdminPreview
                      />
                    ) : (
                      <div className="p-4 rounded-xl bg-[#080B16] border border-slate-800 text-xs text-slate-400 text-center">
                        Standard Banner Ads are disabled. Enable Standard Banner Ads above to preview {adPreviewBannerSize.replace('x', '×')}.
                      </div>
                    )}

                    {adNativeEnabled ? (
                      <AdsterraNativeBanner placement="admin-preview-native" isAdminPreview />
                    ) : (
                      <div className="p-4 rounded-xl bg-[#080B16] border border-slate-800 text-xs text-slate-400 text-center">
                        Native Banner Ads are disabled. Enable Native Banner Ads above to preview the native grid.
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. Platform Upload Quotas */}
                {renderUploadQuotasCard()}

                {/* 3. Admin Account Credentials (Username & Password) */}
                {renderAdminPasswordSettingsCard()}
              </div>
            )}
          </div>
        </div>
      </div>

      {pendingBulkAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-confirm-title"
        >
          <form
            onSubmit={handleConfirmBulkAction}
            className="w-full max-w-md bg-[#0F172A] border border-rose-500/40 rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <div className="space-y-1">
              <h3 id="bulk-confirm-title" className="text-base font-bold text-white">
                {pendingBulkAction === 'delete-all-users'
                  ? 'Confirm Deletion of All Registered Users'
                  : 'Confirm Full Platform Data Reset'}
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                {pendingBulkAction === 'delete-all-users'
                  ? 'This permanently removes all registered user accounts from the database and clears active user sessions.'
                  : 'This permanently deletes all registered users, usage activity logs, and tool counters from the database.'}
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-300">
                Type{' '}
                <span className="font-mono text-rose-300">
                  {pendingBulkAction === 'delete-all-users' ? 'DELETE_ALL_USERS' : 'RESET_ALL_DATA'}
                </span>{' '}
                to confirm
              </label>
              <input
                type="text"
                autoFocus
                required
                value={bulkConfirmInput}
                onChange={(e) => setBulkConfirmInput(e.target.value)}
                placeholder={
                  pendingBulkAction === 'delete-all-users' ? 'DELETE_ALL_USERS' : 'RESET_ALL_DATA'
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-700 bg-[#080B16] text-white placeholder-slate-500 font-mono text-xs focus:border-rose-400 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isExecutingBulkAction}
                onClick={() => {
                  setPendingBulkAction(null);
                  setBulkConfirmInput('');
                }}
                className="px-4 py-2 rounded-lg bg-[#080B16] hover:bg-slate-800 text-slate-300 border border-slate-700 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  isExecutingBulkAction ||
                  bulkConfirmInput.trim() !==
                    (pendingBulkAction === 'delete-all-users'
                      ? 'DELETE_ALL_USERS'
                      : 'RESET_ALL_DATA')
                }
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-40"
              >
                {isExecutingBulkAction ? 'Processing...' : 'Confirm Permanent Action'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
