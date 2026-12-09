import React, { useState } from 'react';
import {
  AlertTriangle,
  Box,
  ChevronRight,
  Cpu,
  FolderOpen,
  HardDrive,
  Network,
  Package,
  Pause,
  Play,
  Power,
  RefreshCw,
  Server,
  Terminal,
} from 'lucide-react';
import { CockpitPluginId, HostState, NavTabId } from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface OverviewViewProps {
  host: HostState;
  telemetryPaused: boolean;
  onToggleTelemetry: () => void;
  onOpenPlugin: (plugin: CockpitPluginId, filter?: string) => void;
  onOpenTab: (tab: NavTabId) => void;
  onHostAction: (action: 'reboot' | 'reload-cockpit' | 'flush-journal') => void;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${days}d ${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`;
}

const MiniSparkline: React.FC<{ data: number[]; max?: number; stroke: string }> = ({
  data,
  max,
  stroke,
}) => {
  const ceiling = max ?? Math.max(...data, 1);
  const width = 120;
  const height = 34;
  const points = data
    .map((val, idx) => {
      const x = (idx / Math.max(data.length - 1, 1)) * width;
      const y = height - Math.min(val / ceiling, 1) * (height - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-9 overflow-visible" aria-hidden="true">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
};

const ProgressRing: React.FC<{ percent: number; colorClass: string }> = ({ percent, colorClass }) => {
  const r = 20;
  const c = 2 * Math.PI * r;
  const offset = c - (Math.min(Math.max(percent, 0), 100) / 100) * c;

  return (
    <svg viewBox="0 0 48 48" className="w-12 h-12 -rotate-90 shrink-0" aria-hidden="true">
      <circle
        cx="24"
        cy="24"
        r={r}
        fill="none"
        className="stroke-slate-200 dark:stroke-slate-800"
        strokeWidth="4"
      />
      <circle
        cx="24"
        cy="24"
        r={r}
        fill="none"
        className={colorClass}
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
      />
    </svg>
  );
};

export const OverviewView: React.FC<OverviewViewProps> = ({
  host,
  telemetryPaused,
  onToggleTelemetry,
  onOpenPlugin,
  onOpenTab,
  onHostAction,
}) => {
  const [powerSheetOpen, setPowerSheetOpen] = useState(false);
  const [confirmReboot, setConfirmReboot] = useState(false);

  const { profile, metrics } = host;
  const memPct = Math.round((metrics.memUsedMb / metrics.memTotalMb) * 100);
  const runningContainers = host.containers.filter((c) => c.status === 'running').length;
  const failedUnits = host.units.filter((u) => u.activeState === 'failed');
  const pendingUpdates = host.updates.filter((u) => !u.installed);
  const securityUpdates = pendingUpdates.filter((u) => u.severity === 'security').length;
  const runningVms = host.vms.filter((v) => v.state === 'running').length;
  const storageWarnings = host.storage.filter((s) => s.health === 'Warning').length;

  const allPluginCards: {
    id: CockpitPluginId;
    name: string;
    summary: string;
    alert?: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'podman',
      name: 'Podman Containers',
      summary: `${runningContainers} running · ${host.containers.length - runningContainers} stopped`,
      icon: <Box className="w-5 h-5" />,
    },
    {
      id: 'machines',
      name: 'Virtual Machines',
      summary: `${runningVms} running · ${host.vms.length} total domains`,
      icon: <Cpu className="w-5 h-5" />,
    },
    {
      id: 'systemd',
      name: 'Systemd Services',
      summary: `${host.units.filter((u) => u.activeState === 'active').length} active units`,
      alert: failedUnits.length > 0 ? `${failedUnits.length} failed` : undefined,
      icon: <Server className="w-5 h-5" />,
    },
    {
      id: 'storaged',
      name: 'Storage & SMART',
      summary: `${host.storage.length} volumes · ${host.storage[0]?.fsType ?? 'ext4'}`,
      alert: storageWarnings > 0 ? `${storageWarnings} wear warning` : undefined,
      icon: <HardDrive className="w-5 h-5" />,
    },
    {
      id: 'networkmanager',
      name: 'Networking & Firewall',
      summary: `${host.interfaces.filter((i) => i.state === 'up').length} links up · ${host.firewall.filter((f) => f.enabled).length} open ports`,
      icon: <Network className="w-5 h-5" />,
    },
    {
      id: 'packagekit',
      name: 'Software Updates',
      summary:
        pendingUpdates.length === 0
          ? 'System up to date'
          : `${pendingUpdates.length} available`,
      alert: securityUpdates > 0 ? `${securityUpdates} security` : undefined,
      icon: <Package className="w-5 h-5" />,
    },
    {
      id: 'files',
      name: 'Files & Configs',
      summary: 'Browse /etc, /srv, and /var/log',
      icon: <FolderOpen className="w-5 h-5" />,
    },
  ];

  const pluginCards = allPluginCards.filter((item) => profile.installedPlugins.includes(item.id));

  return (
    <div className="space-y-6">
      {/* Host Header Summary */}
      <section className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono">
              <span>
                {profile.protocol}://{profile.hostname}:{profile.port}
              </span>
              {profile.proxy?.enabled && profile.proxy.url && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>via {profile.proxy.url}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{profile.arch}</span>
              <span aria-hidden="true">·</span>
              <span>Cockpit {profile.cockpitVersion}</span>
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50 truncate">
              {profile.label}
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              {profile.osName} · Kernel {profile.kernel} · Uptime{' '}
              <span className="font-mono tabular-nums">{formatUptime(profile.uptimeSeconds)}</span>
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onToggleTelemetry}
              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#192230] inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {telemetryPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              <span>{telemetryPaused ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmReboot(false);
                setPowerSheetOpen(true);
              }}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-500 active:scale-[0.98] inline-flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Power className="w-4 h-4" />
              <span>Power & Tasks</span>
            </button>
          </div>
        </div>

        {/* Attention Banner when a systemd unit failed or security updates exist */}
        {(failedUnits.length > 0 || securityUpdates > 0) && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm text-amber-700 dark:text-amber-400">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {failedUnits.length > 0
                  ? `${failedUnits[0].name} failed`
                  : `${securityUpdates} security updates ready`}
                {failedUnits.length > 0 && securityUpdates > 0
                  ? ` · ${securityUpdates} security updates pending`
                  : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                failedUnits.length > 0
                  ? onOpenPlugin('systemd', failedUnits[0].name)
                  : onOpenPlugin('packagekit')
              }
              className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Inspect now
            </button>
          </div>
        )}
      </section>

      {/* Telemetry Metric Grid: 2-col on mobile, 4-col on desktop */}
      <section aria-label="Live System Telemetry" className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* CPU */}
        <div className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">CPU Load</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                {metrics.cpuTotal}%
              </div>
            </div>
            <ProgressRing
              percent={metrics.cpuTotal}
              colorClass={metrics.cpuTotal > 80 ? 'stroke-rose-500' : 'stroke-blue-500'}
            />
          </div>
          <div className="mt-3">
            <MiniSparkline data={metrics.history.cpu} max={100} stroke="#3B82F6" />
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            Avg {metrics.loadAvg.map((v) => v.toFixed(2)).join(' ')} · {metrics.tempC}°C
          </div>
        </div>

        {/* Memory */}
        <div className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Memory</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                {memPct}%
              </div>
            </div>
            <ProgressRing
              percent={memPct}
              colorClass={memPct > 85 ? 'stroke-amber-500' : 'stroke-emerald-500'}
            />
          </div>
          <div className="mt-3">
            <MiniSparkline data={metrics.history.mem} max={metrics.memTotalMb} stroke="#10B981" />
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            {(metrics.memUsedMb / 1024).toFixed(1)} / {(metrics.memTotalMb / 1024).toFixed(0)} GiB
          </div>
        </div>

        {/* Network */}
        <div className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Network</div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              {metrics.netRxMbps.toFixed(1)}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1">Mbps</span>
            </div>
          </div>
          <div className="mt-3">
            <MiniSparkline data={metrics.history.net} stroke="#60A5FA" />
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            Rx {metrics.netRxMbps.toFixed(1)} · Tx {metrics.netTxMbps.toFixed(1)} Mbps
          </div>
        </div>

        {/* Storage I/O */}
        <div className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Disk I/O</div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              {(metrics.diskReadMbps + metrics.diskWriteMbps).toFixed(1)}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1">MB/s</span>
            </div>
          </div>
          <div className="mt-3 space-y-1.5">
            <div className="flex justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>Read</span>
              <span className="text-slate-900 dark:text-slate-200">{metrics.diskReadMbps.toFixed(1)} MB/s</span>
            </div>
            <div className="flex justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>Write</span>
              <span className="text-slate-900 dark:text-slate-200">{metrics.diskWriteMbps.toFixed(1)} MB/s</span>
            </div>
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            {host.storage.length} block {host.storage.length === 1 ? 'device' : 'devices'}
          </div>
        </div>
      </section>

      {/* Main Split: Installed Cockpit Plugins + Quick Actions / Recent Events */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Native Plugin Modules */}
        <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Installed Cockpit Plugins
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Auto-discovered via /cockpit/manifests.json — rendered as native touch modules
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
            {pluginCards.map((plugin) => (
              <button
                key={plugin.id}
                type="button"
                onClick={() => onOpenPlugin(plugin.id)}
                className="w-full min-h-[64px] px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-[#18212E] active:bg-slate-100 dark:active:bg-[#1E293B] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                    {plugin.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {plugin.name}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
                      <span>{plugin.summary}</span>
                      {plugin.alert && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-amber-600 dark:text-amber-400">
                            {plugin.alert}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
              </button>
            ))}
          </div>
        </section>

        {/* Right Column: Core Utilization + Recent Journal */}
        <div className="lg:col-span-5 space-y-6">
          <section className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Per-Core Activity
              </h2>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {metrics.cpuCores.length} cores · {profile.arch}
              </span>
            </div>
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-3">
              {metrics.cpuCores.map((val, idx) => (
                <div key={idx} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                    <span className="text-slate-500 dark:text-slate-400">CPU {idx}</span>
                    <span className="text-slate-900 dark:text-slate-100 font-medium">{val}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        val > 80 ? 'bg-rose-500' : 'bg-blue-500'
                      }`}
                      style={{ width: `${val}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Recent Journal Events
              </h2>
              <button
                type="button"
                onClick={() => onOpenTab('logs')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open logs
              </button>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
              {host.journal.slice(0, 4).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onOpenTab('logs')}
                  className="w-full px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-[#18212E] transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-mono">
                    <span className="text-slate-700 dark:text-slate-300 truncate">{entry.unit}</span>
                    <span
                      className={`shrink-0 ${
                        entry.priority === 'err'
                          ? 'text-rose-600 dark:text-rose-400 font-medium'
                          : entry.priority === 'warning'
                          ? 'text-amber-600 dark:text-amber-400 font-medium'
                          : 'text-slate-400'
                      }`}
                    >
                      {entry.priority} · {entry.timestamp}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                    {entry.message}
                  </p>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>

      {/* Power & Maintenance Bottom Sheet */}
      <BottomSheet
        open={powerSheetOpen}
        onClose={() => setPowerSheetOpen(false)}
        title="Power & Maintenance"
        subtitle={`${profile.label} (${profile.hostname})`}
      >
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => {
              onOpenTab('terminal');
              setPowerSheetOpen(false);
            }}
            className="w-full min-h-[56px] px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-[#18212E] flex items-center justify-between text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <Terminal className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Launch Interactive Shell
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Open touch terminal with Android ESC/CTRL/TAB bar
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400" />
          </button>

          <button
            type="button"
            onClick={() => {
              onHostAction('reload-cockpit');
              setPowerSheetOpen(false);
            }}
            className="w-full min-h-[56px] px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-[#18212E] flex items-center justify-between text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <RefreshCw className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Reload Cockpit Bridge & Manifests
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Re-scan /usr/share/cockpit plugins without disconnecting
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400" />
          </button>

          <button
            type="button"
            onClick={() => {
              onHostAction('flush-journal');
              setPowerSheetOpen(false);
            }}
            className="w-full min-h-[56px] px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-[#18212E] flex items-center justify-between text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <HardDrive className="w-5 h-5 text-slate-600 dark:text-slate-300" />
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Vacuum Old Systemd Journals
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Run journalctl --vacuum-time=7d
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400" />
          </button>

          <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-800">
            {!confirmReboot ? (
              <button
                type="button"
                onClick={() => setConfirmReboot(true)}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl border border-rose-300 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 text-sm font-medium hover:bg-rose-100 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
              >
                Reboot Host ({profile.hostname})
              </button>
            ) : (
              <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-4 space-y-3">
                <p className="text-xs text-rose-800 dark:text-rose-200">
                  Confirm graceful reboot of <strong>{profile.label}</strong>? Active containers and SSH sessions will restart.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmReboot(false)}
                    className="flex-1 min-h-[44px] rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onHostAction('reboot');
                      setConfirmReboot(false);
                      setPowerSheetOpen(false);
                    }}
                    className="flex-1 min-h-[44px] rounded-xl bg-rose-600 text-white text-sm font-medium hover:bg-rose-500 cursor-pointer"
                  >
                    Confirm Reboot
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </BottomSheet>
    </div>
  );
};
