import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { formatBytes } from '../../services/videoProcessor';
import { downloadMediaJob } from '../../services/mediaStorage';
import { apiFetch, setCsrfToken } from '../../config/api';

export const AccountModal: React.FC = () => {
  const {
    isAccountModalOpen,
    setIsAccountModalOpen,
    jobs,
    removeJob,
    clearJobs,
    preferences,
    updatePreferences,
    user,
    setUser,
    logout,
    addToast,
    notifyAdminDatabaseUpdate,
    navigateTo,
  } = useApp();

  const [activeTab, setActiveTab] = useState<'jobs' | 'preferences' | 'account'>('jobs');
  const [emailInput, setEmailInput] = useState(user?.email || '');
  const [nameInput, setNameInput] = useState(user?.name || '');
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  useEffect(() => {
    setEmailInput(user?.email || '');
    setNameInput(user?.name || '');
  }, [user]);

  if (!isAccountModalOpen) return null;

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      setIsAccountModalOpen(false);
      navigateTo('auth');
      addToast('info', 'Sign In Required', 'Please sign in or create an account first.');
      return;
    }
    const cleanName = nameInput.trim();
    if (!cleanName) {
      addToast('error', 'Name is required');
      return;
    }

    setIsSavingProfile(true);
    try {
      const res = await apiFetch('/api/users/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fullName: cleanName }),
      });
      const payload = await res.json().catch(() => null);
      if (res.status === 401) {
        setCsrfToken(null);
        setUser(null);
        addToast('error', 'Session Expired', 'Please sign in again to update your profile.');
        return;
      }
      if (!res.ok || !payload?.user) {
        addToast('error', 'Update Failed', payload?.error || 'Could not update profile.');
        return;
      }

      setUser({
        email: payload.user.email || user.email,
        name: payload.user.fullName || cleanName,
        plan: payload.user.plan === 'pro' ? 'pro' : 'free',
      });
      notifyAdminDatabaseUpdate();
      addToast('success', 'Profile updated', 'Your account details have been saved.');
    } catch {
      addToast('error', 'Connection Error', 'Unable to update profile right now.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    addToast('info', 'Signed out', 'Your session has been ended.');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200 font-[Poppins]">
      <div className="bg-[#0E1425] rounded-3xl shadow-2xl border border-slate-800 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
        
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-800 flex items-center justify-between bg-[#121A2D]">
          <div>
            <h3 className="text-base font-bold text-white">Workspace & Jobs Hub</h3>
            <p className="text-xs text-slate-400">Manage recent processing, preferences, and account</p>
          </div>
          <button
            onClick={() => setIsAccountModalOpen(false)}
            className="px-3 py-1.5 text-xs font-bold text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition"
          >
            Close
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-slate-800 px-6 gap-2 bg-[#080B16] text-xs font-bold">
          <button
            onClick={() => setActiveTab('jobs')}
            className={`py-3 px-3 border-b-2 transition ${
              activeTab === 'jobs'
                ? 'border-cyan-400 text-cyan-400 font-extrabold'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            Recent Processing Jobs ({jobs.length})
          </button>
          <button
            onClick={() => setActiveTab('preferences')}
            className={`py-3 px-3 border-b-2 transition ${
              activeTab === 'preferences'
                ? 'border-cyan-400 text-cyan-400 font-extrabold'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            Export Defaults
          </button>
          <button
            onClick={() => setActiveTab('account')}
            className={`py-3 px-3 border-b-2 transition ${
              activeTab === 'account'
                ? 'border-cyan-400 text-cyan-400 font-extrabold'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            Profile & Plan
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4 text-xs text-slate-200">
          {/* JOBS TAB */}
          {activeTab === 'jobs' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Local Job Records
                </span>
                {jobs.length > 0 && (
                  <button
                    onClick={clearJobs}
                    className="text-[11px] font-bold text-red-400 hover:underline"
                  >
                    Clear All History
                  </button>
                )}
              </div>

              {jobs.length === 0 ? (
                <div className="text-center py-12 text-slate-500 space-y-2">
                  <p className="text-xs font-semibold">No media processing jobs yet.</p>
                  <span className="text-[11px] text-slate-500">
                    Use the video compressor, downloader, or editor to create jobs.
                  </span>
                </div>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {jobs.map((job) => (
                    <div
                      key={job.id}
                      className="p-3 bg-[#121A2D] border border-slate-800 rounded-xl flex items-center justify-between gap-3 hover:border-slate-700 transition"
                    >
                      <div className="truncate flex-1">
                        <div className="font-bold text-white text-xs truncate">{job.name}</div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {job.type} • {formatBytes(job.originalSize)}
                          {job.compressedSize && ` to ${formatBytes(job.compressedSize)}`}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await downloadMediaJob(job);
                            if (!ok) {
                              addToast('warning', 'File Unavailable', 'This older job file is no longer cached locally.');
                            }
                          }}
                          className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-bold text-[10px] cursor-pointer"
                        >
                          Download
                        </button>
                        <button
                          onClick={() => removeJob(job.id)}
                          className="text-slate-500 hover:text-red-400 font-bold text-[10px] px-1.5"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* PREFERENCES TAB */}
          {activeTab === 'preferences' && (
            <div className="space-y-4">
              <div>
                <label className="text-[11px] font-bold text-slate-300 block mb-1">
                  Default Video Compression Quality
                </label>
                <select
                  value={preferences.defaultVideoPreset}
                  onChange={(e) =>
                    updatePreferences({ defaultVideoPreset: e.target.value as any })
                  }
                  className="w-full bg-[#121A2D] border border-slate-800 rounded-xl p-2.5 text-xs text-white"
                >
                  <option value="high">High Quality (Balanced 80%)</option>
                  <option value="balanced">Balanced Mode (Good for Web)</option>
                  <option value="small">Maximum Compression (Smallest File)</option>
                  <option value="social">Social Media Optimized (TikTok/IG)</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-300 block mb-1">
                  Default Image Output Format
                </label>
                <select
                  value={preferences.defaultImageFormat}
                  onChange={(e) =>
                    updatePreferences({ defaultImageFormat: e.target.value as any })
                  }
                  className="w-full bg-[#121A2D] border border-slate-800 rounded-xl p-2.5 text-xs text-white"
                >
                  <option value="image/webp">WebP (Modern & Smallest)</option>
                  <option value="image/jpeg">JPEG (Universal)</option>
                  <option value="image/png">PNG (Lossless Transparency)</option>
                </select>
              </div>

              <div className="flex items-center justify-between p-3 bg-[#121A2D] rounded-xl border border-slate-800">
                <div>
                  <div className="font-bold text-white text-xs">Auto-Download on Completion</div>
                  <div className="text-[10px] text-slate-400">
                    Immediately trigger browser download when processing completes
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={preferences.autoDownloadOnComplete}
                  onChange={(e) =>
                    updatePreferences({ autoDownloadOnComplete: e.target.checked })
                  }
                  className="accent-cyan-400 scale-125"
                />
              </div>
            </div>
          )}

          {/* ACCOUNT TAB */}
          {activeTab === 'account' && (
            <form onSubmit={handleSaveAccount} className="space-y-4">
              <div>
                <label className="text-[11px] font-bold text-slate-300 block mb-1">Creator Name</label>
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="e.g. Alex Creator"
                  className="w-full bg-[#121A2D] border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-300 block mb-1">Email Address</label>
                <input
                  type="email"
                  value={emailInput}
                  readOnly={Boolean(user)}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full bg-[#121A2D] border border-slate-800 rounded-xl p-2.5 text-xs text-slate-300 focus:outline-none focus:border-cyan-400 read-only:opacity-75"
                />
              </div>

              <div className="p-3 bg-[#121A2D] border border-slate-800 rounded-xl flex items-center justify-between">
                <div>
                  <span className="font-extrabold text-slate-200 text-xs block">Free Creator Access</span>
                  <span className="text-[10px] text-slate-400">Go Pro is not available right now • Core tools are free</span>
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                  GO PRO UNAVAILABLE
                </span>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={isSavingProfile}
                  className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-violet-600 hover:from-cyan-400 hover:to-violet-500 text-white font-bold text-xs shadow-md transition disabled:opacity-50 cursor-pointer"
                >
                  {isSavingProfile ? 'Saving...' : user ? 'Save Profile' : 'Sign In to Manage Account'}
                </button>
                {user && (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-red-400 border border-slate-800 font-bold text-xs"
                  >
                    Sign Out
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
