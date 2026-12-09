import React, { useMemo, useState } from 'react';
import {
  Box,
  Cpu,
  FolderOpen,
  HardDrive,
  Network,
  Package,
  Search,
  Server,
  Terminal,
  FileText,
  ArrowRight,
} from 'lucide-react';
import { CockpitPluginId, HostState, NavTabId } from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface QuickJumpSheetProps {
  open: boolean;
  onClose: () => void;
  host: HostState;
  onSelectPlugin: (plugin: CockpitPluginId, searchFilter?: string) => void;
  onSelectTab: (tab: NavTabId) => void;
}

interface JumpItem {
  id: string;
  label: string;
  meta: string;
  icon: React.ReactNode;
  action: () => void;
}

export const QuickJumpSheet: React.FC<QuickJumpSheetProps> = ({
  open,
  onClose,
  host,
  onSelectPlugin,
  onSelectTab,
}) => {
  const [query, setQuery] = useState('');

  const items = useMemo<JumpItem[]>(() => {
    const list: JumpItem[] = [];

    const pluginEntries: { id: CockpitPluginId; title: string; meta: string; icon: React.ReactNode }[] = [
      { id: 'podman', title: 'Podman Containers', meta: `${host.containers.length} containers`, icon: <Box className="w-4 h-4" /> },
      { id: 'machines', title: 'Virtual Machines', meta: `${host.vms.length} KVM domains`, icon: <Cpu className="w-4 h-4" /> },
      { id: 'systemd', title: 'Systemd Services', meta: `${host.units.length} units`, icon: <Server className="w-4 h-4" /> },
      { id: 'storaged', title: 'Storage & SMART', meta: `${host.storage.length} devices`, icon: <HardDrive className="w-4 h-4" /> },
      { id: 'networkmanager', title: 'Networking & Firewall', meta: `${host.interfaces.length} interfaces`, icon: <Network className="w-4 h-4" /> },
      { id: 'packagekit', title: 'Software Updates', meta: `${host.updates.filter((u) => !u.installed).length} pending`, icon: <Package className="w-4 h-4" /> },
      { id: 'files', title: 'Files & Config Editor', meta: 'Filesystem navigator', icon: <FolderOpen className="w-4 h-4" /> },
    ];

    for (const p of pluginEntries) {
      if (host.profile.installedPlugins.includes(p.id)) {
        list.push({
          id: `plugin-${p.id}`,
          label: p.title,
          meta: `Cockpit plugin · ${p.meta}`,
          icon: p.icon,
          action: () => {
            onSelectPlugin(p.id);
            onClose();
          },
        });
      }
    }

    list.push(
      {
        id: 'nav-terminal',
        label: 'Open Touch Terminal',
        meta: `${host.profile.username}@${host.profile.hostname} · Accessory key bar`,
        icon: <Terminal className="w-4 h-4" />,
        action: () => {
          onSelectTab('terminal');
          onClose();
        },
      },
      {
        id: 'nav-logs',
        label: 'Inspect Journal Logs',
        meta: `${host.journal.filter((j) => j.priority === 'err').length} errors · journalctl`,
        icon: <FileText className="w-4 h-4" />,
        action: () => {
          onSelectTab('logs');
          onClose();
        },
      }
    );

    for (const c of host.containers) {
      list.push({
        id: `c-${c.id}`,
        label: c.name,
        meta: `Podman · ${c.status} · ${c.image}`,
        icon: <Box className="w-4 h-4" />,
        action: () => {
          onSelectPlugin('podman', c.name);
          onClose();
        },
      });
    }

    for (const u of host.units) {
      list.push({
        id: `u-${u.name}`,
        label: u.name,
        meta: `Systemd · ${u.activeState} · ${u.description}`,
        icon: <Server className="w-4 h-4" />,
        action: () => {
          onSelectPlugin('systemd', u.name);
          onClose();
        },
      });
    }

    for (const vm of host.vms) {
      list.push({
        id: `vm-${vm.id}`,
        label: vm.name,
        meta: `KVM Machine · ${vm.state} · ${vm.vcpus} vCPU / ${vm.memGb} GiB`,
        icon: <Cpu className="w-4 h-4" />,
        action: () => {
          onSelectPlugin('machines', vm.name);
          onClose();
        },
      });
    }

    return list;
  }, [host, onSelectPlugin, onSelectTab, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 12);
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.meta.toLowerCase().includes(q)
    );
  }, [items, query]);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Quick Jump"
      subtitle={`Search plugins, containers, VMs, and units on ${host.profile.label}`}
    >
      <div className="relative mb-4">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Jump to caddy-proxy, restic-backup, podman..."
          autoFocus
          className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-slate-100 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
          No matching Cockpit resources on {host.profile.label}.
        </div>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.action}
              className="w-full min-h-[56px] py-2.5 px-2 flex items-center justify-between gap-3 text-left hover:bg-slate-100/80 dark:hover:bg-[#192230] rounded-xl transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0">
                  {item.icon}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {item.label}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {item.meta}
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          ))}
        </div>
      )}
    </BottomSheet>
  );
};
