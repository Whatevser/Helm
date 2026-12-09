import React from 'react';
import { Check, Plus, Server } from 'lucide-react';
import { HostConnection } from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface HostSwitcherSheetProps {
  open: boolean;
  onClose: () => void;
  hosts: HostConnection[];
  activeHostId: string | null;
  onSelectHost: (id: string) => void;
  onAddNewHost: () => void;
}

export const HostSwitcherSheet: React.FC<HostSwitcherSheetProps> = ({
  open,
  onClose,
  hosts,
  activeHostId,
  onSelectHost,
  onAddNewHost,
}) => {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Switch Server"
      subtitle="Select a saved Cockpit host for one-tap reconnect"
      footer={
        <button
          type="button"
          onClick={() => {
            onClose();
            onAddNewHost();
          }}
          className="w-full min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Cockpit Server</span>
        </button>
      }
    >
      {hosts.length === 0 ? (
        <div className="py-8 text-center text-sm text-slate-400">
          No servers saved yet. Tap Add Cockpit Server below.
        </div>
      ) : (
        <div className="divide-y divide-[#1E293B]">
          {hosts.map((host) => {
            const active = host.id === activeHostId;
            return (
              <button
                key={host.id}
                type="button"
                onClick={() => {
                  onSelectHost(host.id);
                  onClose();
                }}
                className="w-full min-h-[64px] py-3 px-2 flex items-center justify-between gap-3 text-left hover:bg-[#192230] rounded-xl transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-[#0B0F14] border-[#1E293B] text-slate-400'
                    }`}
                  >
                    <Server className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#E6EDF3] truncate">
                      {host.label}
                    </div>
                    <div className="text-xs font-mono text-slate-400 truncate">
                      {host.protocol}://{host.hostname}:{host.port}
                      {host.proxy.enabled && host.proxy.url ? ` · via ${host.proxy.url}` : ''}
                    </div>
                  </div>
                </div>
                {active && <Check className="w-5 h-5 text-blue-400 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </BottomSheet>
  );
};
