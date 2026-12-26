import fs from 'fs';
import os from 'os';
import path from 'path';
import session, { SessionData } from 'express-session';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { resolveSupabaseDetails, resolveSupabaseEnv } from './supabaseStore';

declare module 'express-session' {
  interface SessionData {
    user?: {
      email: string;
      fullName: string;
      plan: 'free' | 'pro';
      authenticatedAt: number;
    };
    admin?: {
      authenticated: boolean;
      sub: 'admin';
      username?: string;
      authenticatedAt: number;
      expiresAt: number;
    };
    csrfToken?: string;
  }
}

const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

interface DiskSessionEntry {
  sess: SessionData;
  expireMs: number;
}

function resolveWritableSessionsFile(): string {
  const preferred = path.resolve(process.cwd(), 'data');
  try {
    if (!fs.existsSync(preferred)) fs.mkdirSync(preferred, { recursive: true });
    fs.accessSync(preferred, fs.constants.W_OK);
    return path.join(preferred, 'sessions.json');
  } catch {
    const fallback = path.join(os.tmpdir(), 'vidoclip-data');
    if (!fs.existsSync(fallback)) fs.mkdirSync(fallback, { recursive: true });
    return path.join(fallback, 'sessions.json');
  }
}

function computeExpireMs(sess: SessionData): number {
  const cookie = sess?.cookie;
  if (cookie?.expires) {
    const ts = new Date(cookie.expires).getTime();
    if (Number.isFinite(ts) && ts > Date.now()) return ts;
  }
  if (typeof cookie?.maxAge === 'number' && Number.isFinite(cookie.maxAge) && cookie.maxAge > 0) {
    return Date.now() + cookie.maxAge;
  }
  return Date.now() + DEFAULT_SESSION_TTL_MS;
}

export class PersistentSupabaseSessionStore extends session.Store {
  private readonly diskFile: string;
  private diskCache: Record<string, DiskSessionEntry> = {};
  private cleanupTimer: NodeJS.Timeout;
  private missingTableWarned = false;

  constructor() {
    super();
    this.diskFile = resolveWritableSessionsFile();
    this.diskCache = this.loadDiskSessions();
    this.cleanupTimer = setInterval(() => {
      void this.cleanupExpired();
    }, CLEANUP_INTERVAL_MS);
    if (typeof this.cleanupTimer.unref === 'function') {
      this.cleanupTimer.unref();
    }
  }

  private getSupabase(): SupabaseClient | null {
    const env = resolveSupabaseEnv();
    if (!env) return null;
    try {
      return createClient(env.url, env.key, { auth: { persistSession: false } });
    } catch {
      return null;
    }
  }

