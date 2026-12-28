import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { ToolId, MediaJob } from '../types/media';
import { deleteMediaBlob, clearAllMediaBlobs } from '../services/mediaStorage';
import { apiFetch, setCsrfToken } from '../config/api';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message?: string;
}

export interface UserPreferences {
  defaultVideoPreset: 'high' | 'balanced' | 'small' | 'social';
  defaultImageFormat: 'image/jpeg' | 'image/webp' | 'image/png';
  autoDownloadOnComplete: boolean;
}

interface AppContextType {
  activeTool: ToolId;
  navigateTo: (tool: ToolId) => void;
  toasts: ToastMessage[];
  addToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
  removeToast: (id: string) => void;
  jobs: MediaJob[];
  addJob: (job: Omit<MediaJob, 'id' | 'timestamp'> & { id?: string }) => MediaJob;
  removeJob: (id: string) => void;
  clearJobs: () => void;
  preferences: UserPreferences;
  updatePreferences: (newPrefs: Partial<UserPreferences>) => void;
  user: { email: string; name: string; plan: 'free' | 'pro' } | null;
  setUser: (user: { email: string; name: string; plan: 'free' | 'pro' } | null) => void;
  isAuthLoading: boolean;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
  authToken: string | null;
  setAuthToken: (token: string | null) => void;
  isAccountModalOpen: boolean;
  setIsAccountModalOpen: (open: boolean) => void;
  freeMaxVideoUploadMB: number;
  setFreeMaxVideoUploadMB: (mb: number) => void;
  notifyAdminDatabaseUpdate: () => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const LOCAL_STORAGE_JOBS_KEY = 'vidoclip_recent_jobs';
const LOCAL_STORAGE_PREFS_KEY = 'vidoclip_user_prefs';

const VALID_TOOL_IDS: ToolId[] = [
  'home',
  'all-tools',
  'projects',
  'video-downloader',
  'youtube-downloader',
  'video-compressor',
  'image-editor',
  'image-compressor',
  'converter',
  'media-converter',
  'social-resizer',
  'ai-image-studio',
  'ai-image-editor',
  'ai-video-creator',
  'ai-writer-audio',
  'bg-remover',
  'auth',
  'pricing',
  'faq',
  'about',
  'contact',
  'privacy',
  'terms',
  'copyright',
  'dmca',
  'admin',
];

function getToolFromLocation(): ToolId {
  if (typeof window === 'undefined') return 'home';
  const cleanPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  if (cleanPath === '/admin') return 'admin';
  const hash = window.location.hash.replace('#', '') as ToolId;
  if (VALID_TOOL_IDS.includes(hash)) return hash;
  const pathSegment = cleanPath.replace(/^\/+/, '') as ToolId;
  if (pathSegment && VALID_TOOL_IDS.includes(pathSegment)) return pathSegment;
  return 'home';
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeTool, setActiveTool] = useState<ToolId>(() => getToolFromLocation());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [freeMaxVideoUploadMB, setFreeMaxVideoUploadMB] = useState<number>(300);
  const [user, setUser] = useState<{ email: string; name: string; plan: 'free' | 'pro' } | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);
  const setAuthToken = (_token: string | null) => {
    // Authentication relies on HTTP-only session cookies rather than browser-readable tokens
  };

  useEffect(() => {
    try {
      localStorage.removeItem('vidoclip_auth_token');
      localStorage.removeItem('vidoclip_auth_user');
      sessionStorage.removeItem('vidoclip_auth_token');
      sessionStorage.removeItem('vidoclip_auth_user');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const notifyAdminDatabaseUpdate = () => {
    try {
      localStorage.setItem('vidoclip_db_sync_ts', String(Date.now()));
      window.dispatchEvent(new CustomEvent('vidoclip_db_updated'));
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('vidoclip_db_channel');
        channel.postMessage({ type: 'db_updated', timestamp: Date.now() });
        channel.close();
      }
    } catch {
      // Ignore broadcast errors
    }
  };

  // Load persisted platform config (including freeMaxVideoUploadMB up to 1000 MB) from backend
  useEffect(() => {
    apiFetch('/api/platform/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.limits?.freeMaxVideoUploadMB) {
          setFreeMaxVideoUploadMB(data.limits.freeMaxVideoUploadMB);
        }
      })
      .catch(() => {
        // Ignore config fetch failure
      });
  }, []);

  const refreshSession = useCallback(async () => {
    setIsAuthLoading(true);
    try {
      const res = await apiFetch('/api/auth/me');
      if (res.status === 401) {
        setCsrfToken(null);
        setUser(null);
        return;
      }
      if (!res.ok) return;
      const payload = await res.json().catch(() => null);
      if (payload?.csrfToken) {
        setCsrfToken(payload.csrfToken);
      } else {
        setCsrfToken(null);
      }
      if (payload?.authenticated && payload?.user) {
        setUser({
          email: payload.user.email,
          name: payload.user.fullName,
          plan: payload.user.plan === 'pro' ? 'pro' : 'free',
        });
      } else {
        setUser(null);
      }
    } catch {
      // Ignore transient network failures
    } finally {
      setIsAuthLoading(false);
    }
  }, []);

  // Restore server-verified HTTP-only session on initial mount
  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Proceed with local UI reset even if network fails
    }
    setCsrfToken(null);
    setUser(null);
  }, []);

  const PROTECTED_TOOLS = new Set<ToolId>([
    'video-downloader',
    'youtube-downloader',
    'video-compressor',
    'image-editor',
    'image-compressor',
    'converter',
    'media-converter',
    'social-resizer',
    'ai-image-studio',
    'ai-image-editor',
    'ai-video-creator',
    'ai-writer-audio',
    'bg-remover',
    'projects',
  ]);

  const TRACKED_USAGE_TOOLS = new Set<ToolId>([
    'video-downloader',
    'youtube-downloader',
    'video-compressor',
    'image-editor',
    'image-compressor',
    'converter',
    'media-converter',
    'social-resizer',
    'ai-image-studio',
    'ai-image-editor',
    'ai-video-creator',
    'ai-writer-audio',
    'bg-remover',
  ]);

  const reportToolUsage = (
    toolId: string,
    action: 'opened' | 'completed',
    details?: string
  ) => {
    apiFetch('/api/analytics/tool-usage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        toolId,
        action,
        details,
      }),
    })
      .then(() => {
        notifyAdminDatabaseUpdate();
      })
      .catch(() => {
        // Ignore background analytics errors
      });
  };

  // Sync URL path and hash routing once server session hydration finishes
  useEffect(() => {
    const handleRouteChange = () => {
      const target = getToolFromLocation();
      if (target === 'admin') {
        if (window.location.pathname.replace(/\/+$/, '').toLowerCase() !== '/admin') {
          window.history.replaceState(null, '', '/admin');
        }
        setActiveTool('admin');
        return;
      }
      if (PROTECTED_TOOLS.has(target) && isAuthLoading) {
        return;
      }
      if (PROTECTED_TOOLS.has(target) && !user) {
        try {
          sessionStorage.setItem('vidoclip_pending_tool', target);
          sessionStorage.setItem('vidoclip_auth_mode', 'signup');
        } catch {
          // Ignore storage errors
        }
        setActiveTool('auth');
        window.location.hash = 'auth';
        return;
      }
      setActiveTool(target);
    };

    handleRouteChange();
    window.addEventListener('hashchange', handleRouteChange);
    window.addEventListener('popstate', handleRouteChange);
    return () => {
      window.removeEventListener('hashchange', handleRouteChange);
      window.removeEventListener('popstate', handleRouteChange);
    };
  }, [isAuthLoading, user]);

  const navigateTo = (tool: ToolId) => {
    if (tool === 'admin') {
      window.history.pushState(null, '', '/admin');
      setActiveTool('admin');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (PROTECTED_TOOLS.has(tool) && !user) {
      try {
        sessionStorage.setItem('vidoclip_pending_tool', tool);
        sessionStorage.setItem('vidoclip_auth_mode', 'signup');
      } catch {
        // Ignore storage errors
      }
      addToast(
        'info',
        'Sign Up Required',
        'First-time users must sign up for a free account before using any tool.'
      );
      if (window.location.pathname !== '/') {
        window.history.pushState(null, '', '/#auth');
      } else {
        window.location.hash = 'auth';
      }
      setActiveTool('auth');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (TRACKED_USAGE_TOOLS.has(tool)) {
      reportToolUsage(tool, 'opened', `Opened ${tool}`);
    }

    setActiveTool(tool);
    const nextUrl = tool === 'home' ? '/' : `/#${tool}`;
    if (window.location.pathname !== '/') {
      window.history.pushState(null, '', nextUrl);
    } else {
      window.location.hash = tool === 'home' ? '' : tool;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Recent jobs
  const [jobs, setJobs] = useState<MediaJob[]>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_JOBS_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      const serializable = jobs.slice(0, 30).map((j) => ({
        ...j,
        // Ephemeral blob: URLs become invalid after reload; IndexedDB stores the actual media blob by j.id
        downloadUrl: j.downloadUrl?.startsWith('blob:') ? undefined : j.downloadUrl,
      }));
      localStorage.setItem(LOCAL_STORAGE_JOBS_KEY, JSON.stringify(serializable));
    } catch (e) {
      console.warn('Failed to save jobs to local storage', e);
    }
  }, [jobs]);

  const addJob = (job: Omit<MediaJob, 'id' | 'timestamp'> & { id?: string }): MediaJob => {
    const newJob: MediaJob = {
      ...job,
      id: job.id || `job-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: job.createdAt || Date.now(),
    };
    setJobs((prev) => [newJob, ...prev]);
    reportToolUsage(job.type, 'completed', `${job.type}: ${job.name}`);
    return newJob;
  };

  const removeJob = (id: string) => {
    setJobs((prev) => prev.filter((j) => j.id !== id));
    void deleteMediaBlob(id);
  };

  const clearJobs = () => {
    setJobs([]);
    localStorage.removeItem(LOCAL_STORAGE_JOBS_KEY);
    void clearAllMediaBlobs();
  };

  // Preferences
  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_PREFS_KEY);
      return saved
        ? JSON.parse(saved)
        : {
            defaultVideoPreset: 'balanced',
            defaultImageFormat: 'image/webp',
            autoDownloadOnComplete: true,
          };
    } catch {
      return {
        defaultVideoPreset: 'balanced',
        defaultImageFormat: 'image/webp',
        autoDownloadOnComplete: true,
      };
    }
  });

  const updatePreferences = (newPrefs: Partial<UserPreferences>) => {
    setPreferences((prev) => {
      const updated = { ...prev, ...newPrefs };
      localStorage.setItem(LOCAL_STORAGE_PREFS_KEY, JSON.stringify(updated));
      return updated;
    });
  };

  // Toast Management
  const addToast = (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, title, message }]);

    setTimeout(() => {
      removeToast(id);
    }, 4500);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <AppContext.Provider
      value={{
        activeTool,
        navigateTo,
        toasts,
        addToast,
        removeToast,
        jobs,
        addJob,
        removeJob,
        clearJobs,
        preferences,
        updatePreferences,
        user,
        setUser,
        isAuthLoading,
        refreshSession,
        logout,
        authToken: null,
        setAuthToken,
        isAccountModalOpen,
        setIsAccountModalOpen,
        freeMaxVideoUploadMB,
        setFreeMaxVideoUploadMB,
        notifyAdminDatabaseUpdate,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
