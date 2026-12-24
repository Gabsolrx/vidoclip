import React, { useRef, useState } from 'react';

interface DropZoneProps {
  onFilesSelected: (files: File[]) => void;
  accept: string;
  acceptLabel?: string;
  multiple?: boolean;
  maxSizeMB?: number;
  maxSizeBytes?: number;
  title: string;
  subtitle: string;
  badgeText?: string;
}

export const DropZone: React.FC<DropZoneProps> = ({
  onFilesSelected,
  accept,
  multiple = false,
  maxSizeMB = 500,
  maxSizeBytes,
  title,
  subtitle,
  badgeText = '100% Private Browser Processing',
}) => {
  const effectiveMaxMB = maxSizeBytes ? Math.round(maxSizeBytes / (1024 * 1024)) : maxSizeMB;
  const [isDragging, setIsDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const validateAndPassFiles = (fileList: FileList | null) => {
    setErrorMsg(null);
    if (!fileList || fileList.length === 0) return;

    const validFiles: File[] = [];
    const maxBytes = maxSizeBytes || effectiveMaxMB * 1024 * 1024;

    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      if (f.size > maxBytes) {
        setErrorMsg(`File "${f.name}" exceeds the ${effectiveMaxMB}MB limit.`);
        return;
      }
      validFiles.push(f);
    }

    if (validFiles.length > 0) {
      onFilesSelected(multiple ? validFiles : [validFiles[0]]);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    validateAndPassFiles(e.dataTransfer.files);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    validateAndPassFiles(e.target.files);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="w-full">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`relative group cursor-pointer rounded-3xl border-2 border-dashed transition-all duration-200 p-8 sm:p-12 text-center flex flex-col items-center justify-center ${
          isDragging
            ? 'border-[#22D3EE] bg-[#8B5CF6]/15 scale-[1.01]'
            : 'border-white/15 hover:border-[#8B5CF6]/60 bg-[#121A2D]/90 hover:bg-[#172139] shadow-2xl'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          onChange={handleFileChange}
          className="hidden"
        />

        {/* Top Privacy Badge */}
        <div className="mb-5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
          {badgeText}
        </div>

        {/* Title & Subtitle */}
        <h3 className="text-lg sm:text-xl font-bold text-[#F8FAFC] mb-1.5">{title}</h3>
        <p className="text-xs sm:text-sm text-[#A6B2C8] max-w-md mb-6 leading-relaxed">{subtitle}</p>

        {/* CTA Button */}
        <button
          type="button"
          className="px-6 py-3 rounded-2xl bg-gradient-to-r from-[#8B5CF6] via-[#6366F1] to-[#06B6D4] hover:opacity-95 text-white font-semibold text-sm shadow-lg shadow-[#8B5CF6]/25 transition-all flex items-center gap-2 cursor-pointer"
        >
          <span>Select {multiple ? 'Files' : 'File'} from Device</span>
        </button>

        <p className="mt-4 text-[11px] text-[#A6B2C8]/70">
          Max file size: {effectiveMaxMB} MB • Drag & drop supported
        </p>
      </div>

      {errorMsg && (
        <div className="mt-3 p-3.5 rounded-2xl bg-rose-950/60 border border-rose-500/40 flex items-center gap-2.5 text-rose-300 text-xs font-medium">
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
};
