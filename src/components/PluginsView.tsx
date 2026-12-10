import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Globe,
  Layers,
  Menu,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Smartphone,
} from 'lucide-react';
import {
  appendRawWebViewFlag,
  closeNativePlugin,
  execNativePluginAction,
  isNativePluginRuntimeAvailable,
  openNativePlugin,
  reloadNativePlugin,
  setNativePluginOverlayVisible,
  setNativePluginRenderMode,
  subscribeNativeBackPress,
  subscribeNativeDrawerOpen,
  subscribePluginSnapshots,
} from '../lib/pluginRuntime';
import {
  ConnectionPhase,
  DiscoveredPlugin,
  HostConnection,
  NavTabId,
} from '../types/cockpit';
import {
  PluginRenderMode,
  SemanticPluginAction,
  SemanticPluginSnapshot,
} from '../types/semanticPlugin';
import { DownloadItem, DownloadsTriggerButton } from './DownloadsSheet';
import { PluginQuickDrawer } from './PluginQuickDrawer';
import { SemanticPluginRenderer } from './SemanticPluginRenderer';

interface PluginsViewProps {
  host: HostConnection;
  phase: ConnectionPhase;
  plugins: DiscoveredPlugin[];
  activePlugin: DiscoveredPlugin | null;
  loadingManifests: boolean;
  downloads: DownloadItem[];
  downloadsOpen: boolean;
  onOpenDownloads: () => void;
  onSelectPlugin: (plugin: DiscoveredPlugin | null) => void;
  onTogglePin: (pluginId: string) => void;
  onToggleWebView: (pluginId: string) => void;
  onRefreshManifests: () => void;
  onReconnect: () => void;
  onNavigateTab: (tab: NavTabId) => void;
}

