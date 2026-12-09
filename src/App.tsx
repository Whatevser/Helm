import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  FileText,
  Layers,
  Moon,
  Search,
  Server,
  Sun,
  Terminal,
} from 'lucide-react';
import { HostSwitcherSheet } from './components/HostSwitcherSheet';
import { HostsAndAndroidView } from './components/HostsAndAndroidView';
import { JournalLogsView } from './components/JournalLogsView';
import { OverviewView } from './components/OverviewView';
import { PluginsView } from './components/PluginsView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { QuickJumpSheet } from './components/QuickJumpSheet';
import { TerminalView } from './components/TerminalView';
import { createInitialFleet } from './data/fleetPresets';
import { CockpitPluginId, HostProfile, HostState, NavTabId } from './types/cockpit';

const STORAGE_HOSTS_KEY = 'helm_custom_hosts_v1';
const STORAGE_HOST_OVERRIDES_KEY = 'helm_host_overrides_v1';
const STORAGE_THEME_KEY = 'helm_theme_v1';

function clamp(val: number, min: number, max: number) {
  return Math.min(Math.max(val, min), max);
}

function nowTimeStamp() {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

function createHostStateFromProfile(profile: HostProfile): HostState {
  return {
    profile,
    metrics: {
      cpuTotal: 14,
      cpuCores: [12, 18, 11, 15],
      loadAvg: [0.31, 0.28, 0.24],
      memUsedMb: 2048,
      memTotalMb: 8192,
      swapUsedMb: 0,
      swapTotalMb: 2048,
      diskReadMbps: 4.2,
      diskWriteMbps: 1.9,
      netRxMbps: 6.4,
      netTxMbps: 2.1,
      tempC: 44,
      history: {
        cpu: [10, 12, 15, 13, 14, 16, 12, 13, 15, 14, 13, 14],
        mem: [2010, 2020, 2030, 2040, 2045, 2048, 2048, 2050, 2046, 2048, 2048, 2048],
        net: [4, 5, 6, 7, 5, 6, 8, 7, 6, 5, 6, 6],
      },
    },
    containers: [],
    vms: [],
    units: [
      {
        name: 'cockpit.socket',
        description: 'Cockpit Web Service Socket',
        activeState: 'active',
        subState: 'listening',
        unitType: 'socket',
        enabled: true,
        recentLogs: [`Listening on ${profile.hostname}:${profile.port}`],
      },
      {
        name: 'sshd.service',
        description: 'OpenSSH Server Daemon',
        activeState: 'active',
        subState: 'running',
        unitType: 'service',
        enabled: true,
        pid: 1012,
        memoryMb: 12,
        uptime: '14h',
        recentLogs: ['Server listening on 0.0.0.0 port 22.'],
      },
    ],
    storage: [
      {
        id: 'root-vol',
        path: '/dev/nvme0n1p2',
        model: 'Primary System Volume',
        sizeGb: 256,
        usedGb: 64,
        mountPoint: '/',
        fsType: 'ext4',
        tempC: 36,
        health: 'Passed',
        wearPct: 3,
        mounted: true,
      },
    ],
    interfaces: [
      {
        name: 'eth0',
        kind: 'ethernet',
        state: 'up',
        ipv4: `${profile.hostname}/24`,
        mac: 'dc:a6:32:10:44:01',
        rxMbps: 6.4,
        txMbps: 2.1,
        mtu: 1500,
      },
    ],
    firewall: [
      { id: `${profile.id}-fw1`, zone: 'public', service: 'cockpit', port: String(profile.port), protocol: 'tcp', enabled: true },
      { id: `${profile.id}-fw2`, zone: 'public', service: 'ssh', port: '22', protocol: 'tcp', enabled: true },
    ],
    updates: [],
    journal: [
      {
        id: `${profile.id}-j1`,
        timestamp: nowTimeStamp(),
        priority: 'notice',
        unit: 'cockpit-ws',
        pid: 1204,
        bootId: 'live0001',
        message: `Registered Cockpit endpoint ${profile.protocol}://${profile.hostname}:${profile.port}`,
      },
    ],
    files: [
      {
        path: '/etc',
        name: 'etc',
        parent: '/',
        isDir: true,
        sizeBytes: 4096,
        permissions: 'drwxr-xr-x',
        owner: 'root:root',
        modified: 'Today',
      },
      {
        path: '/etc/cockpit',
        name: 'cockpit',
        parent: '/etc',
        isDir: true,
        sizeBytes: 4096,
        permissions: 'drwxr-xr-x',
        owner: 'root:root',
        modified: 'Today',
      },
      {
        path: '/etc/cockpit/cockpit.conf',
        name: 'cockpit.conf',
        parent: '/etc/cockpit',
        isDir: false,
        sizeBytes: 128,
        permissions: '-rw-r--r--',
        owner: 'root:root',
        modified: 'Today',
        content: `[WebService]\nOrigins = ${profile.protocol}://${profile.hostname}:${profile.port} capacitor://localhost\n`,
      },
    ],
  };
}

const NAV_ITEMS: { id: NavTabId; label: string; mobileLabel: string; icon: React.ReactNode }[] = [
  { id: 'overview', label: 'Overview', mobileLabel: 'Overview', icon: <Activity className="w-5 h-5" /> },
  { id: 'plugins', label: 'Plugins', mobileLabel: 'Plugins', icon: <Layers className="w-5 h-5" /> },
  { id: 'logs', label: 'Journal Logs', mobileLabel: 'Logs', icon: <FileText className="w-5 h-5" /> },
  { id: 'terminal', label: 'Terminal', mobileLabel: 'Shell', icon: <Terminal className="w-5 h-5" /> },
  { id: 'hosts', label: 'Hosts & ARM64', mobileLabel: 'Hosts', icon: <Server className="w-5 h-5" /> },
];

export default function App() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_THEME_KEY) : null;
    return saved ? saved === 'dark' : true;
  });

  const [fleet, setFleet] = useState<HostState[]>(() => {
    let initial = createInitialFleet();
    try {
      const overridesRaw = localStorage.getItem(STORAGE_HOST_OVERRIDES_KEY);
      if (overridesRaw) {
        const overrides = JSON.parse(overridesRaw) as Record<string, Partial<HostProfile>>;
        initial = initial.map((h) =>
          overrides[h.profile.id]
            ? { ...h, profile: { ...h.profile, ...overrides[h.profile.id] } }
            : h
        );
      }
      const raw = localStorage.getItem(STORAGE_HOSTS_KEY);
      if (raw) {
        const customProfiles = JSON.parse(raw) as HostProfile[];
        if (Array.isArray(customProfiles)) {
          return [...initial, ...customProfiles.map(createHostStateFromProfile)];
        }
      }
    } catch {
      // Ignore invalid local storage state
    }
    return initial;
  });

  const [activeHostId, setActiveHostId] = useState<string>('pi5-edge');
  const [activeTab, setActiveTab] = useState<NavTabId>('overview');
  const [activePlugin, setActivePlugin] = useState<CockpitPluginId>('podman');
  const [pluginSearch, setPluginSearch] = useState<string>('');
  const [telemetryPaused, setTelemetryPaused] = useState(false);

  const [hostSwitcherOpen, setHostSwitcherOpen] = useState(false);
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const activeHost = useMemo(
    () => fleet.find((h) => h.profile.id === activeHostId) ?? fleet[0],
    [fleet, activeHostId]
  );

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem(STORAGE_THEME_KEY, isDark ? 'dark' : 'light');
  }, [isDark]);

  // Global Cmd/Ctrl+K shortcut for Quick Jump
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickJumpOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Live telemetry tick
  useEffect(() => {
    if (telemetryPaused) return;
    const interval = window.setInterval(() => {
      setFleet((prev) =>
        prev.map((host) => {
          const deltaCpu = Math.round((Math.random() - 0.48) * 6);
          const nextCpu = clamp(host.metrics.cpuTotal + deltaCpu, 3, 94);
          const nextCores = host.metrics.cpuCores.map((c) =>
            clamp(c + Math.round((Math.random() - 0.5) * 8), 2, 98)
          );
          const nextMem = clamp(
            host.metrics.memUsedMb + Math.round((Math.random() - 0.5) * 44),
            512,
            host.metrics.memTotalMb - 256
          );
          const nextRx = Math.max(
            0.4,
            Number((host.metrics.netRxMbps + (Math.random() - 0.5) * 6).toFixed(1))
          );
          const nextTx = Math.max(
            0.2,
            Number((host.metrics.netTxMbps + (Math.random() - 0.5) * 4).toFixed(1))
          );

          return {
            ...host,
            profile: {
              ...host.profile,
              uptimeSeconds: host.profile.uptimeSeconds + 3,
            },
            metrics: {
              ...host.metrics,
              cpuTotal: nextCpu,
              cpuCores: nextCores,
              memUsedMb: nextMem,
              netRxMbps: nextRx,
              netTxMbps: nextTx,
              history: {
                cpu: [...host.metrics.history.cpu.slice(1), nextCpu],
                mem: [...host.metrics.history.mem.slice(1), nextMem],
                net: [...host.metrics.history.net.slice(1), Math.round(nextRx)],
              },
            },
          };
        })
      );
    }, 3000);

    return () => window.clearInterval(interval);
  }, [telemetryPaused]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((current) => (current === msg ? null : current));
    }, 2800);
  };

  const updateActiveHost = (updater: (host: HostState) => HostState) => {
    setFleet((prev) => prev.map((h) => (h.profile.id === activeHost.profile.id ? updater(h) : h)));
  };

  const appendJournal = (
    host: HostState,
    unit: string,
    priority: 'err' | 'warning' | 'notice' | 'info',
    message: string
  ): HostState => ({
    ...host,
    journal: [
      {
        id: `j-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowTimeStamp(),
        priority,
        unit,
        pid: Math.floor(1200 + Math.random() * 4000),
        bootId: host.journal[0]?.bootId ?? 'a91f3c2e',
        message,
      },
      ...host.journal,
    ],
  });

  const handleOpenPlugin = (plugin: CockpitPluginId, filter = '') => {
    setActivePlugin(plugin);
    setPluginSearch(filter);
    setActiveTab('plugins');
  };

  const handleHostAction = (action: 'reboot' | 'reload-cockpit' | 'flush-journal') => {
    if (action === 'reboot') {
      updateActiveHost((h) =>
        appendJournal(
          { ...h, profile: { ...h.profile, uptimeSeconds: 5 } },
          'systemd',
          'notice',
          'Graceful reboot completed. All boot-enabled services restarted.'
        )
      );
      showToast(`Rebooted ${activeHost.profile.label}`);
    } else if (action === 'reload-cockpit') {
      updateActiveHost((h) =>
        appendJournal(h, 'cockpit-ws', 'info', 'Reloaded /cockpit/manifests.json plugin registry.')
      );
      showToast('Reloaded Cockpit plugin manifests');
    } else {
      updateActiveHost((h) =>
        appendJournal(h, 'systemd-journald', 'info', 'Vacuuming done, freed 18.4M of archived journals.')
      );
      showToast('Vacuumed archived systemd journals');
    }
  };

  const handleContainerAction = (
    containerId: string,
    action: 'start' | 'stop' | 'restart' | 'pause' | 'pull'
  ) => {
    let targetName = '';
    updateActiveHost((h) => {
      const nextContainers = h.containers.map((c) => {
        if (c.id !== containerId) return c;
        targetName = c.name;
        if (action === 'start') {
          return {
            ...c,
            status: 'running' as const,
            cpuPct: 1.4,
            memMb: Math.max(c.memMb, 84),
            uptime: 'Just started',
            logs: [...c.logs, `${new Date().toISOString()} INFO container started via Helm`],
          };
        }
        if (action === 'stop') {
          return {
            ...c,
            status: 'exited' as const,
            cpuPct: 0,
            memMb: 0,
            uptime: 'Stopped just now',
            logs: [...c.logs, `${new Date().toISOString()} INFO received SIGTERM, exited cleanly (0)`],
          };
        }
        if (action === 'pause') {
          const nextState = c.status === 'paused' ? ('running' as const) : ('paused' as const);
          return {
            ...c,
            status: nextState,
            cpuPct: nextState === 'paused' ? 0 : 1.5,
            logs: [
              ...c.logs,
              `${new Date().toISOString()} INFO container ${nextState === 'paused' ? 'paused' : 'resumed'}`,
            ],
          };
        }
        if (action === 'restart') {
          return {
            ...c,
            status: 'running' as const,
            uptime: 'Restarted just now',
            logs: [...c.logs, `${new Date().toISOString()} INFO container restarted via cockpit-podman`],
          };
        }
        return {
          ...c,
          logs: [...c.logs, `${new Date().toISOString()} INFO pulled latest digest for ${c.image}`],
        };
      });
      return appendJournal(
        { ...h, containers: nextContainers },
        `podman-${targetName || 'runtime'}`,
        'notice',
        `Executed "${action}" on container ${targetName}`
      );
    });
    showToast(`Podman: ${action} ${targetName}`);
  };

  const handleDeployContainer = (input: { name: string; image: string; port: string }) => {
    const id = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
    updateActiveHost((h) =>
      appendJournal(
        {
          ...h,
          containers: [
            {
              id,
              shortId: id.slice(0, 12),
              name: input.name,
              image: input.image,
              status: 'running',
              ports: input.port ? [input.port] : [],
              cpuPct: 0.9,
              memMb: 42,
              uptime: 'Just deployed',
              restartPolicy: 'unless-stopped',
              env: { ARCH: h.profile.arch },
              logs: [`${new Date().toISOString()} INFO pulled ${input.image} and started ${input.name}`],
            },
            ...h.containers,
          ],
        },
        'podman.service',
        'notice',
        `Deployed container ${input.name} (${input.image})`
      )
    );
    showToast(`Deployed ${input.name}`);
  };

  const handleVmAction = (
    vmId: string,
    action: 'start' | 'shutdown' | 'pause' | 'toggle-autostart'
  ) => {
    let vmName = '';
    updateActiveHost((h) => {
      const vms = h.vms.map((v) => {
        if (v.id !== vmId) return v;
        vmName = v.name;
        if (action === 'start') return { ...v, state: 'running' as const, ip: v.ip === '—' ? '10.8.20.44' : v.ip };
        if (action === 'shutdown') return { ...v, state: 'shut off' as const };
        if (action === 'pause') {
          return { ...v, state: v.state === 'paused' ? ('running' as const) : ('paused' as const) };
        }
        return { ...v, autostart: !v.autostart };
      });
      return appendJournal({ ...h, vms }, 'libvirtd', 'notice', `Domain ${vmName}: ${action}`);
    });
    showToast(`VM ${vmName}: ${action}`);
  };

  const handleCreateVmSnapshot = (vmId: string, name: string) => {
    updateActiveHost((h) => {
      const vms = h.vms.map((v) =>
        v.id === vmId
          ? {
              ...v,
              snapshots: [
                {
                  id: `snap-${Date.now()}`,
                  name,
                  created: `2026-12-08 ${nowTimeStamp().slice(0, 5)}`,
                  sizeMb: 640,
                },
                ...v.snapshots,
              ],
            }
          : v
      );
      return appendJournal({ ...h, vms }, 'libvirtd', 'info', `Created snapshot "${name}"`);
    });
    showToast(`Snapshot "${name}" created`);
  };

  const handleUnitAction = (
    unitName: string,
    action: 'start' | 'stop' | 'restart' | 'toggle-enabled'
  ) => {
    updateActiveHost((h) => {
      const units = h.units.map((u) => {
        if (u.name !== unitName) return u;
        if (action === 'start' || action === 'restart') {
          return {
            ...u,
            activeState: 'active' as const,
            subState: u.unitType === 'socket' ? 'listening' : 'running',
            pid: u.pid ?? Math.floor(1500 + Math.random() * 3000),
            memoryMb: u.memoryMb ?? 24,
            recentLogs: [...u.recentLogs, `${nowTimeStamp()} Started ${u.name} cleanly.`],
          };
        }
        if (action === 'stop') {
          return {
            ...u,
            activeState: 'inactive' as const,
            subState: 'dead',
            pid: undefined,
            recentLogs: [...u.recentLogs, `${nowTimeStamp()} Deactivated ${u.name}.`],
          };
        }
        return { ...u, enabled: !u.enabled };
      });
      return appendJournal({ ...h, units }, unitName, 'notice', `systemctl ${action} ${unitName}`);
    });
    showToast(`systemctl ${action} ${unitName}`);
  };

  const handleStorageAction = (deviceId: string, action: 'toggle-mount' | 'smart-check') => {
    updateActiveHost((h) => {
      const storage = h.storage.map((d) => {
        if (d.id !== deviceId) return d;
        if (action === 'toggle-mount') return { ...d, mounted: !d.mounted };
        return d;
      });
      return appendJournal(
        { ...h, storage },
        'udisksd',
        'info',
        action === 'smart-check'
          ? `Triggered short SMART self-test on ${deviceId}`
          : `Updated mount state for ${deviceId}`
      );
    });
    showToast(action === 'smart-check' ? 'SMART self-test queued' : 'Updated volume mount state');
  };

  const handleToggleInterface = (ifaceName: string) => {
    updateActiveHost((h) => {
      const interfaces = h.interfaces.map((i) =>
        i.name === ifaceName
          ? {
              ...i,
              state: i.state === 'up' ? ('down' as const) : ('up' as const),
              rxMbps: i.state === 'up' ? 0 : 12.4,
              txMbps: i.state === 'up' ? 0 : 4.2,
            }
          : i
      );
      return appendJournal({ ...h, interfaces }, 'NetworkManager', 'notice', `Toggled link state on ${ifaceName}`);
    });
    showToast(`Toggled ${ifaceName}`);
  };

  const handleToggleFirewallRule = (ruleId: string) => {
    updateActiveHost((h) => {
      const firewall = h.firewall.map((r) => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r));
      return appendJournal({ ...h, firewall }, 'firewalld', 'notice', 'Reloaded runtime firewalld policy');
    });
    showToast('Updated firewalld rule');
  };

  const handleAddFirewallRule = (input: { service: string; port: string; protocol: 'tcp' | 'udp' }) => {
    updateActiveHost((h) =>
      appendJournal(
        {
          ...h,
          firewall: [
            ...h.firewall,
            {
              id: `fw-${Date.now()}`,
              zone: 'public',
              service: input.service,
              port: input.port,
              protocol: input.protocol,
              enabled: true,
            },
          ],
        },
        'firewalld',
        'notice',
        `Opened ${input.port}/${input.protocol} (${input.service})`
      )
    );
    showToast(`Opened port ${input.port}/${input.protocol}`);
  };

  const handleApplyUpdates = (scope: 'security' | 'all') => {
    updateActiveHost((h) => {
      const updates = h.updates.map((u) => {
        if (scope === 'all' || u.severity === 'security') {
          return { ...u, installed: true };
        }
        return u;
      });
      return appendJournal(
        { ...h, updates },
        'packagekitd',
        'notice',
        scope === 'security' ? 'Applied pending security advisories.' : 'Installed all pending system updates.'
      );
    });
    showToast(scope === 'security' ? 'Security updates installed' : 'All updates installed');
  };

  const handleSaveFile = (path: string, content: string) => {
    updateActiveHost((h) => {
      const files = h.files.map((f) =>
        f.path === path ? { ...f, content, modified: `Today ${nowTimeStamp().slice(0, 5)}` } : f
      );
      return appendJournal({ ...h, files }, 'cockpit-files', 'info', `Saved changes to ${path}`);
    });
    showToast(`Saved ${path}`);
  };

  const handleAddHost = (profile: HostProfile) => {
    const nextState = createHostStateFromProfile(profile);
    setFleet((prev) => {
      const updated = [...prev, nextState];
      const presetIds = new Set(['pi5-edge', 'atlas-kvm', 'vault-nas']);
      const customOnly = updated.filter((h) => !presetIds.has(h.profile.id)).map((h) => h.profile);
      localStorage.setItem(STORAGE_HOSTS_KEY, JSON.stringify(customOnly));
      return updated;
    });
    setActiveHostId(profile.id);
    setActiveTab('overview');
    showToast(`Added ${profile.label}`);
  };

  const handleUpdateHost = (profile: HostProfile) => {
    setFleet((prev) => {
      const updated = prev.map((h) =>
        h.profile.id === profile.id
          ? appendJournal(
              { ...h, profile },
              'cockpit-ws',
              'info',
              `Updated connection: ${profile.protocol}://${profile.hostname}:${profile.port}${
                profile.proxy?.enabled && profile.proxy.url ? ` via ${profile.proxy.url}` : ''
              }`
            )
          : h
      );
      const presetIds = new Set(['pi5-edge', 'atlas-kvm', 'vault-nas']);
      const customOnly = updated.filter((h) => !presetIds.has(h.profile.id)).map((h) => h.profile);
      localStorage.setItem(STORAGE_HOSTS_KEY, JSON.stringify(customOnly));

      const overrides: Record<string, HostProfile> = {};
      for (const h of updated) {
        if (presetIds.has(h.profile.id)) {
          overrides[h.profile.id] = h.profile;
        }
      }
      localStorage.setItem(STORAGE_HOST_OVERRIDES_KEY, JSON.stringify(overrides));
      return updated;
    });
    showToast(`Updated ${profile.label}`);
  };

  const handleDeleteHost = (id: string) => {
    setFleet((prev) => {
      const remaining = prev.filter((h) => h.profile.id !== id);
      const presetIds = new Set(['pi5-edge', 'atlas-kvm', 'vault-nas']);
      const customOnly = remaining.filter((h) => !presetIds.has(h.profile.id)).map((h) => h.profile);
      localStorage.setItem(STORAGE_HOSTS_KEY, JSON.stringify(customOnly));
      if (activeHostId === id && remaining.length > 0) {
        setActiveHostId(remaining[0].profile.id);
      }
      return remaining;
    });
    showToast('Removed host');
  };

  const pageTitle =
    NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Overview';

  return (
    <div className="min-h-dvh flex bg-[#F8FAFC] dark:bg-[#0B0F14] text-slate-900 dark:text-[#E6EDF3]">
      {/* Desktop Navigation Rail / Sidebar (256px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] z-30">
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/icon.svg"
              alt="Helm logo"
              className="w-7 h-7 rounded-lg shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              Helm
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            aria-label="Toggle theme"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        {/* Active Host Selector */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setHostSwitcherOpen(true)}
            className="w-full min-h-[56px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#121821] border border-slate-200 dark:border-slate-800 hover:border-blue-500/60 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeHost.profile.label}
              </div>
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                {activeHost.profile.protocol}://{activeHost.profile.hostname}:{activeHost.profile.port}
                {activeHost.profile.proxy?.enabled && activeHost.profile.proxy.url ? ' · proxy' : ''}
              </div>
            </div>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        </div>

        {/* Primary Nav */}
        <nav aria-label="Main navigation" className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161F2C] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Install / Quick Jump */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          <button
            type="button"
            onClick={() => setQuickJumpOpen(true)}
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between hover:border-slate-300 dark:hover:border-slate-700 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Search className="w-4 h-4" />
              <span>Quick Jump</span>
            </span>
            <kbd className="font-mono text-[11px] text-slate-400">Ctrl K</kbd>
          </button>
          <div className="flex justify-stretch">
            <PWAInstallButton
              compact
              onOpenArm64Guide={() => setActiveTab('hosts')}
            />
          </div>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        {/* Compact Sticky Top Bar (52px mobile, 64px desktop) */}
        <header className="sticky top-0 z-30 h-[52px] lg:h-16 px-4 lg:px-8 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#0B0F14]/90 backdrop-blur-md flex items-center justify-between gap-4">
          {/* Mobile Host Switcher Trigger */}
          <button
            type="button"
            onClick={() => setHostSwitcherOpen(true)}
            className="lg:hidden min-h-[44px] -ml-1.5 px-2 rounded-xl flex items-center gap-2 text-left min-w-0 cursor-pointer"
          >
            <img
              src="/icon.svg"
              alt="Helm"
              className="w-6 h-6 rounded-md shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
              {activeHost.profile.label}
            </span>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </button>

          {/* Desktop Breadcrumb Title */}
          <div className="hidden lg:flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-500 dark:text-slate-400 truncate">
              {activeHost.profile.label}
            </span>
            <span className="text-slate-400" aria-hidden="true">/</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              {pageTitle}
            </span>
          </div>

          {/* Right Action */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setQuickJumpOpen(true)}
              aria-label="Open Quick Jump search"
              className="min-h-[44px] min-w-[44px] lg:px-3.5 rounded-xl bg-slate-100 dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-[#1A2433] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4" />
              <span className="hidden lg:inline text-xs font-medium whitespace-nowrap">
                Quick Jump
              </span>
            </button>
          </div>
        </header>

        {/* Main Scrollable Canvas */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 lg:px-8 pt-5 pb-24 lg:pb-10">
          {activeTab === 'overview' && (
            <OverviewView
              host={activeHost}
              telemetryPaused={telemetryPaused}
              onToggleTelemetry={() => setTelemetryPaused((p) => !p)}
              onOpenPlugin={handleOpenPlugin}
              onOpenTab={setActiveTab}
              onHostAction={handleHostAction}
            />
          )}

          {activeTab === 'plugins' && (
            <PluginsView
              key={`${activeHost.profile.id}-${activePlugin}-${pluginSearch}`}
              host={activeHost}
              activePlugin={activePlugin}
              initialSearch={pluginSearch}
              onChangePlugin={(p) => {
                setActivePlugin(p);
                setPluginSearch('');
              }}
              onContainerAction={handleContainerAction}
              onDeployContainer={handleDeployContainer}
              onVmAction={handleVmAction}
              onCreateVmSnapshot={handleCreateVmSnapshot}
              onUnitAction={handleUnitAction}
              onStorageAction={handleStorageAction}
              onToggleInterface={handleToggleInterface}
              onToggleFirewallRule={handleToggleFirewallRule}
              onAddFirewallRule={handleAddFirewallRule}
              onApplyUpdates={handleApplyUpdates}
              onSaveFile={handleSaveFile}
            />
          )}

          {activeTab === 'logs' && <JournalLogsView host={activeHost} />}

          {activeTab === 'terminal' && <TerminalView host={activeHost} />}

          {activeTab === 'hosts' && (
            <HostsAndAndroidView
              fleet={fleet}
              activeHostId={activeHost.profile.id}
              isDark={isDark}
              onToggleTheme={() => setIsDark((d) => !d)}
              onSelectHost={(id) => {
                setActiveHostId(id);
                setActiveTab('overview');
              }}
              onAddHost={handleAddHost}
              onUpdateHost={handleUpdateHost}
              onDeleteHost={handleDeleteHost}
            />
          )}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar (Thumb Zone, 64px height) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0E131B]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-5 h-16">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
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

      {/* Sheets & Global Feedback */}
      <HostSwitcherSheet
        open={hostSwitcherOpen}
        onClose={() => setHostSwitcherOpen(false)}
        fleet={fleet}
        activeHostId={activeHost.profile.id}
        onSelectHost={(id) => setActiveHostId(id)}
        onManageHosts={() => setActiveTab('hosts')}
      />

      <QuickJumpSheet
        open={quickJumpOpen}
        onClose={() => setQuickJumpOpen(false)}
        host={activeHost}
        onSelectPlugin={handleOpenPlugin}
        onSelectTab={setActiveTab}
      />

      <OfflineIndicator />

      {toast && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 right-4 z-50 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
