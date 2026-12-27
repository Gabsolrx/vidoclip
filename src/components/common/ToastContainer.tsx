import React from 'react';
import { useApp } from '../../context/AppContext';

export const ToastContainer: React.FC = () => {
  const { toasts, removeToast } = useApp();

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:bottom-5 sm:right-5 z-50 flex flex-col gap-2.5 sm:max-w-md sm:w-full pointer-events-none font-sans">
      {toasts.map((toast) => {
        let label = 'INFO';
        let borderColor = 'border-[#22D3EE]/40';
        let badgeColor = 'bg-[#22D3EE]/20 text-[#67E8F9] border border-[#22D3EE]/30';

        if (toast.type === 'success') {
          label = 'SUCCESS';
          borderColor = 'border-emerald-500/40';
          badgeColor = 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
        } else if (toast.type === 'error') {
          label = 'ERROR';
          borderColor = 'border-rose-500/40';
          badgeColor = 'bg-rose-500/20 text-rose-300 border border-rose-500/30';
        } else if (toast.type === 'warning') {
          label = 'WARNING';
          borderColor = 'border-amber-500/40';
          badgeColor = 'bg-amber-500/20 text-amber-300 border border-amber-500/30';
        }

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start gap-3 p-4 bg-[#121A2D]/95 backdrop-blur-md rounded-2xl shadow-2xl border ${borderColor} transition-all duration-300 animate-in slide-in-from-bottom-5`}
          >
            <span className={`px-2 py-0.5 rounded text-[10px] font-black tracking-wider uppercase shrink-0 mt-0.5 ${badgeColor}`}>
              {label}
            </span>
            <div className="flex-1 min-w-0">
              <h5 className="text-sm font-bold text-[#F8FAFC]">{toast.title}</h5>
              {toast.message && <p className="text-xs text-[#A6B2C8] mt-0.5 leading-relaxed">{toast.message}</p>}
            </div>
            <button
              onClick={() => removeToast(toast.id)}
              className="text-xs text-[#A6B2C8] hover:text-white font-bold px-1.5 py-0.5 rounded hover:bg-white/10 transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>
        );
      })}
    </div>
  );
};