  private loadDiskSessions(): Record<string, DiskSessionEntry> {
    try {
      if (!fs.existsSync(this.diskFile)) return {};
      const raw = fs.readFileSync(this.diskFile, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, DiskSessionEntry>;
      if (!parsed || typeof parsed !== 'object') return {};
      const now = Date.now();
      const valid: Record<string, DiskSessionEntry> = {};
      for (const [sid, entry] of Object.entries(parsed)) {
        if (entry && entry.sess && typeof entry.expireMs === 'number' && entry.expireMs > now) {
          valid[sid] = entry;
        }
      }
      return valid;
    } catch {
      return {};
    }
  }

  private persistDiskSessions(): void {
    try {
      const dir = path.dirname(this.diskFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.diskFile, JSON.stringify(this.diskCache), 'utf8');
    } catch {
      // Ignore disk cache persistence failures on constrained filesystems
    }
  }

  private warnMissingTableOnce(errMsg?: string) {
    if (this.missingTableWarned) return;
    this.missingTableWarned = true;
    console.warn(
      `[SessionStore] Supabase table public.user_sessions is not ready (${errMsg || 'run supabase_schema.sql'}). Using persistent disk session fallback until the migration runs.`
    );
  }

  private assertValidSupabaseConfig(): void {
    const details = resolveSupabaseDetails();
    if (details.hasUrl && !details.hasServiceRoleKey) {
      throw new Error(
        'Database configuration error: SUPABASE_SERVICE_ROLE_KEY is required when SUPABASE_URL is configured.'
      );
    }
  }

  private isMissingTableError(error: { code?: string; message?: string }): boolean {
    return error.code === '42P01' || Boolean(error.message?.toLowerCase().includes('user_sessions'));
  }

  get = (sid: string, callback: (err?: unknown, session?: SessionData | null) => void): void => {
    void (async () => {
      try {
        this.assertValidSupabaseConfig();
      } catch (cfgErr) {
        callback(cfgErr);
        return;
      }

      const supabase = this.getSupabase();
      if (supabase) {
        try {
          const { data, error } = await supabase
            .from('user_sessions')
            .select('sess, expire')
            .eq('sid', sid)
            .maybeSingle();

          if (!error) {
            if (!data) {
              callback(null, null);
              return;
            }
            const expireMs = new Date(data.expire).getTime();
            if (!Number.isFinite(expireMs) || expireMs <= Date.now()) {
              await supabase.from('user_sessions').delete().eq('sid', sid);
              callback(null, null);
              return;
            }
            callback(null, data.sess as SessionData);
            return;
          }

          if (this.isMissingTableError(error)) {
            this.warnMissingTableOnce(error.message);
          } else {
            console.error('[SessionStore] Supabase read error:', error.message);
            callback(new Error(`Session store read failed: ${error.message}`));
            return;
          }
        } catch (err) {
          console.error(
            '[SessionStore] Supabase read exception:',
            err instanceof Error ? err.message : 'Unknown error'
          );
          callback(err instanceof Error ? err : new Error('Session store read exception'));
          return;
        }
      }

      const entry = this.diskCache[sid];
      if (!entry) {
        callback(null, null);
        return;
      }
      if (entry.expireMs <= Date.now()) {
        delete this.diskCache[sid];
        this.persistDiskSessions();
        callback(null, null);
        return;
      }
      callback(null, entry.sess);
    })();
  };

  set = (sid: string, sess: SessionData, callback?: (err?: unknown) => void): void => {
    void (async () => {
      try {
        this.assertValidSupabaseConfig();
      } catch (cfgErr) {
        callback?.(cfgErr);
        return;
      }

      const expireMs = computeExpireMs(sess);
      const expireIso = new Date(expireMs).toISOString();

      this.diskCache[sid] = { sess, expireMs };
      this.persistDiskSessions();

      const supabase = this.getSupabase();
      if (supabase) {
        try {
          const { error } = await supabase.from('user_sessions').upsert(
            {
              sid,
              sess,
              expire: expireIso,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'sid' }
          );
          if (error) {
            if (this.isMissingTableError(error)) {
              this.warnMissingTableOnce(error.message);
            } else {
              console.error('[SessionStore] Supabase write error:', error.message);
              callback?.(new Error(`Session store write failed: ${error.message}`));
              return;
            }
          }
        } catch (err) {
          console.error(
            '[SessionStore] Supabase write exception:',
            err instanceof Error ? err.message : 'Unknown error'
          );
          callback?.(err instanceof Error ? err : new Error('Session store write exception'));
          return;
        }
      }

      callback?.();
    })();
  };

  destroy = (sid: string, callback?: (err?: unknown) => void): void => {
    void (async () => {
      try {
        this.assertValidSupabaseConfig();
      } catch (cfgErr) {
        callback?.(cfgErr);
        return;
      }

      delete this.diskCache[sid];
      this.persistDiskSessions();

      const supabase = this.getSupabase();
      if (supabase) {
        try {
          const { error } = await supabase.from('user_sessions').delete().eq('sid', sid);
          if (error && !this.isMissingTableError(error)) {
            console.error('[SessionStore] Supabase destroy error:', error.message);
            callback?.(new Error(`Session store destroy failed: ${error.message}`));
            return;
          }
        } catch (err) {
          callback?.(err instanceof Error ? err : new Error('Session store destroy exception'));
          return;
        }
      }

      callback?.();
    })();
  };

  touch = (sid: string, sess: SessionData, callback?: (err?: unknown) => void): void => {
    void (async () => {
      try {
        this.assertValidSupabaseConfig();
      } catch (cfgErr) {
        callback?.(cfgErr);
        return;
      }

      const expireMs = computeExpireMs(sess);
      const expireIso = new Date(expireMs).toISOString();

      if (this.diskCache[sid]) {
        this.diskCache[sid].expireMs = expireMs;
        this.diskCache[sid].sess = sess;
        this.persistDiskSessions();
      }

      const supabase = this.getSupabase();
      if (supabase) {
        try {
          const { error } = await supabase
            .from('user_sessions')
            .update({
              expire: expireIso,
              updated_at: new Date().toISOString(),
            })
            .eq('sid', sid);
          if (error && !this.isMissingTableError(error)) {
            console.error('[SessionStore] Supabase touch error:', error.message);
            callback?.(new Error(`Session store touch failed: ${error.message}`));
            return;
          }
        } catch (err) {
          callback?.(err instanceof Error ? err : new Error('Session store touch exception'));
          return;
        }
      }

      callback?.();
    })();
  };

  async cleanupExpired(): Promise<void> {
    const now = Date.now();
    let changed = false;
    for (const [sid, entry] of Object.entries(this.diskCache)) {
      if (!entry || entry.expireMs <= now) {
        delete this.diskCache[sid];
        changed = true;
      }
    }
    if (changed) this.persistDiskSessions();

    const supabase = this.getSupabase();
    if (supabase) {
      try {
        await supabase.from('user_sessions').delete().lt('expire', new Date(now).toISOString());
      } catch {
        // Ignore cleanup failures
      }
    }
  }

  getModeLabel(): 'supabase' | 'persistent-disk-fallback' {
    return resolveSupabaseEnv() ? 'supabase' : 'persistent-disk-fallback';
  }

  stop(): void {
    clearInterval(this.cleanupTimer);
  }
}
