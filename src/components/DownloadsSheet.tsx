import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Slash,
  Trash2,
  X,
} from 'lucide-react';
import { BottomSheet } from './BottomSheet';

export interface DownloadItem {
  id: string;
  filename: string;
  mimeType?: string;
  contentUri?: string;
  status: 'started' | 'progress' | 'completed' | 'error' | 'cancelled';
  bytesReceived: number;
  totalBytes: number;
  speedBps: number;
  error?: string;
  updatedAt: number;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatSpeed(bps: number): string {
  if (!bps || bps < 1) return '';
  return `${formatBytes(bps)}/s`;
}

interface DownloadsTriggerButtonProps {
  downloads: DownloadItem[];
  onClick: () => void;
  compact?: boolean;
}

export const DownloadsTriggerButton: React.FC<DownloadsTriggerButtonProps> = ({
  downloads,
  onClick,
  compact = false,
}) => {
  if (downloads.length === 0) return null;

  const activeItems = downloads.filter(
    (d) => d.status === 'started' || d.status === 'progress'
  );
  const isActive = activeItems.length > 0;
  const hasCompleted = downloads.some((d) => d.status === 'completed');
  const hasError = !isActive && downloads.some((d) => d.status === 'error');

  let knownTotal = 0;
  let knownReceived = 0;
  let allKnown = isActive;
  for (const item of activeItems) {
    if (item.totalBytes > 0) {
      knownTotal += item.totalBytes;
      knownReceived += Math.min(item.bytesReceived, item.totalBytes);
    } else {
      allKnown = false;
    }
  }
  const pct =
    isActive && allKnown && knownTotal > 0
      ? Math.min(100, Math.max(0, Math.round((knownReceived / knownTotal) * 100)))
      : null;

  const radius = 13;
  const circumference = 2 * Math.PI * radius;
  const dashOffset =
    pct !== null ? circumference - (pct / 100) * circumference : circumference * 0.72;

  const sizeClass = compact ? 'min-h-[40px] min-w-[40px]' : 'min-h-[44px] min-w-[44px]';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={
        isActive
          ? `Downloads (${activeItems.length} in progress)`
          : `Downloads (${downloads.length})`
      }
      className={`${sizeClass} ${
        isActive && pct !== null ? 'px-2.5 gap-1.5' : ''
      } rounded-xl bg-[#121821] border ${
        isActive
          ? 'border-blue-500/60 text-blue-300'
          : hasError
          ? 'border-rose-500/45 text-rose-300'
          : hasCompleted
          ? 'border-emerald-500/40 text-emerald-300'
          : 'border-[#1E293B] text-slate-200'
      } hover:bg-[#192230] inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer`}
    >
      <span className="relative w-7 h-7 flex items-center justify-center shrink-0">
        {isActive && (
          <svg
            viewBox="0 0 32 32"
            className={`absolute inset-0 w-7 h-7 ${
              pct === null ? 'animate-spin' : '-rotate-90'
            }`}
            aria-hidden="true"
          >
            <circle
              cx="16"
              cy="16"
              r={radius}
              fill="none"
              className="stroke-slate-800"
              strokeWidth="2.5"
            />
            <circle
              cx="16"
              cy="16"
              r={radius}
              fill="none"
              className="stroke-blue-400 transition-all duration-150"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
            />
          </svg>
        )}
        <Download className="w-3.5 h-3.5" />
      </span>
      {isActive && pct !== null && (
        <span className="text-[11px] font-mono tabular-nums font-semibold text-blue-200 whitespace-nowrap">
          {pct}%
        </span>
      )}
    </button>
  );
};

interface DownloadsSheetProps {
  open: boolean;
  onClose: () => void;
  downloads: DownloadItem[];
  onOpenFile: (item: DownloadItem) => void;
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
  onClearFinished: () => void;
}

