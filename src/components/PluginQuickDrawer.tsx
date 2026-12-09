import React, { useMemo, useState } from 'react';
import {
  Activity,
  FileText,
  Globe,
  Layers,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Server,
  Smartphone,
  Terminal,
  X,
} from 'lucide-react';
import { DiscoveredPlugin, HostConnection, NavTabId } from '../types/cockpit';
import { PluginRenderMode } from '../types/semanticPlugin';

interface PluginQuickDrawerProps {
  open: boolean;
  host: HostConnection;
  plugins: DiscoveredPlugin[];
  activePlugin: DiscoveredPlugin | null;
  renderMode: PluginRenderMode;
  onClose: () => void;
  onSelectPlugin: (plugin: DiscoveredPlugin) => void;
  onTogglePin: (pluginId: string) => void;
  onToggleWebView: (pluginId: string) => void;
  onChangeRenderMode: (mode: PluginRenderMode) => void;
  onReloadPlugin: () => void;
  onExitPlugin: () => void;
  onNavigateTab: (tab: NavTabId) => void;
}

export const PluginQuickDrawer: React.FC<PluginQuickDrawerProps> = ({
  open,
  host,
  plugins,
  activePlugin,
  renderMode,
  onClose,
  onSelectPlugin,
  onTogglePin,
  onToggleWebView,
  onChangeRenderMode,
  onReloadPlugin,
  onExitPlugin,
  onNavigateTab,
}) => {
  const [query, setQuery] = useState('');

  const pinnedSet = useMemo(() => new Set(host.pinnedPluginIds), [host.pinnedPluginIds]);
  const webViewSet = useMemo(
    () => new Set(host.webViewPluginIds ?? []),
    [host.webViewPluginIds]
  );

  const sortedFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = plugins.filter((p) => {
      if (!q) return true;
      return (
        p.label.toLowerCase().includes(q) ||
        p.packageName.toLowerCase().includes(q) ||
        p.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
    return [
      ...list.filter((p) => pinnedSet.has(p.id)),
      ...list.filter((p) => !pinnedSet.has(p.id)),
    ];
  }, [plugins, pinnedSet, query]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Plugin Switcher">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-xs"
        onClick={onClose}
      />

      {/* Left Slide-Over Drawer */}
      <aside className="relative z-10 w-[86vw] max-w-[340px] h-full bg-[#0E131B] border-r border-[#1E293B] flex flex-col shadow-2xl">
        {/* Drawer Header */}
        <div className="px-4 py-3.5 border-b border-[#1E293B] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#E6EDF3] truncate">{host.label}</div>
            <div className="text-[11px] font-mono text-slate-400 truncate">
              {plugins.length} installed {plugins.length === 1 ? 'plugin' : 'plugins'}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-[#121821] border border-[#1E293B] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Active Plugin Controls */}
        {activePlugin && (
          <div className="p-3.5 border-b border-[#1E293B] bg-[#121821]/60 space-y-2.5">
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0F14] border border-[#1E293B]">
              <button
                type="button"
                onClick={() => {
                  onChangeRenderMode('native');
                  onClose();
                }}
                className={`min-h-[38px] rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                  renderMode === 'native'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Native UI</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeRenderMode('webview');
                  onClose();
                }}
                className={`min-h-[38px] rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                  renderMode === 'webview'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Live WebView</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onReloadPlugin();
                  onClose();
                }}
                className="min-h-[38px] px-3 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-xs font-medium text-slate-200 hover:bg-[#192230] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reload</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onExitPlugin();
                  onClose();
                }}
                className="min-h-[38px] px-3 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-xs font-medium text-slate-200 hover:bg-[#192230] cursor-pointer"
              >
                All Plugins
              </button>
            </div>
          </div>
        )}

        {/* Filter Input */}
        <div className="p-3 border-b border-[#1E293B]">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Switch plugin..."
              className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {/* Scrollable Plugin List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#1E293B]/70">
          {sortedFiltered.map((p) => {
            const isCurrent = activePlugin?.id === p.id;
            const isPinned = pinnedSet.has(p.id);
            const isWebViewDirect = webViewSet.has(p.id);
            return (
              <div
                key={p.id}
                className={`px-3 py-2 flex items-center justify-between gap-2 ${
                  isCurrent ? 'bg-blue-600/15' : 'hover:bg-[#161F2C]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectPlugin(p);
                    onClose();
                  }}
                  className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3 text-left cursor-pointer"
                >
                  <div
                    className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                      isCurrent
                        ? 'bg-blue-600/20 border-blue-500/50 text-blue-300'
                        : 'bg-[#0B0F14] border-[#1E293B] text-slate-400'
                    }`}
                  >
                    <Layers className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div
                      className={`text-sm font-medium truncate ${
                        isCurrent ? 'text-blue-300' : 'text-[#E6EDF3]'
                      }`}
                    >
                      {p.label}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {p.packageName}
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onTogglePin(p.id)}
                    aria-label={isPinned ? `Unpin ${p.label}` : `Pin ${p.label}`}
                    className={`min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center cursor-pointer ${
                      isPinned ? 'text-blue-400' : 'text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isWebViewDirect}
                    onClick={() => onToggleWebView(p.id)}
                    aria-label={
                      isWebViewDirect
                        ? `Disable direct WebView for ${p.label}`
                        : `Open ${p.label} directly in WebView`
                    }
                    className={`min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                      isWebViewDirect
                        ? 'bg-blue-500/15 border border-blue-500/40 text-blue-400'
                        : 'border border-transparent text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Core App Views Footer */}
        <div className="p-2.5 border-t border-[#1E293B] bg-[#0B0F14] grid grid-cols-4 gap-1">
          {(
            [
              { id: 'overview', label: 'Overview', icon: <Activity className="w-4 h-4" /> },
              { id: 'logs', label: 'Logs', icon: <FileText className="w-4 h-4" /> },
              { id: 'terminal', label: 'Shell', icon: <Terminal className="w-4 h-4" /> },
              { id: 'hosts', label: 'Servers', icon: <Server className="w-4 h-4" /> },
            ] as const
          ).map((nav) => (
            <button
              key={nav.id}
              type="button"
              onClick={() => {
                onExitPlugin();
                onNavigateTab(nav.id);
                onClose();
              }}
              className="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-1 text-slate-400 hover:text-white hover:bg-[#121821] cursor-pointer"
            >
              {nav.icon}
              <span className="text-[10px] font-medium">{nav.label}</span>
            </button>
          ))}
        </div>
      </aside>
    </div>
  );
};
