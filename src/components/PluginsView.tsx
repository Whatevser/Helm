import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Layers,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  ZoomIn,
} from 'lucide-react';
import {
  ConnectionPhase,
  DiscoveredPlugin,
  HostConnection,
} from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface PluginsViewProps {
  host: HostConnection;
  phase: ConnectionPhase;
  plugins: DiscoveredPlugin[];
  activePlugin: DiscoveredPlugin | null;
  loadingManifests: boolean;
  onSelectPlugin: (plugin: DiscoveredPlugin | null) => void;
  onTogglePin: (pluginId: string) => void;
  onRefreshManifests: () => void;
  onReconnect: () => void;
}

const SCALE_OPTIONS = [1, 0.85, 0.75, 0.65] as const;

export const PluginsView: React.FC<PluginsViewProps> = ({
  host,
  phase,
  plugins,
  activePlugin,
  loadingManifests,
  onSelectPlugin,
  onTogglePin,
  onRefreshManifests,
  onReconnect,
}) => {
  const [search, setSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState<'all' | 'pinned' | 'menu' | 'tools'>('all');
  const [scaleIdx, setScaleIdx] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  const pinnedSet = useMemo(() => new Set(host.pinnedPluginIds), [host.pinnedPluginIds]);

  const filteredPlugins = useMemo(() => {
    const q = search.trim().toLowerCase();
    return plugins.filter((p) => {
      if (sectionFilter === 'pinned' && !pinnedSet.has(p.id)) return false;
      if (sectionFilter === 'menu' && p.section !== 'menu') return false;
      if (sectionFilter === 'tools' && p.section !== 'tools') return false;
      if (!q) return true;
      return (
        p.label.toLowerCase().includes(q) ||
        p.packageName.toLowerCase().includes(q) ||
        p.path.toLowerCase().includes(q) ||
        p.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [plugins, sectionFilter, pinnedSet, search]);

  // FULL-BLEED UNIVERSAL PLUGIN VIEWPORT
  if (activePlugin) {
    const scale = SCALE_OPTIONS[scaleIdx];
    const inversePct = `${(100 / scale).toFixed(2)}%`;

    return (
      <div className="flex flex-col h-[calc(100dvh-140px)] lg:h-[calc(100dvh-104px)] rounded-2xl bg-[#121821] border border-[#1E293B] overflow-hidden">
        {/* Compact Native Plugin Control Bar */}
        <div className="px-3 py-2 border-b border-[#1E293B] bg-[#0E131B] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => onSelectPlugin(null)}
              aria-label="Back to plugins list"
              className="min-h-[42px] min-w-[42px] rounded-xl bg-[#121821] border border-[#1E293B] text-slate-200 hover:bg-[#192230] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#E6EDF3] truncate">
                {activePlugin.label}
              </div>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                {activePlugin.packageName}/{activePlugin.path}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setScaleIdx((i) => (i + 1) % SCALE_OPTIONS.length)}
              title="Cycle mobile zoom scale"
              className="min-h-[40px] px-2.5 rounded-xl bg-[#121821] border border-[#1E293B] text-xs font-mono text-slate-200 hover:bg-[#192230] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5 text-blue-400" />
              <span>{Math.round(scale * 100)}%</span>
            </button>

            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              aria-label="Reload plugin"
              className="min-h-[40px] min-w-[40px] rounded-xl bg-[#121821] border border-[#1E293B] text-slate-300 hover:text-white hover:bg-[#192230] flex items-center justify-center cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              className="min-h-[40px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
            >
              Switch
            </button>
          </div>
        </div>

        {/* Scaled Direct Plugin Frame (bypasses Cockpit desktop sidebar) */}
        <div className="flex-1 relative overflow-auto bg-[#0B0F14]">
          <div
            style={{
              width: inversePct,
              height: inversePct,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
            <iframe
              key={`${activePlugin.id}-${reloadNonce}`}
              src={activePlugin.url}
              title={activePlugin.label}
              className="w-full h-full border-0 bg-[#0B0F14]"
              allow="clipboard-read; clipboard-write"
            />
          </div>
        </div>

        <BottomSheet
          open={switcherOpen}
          onClose={() => setSwitcherOpen(false)}
          title="Switch Plugin"
          subtitle={`${plugins.length} plugins on ${host.label}`}
        >
          <div className="divide-y divide-[#1E293B]">
            {plugins.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onSelectPlugin(p);
                  setSwitcherOpen(false);
                }}
                className={`w-full min-h-[54px] px-2 py-2.5 flex items-center justify-between gap-3 text-left rounded-xl transition-colors cursor-pointer ${
                  p.id === activePlugin.id
                    ? 'bg-blue-600/15 text-blue-300'
                    : 'hover:bg-[#192230] text-[#E6EDF3]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{p.label}</div>
                  <div className="text-xs font-mono text-slate-400 truncate">
                    {p.packageName} · {p.section}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              </button>
            ))}
          </div>
        </BottomSheet>
      </div>
    );
  }

  // DISCONNECTED / EMPTY STATE
  if (phase !== 'connected' && plugins.length === 0) {
    return (
      <section className="rounded-2xl bg-[#121821] border border-[#1E293B] p-6 text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-[#0B0F14] border border-[#1E293B] flex items-center justify-center text-slate-400">
          <Layers className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#E6EDF3]">
            {phase === 'authenticating' || phase === 'opening-socket'
              ? 'Loading Cockpit Plugin Manifests...'
              : 'Not Connected to Cockpit'}
          </h2>
          <p className="text-sm text-slate-400 max-w-md mx-auto">
            Helm discovers every installed plugin dynamically from your server&apos;s{' '}
            <code className="font-mono text-xs">/cockpit/manifests.json</code> once connected.
          </p>
        </div>
        {phase !== 'authenticating' && phase !== 'opening-socket' && (
          <button
            type="button"
            onClick={onReconnect}
            className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium cursor-pointer"
          >
            Connect to {host.label}
          </button>
        )}
      </section>
    );
  }

  // DYNAMIC PLUGIN DIRECTORY
  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#121821] border border-[#1E293B] rounded-xl w-fit overflow-x-auto max-w-full">
          {(
            [
              { id: 'all', label: `All (${plugins.length})` },
              { id: 'pinned', label: `Pinned (${host.pinnedPluginIds.length})` },
              { id: 'menu', label: 'System' },
              { id: 'tools', label: 'Tools' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSectionFilter(tab.id)}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                sectionFilter === tab.id
                  ? 'bg-[#1E293B] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-1 sm:max-w-md justify-end">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter discovered plugins..."
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-[#121821] border border-[#1E293B] text-sm text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <button
            type="button"
            onClick={onRefreshManifests}
            disabled={loadingManifests}
            aria-label="Refresh plugin manifests"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-[#121821] border border-[#1E293B] text-slate-300 hover:text-white hover:bg-[#192230] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loadingManifests ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <section className="rounded-2xl bg-[#121821] border border-[#1E293B] overflow-hidden divide-y divide-[#1E293B]">
        {loadingManifests && plugins.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            Fetching /cockpit/manifests.json...
          </div>
        ) : filteredPlugins.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            {plugins.length === 0
              ? 'No plugins returned by /cockpit/manifests.json on this host.'
              : 'No plugins match the current filter.'}
          </div>
        ) : (
          filteredPlugins.map((plugin) => {
            const isPinned = pinnedSet.has(plugin.id);
            return (
              <div
                key={plugin.id}
                className="min-h-[68px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#18212E] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onSelectPlugin(plugin)}
                  className="flex-1 min-w-0 flex items-center gap-3.5 text-left cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-xl bg-[#0B0F14] border border-[#1E293B] flex items-center justify-center text-blue-400 shrink-0">
                    <Layers className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#E6EDF3] truncate">
                      {plugin.label}
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-slate-400 truncate">
                      {plugin.packageName} · {plugin.section} · {plugin.path}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onTogglePin(plugin.id)}
                    aria-label={isPinned ? `Unpin ${plugin.label}` : `Pin ${plugin.label}`}
                    className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                      isPinned
                        ? 'text-blue-400 hover:bg-slate-800'
                        : 'text-slate-500 hover:text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    {isPinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectPlugin(plugin)}
                    aria-label={`Open ${plugin.label}`}
                    className="min-h-[44px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
};
