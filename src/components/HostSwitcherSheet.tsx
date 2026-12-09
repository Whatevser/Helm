import React from 'react';
import { Check, Plus, Server } from 'lucide-react';
import { HostState } from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface HostSwitcherSheetProps {
  open: boolean;
  onClose: () => void;
  fleet: HostState[];
  activeHostId: string;
  onSelectHost: (id: string) => void;
  onManageHosts: () => void;
}

export const HostSwitcherSheet: React.FC<HostSwitcherSheetProps> = ({
  open,
  onClose,
  fleet,
  activeHostId,
  onSelectHost,
  onManageHosts,
}) => {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Switch Cockpit Host"
      subtitle="Select a Linux node to manage"
      footer={
        <button
          type="button"
          onClick={() => {
            onManageHosts();
            onClose();
          }}
          className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Host or Android ARM64 Setup</span>
        </button>
      }
    >
      <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
        {fleet.map((item) => {
          const active = item.profile.id === activeHostId;
          return (
            <button
              key={item.profile.id}
              type="button"
              onClick={() => {
                onSelectHost(item.profile.id);
                onClose();
              }}
              className="w-full min-h-[64px] py-3 px-2 flex items-center justify-between gap-3 text-left hover:bg-slate-100/80 dark:hover:bg-[#192230] rounded-xl transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-[#0B0F14] border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Server className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {item.profile.label}
                  </div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                    {item.profile.protocol}://{item.profile.hostname}:{item.profile.port}
                    {item.profile.proxy?.enabled && item.profile.proxy.url
                      ? ` · via ${item.profile.proxy.url}`
                      : ` · ${item.profile.osName}`}
                  </div>
                </div>
              </div>
              {active && <Check className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />}
            </button>
          );
        })}
      </div>
    </BottomSheet>
  );
};
