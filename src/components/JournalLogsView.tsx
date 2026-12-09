import React, { useMemo, useState } from 'react';
import { Check, Copy, Search } from 'lucide-react';
import { HostState, JournalEntry, JournalPriority } from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface JournalLogsViewProps {
  host: HostState;
}

const PRIORITY_RANK: Record<JournalPriority, number> = {
  err: 3,
  warning: 2,
  notice: 1,
  info: 0,
};

export const JournalLogsView: React.FC<JournalLogsViewProps> = ({ host }) => {
  const [minPriority, setMinPriority] = useState<'all' | 'err' | 'warning' | 'notice'>('all');
  const [unitFilter, setUnitFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<JournalEntry | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const uniqueUnits = useMemo(
    () => Array.from(new Set(host.journal.map((j) => j.unit))),
    [host.journal]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return host.journal.filter((entry) => {
      if (minPriority !== 'all' && PRIORITY_RANK[entry.priority] < PRIORITY_RANK[minPriority]) {
        return false;
      }
      if (unitFilter !== 'all' && entry.unit !== unitFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) || entry.unit.toLowerCase().includes(q)
      );
    });
  }, [host.journal, minPriority, unitFilter, search]);

  const handleCopy = (entry: JournalEntry) => {
    const raw = `${entry.timestamp} ${host.profile.hostname} ${entry.unit}[${entry.pid}]: [${entry.priority}] ${entry.message}`;
    navigator.clipboard?.writeText(raw).catch(() => {});
    setCopiedId(entry.id);
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#121821] border border-slate-200 dark:border-slate-800 rounded-xl w-fit">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'err', label: 'Errors' },
              { id: 'warning', label: 'Warn+' },
              { id: 'notice', label: 'Notice+' },
            ] as const
          ).map((level) => (
            <button
              key={level.id}
              type="button"
              onClick={() => setMinPriority(level.id)}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                minPriority === level.id
                  ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {level.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5 flex-1 sm:max-w-md justify-end">
          <select
            aria-label="Filter by systemd unit"
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 max-w-[160px]"
          >
            <option value="all">All units</option>
            {uniqueUnits.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>

          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Grep journal..."
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
      </div>

      <section className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden divide-y divide-slate-200 dark:divide-slate-800/80">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No journal entries match the selected filters.
          </div>
        ) : (
          filtered.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setSelectedEntry(entry)}
              className="w-full px-5 py-3.5 text-left hover:bg-slate-50 dark:hover:bg-[#18212E] transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-3 text-xs font-mono">
                <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                  {entry.unit}
                </span>
                <span
                  className={`shrink-0 tabular-nums ${
                    entry.priority === 'err'
                      ? 'text-rose-600 dark:text-rose-400 font-semibold'
                      : entry.priority === 'warning'
                      ? 'text-amber-600 dark:text-amber-400 font-semibold'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {entry.priority} · {entry.timestamp}
                </span>
              </div>
              <p className="mt-1.5 text-xs font-mono text-slate-600 dark:text-slate-300 leading-relaxed break-words">
                {entry.message}
              </p>
            </button>
          ))
        )}
      </section>

      <BottomSheet
        open={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        title={selectedEntry?.unit ?? 'Journal Entry'}
        subtitle={
          selectedEntry
            ? `PID ${selectedEntry.pid} · Boot ${selectedEntry.bootId} · ${selectedEntry.timestamp}`
            : undefined
        }
        footer={
          selectedEntry && (
            <button
              type="button"
              onClick={() => handleCopy(selectedEntry)}
              className="w-full min-h-[46px] rounded-xl bg-blue-600 text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {copiedId === selectedEntry.id ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Copied journal line</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>Copy structured log line</span>
                </>
              )}
            </button>
          )
        }
      >
        {selectedEntry && (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#0B0F14] border border-slate-800 p-4 font-mono text-xs text-slate-100 leading-relaxed break-words">
              {selectedEntry.message}
            </div>
            <dl className="divide-y divide-slate-200 dark:divide-slate-800 text-xs font-mono">
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400">PRIORITY</dt>
                <dd className="text-slate-900 dark:text-slate-100">{selectedEntry.priority}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400">_SYSTEMD_UNIT</dt>
                <dd className="text-slate-900 dark:text-slate-100">{selectedEntry.unit}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400">_PID</dt>
                <dd className="text-slate-900 dark:text-slate-100 tabular-nums">{selectedEntry.pid}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400">_BOOT_ID</dt>
                <dd className="text-slate-900 dark:text-slate-100">{selectedEntry.bootId}</dd>
              </div>
            </dl>
          </div>
        )}
      </BottomSheet>
    </div>
  );
};
