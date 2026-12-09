import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Box,
  Check,
  ChevronRight,
  Cpu,
  Download,
  FileCode2,
  Folder,
  FolderOpen,
  HardDrive,
  Network,
  Package,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  Shield,
  Square,
} from 'lucide-react';
import {
  CockpitPluginId,
  FileNode,
  HostState,
  PodmanContainer,
  SystemdUnit,
  VirtualMachine,
} from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface PluginsViewProps {
  host: HostState;
  activePlugin: CockpitPluginId;
  initialSearch?: string;
  onChangePlugin: (plugin: CockpitPluginId) => void;
  onContainerAction: (containerId: string, action: 'start' | 'stop' | 'restart' | 'pause' | 'pull') => void;
  onDeployContainer: (input: { name: string; image: string; port: string }) => void;
  onVmAction: (vmId: string, action: 'start' | 'shutdown' | 'pause' | 'toggle-autostart') => void;
  onCreateVmSnapshot: (vmId: string, name: string) => void;
  onUnitAction: (unitName: string, action: 'start' | 'stop' | 'restart' | 'toggle-enabled') => void;
  onStorageAction: (deviceId: string, action: 'toggle-mount' | 'smart-check') => void;
  onToggleInterface: (ifaceName: string) => void;
  onToggleFirewallRule: (ruleId: string) => void;
  onAddFirewallRule: (input: { service: string; port: string; protocol: 'tcp' | 'udp' }) => void;
  onApplyUpdates: (scope: 'security' | 'all') => void;
  onSaveFile: (path: string, content: string) => void;
}

const PLUGIN_META: { id: CockpitPluginId; label: string; icon: React.ReactNode }[] = [
  { id: 'podman', label: 'Podman', icon: <Box className="w-4 h-4" /> },
  { id: 'machines', label: 'Machines', icon: <Cpu className="w-4 h-4" /> },
  { id: 'systemd', label: 'Services', icon: <Server className="w-4 h-4" /> },
  { id: 'storaged', label: 'Storage', icon: <HardDrive className="w-4 h-4" /> },
  { id: 'networkmanager', label: 'Network', icon: <Network className="w-4 h-4" /> },
  { id: 'packagekit', label: 'Updates', icon: <Package className="w-4 h-4" /> },
  { id: 'files', label: 'Files', icon: <FolderOpen className="w-4 h-4" /> },
];

