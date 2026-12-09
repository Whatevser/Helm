import React from 'react';
import { Pencil, Plus, RefreshCw, Server, Trash2 } from 'lucide-react';
import { ConnectionPhase, HostConnection } from '../types/cockpit';

interface HostsViewProps {
  hosts: HostConnection[];
  activeHostId: string | null;
  phase: ConnectionPhase;
  onSelectHost: (id: string) => void;
  onAddHost: () => void;
  onEditHost: (host: HostConnection) => void;
  onDeleteHost: (id: string) => void;
  onReconnect: () => void;
}

export const HostsView: React.FC<HostsViewProps> = ({
  hosts,
  activeHostId,
  phase,
  onSelectHost,
  onAddHost,
  onEditHost,
  onDeleteHost,
  onReconnect,
}) => {
  return (
    <section className="rounded-2xl bg-[#121821] border border-[#1E293B] overflow-hidden">
      <div className="px-5 py-4 border-b border-[#1E293B] flex items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-[#E6EDF3]">Saved Servers</h1>
          <p className="text-xs text-slate-400">
            Encrypted on device · tap any host to connect
          </p>
        </div>
        <button
          type="button"
          onClick={onAddHost}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Server</span>
        </button>
      </div>

      {hosts.length === 0 ? (
        <div className="p-8 text-center space-y-3">
          <p className="text-sm text-slate-400">No Cockpit servers saved yet.</p>
          <button
            type="button"
            onClick={onAddHost}
            className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium cursor-pointer"
          >
            Add First Server
          </button>
        </div>
      ) : (
        <div className="divide-y divide-[#1E293B]">
          {hosts.map((host) => {
            const isActive = host.id === activeHostId;
            return (
              <div
                key={host.id}
                className="px-5 py-4 flex items-center justify-between gap-3 hover:bg-[#18212E] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onSelectHost(host.id)}
                  className="flex-1 min-w-0 flex items-center gap-3.5 text-left cursor-pointer"
                >
                  <div
                    className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-[#0B0F14] border-[#1E293B] text-slate-400'
                    }`}
                  >
                    <Server className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#E6EDF3] truncate">
                        {host.label}
                      </span>
                      {isActive && (
                        <span
                          className={`text-xs font-medium shrink-0 ${
                            phase === 'connected'
                              ? 'text-emerald-400'
                              : phase === 'error'
                              ? 'text-rose-400'
                              : 'text-blue-400'
                          }`}
                        >
                          · {phase === 'connected' ? 'Connected' : phase === 'error' ? 'Error' : 'Connecting'}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-slate-400 truncate">
                      {host.protocol}://{host.hostname}:{host.port}
                      {host.proxy.enabled && host.proxy.url ? ` · via ${host.proxy.url}` : ''}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 truncate">
                      {host.username || 'No user'}
                      {host.proxy.enabled && host.proxy.authEnabled ? ' · Proxy Basic Auth' : ''}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  {isActive && (
                    <button
                      type="button"
                      onClick={onReconnect}
                      aria-label={`Reconnect ${host.label}`}
                      className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onEditHost(host)}
                    aria-label={`Edit ${host.label}`}
                    className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteHost(host.id)}
                    aria-label={`Delete ${host.label}`}
                    className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
