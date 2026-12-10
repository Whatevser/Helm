import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Cpu,
  Globe,
  HardDrive,
  MemoryStick,
  Network,
  RefreshCw,
} from 'lucide-react';
import { CockpitSocketSession } from '../lib/cockpitClient';
import {
  ConnectionPhase,
  DetailedMetricsSample,
  DiskMountInfo,
  HostConnection,
  MetricsSectionId,
  PcpStatusInfo,
} from '../types/cockpit';

interface MetricsViewProps {
  host: HostConnection;
  phase: ConnectionPhase;
  session: CockpitSocketSession | null;
  disks: DiskMountInfo[];
  initialSection: MetricsSectionId;
  onBack: () => void;
  onOpenCockpitMetrics: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatRate(bps: number): string {
  if (bps < 1) return '0 B/s';
  return `${formatBytes(bps)}/s`;
}

function formatTimeLabel(ts: number): string {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

interface ChartSeries {
  id: string;
  label: string;
  color: string;
  fill?: string;
  values: number[];
}

interface InteractiveChartProps {
  series: ChartSeries[];
  timestamps: number[];
  maxY?: number;
  formatValue: (v: number) => string;
  height?: number;
}

const InteractiveChart: React.FC<InteractiveChartProps> = ({
  series,
  timestamps,
  maxY,
  formatValue,
  height = 164,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(320);
  const [scrubIdx, setScrubIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const nextW = Math.max(Math.floor(el.getBoundingClientRect().width), 200);
      setWidth(nextW);
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const count = timestamps.length;
  const padLeft = 8;
  const padRight = 8;
  const padTop = 10;
  const padBottom = 18;
  const plotW = Math.max(width - padLeft - padRight, 60);
  const plotH = Math.max(height - padTop - padBottom, 60);

  const computedMax = useMemo(() => {
    if (typeof maxY === 'number' && maxY > 0) return maxY;
    let peak = 0;
    for (const s of series) {
      for (const v of s.values) {
        if (v > peak) peak = v;
      }
    }
    return peak > 0 ? peak * 1.15 : 1024;
  }, [series, maxY]);

  const activeIdx =
    scrubIdx !== null && count > 0 ? Math.min(Math.max(scrubIdx, 0), count - 1) : count - 1;

  const updateScrubFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el || count < 2) return;
    const rect = el.getBoundingClientRect();
    const relX = Math.min(Math.max(clientX - rect.left - padLeft, 0), plotW);
    const idx = Math.round((relX / plotW) * (count - 1));
    setScrubIdx(idx);
  };

  if (count < 2) {
    return (
      <div
        ref={containerRef}
        style={{ height }}
        className="w-full rounded-xl bg-[#0B0F14] border border-[#1E293B]/80 flex items-center justify-center text-xs font-mono text-slate-500"
      >
        Collecting live samples...
      </div>
    );
  }

  const xFor = (i: number) => padLeft + (i / Math.max(count - 1, 1)) * plotW;
  const yFor = (v: number) =>
    padTop + plotH - Math.min(Math.max(v, 0) / computedMax, 1) * plotH;

  return (
    <div className="space-y-2">
      {/* Unboxed Live / Scrubbed Legend */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          {series.map((s) => (
            <div key={s.id} className="inline-flex items-center gap-1.5 font-mono tabular-nums">
              <span
                className="w-2 h-2 rounded-xs shrink-0"
                style={{ backgroundColor: s.color }}
                aria-hidden="true"
              />
              <span className="text-slate-400">{s.label}</span>
              <span className="text-[#E6EDF3] font-medium">
                {formatValue(s.values[activeIdx] ?? 0)}
              </span>
            </div>
          ))}
        </div>
        <span className="text-[11px] font-mono tabular-nums text-slate-500">
          {timestamps[activeIdx] ? formatTimeLabel(timestamps[activeIdx]) : ''}
        </span>
      </div>

      {/* Touch-Scrubbable SVG Plot */}
      <div
        ref={containerRef}
        onPointerDown={(e) => updateScrubFromClientX(e.clientX)}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'mouse') {
            updateScrubFromClientX(e.clientX);
          }
        }}
        onPointerUp={() => setScrubIdx(null)}
        onPointerLeave={() => setScrubIdx(null)}
        className="w-full rounded-xl bg-[#0B0F14] border border-[#1E293B]/80 select-none touch-pan-y overflow-hidden"
      >
        <svg width={width} height={height} className="block">
          {/* Horizontal gridlines */}
          {[0, 0.5, 1].map((frac) => {
            const y = padTop + plotH * (1 - frac);
            return (
              <g key={frac}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={padLeft + plotW}
                  y2={y}
                  stroke="#1E293B"
                  strokeDasharray={frac === 0 ? undefined : '3 3'}
                  strokeWidth="1"
                />
                {frac > 0 && (
                  <text
                    x={padLeft + 2}
                    y={y - 3}
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {formatValue(computedMax * frac)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Series Areas & Lines */}
          {series.map((s) => {
            const pts = s.values.map((v, i) => `${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`);
            const linePath = `M ${pts.join(' L ')}`;
            const areaPath = s.fill
              ? `${linePath} L ${xFor(count - 1).toFixed(1)},${(padTop + plotH).toFixed(1)} L ${xFor(0).toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
              : null;
            return (
              <g key={s.id}>
                {areaPath && <path d={areaPath} fill={s.fill} />}
                <path
                  d={linePath}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}

          {/* Scrub Crosshair */}
          {scrubIdx !== null && (
            <g>
              <line
                x1={xFor(activeIdx)}
                y1={padTop}
                x2={xFor(activeIdx)}
                y2={padTop + plotH}
                stroke="#94A3B8"
                strokeWidth="1"
                strokeDasharray="2 2"
              />
              {series.map((s) => (
                <circle
                  key={s.id}
                  cx={xFor(activeIdx)}
                  cy={yFor(s.values[activeIdx] ?? 0)}
                  r="3.5"
                  fill={s.color}
                  stroke="#0B0F14"
                  strokeWidth="1.5"
                />
              ))}
            </g>
          )}

          {/* Axis timestamps */}
          <text
            x={padLeft}
            y={height - 4}
            fill="#64748B"
            fontSize="10"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          >
            {formatTimeLabel(timestamps[0])}
          </text>
          <text
            x={padLeft + plotW}
            y={height - 4}
            textAnchor="end"
            fill="#64748B"
            fontSize="10"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          >
            {formatTimeLabel(timestamps[count - 1])}
          </text>
        </svg>
      </div>
    </div>
  );
};

const SECTION_TABS: Array<{ id: MetricsSectionId; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'cpu', label: 'CPU' },
  { id: 'memory', label: 'Memory' },
  { id: 'disk', label: 'Disk I/O' },
  { id: 'network', label: 'Network' },
];

export const MetricsView: React.FC<MetricsViewProps> = ({
  host,
  phase,
  session,
  disks,
  initialSection,
  onBack,
  onOpenCockpitMetrics,
}) => {
  const [section, setSection] = useState<MetricsSectionId>(initialSection);
  const [samples, setSamples] = useState<DetailedMetricsSample[]>([]);
  const [pcpStatus, setPcpStatus] = useState<PcpStatusInfo>({
    pmcdActive: false,
    pmloggerActive: false,
    checked: false,
  });
  const [sampling, setSampling] = useState(false);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (phase !== 'connected' || !session || !session.isOpen()) return;
    let cancelled = false;

    session.checkPcpStatus().then((status) => {
      if (!cancelled) setPcpStatus(status);
    });

    const pullOnce = async () => {
      if (cancelled || !session.isOpen()) return;
      setSampling(true);
      try {
        const sample = await session.fetchDetailedMetricsSample();
        if (!cancelled) {
          setSamples((prev) => [...prev.slice(-89), sample]);
        }
      } catch {
        // socket close listener handles disconnect state
      } finally {
        if (!cancelled) setSampling(false);
      }
    };

    // Two fast baseline pulls so delta rates populate immediately
    void pullOnce();
    const fastSecond = window.setTimeout(() => {
      if (!cancelled) void pullOnce();
    }, 850);

    const interval = window.setInterval(() => {
      if (!cancelled && document.visibilityState !== 'hidden') {
        void pullOnce();
      }
    }, 2000);

    return () => {
      cancelled = true;
      window.clearTimeout(fastSecond);
      window.clearInterval(interval);
    };
  }, [phase, session, host.id]);

  const latest = samples[samples.length - 1] ?? null;
  const timestamps = useMemo(() => samples.map((s) => s.timestamp), [samples]);

  const showCpu = section === 'all' || section === 'cpu';
  const showMem = section === 'all' || section === 'memory';
  const showDisk = section === 'all' || section === 'disk';
  const showNet = section === 'all' || section === 'network';

  const memTotal = latest?.memTotalBytes ?? 0;
  const memUsedPct = memTotal > 0 ? Math.round(((latest?.memUsedBytes ?? 0) / memTotal) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* Metrics Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Overview"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-[#121821] border border-[#1E293B] text-slate-200 hover:bg-[#192230] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg font-bold tracking-tight text-[#E6EDF3] truncate">
              Metrics &amp; History
            </h1>
            <p className="text-xs font-mono text-slate-400 truncate">
              {host.label} · 2s live stream · {samples.length} samples
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenCockpitMetrics}
          className="min-h-[42px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Globe className="w-4 h-4" />
          <span>Cockpit /metrics</span>
        </button>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex items-center gap-1 p-1 bg-[#121821] border border-[#1E293B] rounded-xl overflow-x-auto no-scrollbar">
        {SECTION_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSection(tab.id)}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              section === tab.id
                ? 'bg-[#1E293B] text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* CPU Breakdown Chart */}
      {showCpu && (
        <section className="rounded-2xl bg-[#121821] border border-[#1E293B] p-4 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-blue-400 shrink-0" />
              <h2 className="text-sm font-semibold text-[#E6EDF3]">CPU Utilization</h2>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-400">
              {latest
                ? `${latest.cpuCores} cores · Load ${latest.loadAvg.map((n) => n.toFixed(2)).join(' / ')}`
                : 'Sampling...'}
            </div>
          </div>

          <InteractiveChart
            timestamps={timestamps}
            maxY={100}
            formatValue={(v) => `${v.toFixed(1)}%`}
            series={[
              {
                id: 'cpu-total',
                label: 'Total',
                color: '#3B82F6',
                fill: 'rgba(59,130,246,0.14)',
                values: samples.map((s) => s.cpuTotalPct),
              },
              {
                id: 'cpu-sys',
                label: 'Sys',
                color: '#F43F5E',
                values: samples.map((s) => s.cpuSystemPct),
              },
              {
                id: 'cpu-iowait',
                label: 'I/O Wait',
                color: '#F59E0B',
                values: samples.map((s) => s.cpuIowaitPct),
              },
            ]}
          />
        </section>
      )}

      {/* Memory & Swap Breakdown Chart */}
      {showMem && (
        <section className="rounded-2xl bg-[#121821] border border-[#1E293B] p-4 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <MemoryStick className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-semibold text-[#E6EDF3]">Memory &amp; Swap</h2>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-400">
              {latest
                ? `${formatBytes(latest.memUsedBytes)} of ${formatBytes(latest.memTotalBytes)} (${memUsedPct}%)`
                : 'Sampling...'}
            </div>
          </div>

          <InteractiveChart
            timestamps={timestamps}
            maxY={memTotal > 0 ? memTotal : undefined}
            formatValue={formatBytes}
            series={[
              {
                id: 'mem-used',
                label: 'Active',
                color: '#10B981',
                fill: 'rgba(16,185,129,0.14)',
                values: samples.map((s) => s.memUsedBytes),
              },
              {
                id: 'mem-cache',
                label: 'Cached',
                color: '#38BDF8',
                values: samples.map((s) => s.memCachedBytes),
              },
              {
                id: 'mem-swap',
                label: 'Swap',
                color: '#A855F7',
                values: samples.map((s) => s.swapUsedBytes),
              },
            ]}
          />

          {latest && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#1E293B] text-xs font-mono tabular-nums">
              <div>
                <div className="text-slate-500">Active</div>
                <div className="text-[#E6EDF3] mt-0.5">{formatBytes(latest.memUsedBytes)}</div>
              </div>
              <div>
                <div className="text-slate-500">Cached</div>
                <div className="text-[#E6EDF3] mt-0.5">{formatBytes(latest.memCachedBytes)}</div>
              </div>
              <div>
                <div className="text-slate-500">Buffers</div>
                <div className="text-[#E6EDF3] mt-0.5">{formatBytes(latest.memBuffersBytes)}</div>
              </div>
              <div>
                <div className="text-slate-500">Swap</div>
                <div className="text-[#E6EDF3] mt-0.5">
                  {latest.swapTotalBytes > 0
                    ? `${formatBytes(latest.swapUsedBytes)} / ${formatBytes(latest.swapTotalBytes)}`
                    : 'Off'}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Disk I/O Chart & Mounts */}
      {showDisk && (
        <section className="rounded-2xl bg-[#121821] border border-[#1E293B] p-4 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-blue-400 shrink-0" />
              <h2 className="text-sm font-semibold text-[#E6EDF3]">Disk I/O Throughput</h2>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-400">
              {latest
                ? `R ${formatRate(latest.diskReadBps)} · W ${formatRate(latest.diskWriteBps)}`
                : 'Sampling...'}
            </div>
          </div>

          <InteractiveChart
            timestamps={timestamps}
            formatValue={formatRate}
            series={[
              {
                id: 'disk-read',
                label: 'Read',
                color: '#3B82F6',
                fill: 'rgba(59,130,246,0.12)',
                values: samples.map((s) => s.diskReadBps),
              },
              {
                id: 'disk-write',
                label: 'Write',
                color: '#F59E0B',
                fill: 'rgba(245,158,11,0.10)',
                values: samples.map((s) => s.diskWriteBps),
              },
            ]}
          />

          {latest && latest.diskDevices.length > 0 && (
            <div className="pt-2 border-t border-[#1E293B] divide-y divide-[#1E293B]/60 text-xs font-mono tabular-nums">
              {latest.diskDevices.map((d) => (
                <div key={d.device} className="py-1.5 flex items-center justify-between gap-3">
                  <span className="text-slate-200">/dev/{d.device}</span>
                  <span className="text-slate-400">
                    R {formatRate(d.readBps)} · W {formatRate(d.writeBps)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {disks.length > 0 && (
            <div className="pt-2 border-t border-[#1E293B] space-y-2.5">
              <div className="text-xs font-medium text-slate-400">Mounted Capacity</div>
              {disks.map((d) => {
                const pct = Math.round((d.usedBytes / Math.max(d.totalBytes, 1)) * 100);
                return (
                  <div key={d.mount} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                      <span className="text-slate-200">{d.mount}</span>
                      <span className="text-slate-400">
                        {formatBytes(d.usedBytes)} / {formatBytes(d.totalBytes)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#0B0F14] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          pct > 88 ? 'bg-rose-500' : pct > 75 ? 'bg-amber-500' : 'bg-blue-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Network Chart */}
      {showNet && (
        <section className="rounded-2xl bg-[#121821] border border-[#1E293B] p-4 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <Network className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-semibold text-[#E6EDF3]">Network Traffic</h2>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-400">
              {latest
                ? `Rx ${formatRate(latest.netRxBps)} · Tx ${formatRate(latest.netTxBps)}`
                : 'Sampling...'}
            </div>
          </div>

          <InteractiveChart
            timestamps={timestamps}
            formatValue={formatRate}
            series={[
              {
                id: 'net-rx',
                label: 'Receive',
                color: '#10B981',
                fill: 'rgba(16,185,129,0.12)',
                values: samples.map((s) => s.netRxBps),
              },
              {
                id: 'net-tx',
                label: 'Transmit',
                color: '#3B82F6',
                fill: 'rgba(59,130,246,0.10)',
                values: samples.map((s) => s.netTxBps),
              },
            ]}
          />

          {latest && latest.netInterfaces.length > 0 && (
            <div className="pt-2 border-t border-[#1E293B] divide-y divide-[#1E293B]/60 text-xs font-mono tabular-nums">
              {latest.netInterfaces.map((iface) => (
                <div key={iface.name} className="py-1.5 flex items-center justify-between gap-3">
                  <span className="text-slate-200">{iface.name}</span>
                  <span className="text-slate-400">
                    Rx {formatRate(iface.rxBps)} · Tx {formatRate(iface.txBps)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Top Resource Processes */}
      {latest && latest.topProcesses.length > 0 && (
        <section className="rounded-2xl bg-[#121821] border border-[#1E293B] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1E293B] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#E6EDF3]">Top Processes</h2>
            {sampling && <RefreshCw className="w-3.5 h-3.5 text-slate-500 animate-spin" />}
          </div>
          <div className="divide-y divide-[#1E293B]/70 font-mono text-xs tabular-nums">
            <div className="px-4 py-2 grid grid-cols-12 text-slate-500">
              <span className="col-span-6">Process</span>
              <span className="col-span-3 text-right">CPU</span>
              <span className="col-span-3 text-right">RAM</span>
            </div>
            {latest.topProcesses.map((proc) => (
              <div
                key={`${proc.pid}-${proc.command}`}
                className="px-4 py-2 grid grid-cols-12 items-center text-slate-200"
              >
                <span className="col-span-6 truncate pr-2">
                  {proc.command}{' '}
                  <span className="text-slate-500">#{proc.pid}</span>
                </span>
                <span className="col-span-3 text-right text-blue-300">
                  {proc.cpuPercent.toFixed(1)}%
                </span>
                <span className="col-span-3 text-right text-emerald-300">
                  {proc.memPercent.toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* PCP History & Direct Cockpit /metrics Card */}
      <section className="rounded-2xl bg-[#121821] border border-[#1E293B] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="text-sm font-semibold text-[#E6EDF3]">
            Cockpit Historical Metrics (PCP)
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            {pcpStatus.checked
              ? pcpStatus.pmloggerActive
                ? 'pmlogger is active on this host. Open Cockpit /metrics in direct WebView to browse long-term hourly charts and system events.'
                : 'Open Cockpit /metrics in direct WebView to view full Cockpit plots or enable PCP history logging.'
              : 'Checking Performance Co-Pilot (pmlogger) status...'}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenCockpitMetrics}
          className="min-h-[44px] px-4 rounded-xl bg-[#0B0F14] border border-[#1E293B] hover:border-blue-500/60 text-slate-100 text-xs font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Globe className="w-4 h-4 text-blue-400" />
          <span>Open Cockpit /metrics</span>
        </button>
      </section>
    </div>
  );
};
