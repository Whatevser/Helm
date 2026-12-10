import React, { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  ChevronRight,
  Globe,
  HardDrive,
  Layers,
  Power,
  RefreshCw,
  Settings2,
  Terminal,
  WifiOff,
} from 'lucide-react';
import {
  DiscoveredPlugin,
  HostConnection,
  LiveSystemSnapshot,
  MetricsSectionId,
  NavTabId,
  SessionDiagnostic,
} from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface OverviewViewProps {
  host: HostConnection;
  diagnostic: SessionDiagnostic;
  metrics: LiveSystemSnapshot | null;
  cpuHistory: number[];
  memHistory: number[];
  plugins: DiscoveredPlugin[];
  onRefreshNow: () => void;
  onReconnect: () => void;
  onEditHost: () => void;
  onOpenMetrics: (section: MetricsSectionId) => void;
  onOpenPlugin: (plugin: DiscoveredPlugin) => void;
  onToggleWebView: (pluginId: string) => void;
  onOpenTab: (tab: NavTabId) => void;
  onPowerAction: (action: 'reboot' | 'poweroff') => void;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatRate(bps: number | null): string {
  if (bps === null) return '—';
  return `${formatBytes(bps)}/s`;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

const MiniSparkline: React.FC<{ data: number[]; max?: number; stroke: string }> = ({
  data,
  max = 100,
  stroke,
}) => {
  if (data.length < 2) {
    return <div className="h-8 flex items-center text-[11px] font-mono text-slate-500">Sampling...</div>;
  }
  const ceiling = Math.max(max, ...data, 1);
  const width = 120;
  const height = 32;
  const points = data
    .map((val, idx) => {
      const x = (idx / Math.max(data.length - 1, 1)) * width;
      const y = height - Math.min(val / ceiling, 1) * (height - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-8 overflow-visible" aria-hidden="true">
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

const ProgressRing: React.FC<{ percent: number | null; colorClass: string }> = ({
  percent,
  colorClass,
}) => {
  const r = 20;
  const c = 2 * Math.PI * r;
  const pct = percent === null ? 0 : Math.min(Math.max(percent, 0), 100);
  const offset = c - (pct / 100) * c;

  return (
    <svg viewBox="0 0 48 48" className="w-12 h-12 -rotate-90 shrink-0" aria-hidden="true">
      <circle cx="24" cy="24" r={r} fill="none" className="stroke-slate-800" strokeWidth="4" />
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
  diagnostic,
  metrics,
  cpuHistory,
  memHistory,
  plugins,
  onRefreshNow,
  onReconnect,
  onEditHost,
  onOpenMetrics,
  onOpenPlugin,
  onToggleWebView,
  onOpenTab,
  onPowerAction,
}) => {
  const [powerSheetOpen, setPowerSheetOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'reboot' | 'poweroff' | null>(null);

  const isConnecting =
    diagnostic.phase === 'authenticating' || diagnostic.phase === 'opening-socket';
  const isError = diagnostic.phase === 'error';
  const isConnected = diagnostic.phase === 'connected';

  const memPct =
    metrics && metrics.memTotalBytes > 0
      ? Math.round((metrics.memUsedBytes / metrics.memTotalBytes) * 100)
      : null;

  const pinnedSet = new Set(host.pinnedPluginIds);
  const webViewSet = new Set(host.webViewPluginIds ?? []);
  const quickPlugins = [
    ...plugins.filter((p) => pinnedSet.has(p.id)),
    ...plugins.filter((p) => !pinnedSet.has(p.id)),
  ].slice(0, 8);

  return (
    <div className="space-y-5">
      {/* Host Header Card */}
      <section className="rounded-2xl bg-[#121821] border border-[#1E293B] p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono text-slate-400">
              <span>
                {host.protocol}://{host.hostname}:{host.port}
              </span>
              {host.proxy.enabled && host.proxy.url && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>via {host.proxy.url}</span>
                </>
              )}
              {diagnostic.cockpitVersion && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Cockpit {diagnostic.cockpitVersion}</span>
                </>
              )}
            </div>

            <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#E6EDF3] truncate">
              {host.label}
            </h1>

            <div className="mt-1 text-sm text-slate-300">
              {isConnected && metrics ? (
                <span>
                  {metrics.osName} · {metrics.arch} · Kernel {metrics.kernel} · Uptime{' '}
                  <span className="font-mono tabular-nums">
                    {formatUptime(metrics.uptimeSeconds)}
                  </span>
                </span>
              ) : isConnecting ? (
                <span className="text-blue-400">
                  {diagnostic.phase === 'authenticating'
                    ? 'Authenticating with Cockpit endpoint...'
                    : 'Opening /cockpit/socket bridge...'}
                </span>
              ) : isError ? (
                <span className="text-rose-400">{diagnostic.errorTitle || 'Connection failed'}</span>
              ) : (
                <span className="text-slate-400">Disconnected</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isConnected ? (
              <>
                <button
                  type="button"
                  onClick={() => onOpenMetrics('all')}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#1E293B] bg-[#0B0F14] text-xs font-medium text-slate-200 hover:bg-[#192230] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <BarChart3 className="w-4 h-4 text-blue-400" />
                  <span>Metrics</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmAction(null);
                    setPowerSheetOpen(true);
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Power className="w-4 h-4" />
                  <span>Power</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onEditHost}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#1E293B] bg-[#0B0F14] text-xs font-medium text-slate-200 hover:bg-[#192230] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Settings2 className="w-4 h-4" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={onReconnect}
                  disabled={isConnecting}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${isConnecting ? 'animate-spin' : ''}`} />
                  <span>{isConnecting ? 'Connecting...' : 'Reconnect'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Error Diagnostic Panel */}
        {isError && (
          <div className="mt-4 pt-4 border-t border-[#1E293B] flex items-start gap-3 text-sm">
            <WifiOff className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <div className="font-medium text-rose-300">{diagnostic.errorTitle}</div>
              {diagnostic.errorDetail && (
                <p className="text-xs text-slate-300 leading-relaxed">{diagnostic.errorDetail}</p>
              )}
              {diagnostic.resolvedHttpUrl && (
                <p className="text-[11px] font-mono text-slate-400 break-all">
                  Target: {diagnostic.resolvedHttpUrl}
                  {diagnostic.transportMode === 'android-bridge'
                    ? ' (Native Android Bridge)'
                    : ' (Direct)'}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Failed Systemd Units Banner (Real) */}
        {isConnected && metrics && metrics.failedUnits.length > 0 && (
          <div className="mt-4 pt-4 border-t border-[#1E293B] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm text-amber-400">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {metrics.failedUnits.length} failed{' '}
                {metrics.failedUnits.length === 1 ? 'unit' : 'units'}:{' '}
                <span className="font-mono text-xs">{metrics.failedUnits.slice(0, 3).join(', ')}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenTab('logs')}
              className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-blue-400 hover:bg-blue-950/50 cursor-pointer"
            >
              View Journal
            </button>
          </div>
        )}
      </section>

      {/* Live Telemetry Grid (only when connected) */}
      {isConnected && (
        <>
          <section
            aria-label="Live Server Metrics"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
          >
            {/* CPU */}
            <button
              type="button"
              onClick={() => onOpenMetrics('cpu')}
              className="rounded-2xl bg-[#121821] border border-[#1E293B] hover:border-blue-500/50 active:bg-[#161F2C] p-4 flex flex-col justify-between text-left transition-colors cursor-pointer"
            >
              <div className="flex items-start justify-between gap-3 w-full">
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-xs font-medium text-slate-400">
                    <span>CPU</span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                  </div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#E6EDF3]">
                    {metrics?.cpuPercent !== null && metrics?.cpuPercent !== undefined
                      ? `${metrics.cpuPercent}%`
                      : '—'}
                  </div>
                </div>
                <ProgressRing
                  percent={metrics?.cpuPercent ?? null}
                  colorClass={
                    (metrics?.cpuPercent ?? 0) > 85 ? 'stroke-rose-500' : 'stroke-blue-500'
                  }
                />
              </div>

              <div className="mt-3 w-full">
                <MiniSparkline data={cpuHistory} max={100} stroke="#3B82F6" />
              </div>

              <div className="mt-2.5 pt-2.5 border-t border-[#1E293B]/70 w-full flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
                {metrics ? (
                  <>
                    <span className="text-slate-400">
                      Load{' '}
                      <span className="text-slate-200">
                        {metrics.loadAvg.map((n) => n.toFixed(2)).join(' ')}
                      </span>
                    </span>
                    <span className="text-slate-400">{metrics.cpuCores} cores</span>
                  </>
                ) : (
                  <span className="text-slate-500">Waiting for bridge...</span>
                )}
              </div>
            </button>

            {/* Memory */}
            <button
              type="button"
              onClick={() => onOpenMetrics('memory')}
              className="rounded-2xl bg-[#121821] border border-[#1E293B] hover:border-emerald-500/50 active:bg-[#161F2C] p-4 flex flex-col justify-between text-left transition-colors cursor-pointer"
            >
              <div className="flex items-start justify-between gap-3 w-full">
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-xs font-medium text-slate-400">
                    <span>Memory</span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                  </div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#E6EDF3]">
                    {memPct !== null ? `${memPct}%` : '—'}
                  </div>
                </div>
                <ProgressRing
                  percent={memPct}
                  colorClass={(memPct ?? 0) > 85 ? 'stroke-amber-500' : 'stroke-emerald-500'}
                />
              </div>

              <div className="mt-3 w-full">
                <MiniSparkline data={memHistory} max={100} stroke="#10B981" />
              </div>

              <div className="mt-2.5 pt-2.5 border-t border-[#1E293B]/70 w-full flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
                {metrics ? (
                  <>
                    <span className="text-slate-200">
                      {formatBytes(metrics.memUsedBytes)}{' '}
                      <span className="text-slate-500">/</span>{' '}
                      {formatBytes(metrics.memTotalBytes)}
                    </span>
                    {metrics.swapTotalBytes > 0 && (
                      <span className="text-slate-400">
                        Swap {formatBytes(metrics.swapUsedBytes)}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-slate-500">Waiting for bridge...</span>
                )}
              </div>
            </button>

            {/* Network */}
            <button
              type="button"
              onClick={() => onOpenMetrics('network')}
              className="rounded-2xl bg-[#121821] border border-[#1E293B] hover:border-blue-500/50 active:bg-[#161F2C] p-4 flex flex-col justify-between text-left transition-colors cursor-pointer"
            >
              <div className="w-full">
                <div className="flex items-center gap-1 text-xs font-medium text-slate-400">
                  <span>Network</span>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                </div>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <div>
                    <div className="text-[11px] text-slate-500">Download</div>
                    <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-[#E6EDF3]">
                      {metrics ? formatRate(metrics.netRxRateBps) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Upload</div>
                    <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-[#E6EDF3]">
                      {metrics ? formatRate(metrics.netTxRateBps) : '—'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-3 pt-2.5 border-t border-[#1E293B]/70 w-full flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-400">
                <span>
                  Rx <span className="text-slate-200">{metrics ? formatBytes(metrics.netRxBytes) : '—'}</span>
                </span>
                <span>
                  Tx <span className="text-slate-200">{metrics ? formatBytes(metrics.netTxBytes) : '—'}</span>
                </span>
              </div>
            </button>

            {/* Storage / Disk I/O */}
            <button
              type="button"
              onClick={() => onOpenMetrics('disk')}
              className="rounded-2xl bg-[#121821] border border-[#1E293B] hover:border-blue-500/50 active:bg-[#161F2C] p-4 flex flex-col justify-between text-left transition-colors cursor-pointer"
            >
              <div className="w-full">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 text-xs font-medium text-slate-400">
                    <span>Storage &amp; Disk I/O</span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    {metrics ? `${metrics.disks.length} mounts` : '—'}
                  </span>
                </div>
                {metrics?.disks[0] ? (
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <span className="text-2xl font-bold font-mono tabular-nums text-[#E6EDF3]">
                      {Math.round(
                        (metrics.disks[0].usedBytes / Math.max(metrics.disks[0].totalBytes, 1)) * 100
                      )}
                      %
                    </span>
                    <span className="text-xs font-mono text-slate-400 break-all">
                      {metrics.disks[0].mount}
                    </span>
                  </div>
                ) : (
                  <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-[#E6EDF3]">
                    —
                  </div>
                )}
              </div>

              <div className="mt-3 pt-2.5 border-t border-[#1E293B]/70 w-full flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
                {metrics?.disks[0] ? (
                  <span className="text-slate-200">
                    {formatBytes(metrics.disks[0].usedBytes)}{' '}
                    <span className="text-slate-500">/</span>{' '}
                    {formatBytes(metrics.disks[0].totalBytes)}
                  </span>
                ) : (
                  <span className="text-slate-500">Reading mounts...</span>
                )}
              </div>
            </button>
          </section>

          {/* Split: Discovered Plugins + Mounted Disks */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <section className="lg:col-span-7 rounded-2xl bg-[#121821] border border-[#1E293B] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#1E293B] flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#E6EDF3]">
                    Server Plugins ({plugins.length})
                  </h2>
                  <p className="text-xs text-slate-400">
                    Discovered live from /cockpit/manifests.json
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenTab('plugins')}
                  className="text-xs font-medium text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
                >
                  View all
                </button>
              </div>

              {quickPlugins.length === 0 ? (
                <div className="p-6 text-sm text-slate-400">
                  No plugins discovered yet for this host.
                </div>
              ) : (
                <div className="divide-y divide-[#1E293B]">
                  {quickPlugins.map((plugin) => {
                    const isWebViewDirect = webViewSet.has(plugin.id);
                    return (
                      <div
                        key={plugin.id}
                        className="min-h-[60px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#18212E] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenPlugin(plugin)}
                          className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                        >
                          <div className="w-9 h-9 rounded-xl bg-[#0B0F14] border border-[#1E293B] flex items-center justify-center text-blue-400 shrink-0">
                            <Layers className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[#E6EDF3] truncate">
                              {plugin.label}
                            </div>
                            <div className="text-xs font-mono text-slate-400 truncate">
                              {plugin.packageName} · {plugin.section}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isWebViewDirect}
                          onClick={() => onToggleWebView(plugin.id)}
                          aria-label={
                            isWebViewDirect
                              ? `Disable direct WebView for ${plugin.label}`
                              : `Open ${plugin.label} directly in WebView`
                          }
                          className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center shrink-0 transition-all cursor-pointer ${
                            isWebViewDirect
                              ? 'bg-blue-500/15 border border-blue-500/45 text-blue-400 shadow-[0_0_12px_rgba(59,130,246,0.22)]'
                              : 'border border-transparent text-slate-500 hover:text-slate-200 hover:bg-slate-800'
                          }`}
                        >
                          <Globe className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Real Mounted Filesystems */}
            <section className="lg:col-span-5 rounded-2xl bg-[#121821] border border-[#1E293B] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#1E293B] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-blue-400" />
                  <h2 className="text-base font-semibold text-[#E6EDF3]">Filesystems</h2>
                </div>
                <button
                  type="button"
                  onClick={onRefreshNow}
                  aria-label="Refresh metrics now"
                  className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-4">
                {!metrics || metrics.disks.length === 0 ? (
                  <p className="text-xs text-slate-400">Loading filesystem metrics...</p>
                ) : (
                  metrics.disks.slice(0, 6).map((d) => {
                    const pct = Math.round((d.usedBytes / Math.max(d.totalBytes, 1)) * 100);
                    return (
                      <div key={d.mount} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                          <span className="text-slate-200 truncate">{d.mount}</span>
                          <span className="text-slate-400 shrink-0">
                            {formatBytes(d.usedBytes)} / {formatBytes(d.totalBytes)} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#0B0F14] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              pct > 88 ? 'bg-rose-500' : pct > 75 ? 'bg-amber-500' : 'bg-blue-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        </>
      )}

      {/* Real Power Actions Bottom Sheet */}
      <BottomSheet
        open={powerSheetOpen}
        onClose={() => setPowerSheetOpen(false)}
        title="Host Actions"
        subtitle={`${host.label} (${host.hostname})`}
      >
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => {
              setPowerSheetOpen(false);
              onOpenTab('terminal');
            }}
            className="w-full min-h-[56px] px-4 py-3 rounded-xl border border-[#1E293B] bg-[#0B0F14] hover:bg-[#18212E] flex items-center justify-between text-left cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <Terminal className="w-5 h-5 text-blue-400" />
              <div>
                <div className="text-sm font-medium text-[#E6EDF3]">Open Shell</div>
                <div className="text-xs text-slate-400">Attach interactive PTY session</div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-500" />
          </button>

          <div className="pt-3 border-t border-[#1E293B] space-y-2.5">
            {!confirmAction ? (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmAction('reboot')}
                  className="w-full min-h-[48px] px-4 rounded-xl border border-amber-800/70 bg-amber-950/30 text-amber-300 text-sm font-medium hover:bg-amber-950/50 cursor-pointer"
                >
                  Reboot Server
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction('poweroff')}
                  className="w-full min-h-[48px] px-4 rounded-xl border border-rose-800/70 bg-rose-950/30 text-rose-300 text-sm font-medium hover:bg-rose-950/50 cursor-pointer"
                >
                  Power Off Server
                </button>
              </>
            ) : (
              <div className="rounded-xl border border-rose-800 bg-rose-950/40 p-4 space-y-3">
                <p className="text-xs text-rose-200 leading-relaxed">
                  Execute <code className="font-mono">systemctl {confirmAction}</code> on{' '}
                  <strong>{host.label}</strong>?
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="flex-1 min-h-[44px] rounded-xl bg-[#121821] border border-[#1E293B] text-sm font-medium text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onPowerAction(confirmAction);
                      setConfirmAction(null);
                      setPowerSheetOpen(false);
                    }}
                    className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium cursor-pointer"
                  >
                    Confirm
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
