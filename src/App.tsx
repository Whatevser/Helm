import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  FileText,
  Layers,
  RefreshCw,
  Search,
  Server,
  Terminal,
  WifiOff,
} from 'lucide-react';
import {
  DownloadItem,
  DownloadsSheet,
  DownloadsTriggerButton,
} from './components/DownloadsSheet';
import { HostConnectionForm, HostEditorSheet } from './components/HostEditorSheet';
import { HostSwitcherSheet } from './components/HostSwitcherSheet';
import { HostsView } from './components/HostsView';
import { JournalLogsView } from './components/JournalLogsView';
import { MetricsView } from './components/MetricsView';
import { OverviewView } from './components/OverviewView';
import { PluginsView } from './components/PluginsView';
import { QuickJumpSheet } from './components/QuickJumpSheet';
import { TerminalView } from './components/TerminalView';
import {
  authenticateCockpitHost,
  buildCockpitMetricsPlugin,
  clearNativeBridgeSession,
  CockpitSocketSession,
  discoverCockpitPlugins,
  getActiveAndroidBridge,
  getNativePersistentSessionState,
  isAndroidBatteryUnrestricted,
  NativePersistentSessionState,
  probeNativePersistentSession,
  requestAndroidBatteryUnrestricted,
  setNativeDownloadKeepAlive,
  subscribeNativeLifecycle,
} from './lib/cockpitClient';
import {
  clearLegacyDemoStorage,
  loadHostsFromVault,
  saveHostsToVault,
} from './lib/credentialVault';
import {
  cancelNativeDownload,
  closeNativePlugin,
  openNativeDownloadedFile,
  subscribeNotificationTaps,
  subscribePluginDownloads,
} from './lib/pluginRuntime';
import {
  DiscoveredPlugin,
  HostConnection,
  LiveJournalEntry,
  LiveSystemSnapshot,
  MetricsSectionId,
  NavTabId,
  SessionDiagnostic,
} from './types/cockpit';

const NAV_ITEMS: { id: NavTabId; label: string; mobileLabel: string; icon: React.ReactNode }[] = [
  { id: 'overview', label: 'Overview', mobileLabel: 'Overview', icon: <Activity className="w-5 h-5" /> },
  { id: 'plugins', label: 'Plugins', mobileLabel: 'Plugins', icon: <Layers className="w-5 h-5" /> },
  { id: 'logs', label: 'Logs', mobileLabel: 'Logs', icon: <FileText className="w-5 h-5" /> },
  { id: 'terminal', label: 'Terminal', mobileLabel: 'Shell', icon: <Terminal className="w-5 h-5" /> },
  { id: 'hosts', label: 'Servers', mobileLabel: 'Servers', icon: <Server className="w-5 h-5" /> },
];

type WsNoticeState =
  | { kind: 'reconnecting'; attempt: number; reason?: string }
  | { kind: 'reconnected'; hostLabel: string }
  | null;

const RECONNECT_DELAYS_MS = [2000, 4000, 8000, 12000, 15000];