export const PluginsView: React.FC<PluginsViewProps> = ({
  host,
  activePlugin,
  initialSearch = '',
  onChangePlugin,
  onContainerAction,
  onDeployContainer,
  onVmAction,
  onCreateVmSnapshot,
  onUnitAction,
  onStorageAction,
  onToggleInterface,
  onToggleFirewallRule,
  onAddFirewallRule,
  onApplyUpdates,
  onSaveFile,
}) => {
  const [search, setSearch] = useState(initialSearch);
  const [podmanFilter, setPodmanFilter] = useState<'all' | 'running' | 'stopped'>('all');
  const [unitFilter, setUnitFilter] = useState<'all' | 'active' | 'failed' | 'other'>('all');

  // Detail bottom sheets
  const [selectedContainerId, setSelectedContainerId] = useState<string | null>(null);
  const [deployOpen, setDeployOpen] = useState(false);
  const [deployName, setDeployName] = useState('');
  const [deployImage, setDeployImage] = useState('docker.io/library/nginx:alpine');
  const [deployPort, setDeployPort] = useState('8080->80/tcp');

  const [selectedVmId, setSelectedVmId] = useState<string | null>(null);
  const [snapshotName, setSnapshotName] = useState('');

  const [selectedUnitName, setSelectedUnitName] = useState<string | null>(null);

  const [fwOpen, setFwOpen] = useState(false);
  const [fwService, setFwService] = useState('');
  const [fwPort, setFwPort] = useState('');
  const [fwProto, setFwProto] = useState<'tcp' | 'udp'>('tcp');

  const [updatingScope, setUpdatingScope] = useState<'security' | 'all' | null>(null);

  const [currentDir, setCurrentDir] = useState('/');
  const [editingFile, setEditingFile] = useState<FileNode | null>(null);
  const [fileDraft, setFileDraft] = useState('');

  const installedTabs = PLUGIN_META.filter((p) =>
    host.profile.installedPlugins.includes(p.id)
  );

  const effectivePlugin = host.profile.installedPlugins.includes(activePlugin)
    ? activePlugin
    : installedTabs[0]?.id ?? 'systemd';

  const selectedContainer: PodmanContainer | null =
    host.containers.find((c) => c.id === selectedContainerId) ?? null;
  const selectedVm: VirtualMachine | null =
    host.vms.find((v) => v.id === selectedVmId) ?? null;
  const selectedUnit: SystemdUnit | null =
    host.units.find((u) => u.name === selectedUnitName) ?? null;

  const filteredContainers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return host.containers.filter((c) => {
      if (podmanFilter === 'running' && c.status !== 'running') return false;
      if (podmanFilter === 'stopped' && c.status === 'running') return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.image.toLowerCase().includes(q) ||
        (c.pod && c.pod.toLowerCase().includes(q))
      );
    });
  }, [host.containers, podmanFilter, search]);

  const filteredUnits = useMemo(() => {
    const q = search.trim().toLowerCase();
    return host.units.filter((u) => {
      if (unitFilter === 'active' && u.activeState !== 'active') return false;
      if (unitFilter === 'failed' && u.activeState !== 'failed') return false;
      if (unitFilter === 'other' && u.unitType === 'service') return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) || u.description.toLowerCase().includes(q)
      );
    });
  }, [host.units, unitFilter, search]);

  const dirChildren = useMemo(() => {
    return host.files
      .filter((f) => f.parent === currentDir)
      .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
  }, [host.files, currentDir]);

  const handleTriggerUpdates = (scope: 'security' | 'all') => {
    setUpdatingScope(scope);
    window.setTimeout(() => {
      onApplyUpdates(scope);
      setUpdatingScope(null);
    }, 900);
  };

  return (
    <div className="space-y-5">
      {/* Horizontal Thumb-Scrollable Plugin Switcher */}
      <div
        role="tablist"
        aria-label="Installed Cockpit Plugins"
        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1"
      >
        {installedTabs.map((tab) => {
          const isActive = effectivePlugin === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={isActive}
              onClick={() => {
                onChangePlugin(tab.id);
                setSearch('');
              }}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-blue-600 text-white'
                  : 'bg-white dark:bg-[#121821] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* PODMAN CONTAINERS */}
      {effectivePlugin === 'podman' && (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#121821] border border-slate-200 dark:border-slate-800 rounded-xl w-fit">
              {(['all', 'running', 'stopped'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setPodmanFilter(f)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors whitespace-nowrap cursor-pointer ${
                    podmanFilter === f
                      ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2.5 flex-1 sm:max-w-md justify-end">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter containers..."
                  className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <button
                type="button"
                onClick={() => setDeployOpen(true)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-500 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Deploy</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden divide-y divide-slate-200 dark:divide-slate-800/80">
            {filteredContainers.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No containers match the current filter.
              </div>
            ) : (
              filteredContainers.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedContainerId(c.id)}
                  className="w-full min-h-[72px] px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-[#18212E] transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {c.name}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          c.status === 'running'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : c.status === 'paused'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        · {c.status}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                      {c.image}
                      {c.ports.length > 0 ? ` · ${c.ports.join(', ')}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right font-mono tabular-nums text-xs">
                      <div className="text-slate-900 dark:text-slate-100 font-medium">
                        {c.cpuPct.toFixed(1)}% CPU
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">{c.memMb} MiB</div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-slate-400" />
                  </div>
                </button>
              ))
            )}
          </div>
        </section>
      )}

      {/* VIRTUAL MACHINES (cockpit-machines) */}
      {effectivePlugin === 'machines' && (
        <section className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden divide-y divide-slate-200 dark:divide-slate-800/80">
          {host.vms.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No libvirt KVM domains configured on {host.profile.label}. Switch to Atlas Hypervisor to test VM management.
            </div>
          ) : (
            host.vms.map((vm) => (
              <button
                key={vm.id}
                type="button"
                onClick={() => setSelectedVmId(vm.id)}
                className="w-full min-h-[76px] px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-[#18212E] transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {vm.name}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        vm.state === 'running'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : vm.state === 'paused'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      · {vm.state}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                    {vm.os} · <span className="font-mono">{vm.ip}</span>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right text-xs font-mono tabular-nums">
                    <div className="text-slate-900 dark:text-slate-100">
                      {vm.vcpus} vCPU · {vm.memGb} GiB
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {vm.diskGb} GB · {vm.snapshots.length} snaps
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-400" />
                </div>
              </button>
            ))
          )}
        </section>
      )}

      {/* SYSTEMD SERVICES */}
      {effectivePlugin === 'systemd' && (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#121821] border border-slate-200 dark:border-slate-800 rounded-xl w-fit overflow-x-auto max-w-full">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Active' },
                  { id: 'failed', label: 'Failed' },
                  { id: 'other', label: 'Timers & Sockets' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setUnitFilter(f.id)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    unitFilter === f.id
                      ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative flex-1 sm:max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search systemd units..."
                className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden divide-y divide-slate-200 dark:divide-slate-800/80">
            {filteredUnits.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No systemd units match your search.
              </div>
            ) : (
              filteredUnits.map((unit) => (
                <button
                  key={unit.name}
                  type="button"
                  onClick={() => setSelectedUnitName(unit.name)}
                  className="w-full min-h-[68px] px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-[#18212E] transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                        {unit.name}
                      </span>
                      <span
                        className={`text-xs font-medium shrink-0 ${
                          unit.activeState === 'active'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : unit.activeState === 'failed'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        · {unit.activeState} ({unit.subState})
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {unit.description} · {unit.enabled ? 'Enabled on boot' : 'Disabled'}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {unit.memoryMb !== undefined && (
                      <span className="hidden sm:inline text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {unit.memoryMb} MiB
                      </span>
                    )}
                    <ChevronRight className="w-5 h-5 text-slate-400" />
                  </div>
                </button>
              ))
            )}
          </div>
        </section>
      )}

      {/* STORAGE & SMART */}
      {effectivePlugin === 'storaged' && (
        <section className="space-y-4">
          {host.storage.map((dev) => {
            const pct = Math.round((dev.usedGb / dev.sizeGb) * 100);
            return (
              <div
                key={dev.id}
                className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                      <span>{dev.path}</span>
                      <span aria-hidden="true">·</span>
                      <span>{dev.fsType}</span>
                      {dev.poolName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>pool {dev.poolName}</span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
                      {dev.model}
                    </h3>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono">
                      Mount: {dev.mounted ? dev.mountPoint : 'Unmounted'} · SMART:{' '}
                      <span
                        className={
                          dev.health === 'Warning'
                            ? 'text-amber-600 dark:text-amber-400 font-medium'
                            : 'text-emerald-600 dark:text-emerald-400 font-medium'
                        }
                      >
                        {dev.health}
                      </span>{' '}
                      · {dev.tempC}°C · {dev.wearPct}% wear
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onStorageAction(dev.id, 'smart-check')}
                      className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#18212E] whitespace-nowrap cursor-pointer"
                    >
                      SMART Check
                    </button>
                    {dev.mountPoint !== '/' && (
                      <button
                        type="button"
                        onClick={() => onStorageAction(dev.id, 'toggle-mount')}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#18212E] whitespace-nowrap cursor-pointer"
                      >
                        {dev.mounted ? 'Unmount' : 'Mount'}
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-xs font-mono tabular-nums mb-1.5">
                    <span className="text-slate-600 dark:text-slate-300">
                      {dev.usedGb.toLocaleString()} GB used of {dev.sizeGb.toLocaleString()} GB
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{pct}%</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        pct > 85 ? 'bg-rose-500' : pct > 70 ? 'bg-amber-500' : 'bg-blue-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* NETWORK & FIREWALL */}
      {effectivePlugin === 'networkmanager' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Network Interfaces
              </h2>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
              {host.interfaces.map((iface) => (
                <div
                  key={iface.name}
                  className="px-5 py-4 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {iface.name}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        · {iface.kind} · MTU {iface.mtu}
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
                      {iface.ipv4} · {iface.mac}
                    </div>
                    <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Rx {iface.rxMbps.toFixed(1)} Mbps · Tx {iface.txMbps.toFixed(1)} Mbps
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleInterface(iface.name)}
                    className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      iface.state === 'up'
                        ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400'
                        : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {iface.state === 'up' ? 'Link Up' : 'Link Down'}
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Firewalld Rules
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setFwOpen(true)}
                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-500 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Port</span>
              </button>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
              {host.firewall.map((rule) => (
                <div
                  key={rule.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {rule.service}
                    </div>
                    <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {rule.port}/{rule.protocol} · zone {rule.zone}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={rule.enabled}
                    onClick={() => onToggleFirewallRule(rule.id)}
                    className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                      rule.enabled
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {rule.enabled ? 'Allowed' : 'Blocked'}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* SOFTWARE UPDATES */}
      {effectivePlugin === 'packagekit' && (
        <section className="space-y-4">
          <div className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                PackageKit Updates
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {host.updates.filter((u) => !u.installed).length === 0
                  ? 'All installed packages are current.'
                  : `${host.updates.filter((u) => !u.installed).length} packages queued · ${host.updates
                      .filter((u) => !u.installed && u.severity === 'security')
                      .length} security advisories`}
              </p>
            </div>

            {host.updates.some((u) => !u.installed) && (
              <div className="flex items-center gap-2.5 shrink-0">
                {host.updates.some((u) => !u.installed && u.severity === 'security') && (
                  <button
                    type="button"
                    disabled={updatingScope !== null}
                    onClick={() => handleTriggerUpdates('security')}
                    className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#18212E] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {updatingScope === 'security' ? 'Applying...' : 'Security Only'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={updatingScope !== null}
                  onClick={() => handleTriggerUpdates('all')}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-500 disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>{updatingScope === 'all' ? 'Installing...' : 'Install All'}</span>
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden divide-y divide-slate-200 dark:divide-slate-800/80">
            {host.updates.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                System is fully up to date.
              </div>
            ) : (
              host.updates.map((upd) => (
                <div key={upd.id} className="px-5 py-4 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {upd.pkgName}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          upd.installed
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : upd.severity === 'security'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        · {upd.installed ? 'Installed' : upd.severity}
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400">
                      {upd.currentVersion} → {upd.newVersion} · {upd.sizeMb} MB
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{upd.summary}</p>
                  </div>
                  {upd.installed && <Check className="w-5 h-5 text-emerald-500 shrink-0 mt-1" />}
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* FILES & CONFIG EDITOR (cockpit-files) */}
      {effectivePlugin === 'files' && (
        <section className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
            {currentDir !== '/' && (
              <button
                type="button"
                onClick={() => {
                  const parts = currentDir.split('/').filter(Boolean);
                  parts.pop();
                  setCurrentDir(parts.length === 0 ? '/' : `/${parts.join('/')}`);
                }}
                aria-label="Up one directory"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <div className="text-xs text-slate-500 dark:text-slate-400">Current path</div>
              <div className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                {currentDir}
              </div>
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
            {dirChildren.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Empty directory.
              </div>
            ) : (
              dirChildren.map((node) => (
                <button
                  key={node.path}
                  type="button"
                  onClick={() => {
                    if (node.isDir) {
                      setCurrentDir(node.path);
                    } else {
                      setEditingFile(node);
                      setFileDraft(node.content ?? '');
                    }
                  }}
                  className="w-full min-h-[60px] px-5 py-3 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-[#18212E] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {node.isDir ? (
                      <Folder className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                    ) : (
                      <FileCode2 className="w-5 h-5 text-slate-500 dark:text-slate-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                        {node.name}
                      </div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {node.permissions} · {node.owner} · {node.modified}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              ))
            )}
          </div>
        </section>
      )}

      {/* CONTAINER DETAIL SHEET */}
      <BottomSheet
        open={Boolean(selectedContainer)}
        onClose={() => setSelectedContainerId(null)}
        title={selectedContainer?.name ?? ''}
        subtitle={
          selectedContainer
            ? `${selectedContainer.shortId} · ${selectedContainer.image}`
            : undefined
        }
        footer={
          selectedContainer && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {selectedContainer.status !== 'running' ? (
                <button
                  type="button"
                  onClick={() => onContainerAction(selectedContainer.id, 'start')}
                  className="min-h-[44px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  <span>Start</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onContainerAction(selectedContainer.id, 'stop')}
                  className="min-h-[44px] px-3 rounded-xl bg-rose-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-4 h-4" />
                  <span>Stop</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onContainerAction(selectedContainer.id, 'restart')}
                className="min-h-[44px] px-3 rounded-xl bg-blue-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Restart</span>
              </button>
              <button
                type="button"
                onClick={() => onContainerAction(selectedContainer.id, 'pause')}
                className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Pause className="w-4 h-4" />
                <span>{selectedContainer.status === 'paused' ? 'Resume' : 'Pause'}</span>
              </button>
              <button
                type="button"
                onClick={() => onContainerAction(selectedContainer.id, 'pull')}
                className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Pull</span>
              </button>
            </div>
          )
        }
      >
        {selectedContainer && (
          <div className="space-y-5">
            <div className="grid grid-cols-3 gap-3 text-xs font-mono tabular-nums">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">Status</div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100 capitalize">
                  {selectedContainer.status}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">CPU / RAM</div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {selectedContainer.cpuPct.toFixed(1)}% · {selectedContainer.memMb}M
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">Restart</div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {selectedContainer.restartPolicy}
                </div>
              </div>
            </div>

            {selectedContainer.ports.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  Port Mappings
                </h3>
                <div className="text-xs font-mono text-slate-800 dark:text-slate-200">
                  {selectedContainer.ports.join(' · ')}
                </div>
              </div>
            )}

            <div>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                Container Logs
              </h3>
              <div className="rounded-xl bg-[#0B0F14] border border-slate-800 p-3.5 font-mono text-xs text-slate-200 space-y-1.5 overflow-x-auto">
                {selectedContainer.logs.map((line, i) => (
                  <div key={i} className="leading-relaxed whitespace-pre-wrap break-words">
                    {line}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* DEPLOY PODMAN CONTAINER SHEET */}
      <BottomSheet
        open={deployOpen}
        onClose={() => setDeployOpen(false)}
        title="Deploy Podman Container"
        subtitle={`Rootless Podman on ${host.profile.label}`}
        footer={
          <button
            type="button"
            onClick={() => {
              if (!deployName.trim() || !deployImage.trim()) return;
              onDeployContainer({
                name: deployName.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-'),
                image: deployImage.trim(),
                port: deployPort.trim(),
              });
              setDeployName('');
              setDeployOpen(false);
            }}
            className="w-full min-h-[48px] rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-500 cursor-pointer"
          >
            Pull & Start Container
          </button>
        }
      >
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Container Name
            </span>
            <input
              type="text"
              value={deployName}
              onChange={(e) => setDeployName(e.target.value)}
              placeholder="e.g. uptime-kuma"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              OCI Image (arm64 / multi-arch)
            </span>
            <input
              type="text"
              value={deployImage}
              onChange={(e) => setDeployImage(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Port Publish (optional)
            </span>
            <input
              type="text"
              value={deployPort}
              onChange={(e) => setDeployPort(e.target.value)}
              placeholder="8080->80/tcp"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </label>
        </div>
      </BottomSheet>

      {/* VM DETAIL SHEET */}
      <BottomSheet
        open={Boolean(selectedVm)}
        onClose={() => setSelectedVmId(null)}
        title={selectedVm?.name ?? ''}
        subtitle={selectedVm ? `${selectedVm.os} · ${selectedVm.ip}` : undefined}
        footer={
          selectedVm && (
            <div className="grid grid-cols-3 gap-2">
              {selectedVm.state !== 'running' ? (
                <button
                  type="button"
                  onClick={() => onVmAction(selectedVm.id, 'start')}
                  className="min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  <span>Start VM</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onVmAction(selectedVm.id, 'shutdown')}
                  className="min-h-[44px] rounded-xl bg-rose-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-4 h-4" />
                  <span>Shutdown</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onVmAction(selectedVm.id, 'pause')}
                className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Pause className="w-4 h-4" />
                <span>{selectedVm.state === 'paused' ? 'Resume' : 'Pause'}</span>
              </button>
              <button
                type="button"
                onClick={() => onVmAction(selectedVm.id, 'toggle-autostart')}
                className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-medium cursor-pointer"
              >
                {selectedVm.autostart ? 'Autostart: On' : 'Autostart: Off'}
              </button>
            </div>
          )
        }
      >
        {selectedVm && (
          <div className="space-y-5">
            <div className="grid grid-cols-3 gap-3 text-xs font-mono tabular-nums">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">vCPUs</div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {selectedVm.vcpus}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">Memory</div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {selectedVm.memGb} GiB
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">Disk</div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {selectedVm.diskGb} GB
                </div>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                Snapshots ({selectedVm.snapshots.length})
              </h3>
              <div className="flex gap-2 mb-3">
                <input
                  type="text"
                  value={snapshotName}
                  onChange={(e) => setSnapshotName(e.target.value)}
                  placeholder="New snapshot name..."
                  className="flex-1 min-h-[44px] px-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    const label = snapshotName.trim() || `snap-${Date.now().toString().slice(-4)}`;
                    onCreateVmSnapshot(selectedVm.id, label);
                    setSnapshotName('');
                  }}
                  className="min-h-[44px] px-3.5 rounded-xl bg-blue-600 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  Create
                </button>
              </div>
              {selectedVm.snapshots.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">No snapshots saved yet.</p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  {selectedVm.snapshots.map((snap) => (
                    <div key={snap.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs font-mono">
                      <div>
                        <div className="text-slate-900 dark:text-slate-100 font-medium">{snap.name}</div>
                        <div className="text-slate-500 dark:text-slate-400">{snap.created}</div>
                      </div>
                      <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                        {snap.sizeMb} MiB
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </BottomSheet>

      {/* SYSTEMD UNIT DETAIL SHEET */}
      <BottomSheet
        open={Boolean(selectedUnit)}
        onClose={() => setSelectedUnitName(null)}
        title={selectedUnit?.name ?? ''}
        subtitle={selectedUnit?.description}
        footer={
          selectedUnit && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {selectedUnit.activeState !== 'active' ? (
                <button
                  type="button"
                  onClick={() => onUnitAction(selectedUnit.name, 'start')}
                  className="min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-medium cursor-pointer"
                >
                  Start
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onUnitAction(selectedUnit.name, 'stop')}
                  className="min-h-[44px] rounded-xl bg-rose-600 text-white text-xs font-medium cursor-pointer"
                >
                  Stop
                </button>
              )}
              <button
                type="button"
                onClick={() => onUnitAction(selectedUnit.name, 'restart')}
                className="min-h-[44px] rounded-xl bg-blue-600 text-white text-xs font-medium cursor-pointer"
              >
                Restart
              </button>
              <button
                type="button"
                onClick={() => onUnitAction(selectedUnit.name, 'toggle-enabled')}
                className="col-span-2 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-medium cursor-pointer"
              >
                {selectedUnit.enabled ? 'Disable on Boot' : 'Enable on Boot'}
              </button>
            </div>
          )
        }
      >
        {selectedUnit && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3 text-xs font-mono tabular-nums">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">State</div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {selectedUnit.activeState}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">PID</div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {selectedUnit.pid ?? '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">Memory</div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {selectedUnit.memoryMb !== undefined ? `${selectedUnit.memoryMb} MiB` : '—'}
                </div>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                Recent Unit Journal
              </h3>
              <div className="rounded-xl bg-[#0B0F14] border border-slate-800 p-3.5 font-mono text-xs text-slate-200 space-y-1.5">
                {selectedUnit.recentLogs.map((line, i) => (
                  <div key={i} className="leading-relaxed">
                    {line}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* ADD FIREWALL PORT SHEET */}
      <BottomSheet
        open={fwOpen}
        onClose={() => setFwOpen(false)}
        title="Add Firewalld Rule"
        subtitle={`Open port on ${host.profile.label}`}
        footer={
          <button
            type="button"
            onClick={() => {
              if (!fwService.trim() || !fwPort.trim()) return;
              onAddFirewallRule({
                service: fwService.trim(),
                port: fwPort.trim(),
                protocol: fwProto,
              });
              setFwService('');
              setFwPort('');
              setFwOpen(false);
            }}
            className="w-full min-h-[48px] rounded-xl bg-blue-600 text-white text-sm font-medium cursor-pointer"
          >
            Allow Port
          </button>
        }
      >
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Label / Service</span>
            <input
              type="text"
              value={fwService}
              onChange={(e) => setFwService(e.target.value)}
              placeholder="e.g. wireguard or grafana"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Port</span>
              <input
                type="text"
                value={fwPort}
                onChange={(e) => setFwPort(e.target.value)}
                placeholder="51820"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Protocol</span>
              <select
                value={fwProto}
                onChange={(e) => setFwProto(e.target.value as 'tcp' | 'udp')}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-slate-100"
              >
                <option value="tcp">TCP</option>
                <option value="udp">UDP</option>
              </select>
            </label>
          </div>
        </div>
      </BottomSheet>

      {/* CONFIG FILE EDITOR SHEET */}
      <BottomSheet
        open={Boolean(editingFile)}
        onClose={() => setEditingFile(null)}
        title={editingFile?.name ?? ''}
        subtitle={editingFile ? `${editingFile.path} · ${editingFile.permissions}` : undefined}
        footer={
          editingFile && (
            <button
              type="button"
              onClick={() => {
                onSaveFile(editingFile.path, fileDraft);
                setEditingFile(null);
              }}
              className="w-full min-h-[48px] rounded-xl bg-blue-600 text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Save Changes to {editingFile.name}</span>
            </button>
          )
        }
      >
        <textarea
          value={fileDraft}
          onChange={(e) => setFileDraft(e.target.value)}
          rows={12}
          spellCheck={false}
          className="w-full rounded-xl bg-[#0B0F14] border border-slate-800 p-3.5 font-mono text-xs leading-relaxed text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </BottomSheet>
    </div>
  );
};