export const PluginsView: React.FC<PluginsViewProps> = ({
  host,
  phase,
  plugins,
  activePlugin,
  loadingManifests,
  downloads,
  downloadsOpen,
  onOpenDownloads,
  onSelectPlugin,
  onTogglePin,
  onToggleWebView,
  onRefreshManifests,
  onReconnect,
  onNavigateTab,
}) => {
  const [search, setSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState<'all' | 'pinned' | 'menu' | 'tools'>('all');
  const [renderMode, setRenderMode] = useState<PluginRenderMode>('native');
  const [directWebViewActive, setDirectWebViewActive] = useState(false);
  const [snapshot, setSnapshot] = useState<SemanticPluginSnapshot | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const headerRef = useRef<HTMLDivElement | null>(null);
  const edgeTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const loadedRawRef = useRef(false);

  const nativeRuntime = isNativePluginRuntimeAvailable();
  const pinnedSet = useMemo(() => new Set(host.pinnedPluginIds), [host.pinnedPluginIds]);
  const webViewSet = useMemo(
    () => new Set(host.webViewPluginIds ?? []),
    [host.webViewPluginIds]
  );
  const webViewSetRef = useRef(webViewSet);
  webViewSetRef.current = webViewSet;

  const filteredPlugins = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = plugins.filter((p) => {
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
    const pinned = matched.filter((p) => pinnedSet.has(p.id));
    const unpinned = matched.filter((p) => !pinnedSet.has(p.id));
    return [...pinned, ...unpinned];
  }, [plugins, sectionFilter, pinnedSet, search]);

  const measureHeaderBottom = useCallback(() => {
    const rect = headerRef.current?.getBoundingClientRect();
    return rect && rect.bottom > 40 ? Math.ceil(rect.bottom) : 56;
  }, []);

  // Boot or teardown the dedicated top-level Android plugin WebView
  useEffect(() => {
    if (!activePlugin) {
      setSnapshot(null);
      setDrawerOpen(false);
      setRenderMode('native');
      setDirectWebViewActive(false);
      loadedRawRef.current = false;
      if (nativeRuntime) closeNativePlugin();
      return;
    }

    const startDirectWebView =
      Boolean(activePlugin.forceRawWebView) || webViewSetRef.current.has(activePlugin.id);
    loadedRawRef.current = startDirectWebView;
    setDirectWebViewActive(startDirectWebView);
    setSnapshot(null);
    setRenderMode(startDirectWebView ? 'webview' : 'native');

    if (!nativeRuntime) return;

    const unsubSnap = subscribePluginSnapshots((next) => {
      if (!loadedRawRef.current) {
        setSnapshot(next);
      }
    });
    const unsubDrawer = subscribeNativeDrawerOpen(() => {
      setDrawerOpen(true);
    });

    const targetUrl = startDirectWebView
      ? appendRawWebViewFlag(activePlugin.url)
      : activePlugin.url;
    const initialMode: PluginRenderMode = startDirectWebView ? 'webview' : 'native';

    const timer = window.setTimeout(() => {
      openNativePlugin(targetUrl, measureHeaderBottom(), initialMode);
    }, 16);

    return () => {
      window.clearTimeout(timer);
      unsubSnap();
      unsubDrawer();
      closeNativePlugin();
    };
  }, [activePlugin, nativeRuntime, measureHeaderBottom]);

  // Keep Android WebView overlay Z-order synced when drawer or downloads sheet opens/closes in WebView mode
  useEffect(() => {
    if (!nativeRuntime || !activePlugin) return;
    setNativePluginOverlayVisible(drawerOpen || downloadsOpen);
  }, [drawerOpen, downloadsOpen, nativeRuntime, activePlugin]);

  const handleChangeRenderMode = useCallback(
    (next: PluginRenderMode) => {
      setRenderMode(next);
      if (nativeRuntime && activePlugin) {
        if (next === 'native' && loadedRawRef.current) {
          // Plugin originally bypassed semantic-bridge.js; reload without _helm_raw=1 so bridge mounts
          loadedRawRef.current = false;
          setDirectWebViewActive(false);
          setSnapshot(null);
          openNativePlugin(activePlugin.url, measureHeaderBottom(), 'native');
          return;
        }
        setNativePluginRenderMode(next, measureHeaderBottom());
      }
    },
    [nativeRuntime, activePlugin, measureHeaderBottom]
  );

  const handleAction = useCallback((action: SemanticPluginAction) => {
    execNativePluginAction(action);
  }, []);

  const handleReload = useCallback(() => {
    if (nativeRuntime) {
      setSnapshot(null);
      reloadNativePlugin();
    }
  }, [nativeRuntime]);

  // Handle Android system Back gesture gracefully while inside a plugin
  useEffect(() => {
    if (!nativeRuntime || !activePlugin) return;
    return subscribeNativeBackPress(() => {
      if (drawerOpen) {
        setDrawerOpen(false);
        return;
      }
      if (!loadedRawRef.current && snapshot?.modal) {
        if (snapshot.modal.closeId) {
          execNativePluginAction({ type: 'click', id: snapshot.modal.closeId });
          return;
        }
        const cancelBtn = snapshot.modal.actions.find((a) =>
          /cancel|close|dismiss/i.test(a.label)
        );
        if (cancelBtn) {
          execNativePluginAction({ type: 'click', id: cancelBtn.id });
          return;
        }
      }
      if (renderMode === 'webview' && !loadedRawRef.current) {
        handleChangeRenderMode('native');
        return;
      }
      onSelectPlugin(null);
    });
  }, [
    nativeRuntime,
    activePlugin,
    drawerOpen,
    snapshot,
    renderMode,
    handleChangeRenderMode,
    onSelectPlugin,
  ]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    if (t.clientX <= 28) {
      edgeTouchStartRef.current = { x: t.clientX, y: t.clientY };
    } else {
      edgeTouchStartRef.current = null;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = edgeTouchStartRef.current;
    if (!start || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = Math.abs(t.clientY - start.y);
    if (dx > 52 && dx > dy * 1.4) {
      edgeTouchStartRef.current = null;
      setDrawerOpen(true);
    }
  };

  const handleTouchEnd = () => {
    edgeTouchStartRef.current = null;
  };

  // FULL-SCREEN UNIVERSAL PLUGIN WORKSPACE
  if (activePlugin) {
    return (
      <div
        className="fixed inset-0 z-40 lg:left-64 bg-[#0B0F14] flex flex-col"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        {/* Compact Native Plugin Top Bar (Live WebView mounts strictly below this bar) */}
        <div
          ref={headerRef}
          className="h-[56px] px-3 border-b border-[#1E293B] bg-[#0E131B] flex items-center justify-between gap-2 shrink-0"
        >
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
                {snapshot?.title || activePlugin.label}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400 truncate">
                {snapshot?.statusText ? (
                  <>
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        snapshot.statusTone === 'success'
                          ? 'bg-emerald-400'
                          : snapshot.statusTone === 'error'
                          ? 'bg-rose-400'
                          : snapshot.statusTone === 'warning'
                          ? 'bg-amber-400'
                          : 'bg-slate-400'
                      }`}
                    />
                    <span className="truncate">{snapshot.statusText}</span>
                  </>
                ) : (
                  <span className="truncate">{activePlugin.packageName}</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <DownloadsTriggerButton
              downloads={downloads}
              onClick={onOpenDownloads}
              compact
            />

            {!directWebViewActive && (
              <button
                type="button"
                onClick={() =>
                  handleChangeRenderMode(renderMode === 'native' ? 'webview' : 'native')
                }
                className={`min-h-[40px] px-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  renderMode === 'webview'
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : 'bg-[#121821] border-[#1E293B] text-slate-200 hover:bg-[#192230]'
                }`}
              >
                {renderMode === 'webview' ? (
                  <>
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Native</span>
                  </>
                ) : (
                  <>
                    <Globe className="w-3.5 h-3.5 text-blue-400" />
                    <span>Web</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleReload}
              aria-label="Reload plugin"
              className="min-h-[40px] min-w-[40px] rounded-xl bg-[#121821] border border-[#1E293B] text-slate-300 hover:text-white hover:bg-[#192230] flex items-center justify-center cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open plugin drawer"
              className="min-h-[40px] min-w-[40px] rounded-xl bg-[#121821] border border-[#1E293B] text-slate-300 hover:text-white hover:bg-[#192230] flex items-center justify-center cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Semantic Body (hidden underneath pluginWebView when renderMode === 'webview') */}
        <div className="flex-1 overflow-y-auto px-4 pt-4">
          {!nativeRuntime ? (
            <div className="max-w-md mx-auto my-8 rounded-2xl bg-[#121821] border border-[#1E293B] p-6 text-center space-y-3">
              <div className="w-11 h-11 mx-auto rounded-xl bg-[#0B0F14] border border-[#1E293B] flex items-center justify-center text-blue-400">
                <Smartphone className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-semibold text-[#E6EDF3]">
                Native Android Plugin Engine Required
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Helm runs Cockpit plugins inside a dedicated top-level Android WebView and
                re-renders their controls into native dark mobile cards. Open this server in the
                Android ARM64 APK to use {activePlugin.label}.
              </p>
            </div>
          ) : renderMode === 'native' ? (
            <div className="max-w-3xl mx-auto">
              <SemanticPluginRenderer
                snapshot={snapshot}
                pluginLabel={activePlugin.label}
                onAction={handleAction}
                onSwitchToWebView={() => handleChangeRenderMode('webview')}
              />
            </div>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              Live WebView active
            </div>
          )}
        </div>

        {/* Floating Quick-Switch Button (Native Mode — matched by native Android FAB in WebView mode) */}
        {renderMode === 'native' && !drawerOpen && (
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Quick switch plugin"
            className="fixed bottom-5 right-4 z-40 min-h-[46px] px-4 rounded-full bg-[#121821]/95 border border-blue-500/70 text-[#E6EDF3] text-xs font-medium shadow-xl backdrop-blur-md inline-flex items-center gap-2 hover:bg-[#192230] cursor-pointer"
          >
            <Layers className="w-4 h-4 text-blue-400" />
            <span>Plugins</span>
          </button>
        )}

        {/* Edge-Swipe Quick-Switch Drawer */}
        <PluginQuickDrawer
          open={drawerOpen}
          host={host}
          plugins={plugins}
          activePlugin={activePlugin}
          renderMode={renderMode}
          onClose={() => setDrawerOpen(false)}
          onSelectPlugin={(p) => onSelectPlugin(p)}
          onTogglePin={onTogglePin}
          onToggleWebView={onToggleWebView}
          onChangeRenderMode={handleChangeRenderMode}
          onReloadPlugin={handleReload}
          onExitPlugin={() => onSelectPlugin(null)}
          onNavigateTab={onNavigateTab}
        />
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
            const isWebViewDirect = webViewSet.has(plugin.id);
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
                      {plugin.packageName} · {plugin.section}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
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
                    role="switch"
                    aria-checked={isWebViewDirect}
                    onClick={() => onToggleWebView(plugin.id)}
                    aria-label={
                      isWebViewDirect
                        ? `Disable direct WebView for ${plugin.label}`
                        : `Open ${plugin.label} directly in WebView`
                    }
                    className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-all cursor-pointer ${
                      isWebViewDirect
                        ? 'bg-blue-500/15 border border-blue-500/45 text-blue-400 shadow-[0_0_12px_rgba(59,130,246,0.22)]'
                        : 'border border-transparent text-slate-500 hover:text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <Globe className="w-4 h-4" />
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