export default function App() {
  const [vaultReady, setVaultReady] = useState(false);
  const [hosts, setHosts] = useState<HostConnection[]>([]);
  const [activeHostId, setActiveHostId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTabId>('overview');

  const [diagnostic, setDiagnostic] = useState<SessionDiagnostic>({ phase: 'idle' });
  const [plugins, setPlugins] = useState<DiscoveredPlugin[]>([]);
  const [loadingManifests, setLoadingManifests] = useState(false);
  const [activePlugin, setActivePlugin] = useState<DiscoveredPlugin | null>(null);

  const [metrics, setMetrics] = useState<LiveSystemSnapshot | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [memHistory, setMemHistory] = useState<number[]>([]);
  const [metricsOpen, setMetricsOpen] = useState(false);
  const [metricsSection, setMetricsSection] = useState<MetricsSectionId>('all');

  const [journalEntries, setJournalEntries] = useState<LiveJournalEntry[]>([]);
  const [journalLoading, setJournalLoading] = useState(false);
  const [journalPriority, setJournalPriority] = useState<string>('all');

  const [hostSwitcherOpen, setHostSwitcherOpen] = useState(false);
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<HostConnection | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [wsNotice, setWsNotice] = useState<WsNoticeState>(null);
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [shellMounted, setShellMounted] = useState(false);
  const [connectNonce, setConnectNonce] = useState(0);
  const [batteryUnrestricted, setBatteryUnrestricted] = useState<boolean | null>(() =>
    isAndroidBatteryUnrestricted()
  );
  const [nativeSessionState, setNativeSessionState] = useState<NativePersistentSessionState | null>(
    () => getNativePersistentSessionState()
  );
  const isNativeAndroid = useMemo(() => Boolean(getActiveAndroidBridge()), []);

  const sessionRef = useRef<CockpitSocketSession | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const connectingRef = useRef(false);
  const hadConnectedRef = useRef(false);
  const authFailedRef = useRef(false);
  const reconnectAttemptRef = useRef(0);
  const pluginsCountRef = useRef(0);
  const triggerReconnectRef = useRef<(() => void) | null>(null);
  const handleResumeRef = useRef<(() => void) | null>(null);

  const activeHost = useMemo(
    () => hosts.find((h) => h.id === activeHostId) ?? hosts[0] ?? null,
    [hosts, activeHostId]
  );

  const activeHostRef = useRef<HostConnection | null>(activeHost);
  activeHostRef.current = activeHost;
  pluginsCountRef.current = plugins.length;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2800);
  }, []);

  // Load saved hosts from on-device encrypted vault on startup
  useEffect(() => {
    clearLegacyDemoStorage();
    loadHostsFromVault()
      .then((saved) => {
        setHosts(saved);
        if (saved.length > 0) {
          setActiveHostId(saved[0].id);
        }
      })
      .finally(() => setVaultReady(true));
  }, []);

  // Keyboard Ctrl+K / Cmd+K Quick Jump
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickJumpOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Subscribe to native Android file downloads (with live progress) triggered inside Cockpit plugins
  useEffect(() => {
    const unsub = subscribePluginDownloads((event) => {
      const id = event.id || `${event.filename}-${Date.now()}`;
      setDownloads((prev) => {
        const idx = prev.findIndex((d) => d.id === id);
        const existing = idx >= 0 ? prev[idx] : null;
        const nextItem: DownloadItem = {
          id,
          filename: event.filename || existing?.filename || 'download',
          mimeType: event.mimeType || existing?.mimeType,
          contentUri: event.contentUri || existing?.contentUri,
          status: event.status,
          bytesReceived:
            typeof event.bytesReceived === 'number'
              ? event.bytesReceived
              : existing?.bytesReceived ?? 0,
          totalBytes:
            typeof event.totalBytes === 'number' && event.totalBytes > 0
              ? event.totalBytes
              : existing?.totalBytes ?? -1,
          speedBps: typeof event.speedBps === 'number' ? event.speedBps : 0,
          error: event.error,
          updatedAt: Date.now(),
        };
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = nextItem;
          return copy;
        }
        return [nextItem, ...prev].slice(0, 30);
      });

      if (event.status === 'completed') {
        showToast(`Saved ${event.filename}`);
      } else if (event.status === 'error') {
        showToast(`Download failed: ${event.filename}`);
      }
    });
    return unsub;
  }, [showToast]);

  // Keep Shell mounted once opened for the current host so background commands stay alive across tabs
  useEffect(() => {
    if (activeTab === 'terminal') {
      setShellMounted(true);
    }
  }, [activeTab]);

  useEffect(() => {
    setShellMounted(false);
  }, [activeHost?.id]);

  const refreshNativeStatus = useCallback(() => {
    setBatteryUnrestricted(isAndroidBatteryUnrestricted());
    setNativeSessionState(getNativePersistentSessionState());
  }, []);

  // Subscribe to native Android Activity resume and real upstream persistent session events
  useEffect(() => {
    return subscribeNativeLifecycle({
      onResumed: () => {
        refreshNativeStatus();
        handleResumeRef.current?.();
      },
      onSessionState: (ev) => {
        setNativeSessionState(getNativePersistentSessionState() ?? {
          state: ev.state,
          hostLabel: ev.hostLabel,
          clientAttached: false,
          lastInboundAgoMs: -1,
          reason: ev.reason,
        });
        if (ev.state === 'disconnected') {
          sessionRef.current?.handleNativeUpstreamDropped(
            ev.reason || 'Cockpit connection lost'
          );
        }
      },
    });
  }, [refreshNativeStatus]);

  // Route Android notification taps (Shell preview -> Shell tab, Downloads -> Downloads sheet, Disconnected -> Reconnect)
  useEffect(() => {
    return subscribeNotificationTaps((target) => {
      if (target === 'terminal') {
        setActivePlugin(null);
        closeNativePlugin();
        setMetricsOpen(false);
        setDownloadsOpen(false);
        setShellMounted(true);
        setActiveTab('terminal');
      } else if (target === 'downloads') {
        setDownloadsOpen(true);
      } else if (target === 'reconnect') {
        setActivePlugin(null);
        closeNativePlugin();
        handleResumeRef.current?.();
      }
    });
  }, []);

  // Keep foreground service active during file transfers; Cockpit session keep-alive
  // is driven directly by the native persistent WebSocket socket state.
  const hasActiveDownload = useMemo(
    () => downloads.some((d) => d.status === 'started' || d.status === 'progress'),
    [downloads]
  );

  useEffect(() => {
    setNativeDownloadKeepAlive(hasActiveDownload, activeHost?.label || 'Cockpit');
  }, [hasActiveDownload, activeHost?.label]);

  useEffect(() => {
    return () => {
      setNativeDownloadKeepAlive(false);
    };
  }, []);

  const persistHosts = useCallback(async (next: HostConnection[]) => {
    setHosts(next);
    try {
      await saveHostsToVault(next);
    } catch {
      // ignore vault write failure in restricted storage modes
    }
  }, []);

  const pollMetricsOnce = useCallback(async () => {
    const sock = sessionRef.current;
    if (!sock || !sock.isOpen()) return;
    try {
      const snap = await sock.fetchLiveMetrics();
      setMetrics(snap);
      if (snap.cpuPercent !== null) {
        setCpuHistory((prev) => [...prev.slice(-19), snap.cpuPercent as number]);
      }
      if (snap.memTotalBytes > 0) {
        const memPct = Math.round((snap.memUsedBytes / snap.memTotalBytes) * 100);
        setMemHistory((prev) => [...prev.slice(-19), memPct]);
      }
    } catch {
      // socket close listener handles disconnect diagnostics
    }
  }, []);

  const loadJournal = useCallback(async (priorityOverride?: string) => {
    const sock = sessionRef.current;
    if (!sock || !sock.isOpen()) return;
    setJournalLoading(true);
    try {
      const list = await sock.fetchLiveJournal({
        priority: priorityOverride ?? journalPriority,
        limit: 120,
      });
      setJournalEntries(list);
    } catch {
      // ignore transient command error
    } finally {
      setJournalLoading(false);
    }
  }, [journalPriority]);

  // Connect live Cockpit session whenever activeHost or connectNonce changes,
  // with automatic keepalive-backed reconnect and in-app status notifications
  useEffect(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }

    sessionRef.current?.close();
    sessionRef.current = null;
    clearNativeBridgeSession();
    connectingRef.current = false;
    hadConnectedRef.current = false;
    authFailedRef.current = false;
    reconnectAttemptRef.current = 0;
    triggerReconnectRef.current = null;

    setWsNotice(null);
    setMetrics(null);
    setCpuHistory([]);
    setMemHistory([]);
    setMetricsOpen(false);
    setPlugins([]);
    setActivePlugin(null);
    setJournalEntries([]);

    const initialHost = activeHostRef.current;
    if (!initialHost) {
      setDiagnostic({ phase: 'idle' });
      return;
    }

    let cancelled = false;

    const clearRetryTimer = () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };

    const scheduleAutoReconnect = (reason?: string) => {
      if (cancelled || authFailedRef.current) return;
      clearRetryTimer();
      const nextAttempt = reconnectAttemptRef.current + 1;
      reconnectAttemptRef.current = nextAttempt;
      const delayMs =
        RECONNECT_DELAYS_MS[Math.min(nextAttempt - 1, RECONNECT_DELAYS_MS.length - 1)];

      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      setWsNotice({ kind: 'reconnecting', attempt: nextAttempt, reason });

      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        if (!cancelled) {
          void connectHost(true);
        }
      }, delayMs);
    };

    const connectHost = async (isAutoReconnect: boolean) => {
      const host = activeHostRef.current;
      if (cancelled || connectingRef.current || !host) return;
      connectingRef.current = true;
      clearRetryTimer();

      if (!isAutoReconnect) {
        setDiagnostic({ phase: 'authenticating' });
      }

      const auth = await authenticateCockpitHost(host);
      if (cancelled) {
        connectingRef.current = false;
        return;
      }

      if (!auth.ok) {
        connectingRef.current = false;
        const isPermanentAuthError = auth.httpStatus === 401 || auth.httpStatus === 403;
        if (isPermanentAuthError) {
          authFailedRef.current = true;
          setWsNotice(null);
        }

        setDiagnostic({
          phase: 'error',
          transportMode: auth.transportMode,
          errorTitle: auth.errorTitle,
          errorDetail: auth.errorDetail,
          resolvedHttpUrl: auth.resolvedHttpUrl,
          resolvedWsUrl: auth.resolvedWsUrl,
        });

        if (!isPermanentAuthError && (isAutoReconnect || hadConnectedRef.current)) {
          scheduleAutoReconnect(auth.errorDetail || auth.errorTitle);
        }
        return;
      }

      if (!isAutoReconnect) {
        setDiagnostic({
          phase: 'opening-socket',
          transportMode: auth.transportMode,
          cockpitVersion: auth.cockpitVersion,
          loggedInUser: auth.loggedInUser,
          resolvedHttpUrl: auth.resolvedHttpUrl,
          resolvedWsUrl: auth.resolvedWsUrl,
        });
      }

      if (!isAutoReconnect || pluginsCountRef.current === 0) {
        setLoadingManifests(true);
        discoverCockpitPlugins(host)
          .then((discovered) => {
            if (!cancelled) setPlugins(discovered);
          })
          .finally(() => {
            if (!cancelled) setLoadingManifests(false);
          });
      }

      sessionRef.current?.close();
      const sock = new CockpitSocketSession();
      sessionRef.current = sock;

      try {
        await sock.connect(host, {
          onClose: (reason, wasManual) => {
            if (cancelled || wasManual || sessionRef.current !== sock) return;
            sessionRef.current = null;
            refreshNativeStatus();
            setDiagnostic((prev) =>
              prev.phase === 'connected'
                ? {
                    ...prev,
                    phase: 'error',
                    errorTitle: 'Cockpit Socket Disconnected',
                    errorDetail: reason || 'WebSocket connection was closed by the server.',
                  }
                : prev
            );
            // If disconnected while backgrounded, keep truthful disconnected state and reconnect on open
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
              clearRetryTimer();
              setWsNotice(null);
              return;
            }
            if (hadConnectedRef.current && !authFailedRef.current) {
              scheduleAutoReconnect(reason || 'WebSocket connection lost');
            }
          },
          onError: (msg) => {
            if (cancelled || sessionRef.current !== sock) return;
            if (!hadConnectedRef.current) {
              setDiagnostic((prev) => ({
                ...prev,
                phase: 'error',
                errorTitle: 'Cockpit WebSocket Error',
                errorDetail: msg,
              }));
            }
          },
        });

        connectingRef.current = false;

        if (cancelled) {
          sock.close();
          return;
        }

        const wasRecovered =
          hadConnectedRef.current && (isAutoReconnect || reconnectAttemptRef.current > 0);
        hadConnectedRef.current = true;
        reconnectAttemptRef.current = 0;

        setDiagnostic({
          phase: 'connected',
          transportMode: auth.transportMode,
          cockpitVersion: auth.cockpitVersion,
          loggedInUser: auth.loggedInUser,
          resolvedHttpUrl: auth.resolvedHttpUrl,
          resolvedWsUrl: auth.resolvedWsUrl,
        });

        if (wasRecovered) {
          setWsNotice({ kind: 'reconnected', hostLabel: host.label });
          if (noticeTimerRef.current !== null) {
            window.clearTimeout(noticeTimerRef.current);
          }
          noticeTimerRef.current = window.setTimeout(() => {
            noticeTimerRef.current = null;
            setWsNotice((curr) => (curr?.kind === 'reconnected' ? null : curr));
          }, 3200);
        } else {
          setWsNotice(null);
        }

        // Take two fast initial CPU samples so CPU % appears right away
        await pollMetricsOnce();
        window.setTimeout(() => {
          if (!cancelled) pollMetricsOnce();
        }, 900);
      } catch (err) {
        connectingRef.current = false;
        if (cancelled) return;
        const msg =
          err instanceof Error ? err.message : 'Unable to establish Cockpit bridge.';
        setDiagnostic({
          phase: 'error',
          transportMode: auth.transportMode,
          cockpitVersion: auth.cockpitVersion,
          resolvedHttpUrl: auth.resolvedHttpUrl,
          resolvedWsUrl: auth.resolvedWsUrl,
          errorTitle: 'Failed to Open /cockpit/socket',
          errorDetail: msg,
        });
        if (isAutoReconnect || hadConnectedRef.current) {
          if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
            scheduleAutoReconnect(msg);
          }
        }
      } finally {
        refreshNativeStatus();
      }
    };

    triggerReconnectRef.current = () => {
      if (cancelled || authFailedRef.current || connectingRef.current) return;
      clearRetryTimer();
      void connectHost(true);
    };

    const handleResumeOrOnline = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') return;
      refreshNativeStatus();
      const host = activeHostRef.current;
      const sock = sessionRef.current;

      // Case 1: WebView socket detached while backgrounded, but native upstream Cockpit session stayed alive
      if (sock?.isDetachedNativeAlive() && host) {
        void sock.reattachIfDetached(host).then((reattached) => {
          if (cancelled) return;
          refreshNativeStatus();
          if (reattached) {
            void pollMetricsOnce();
          } else if (hadConnectedRef.current && !authFailedRef.current && !connectingRef.current) {
            triggerReconnectRef.current?.();
          }
        });
        return;
      }

      // Case 2: WebView socket still appears open — verify native upstream didn't drop while backgrounded
      if (sock?.isOpen()) {
        const nativeState = getNativePersistentSessionState();
        if (nativeState && nativeState.state === 'disconnected') {
          sock.handleNativeUpstreamDropped(
            nativeState.reason || 'Cockpit connection lost while in background'
          );
          if (hadConnectedRef.current && !authFailedRef.current && !connectingRef.current) {
            triggerReconnectRef.current?.();
          }
          return;
        }
        probeNativePersistentSession();
        sock.sendPingNow();
        return;
      }

      // Case 3: Session dropped in background -> reconnect immediately on open
      if (hadConnectedRef.current && !authFailedRef.current && !connectingRef.current) {
        triggerReconnectRef.current?.();
      }
    };

    handleResumeRef.current = handleResumeOrOnline;
    document.addEventListener('visibilitychange', handleResumeOrOnline);
    window.addEventListener('online', handleResumeOrOnline);

    void connectHost(false);

    return () => {
      cancelled = true;
      handleResumeRef.current = null;
      document.removeEventListener('visibilitychange', handleResumeOrOnline);
      window.removeEventListener('online', handleResumeOrOnline);
      clearRetryTimer();
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      triggerReconnectRef.current = null;
      connectingRef.current = false;
      sessionRef.current?.close();
      sessionRef.current = null;
    };
  }, [activeHost?.id, connectNonce, pollMetricsOnce, refreshNativeStatus]);

  // Poll live metrics every 4 seconds while connected and viewing Overview
  useEffect(() => {
    if (diagnostic.phase !== 'connected' || activeTab !== 'overview' || metricsOpen) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      pollMetricsOnce();
    }, 4000);
    return () => window.clearInterval(interval);
  }, [diagnostic.phase, activeTab, metricsOpen, pollMetricsOnce]);

  // Load real journal logs whenever entering Logs tab or changing priority
  useEffect(() => {
    if (diagnostic.phase === 'connected' && activeTab === 'logs') {
      loadJournal();
    }
  }, [diagnostic.phase, activeTab, journalPriority, loadJournal]);

  const handleSaveHost = async (savedHost: HostConnection) => {
    const exists = hosts.some((h) => h.id === savedHost.id);
    const next = exists
      ? hosts.map((h) => (h.id === savedHost.id ? savedHost : h))
      : [...hosts, savedHost];

    await persistHosts(next);
    setActiveHostId(savedHost.id);
    setActiveTab('overview');
    setConnectNonce((n) => n + 1);
    showToast(exists ? `Updated ${savedHost.label}` : `Saved ${savedHost.label}`);
  };

  const handleDeleteHost = async (id: string) => {
    const remaining = hosts.filter((h) => h.id !== id);
    await persistHosts(remaining);
    if (activeHostId === id) {
      setActiveHostId(remaining[0]?.id ?? null);
    }
    showToast('Server removed');
  };

  const handleTogglePin = async (pluginId: string) => {
    if (!activeHost) return;
    const pinned = activeHost.pinnedPluginIds.includes(pluginId)
      ? activeHost.pinnedPluginIds.filter((id) => id !== pluginId)
      : [...activeHost.pinnedPluginIds, pluginId];
    const next = hosts.map((h) =>
      h.id === activeHost.id ? { ...h, pinnedPluginIds: pinned } : h
    );
    await persistHosts(next);
  };

  const handleToggleWebViewPlugin = async (pluginId: string) => {
    if (!activeHost) return;
    const current = activeHost.webViewPluginIds ?? [];
    const updated = current.includes(pluginId)
      ? current.filter((id) => id !== pluginId)
      : [...current, pluginId];
    const next = hosts.map((h) =>
      h.id === activeHost.id ? { ...h, webViewPluginIds: updated } : h
    );
    await persistHosts(next);
  };

  const handleRefreshManifests = async () => {
    if (!activeHost) return;
    setLoadingManifests(true);
    try {
      const discovered = await discoverCockpitPlugins(activeHost);
      setPlugins(discovered);
      showToast(`Discovered ${discovered.length} plugins`);
    } finally {
      setLoadingManifests(false);
    }
  };

  const handlePowerAction = async (action: 'reboot' | 'poweroff') => {
    const sock = sessionRef.current;
    if (!sock || !sock.isOpen()) return;
    try {
      await sock.triggerPower(action);
      showToast(action === 'reboot' ? 'Reboot command sent' : 'Power off command sent');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Power command failed');
    }
  };

  const openPlugin = (plugin: DiscoveredPlugin) => {
    setMetricsOpen(false);
    setActivePlugin(plugin);
    setActiveTab('plugins');
  };

  if (!vaultReady) {
    return (
      <div className="min-h-dvh bg-[#0B0F14] flex items-center justify-center text-sm text-slate-400">
        Unlocking device vault...
      </div>
    );
  }

  // FIRST-RUN ZERO STATE: No servers saved yet -> Direct Connect Screen (zero fake data)
  if (!activeHost) {
    return (
      <div className="min-h-dvh bg-[#0B0F14] text-[#E6EDF3] flex flex-col items-center justify-center px-4 py-10">
        <div className="w-full max-w-lg space-y-6">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="Helm" className="w-10 h-10 rounded-xl" />
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-white">
                Helm for Cockpit
              </h1>
              <p className="text-sm text-slate-400">
                Connect your Linux server directly or via an authenticated HTTPS proxy
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-[#121821] border border-[#1E293B] p-5">
            <HostConnectionForm onSave={handleSaveHost} submitLabel="Connect Server" />
          </div>
        </div>
      </div>
    );
  }

  const pageTitle =
    activeTab === 'overview' && metricsOpen
      ? 'Metrics & History'
      : NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Overview';

  return (
    <div className="min-h-dvh flex bg-[#0B0F14] text-[#E6EDF3]">
      {/* Desktop Navigation Rail */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-[#1E293B] bg-[#0E131B] z-30">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-[#1E293B]">
          <img src="/icon.svg" alt="Helm" className="w-7 h-7 rounded-lg shrink-0" />
          <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap">
            Helm
          </span>
        </div>

        {/* Active Host Switcher */}
        <div className="p-4 border-b border-[#1E293B]">
          <button
            type="button"
            onClick={() => setHostSwitcherOpen(true)}
            className="w-full min-h-[56px] px-3.5 py-2.5 rounded-xl bg-[#121821] border border-[#1E293B] hover:border-blue-500/60 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#E6EDF3] truncate">
                {activeHost.label}
              </div>
              <div className="text-xs font-mono text-slate-400 truncate">
                {activeHost.protocol}://{activeHost.hostname}:{activeHost.port}
                {activeHost.proxy.enabled ? ' · proxy' : ''}
              </div>
            </div>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        </div>

        <nav aria-label="Main navigation" className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id !== 'plugins') setActivePlugin(null);
                  setMetricsOpen(false);
                  setActiveTab(item.id);
                }}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:bg-[#161F2C] hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#1E293B]">
          <button
            type="button"
            onClick={() => setQuickJumpOpen(true)}
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#121821] border border-[#1E293B] text-xs text-slate-300 flex items-center justify-between hover:border-slate-700 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Search className="w-4 h-4" />
              <span>Quick Jump</span>
            </span>
            <kbd className="font-mono text-[11px] text-slate-500">Ctrl K</kbd>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        <header className="sticky top-0 z-30 h-[52px] lg:h-16 px-4 lg:px-8 border-b border-[#1E293B] bg-[#0B0F14]/90 backdrop-blur-md flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setHostSwitcherOpen(true)}
            className="lg:hidden min-h-[44px] -ml-1.5 px-2 rounded-xl flex items-center gap-2 text-left min-w-0 cursor-pointer"
          >
            <img src="/icon.svg" alt="Helm" className="w-6 h-6 rounded-md shrink-0" />
            <span className="font-display text-base font-semibold text-white truncate">
              {activeHost.label}
            </span>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </button>

          <div className="hidden lg:flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 truncate">{activeHost.label}</span>
            <span className="text-slate-600" aria-hidden="true">/</span>
            <span className="font-semibold text-[#E6EDF3] whitespace-nowrap">{pageTitle}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <DownloadsTriggerButton
              downloads={downloads}
              onClick={() => setDownloadsOpen(true)}
            />
            <button
              type="button"
              onClick={() => setQuickJumpOpen(true)}
              aria-label="Open Quick Jump"
              className="min-h-[44px] min-w-[44px] lg:px-3.5 rounded-xl bg-[#121821] border border-[#1E293B] text-slate-200 hover:bg-[#192230] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0"
            >
              <Search className="w-4 h-4" />
              <span className="hidden lg:inline text-xs font-medium whitespace-nowrap">
                Quick Jump
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 lg:px-8 pt-5 pb-24 lg:pb-10">
          {activeTab === 'overview' &&
            (metricsOpen ? (
              <MetricsView
                host={activeHost}
                phase={diagnostic.phase}
                session={sessionRef.current}
                disks={metrics?.disks ?? []}
                initialSection={metricsSection}
                onBack={() => setMetricsOpen(false)}
                onOpenCockpitMetrics={() => {
                  setMetricsOpen(false);
                  openPlugin(buildCockpitMetricsPlugin(activeHost, plugins));
                }}
              />
            ) : (
              <OverviewView
                host={activeHost}
                diagnostic={diagnostic}
                metrics={metrics}
                cpuHistory={cpuHistory}
                memHistory={memHistory}
                plugins={plugins}
                onRefreshNow={pollMetricsOnce}
                onReconnect={() => setConnectNonce((n) => n + 1)}
                onEditHost={() => {
                  setEditingHost(activeHost);
                  setEditorOpen(true);
                }}
                onOpenMetrics={(section) => {
                  setMetricsSection(section);
                  setMetricsOpen(true);
                }}
                onOpenPlugin={openPlugin}
                onToggleWebView={handleToggleWebViewPlugin}
                onOpenTab={(tab) => {
                  setMetricsOpen(false);
                  setActiveTab(tab);
                }}
                onPowerAction={handlePowerAction}
              />
            ))}

          {activeTab === 'plugins' && (
            <PluginsView
              host={activeHost}
              phase={diagnostic.phase}
              plugins={plugins}
              activePlugin={activePlugin}
              loadingManifests={loadingManifests}
              downloads={downloads}
              downloadsOpen={downloadsOpen}
              onOpenDownloads={() => setDownloadsOpen(true)}
              onSelectPlugin={setActivePlugin}
              onTogglePin={handleTogglePin}
              onToggleWebView={handleToggleWebViewPlugin}
              onRefreshManifests={handleRefreshManifests}
              onReconnect={() => setConnectNonce((n) => n + 1)}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'logs' && (
            <JournalLogsView
              host={activeHost}
              phase={diagnostic.phase}
              entries={journalEntries}
              loading={journalLoading}
              priority={journalPriority}
              onChangePriority={(p) => setJournalPriority(p)}
              onRefresh={() => loadJournal()}
              onReconnect={() => setConnectNonce((n) => n + 1)}
            />
          )}

          {(shellMounted || activeTab === 'terminal') && (
            <div className={activeTab === 'terminal' ? '' : 'hidden'}>
              <TerminalView
                host={activeHost}
                phase={diagnostic.phase}
                session={sessionRef.current}
                onReconnect={() => setConnectNonce((n) => n + 1)}
                onChangeShellUser={(username) => {
                  const next = hosts.map((h) =>
                    h.id === activeHost.id ? { ...h, shellUser: username } : h
                  );
                  void persistHosts(next);
                }}
                onCloseShell={() => {
                  setShellMounted(false);
                  setActiveTab('overview');
                }}
              />
            </div>
          )}

          {activeTab === 'hosts' && (
            <HostsView
              hosts={hosts}
              activeHostId={activeHost.id}
              phase={diagnostic.phase}
              isNativeAndroid={isNativeAndroid}
              batteryUnrestricted={batteryUnrestricted}
              nativeSessionState={nativeSessionState}
              onRequestBatteryUnrestricted={() => {
                requestAndroidBatteryUnrestricted();
              }}
              onSelectHost={(id) => {
                setActiveHostId(id);
                setActiveTab('overview');
              }}
              onAddHost={() => {
                setEditingHost(null);
                setEditorOpen(true);
              }}
              onEditHost={(h) => {
                setEditingHost(h);
                setEditorOpen(true);
              }}
              onDeleteHost={handleDeleteHost}
              onReconnect={() => setConnectNonce((n) => n + 1)}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (hidden during full-screen plugin mode) */}
      {!(activeTab === 'plugins' && activePlugin) && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0E131B]/95 backdrop-blur-md border-t border-[#1E293B] pb-safe"
        >
          <div className="grid grid-cols-5 h-16">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id !== 'plugins') setActivePlugin(null);
                    setMetricsOpen(false);
                    setActiveTab(item.id);
                  }}
                  className={`min-h-[48px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                    active ? 'text-blue-400' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.icon}
                  <span className="text-[11px] font-medium tracking-tight leading-none whitespace-nowrap">
                    {item.mobileLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Modals / Sheets */}
      <HostSwitcherSheet
        open={hostSwitcherOpen}
        onClose={() => setHostSwitcherOpen(false)}
        hosts={hosts}
        activeHostId={activeHost.id}
        onSelectHost={(id) => {
          setActiveHostId(id);
          setActiveTab('overview');
        }}
        onAddNewHost={() => {
          setEditingHost(null);
          setEditorOpen(true);
        }}
      />

      <QuickJumpSheet
        open={quickJumpOpen}
        onClose={() => setQuickJumpOpen(false)}
        host={activeHost}
        plugins={plugins}
        onOpenPlugin={openPlugin}
        onSelectTab={setActiveTab}
      />

      <HostEditorSheet
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        initial={editingHost}
        onSave={handleSaveHost}
      />

      {/* In-App WebSocket Connection Notification (never triggers phone notifications) */}
      {wsNotice && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-1.5 inset-x-3 sm:left-auto sm:right-4 sm:w-auto z-[60] max-w-md mx-auto sm:mx-0 px-3.5 py-2 rounded-xl border shadow-xl backdrop-blur-md flex items-center justify-between gap-3 text-xs font-medium ${
            wsNotice.kind === 'reconnecting'
              ? 'bg-[#1A1610]/95 border-amber-500/50 text-amber-200'
              : 'bg-[#0F1E18]/95 border-emerald-500/50 text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {wsNotice.kind === 'reconnecting' ? (
              <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className="truncate">
              {wsNotice.kind === 'reconnecting'
                ? `Connection lost — reconnecting (attempt ${wsNotice.attempt})...`
                : `Reconnected to ${wsNotice.hostLabel}`}
            </span>
          </div>
          {wsNotice.kind === 'reconnecting' && (
            <button
              type="button"
              onClick={() => triggerReconnectRef.current?.()}
              className="min-h-[30px] px-2.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-100 hover:bg-amber-500/30 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3 animate-spin" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      <DownloadsSheet
        open={downloadsOpen}
        onClose={() => setDownloadsOpen(false)}
        downloads={downloads}
        onOpenFile={(item) => {
          if (!item.contentUri) return;
          const opened = openNativeDownloadedFile(item.contentUri, item.mimeType);
          if (!opened) {
            showToast('Saved in Android Downloads folder');
          }
        }}
        onCancel={(id) => {
          cancelNativeDownload(id);
        }}
        onRemove={(id) => {
          setDownloads((prev) => prev.filter((d) => d.id !== id));
        }}
        onClearFinished={() => {
          setDownloads((prev) =>
            prev.filter((d) => d.status === 'started' || d.status === 'progress')
          );
        }}
      />

      {toast && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 right-4 z-50 px-4 py-2.5 rounded-xl bg-[#E6EDF3] text-[#0B0F14] text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
