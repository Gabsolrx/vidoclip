import React from 'react';
import { useApp } from '../../context/AppContext';
import { formatBytes } from '../../services/videoProcessor';
import { downloadMediaJob } from '../../services/mediaStorage';
import { AdsterraPlacement } from '../ads/AdsterraManager';

export const ToolRecentJobs: React.FC = () => {
  const { jobs, removeJob, clearJobs, navigateTo, addToast } = useApp();

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-8 pt-4 font-[Poppins]">
      <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
          <div>
            <h3 className="text-base sm:text-lg font-bold text-white">
              Recent Projects & Jobs ({jobs.length})
            </h3>
            <p className="text-xs text-[#A6B2C8]">
              Download or delete your recent projects and processed files directly from this tool page
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            {jobs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  clearJobs();
                  addToast('info', 'All recent projects deleted');
                }}
                className="px-3.5 py-1.5 rounded-xl bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/50 text-xs font-bold transition cursor-pointer"
              >
                Clear All
              </button>
            )}
            <button
              type="button"
              onClick={() => navigateTo('projects')}
              className="px-3.5 py-1.5 rounded-xl bg-[#0E1425] hover:bg-slate-800 text-cyan-400 border border-slate-700/80 text-xs font-bold transition cursor-pointer"
            >
              Open Projects Page
            </button>
          </div>
        </div>

        {jobs.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {jobs.slice(0, 8).map((job) => (
              <div
                key={job.id}
                className="bg-[#0E1425] border border-slate-800 hover:border-slate-700 rounded-2xl p-3.5 space-y-3 transition flex flex-col justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-semibold text-slate-400 truncate max-w-[140px]">
                      {job.type}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-bold">
                      {job.status}
                    </span>
                  </div>
                  <div className="font-bold text-white text-xs truncate" title={job.name}>
                    {job.name}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {formatBytes(job.processedSize || job.compressedSize || job.originalSize)}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await downloadMediaJob(job);
                      if (!ok) {
                        addToast('warning', 'File Unavailable', 'This older job file is no longer cached locally.');
                      }
                    }}
                    className="flex-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-400 text-xs font-bold block text-center transition cursor-pointer"
                  >
                    Download
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      removeJob(job.id);
                      addToast('info', 'Project deleted', `${job.name} removed.`);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/50 text-xs font-bold transition cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-slate-400">
            No recent projects or jobs stored right now. Processed files you create in any tool will appear here.
          </div>
        )}
      </div>

      {/* Primary Native Banner Placement — immediately below Recent Projects & Jobs across tool pages */}
      <AdsterraPlacement
        type="native"
        placement="tools-below-recent-jobs"
        label="Sponsored"
        adClassName="mt-8"
      />
    </div>
  );
};
