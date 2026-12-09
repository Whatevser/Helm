import React, { useMemo, useState } from 'react';
import { Check, Copy, FileText, RefreshCw, Search } from 'lucide-react';
import {
  ConnectionPhase,
  HostConnection,
  LiveJournalEntry,
} from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface JournalLogsViewProps {
  host: HostConnection;
  phase: ConnectionPhase;
  entries: LiveJournalEntry[];
  loading: boolean;
  priority: string;
  onChangePriority: (priority: string) => void;
  onRefresh: () => void;
  onReconnect: () => void;
}

export const JournalLogsView: React.FC<JournalLogsViewProps> = ({
  host,
  phase,
  entries,
  loading,
  priority,
  onChangePriority,
  onRefresh,
  onReconnect,
}) => {
  const [unitFilter, setUnitFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<LiveJournalEntry | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const uniqueUnits = useMemo(
    () => Array.from(new Set(entries.map((e) => e.unit))).sort(),
    [entries]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (unitFilter !== 'all' && entry.unit !== unitFilter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) || entry.unit.toLowerCase().includes(q)
      );
    });
  }, [entries, unitFilter, search]);

  if (phase !== 'connected') {
    return (
      <section className="rounded-2xl bg-[#121821] border border-[#1E293B] p-6 text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-[#0B0F14] border border-[#1E293B] flex items-center justify-center text-slate-400">
          <FileText className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#E6EDF3]">Journal Disconnected</h2>
          <p className="text-sm text-slate-400">
            Connect to {host.label} to read live systemd journal logs via journalctl.
          </p>
        </div>
        <button
          type="button"
          onClick={onReconnect}
          className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium cursor-pointer"
        >
          Connect
        </button>
      </section>
    );
  }

  const handleCopy = (entry: LiveJournalEntry) => {
    const raw = `${entry.timestamp} ${host.hostname} ${entry.unit}[${entry.pid}]: [${entry.priorityLabel}] ${entry.message}`;
    navigator.clipboard?.writeText(raw).catch(() => {});
    setCopiedId(entry.id);
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#121821] border border-[#1E293B] rounded-xl w-fit">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'err', label: 'Errors' },
              { id: 'warning', label: 'Warn+' },
              { id: 'notice', label: 'Notice+' },
            ] as const
          ).map((lvl) => (
            <button
              key={lvl.id}
              type="button"
              onClick={() => onChangePriority(lvl.id)}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                priority === lvl.id
                  ? 'bg-[#1E293B] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {lvl.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-1 sm:max-w-lg justify-end">
          <select
            aria-label="Filter by systemd unit"
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="min-h-[44px] px-3 rounded-xl bg-[#121821] border border-[#1E293B] text-xs font-mono text-slate-200 max-w-[155px]"
          >
            <option value="all">All units</option>
            {uniqueUnits.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>

          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Grep journal..."
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-[#121821] border border-[#1E293B] text-sm text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh journal"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-[#121821] border border-[#1E293B] text-slate-300 hover:text-white hover:bg-[#192230] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <section className="rounded-2xl bg-[#121821] border border-[#1E293B] overflow-hidden divide-y divide-[#1E293B]">
        {loading && entries.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            Querying journalctl on {host.label}...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            No journal entries returned for the selected filter.
          </div>
        ) : (
          filtered.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setSelected(entry)}
              className="w-full px-5 py-3.5 text-left hover:bg-[#18212E] transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-3 text-xs font-mono">
                <span className="text-slate-200 font-medium truncate">{entry.unit}</span>
                <span
                  className={`shrink-0 tabular-nums ${
                    entry.priorityLabel === 'crit' || entry.priorityLabel === 'err'
                      ? 'text-rose-400 font-semibold'
                      : entry.priorityLabel === 'warning'
                      ? 'text-amber-400 font-semibold'
                      : 'text-slate-400'
                  }`}
                >
                  {entry.priorityLabel} · {entry.timestamp}
                </span>
              </div>
              <p className="mt-1.5 text-xs font-mono text-slate-300 leading-relaxed break-words">
                {entry.message}
              </p>
            </button>
          ))
        )}
      </section>

      <BottomSheet
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.unit ?? 'Journal Entry'}
        subtitle={
          selected
            ? `PID ${selected.pid} · Boot ${selected.bootId} · ${selected.timestamp}`
            : undefined
        }
        footer={
          selected && (
            <button
              type="button"
              onClick={() => handleCopy(selected)}
              className="w-full min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {copiedId === selected.id ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>Copy Log Line</span>
                </>
              )}
            </button>
          )
        }
      >
        {selected && (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#0B0F14] border border-[#1E293B] p-4 font-mono text-xs text-slate-100 leading-relaxed break-words">
              {selected.message}
            </div>
            <dl className="divide-y divide-[#1E293B] text-xs font-mono">
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">PRIORITY</dt>
                <dd className="text-slate-100">
                  {selected.priorityLabel} ({selected.priorityNum})
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">_SYSTEMD_UNIT</dt>
                <dd className="text-slate-100">{selected.unit}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">_PID</dt>
                <dd className="text-slate-100 tabular-nums">{selected.pid}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">_BOOT_ID</dt>
                <dd className="text-slate-100">{selected.bootId}</dd>
              </div>
            </dl>
          </div>
        )}
      </BottomSheet>
    </div>
  );
};
