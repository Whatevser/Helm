import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  FileText,
  Layers,
  Search,
  Server,
  Terminal,
} from 'lucide-react';
import { DiscoveredPlugin, HostConnection, NavTabId } from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface QuickJumpSheetProps {
  open: boolean;
  onClose: () => void;
  host: HostConnection | null;
  plugins: DiscoveredPlugin[];
  onOpenPlugin: (plugin: DiscoveredPlugin) => void;
  onSelectTab: (tab: NavTabId) => void;
}

export const QuickJumpSheet: React.FC<QuickJumpSheetProps> = ({
  open,
  onClose,
  host,
  plugins,
  onOpenPlugin,
  onSelectTab,
}) => {
  const [query, setQuery] = useState('');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const core = [
      {
        id: 'nav-overview',
        label: 'System Overview',
        meta: 'Live CPU, memory, disks, failed units',
        icon: <Activity className="w-4 h-4" />,
        onRun: () => onSelectTab('overview'),
      },
      {
        id: 'nav-logs',
        label: 'Journal Logs',
        meta: 'Live journalctl stream & priority filters',
        icon: <FileText className="w-4 h-4" />,
        onRun: () => onSelectTab('logs'),
      },
      {
        id: 'nav-terminal',
        label: 'Interactive Terminal',
        meta: 'Cockpit PTY bash shell + accessory keys',
        icon: <Terminal className="w-4 h-4" />,
        onRun: () => onSelectTab('terminal'),
      },
      {
        id: 'nav-hosts',
        label: 'Manage Servers',
        meta: 'Add, edit, or switch Cockpit hosts',
        icon: <Server className="w-4 h-4" />,
        onRun: () => onSelectTab('hosts'),
      },
    ];

    const pinnedSet = new Set(host?.pinnedPluginIds ?? []);
    const orderedPlugins = [
      ...plugins.filter((p) => pinnedSet.has(p.id)),
      ...plugins.filter((p) => !pinnedSet.has(p.id)),
    ];

    const pluginItems = orderedPlugins.map((p) => ({
      id: p.id,
      label: p.label,
      meta: `${p.packageName} · ${p.section} · ${p.path}`,
      icon: <Layers className="w-4 h-4" />,
      keywords: p.keywords.join(' ').toLowerCase(),
      onRun: () => onOpenPlugin(p),
    }));

    const combined: Array<{
      id: string;
      label: string;
      meta: string;
      icon: React.ReactNode;
      keywords?: string;
      onRun: () => void;
    }> = [...pluginItems, ...core];
    if (!q) return combined.slice(0, 14);
    return combined.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.meta.toLowerCase().includes(q) ||
        Boolean(item.keywords && item.keywords.includes(q))
    );
  }, [host?.pinnedPluginIds, plugins, query, onOpenPlugin, onSelectTab]);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Quick Jump"
      subtitle={
        host
          ? `${plugins.length} plugins discovered on ${host.label}`
          : 'Connect a Cockpit server to discover installed plugins'
      }
    >
      <div className="relative mb-4">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search any installed Cockpit plugin or view..."
          autoFocus
          className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {items.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-400">
          No matching plugins or views.
        </div>
      ) : (
        <div className="divide-y divide-[#1E293B]">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                item.onRun();
                onClose();
              }}
              className="w-full min-h-[56px] py-2.5 px-2 flex items-center justify-between gap-3 text-left hover:bg-[#192230] rounded-xl transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#0B0F14] border border-[#1E293B] flex items-center justify-center text-blue-400 shrink-0">
                  {item.icon}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#E6EDF3] truncate">{item.label}</div>
                  <div className="text-xs font-mono text-slate-400 truncate">{item.meta}</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
            </button>
          ))}
        </div>
      )}
    </BottomSheet>
  );
};