export const DownloadsSheet: React.FC<DownloadsSheetProps> = ({
  open,
  onClose,
  downloads,
  onOpenFile,
  onCancel,
  onRemove,
  onClearFinished,
}) => {
  const activeCount = downloads.filter(
    (d) => d.status === 'started' || d.status === 'progress'
  ).length;
  const finishedCount = downloads.length - activeCount;

  const subtitle =
    downloads.length === 0
      ? 'Files downloaded from Cockpit plugins appear here'
      : activeCount > 0
      ? `${activeCount} downloading · ${finishedCount} finished`
      : `${downloads.length} ${downloads.length === 1 ? 'file' : 'files'} in session`;

  return (
    <BottomSheet open={open} onClose={onClose} title="Downloads" subtitle={subtitle}>
      <div className="space-y-3">
        {finishedCount > 0 && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClearFinished}
              className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-slate-400 hover:text-white hover:bg-[#192230] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear finished</span>
            </button>
          </div>
        )}

        {downloads.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <div className="w-11 h-11 mx-auto rounded-xl bg-[#0B0F14] border border-[#1E293B] flex items-center justify-center text-slate-500">
              <Download className="w-5 h-5" />
            </div>
            <p className="text-sm text-slate-400">No active or recent downloads.</p>
          </div>
        ) : (
          <div className="divide-y divide-[#1E293B] rounded-2xl bg-[#0B0F14] border border-[#1E293B] overflow-hidden">
            {downloads.map((item) => {
              const isActive = item.status === 'started' || item.status === 'progress';
              const knownTotal = item.totalBytes > 0;
              const pct =
                isActive && knownTotal
                  ? Math.min(
                      100,
                      Math.max(0, Math.round((item.bytesReceived / item.totalBytes) * 100))
                    )
                  : null;
              const speed = isActive ? formatSpeed(item.speedBps) : '';

              return (
                <div key={item.id} className="p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-[#121821] border border-[#1E293B] flex items-center justify-center shrink-0 mt-0.5">
                        {isActive ? (
                          <Download className="w-4 h-4 text-blue-400" />
                        ) : item.status === 'completed' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        ) : item.status === 'cancelled' ? (
                          <Slash className="w-4 h-4 text-slate-400" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-rose-400" />
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#E6EDF3] truncate">
                          {item.filename}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-mono tabular-nums text-slate-400">
                          {isActive ? (
                            <>
                              <span className="text-blue-300">
                                {pct !== null ? `${pct}%` : 'Downloading'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {knownTotal
                                  ? `${formatBytes(item.bytesReceived)} / ${formatBytes(item.totalBytes)}`
                                  : formatBytes(item.bytesReceived)}
                              </span>
                              {speed && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{speed}</span>
                                </>
                              )}
                            </>
                          ) : item.status === 'completed' ? (
                            <>
                              <span className="text-emerald-300">Saved to Downloads</span>
                              {item.bytesReceived > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{formatBytes(item.bytesReceived)}</span>
                                </>
                              )}
                            </>
                          ) : item.status === 'cancelled' ? (
                            <span>Cancelled</span>
                          ) : (
                            <span className="text-rose-300 break-words">
                              {item.error || 'Download failed'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {isActive ? (
                        <button
                          type="button"
                          onClick={() => onCancel(item.id)}
                          aria-label={`Cancel ${item.filename}`}
                          className="min-h-[40px] min-w-[40px] rounded-xl bg-[#121821] border border-[#1E293B] text-slate-300 hover:text-rose-300 hover:border-rose-500/40 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      ) : (
                        <>
                          {item.status === 'completed' && item.contentUri && (
                            <button
                              type="button"
                              onClick={() => onOpenFile(item)}
                              className="min-h-[40px] px-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>Open</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemove(item.id)}
                            aria-label={`Remove ${item.filename}`}
                            className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:text-slate-200 hover:bg-[#192230] flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isActive && (
                    <div className="h-1.5 w-full rounded-full bg-[#121821] overflow-hidden">
                      {pct !== null ? (
                        <div
                          className="h-full rounded-full bg-blue-500 transition-all duration-150"
                          style={{ width: `${Math.max(pct, 2)}%` }}
                        />
                      ) : (
                        <div className="h-full w-2/5 rounded-full bg-blue-500/80 animate-pulse" />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
