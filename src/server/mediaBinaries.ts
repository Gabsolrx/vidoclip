import fs from 'fs';
import { createRequire } from 'module';
import { spawnSync } from 'child_process';

const require = createRequire(import.meta.url);

let cachedFfmpegPath: string | null = null;
let cachedFfprobePath: string | null = null;

function isExecutableBinary(candidate: string): boolean {
  try {
    const res = spawnSync(candidate, ['-version'], {
      stdio: 'ignore',
      timeout: 3000,
      shell: false,
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

function ensureExecutablePermission(binPath: string) {
  try {
    if (process.platform !== 'win32' && fs.existsSync(binPath)) {
      fs.chmodSync(binPath, 0o755);
    }
  } catch {
    // Ignore permission modification errors on read-only mounts
  }
}

export function getFfmpegPath(): string {
  if (cachedFfmpegPath) return cachedFfmpegPath;

  const envPath = (process.env.FFMPEG_PATH || '').trim();
  if (envPath && fs.existsSync(envPath)) {
    ensureExecutablePermission(envPath);
    cachedFfmpegPath = envPath;
    return cachedFfmpegPath;
  }

  if (isExecutableBinary('ffmpeg')) {
    cachedFfmpegPath = 'ffmpeg';
    return cachedFfmpegPath;
  }

  try {
    const staticBin = require('ffmpeg-static') as string | null;
    if (typeof staticBin === 'string' && staticBin.trim() && fs.existsSync(staticBin)) {
      ensureExecutablePermission(staticBin);
      cachedFfmpegPath = staticBin;
      return cachedFfmpegPath;
    }
  } catch {
    // Fall back to system PATH lookup below
  }

  cachedFfmpegPath = 'ffmpeg';
  return cachedFfmpegPath;
}

export function getFfprobePath(): string {
  if (cachedFfprobePath) return cachedFfprobePath;

  const envPath = (process.env.FFPROBE_PATH || '').trim();
  if (envPath && fs.existsSync(envPath)) {
    ensureExecutablePermission(envPath);
    cachedFfprobePath = envPath;
    return cachedFfprobePath;
  }

  if (isExecutableBinary('ffprobe')) {
    cachedFfprobePath = 'ffprobe';
    return cachedFfprobePath;
  }

  try {
    const staticPkg = require('ffprobe-static') as { path?: string } | string | null;
    const staticBin =
      typeof staticPkg === 'string'
        ? staticPkg
        : staticPkg && typeof staticPkg.path === 'string'
        ? staticPkg.path
        : '';
    if (staticBin && fs.existsSync(staticBin)) {
      ensureExecutablePermission(staticBin);
      cachedFfprobePath = staticBin;
      return cachedFfprobePath;
    }
  } catch {
    // Fall back to system PATH lookup below
  }

  cachedFfprobePath = 'ffprobe';
  return cachedFfprobePath;
}
