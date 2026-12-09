import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Globe,
  Lock,
  LockOpen,
  Moon,
  Pencil,
  Plus,
  Server,
  Smartphone,
  Sun,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  buildCockpitBaseUrl,
  buildCockpitWebSocketUrl,
  buildUpstreamCockpitUrl,
  generateAndroidArm64Kit,
  isValidHostnameInput,
  isValidProxyUrl,
  normalizeProxyUrl,
  probeDirectCockpitHost,
} from '../lib/cockpitBridge';
import { HostProfile, HostState } from '../types/cockpit';
import { BottomSheet } from './BottomSheet';
import { PWAInstallButton } from './PWAInstallButton';

interface HostsAndAndroidViewProps {
  fleet: HostState[];
  activeHostId: string;
  isDark: boolean;
  onToggleTheme: () => void;
  onSelectHost: (id: string) => void;
  onAddHost: (profile: HostProfile) => void;
  onUpdateHost: (profile: HostProfile) => void;
  onDeleteHost: (id: string) => void;
}

export const HostsAndAndroidView: React.FC<HostsAndAndroidViewProps> = ({
  fleet,
  activeHostId,
  isDark,
  onToggleTheme,
  onSelectHost,
  onAddHost,
  onUpdateHost,
  onDeleteHost,
}) => {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<HostProfile | null>(null);

  const [label, setLabel] = useState('');
  const [hostname, setHostname] = useState('');
  const [port, setPort] = useState('9090');
  const [protocol, setProtocol] = useState<'https' | 'http'>('https');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');

  const [proxyEnabled, setProxyEnabled] = useState(false);
  const [proxyUrl, setProxyUrl] = useState('');
  const [forwardTargetHeader, setForwardTargetHeader] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; hint?: string } | null>(
    null
  );

  const [kitTab, setKitTab] = useState<'cockpit' | 'proxy' | 'github' | 'gradle' | 'network' | 'script'>('cockpit');
  const [copiedTab, setCopiedTab] = useState<string | null>(null);

  const activeHost = fleet.find((h) => h.profile.id === activeHostId) ?? fleet[0];
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://helm.local';

  const arm64Kit = useMemo(
    () =>
      generateAndroidArm64Kit(origin, {
        allowUnencryptedHttp: activeHost?.profile.protocol === 'http' || true,
        sampleUpstream: activeHost
          ? buildUpstreamCockpitUrl(activeHost.profile)
          : 'http://192.168.10.2:9090',
        sampleProxyUrl: activeHost?.profile.proxy?.enabled
          ? activeHost.profile.proxy.url
          : 'https://cockpit.example.com',
      }),
    [origin, activeHost]
  );

  const kitSnippetMap: Record<typeof kitTab, { filename: string; code: string }> = {
    cockpit: { filename: '/etc/cockpit/cockpit.conf (HTTP & Proxy ready)', code: arm64Kit.cockpitConfSnippet },
    proxy: { filename: 'Caddyfile / Nginx HTTPS Reverse Proxy', code: arm64Kit.reverseProxySnippet },
    github: { filename: '.github/workflows/build-android-arm64.yml (included in repo)', code: arm64Kit.githubWorkflowYaml },
    gradle: { filename: 'android/app/build.gradle (arm64-v8a)', code: arm64Kit.gradleAbiSnippet },
    network: {
      filename: 'android/app/src/main/res/xml/network_security_config.xml',
      code: arm64Kit.networkSecurityXml,
    },
    script: { filename: 'build-arm64-apk.sh', code: arm64Kit.buildScript },
  };

  const openAddSheet = () => {
    setEditingProfile(null);
    setLabel('');
    setHostname('');
    setPort('9090');
    setProtocol('http');
    setUsername('admin');
    setPassword('');
    setProxyEnabled(false);
    setProxyUrl('');
    setForwardTargetHeader(false);
    setTestResult(null);
    setEditorOpen(true);
  };

  const openEditSheet = (profile: HostProfile) => {
    setEditingProfile(profile);
    setLabel(profile.label);
    setHostname(profile.hostname);
    setPort(String(profile.port));
    setProtocol(profile.protocol);
    setUsername(profile.username);
    setPassword('');
    setProxyEnabled(Boolean(profile.proxy?.enabled));
    setProxyUrl(profile.proxy?.url ?? '');
    setForwardTargetHeader(Boolean(profile.proxy?.forwardTargetHeader));
    setTestResult(null);
    setEditorOpen(true);
  };

  const draftProfile = {
    protocol,
    hostname: hostname.trim() || '192.168.10.2',
    port: Math.min(Math.max(Number(port) || 9090, 1), 65535),
    username: username.trim() || 'admin',
    proxy: proxyEnabled
      ? {
          enabled: true,
          url: normalizeProxyUrl(proxyUrl),
          forwardTargetHeader,
        }
      : undefined,
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await probeDirectCockpitHost(
      {
        protocol,
        hostname,
        port: Math.min(Math.max(Number(port) || 9090, 1), 65535),
        username,
        proxy: proxyEnabled
          ? {
              enabled: true,
              url: normalizeProxyUrl(proxyUrl),
              forwardTargetHeader,
            }
          : undefined,
      },
      password
    );
    setTestResult({ ok: res.ok, message: res.message, hint: res.hint });
    setTesting(false);
  };

  const handleSaveHost = () => {
    if (!hostname.trim() || !isValidHostnameInput(hostname)) {
      setTestResult({ ok: false, message: 'Enter a valid hostname or IP address (e.g. 192.168.10.2).' });
      return;
    }

    if (proxyEnabled && !isValidProxyUrl(proxyUrl)) {
      setTestResult({
        ok: false,
        message: 'Enter a valid HTTPS or HTTP proxy address (e.g. https://cockpit.example.com).',
      });
      return;
    }

    const parsedPort = Math.min(Math.max(Number(port) || 9090, 1), 65535);
    const proxyConfig = proxyEnabled
      ? {
          enabled: true,
          url: normalizeProxyUrl(proxyUrl),
          forwardTargetHeader,
        }
      : {
          enabled: false,
          url: normalizeProxyUrl(proxyUrl),
          forwardTargetHeader,
        };

    if (editingProfile) {
      onUpdateHost({
        ...editingProfile,
        label: label.trim() || hostname.trim(),
        hostname: hostname.trim(),
        port: parsedPort,
        protocol,
        allowUnencryptedHttp: protocol === 'http',
        proxy: proxyConfig,
        username: username.trim() || 'root',
      });
    } else {
      const id = `host-${Date.now().toString(36)}`;
      onAddHost({
        id,
        label: label.trim() || hostname.trim(),
        hostname: hostname.trim(),
        port: parsedPort,
        protocol,
        allowUnencryptedHttp: protocol === 'http',
        proxy: proxyConfig,
        username: username.trim() || 'root',
        mode: 'direct',
        arch: 'aarch64',
        osName: 'Linux Cockpit Host',
        kernel: '6.12-arm64',
        cockpitVersion: '328',
        uptimeSeconds: 3600 * 14,
        installedPlugins: ['podman', 'systemd', 'storaged', 'networkmanager', 'packagekit', 'files'],
        status: 'connected',
      });
    }

    setPassword('');
    setTestResult(null);
    setEditorOpen(false);
  };

  const handleCopySnippet = () => {
    navigator.clipboard?.writeText(kitSnippetMap[kitTab].code).catch(() => {});
    setCopiedTab(kitTab);
    window.setTimeout(() => setCopiedTab(null), 1500);
  };

  const handleDownloadArm64Kit = () => {
    const payload = [
      '# Helm for Cockpit — Android ARM64 (arm64-v8a) Build Kit',
      '--- capacitor.config.ts ---',
      arm64Kit.capacitorConfig,
      '--- android/app/build.gradle (ABI filter) ---',
      arm64Kit.gradleAbiSnippet,
      '--- android/app/src/main/res/xml/network_security_config.xml ---',
      arm64Kit.networkSecurityXml,
      '--- /etc/cockpit/cockpit.conf (on your Linux server) ---',
      arm64Kit.cockpitConfSnippet,
      '--- Reverse Proxy (Caddy / Nginx) ---',
      arm64Kit.reverseProxySnippet,
      '--- build-arm64-apk.sh ---',
      arm64Kit.buildScript,
    ].join('\n\n');

    const blob = new Blob([payload], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'helm-cockpit-android-arm64-kit.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const resolvedHttpPreview = buildCockpitBaseUrl(draftProfile);
  const resolvedWsPreview = buildCockpitWebSocketUrl(draftProfile);
  const upstreamPreview = buildUpstreamCockpitUrl(draftProfile);

  return (
    <div className="space-y-6">
      {/* Fleet Inventory */}
      <section className="rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Cockpit Servers
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Connect via HTTPS, plain HTTP (AllowUnencrypted), or an external HTTPS reverse proxy
            </p>
          </div>
          <button
            type="button"
            onClick={openAddSheet}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-500 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Host</span>
          </button>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
          {fleet.map((item) => {
            const isActive = item.profile.id === activeHostId;
            const hasProxy = Boolean(item.profile.proxy?.enabled && item.profile.proxy.url);
            return (
              <div
                key={item.profile.id}
                className="px-5 py-4 flex items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectHost(item.profile.id)}
                  className="flex-1 min-w-0 flex items-center gap-3.5 text-left cursor-pointer"
                >
                  <div
                    className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-[#0B0F14] border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Server className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.profile.label}
                      </span>
                      {isActive && (
                        <span className="text-xs font-medium text-blue-600 dark:text-blue-400 shrink-0">
                          · Active
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                      {item.profile.protocol}://{item.profile.hostname}:{item.profile.port}
                      {hasProxy ? ` · via ${item.profile.proxy?.url}` : ''}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {item.profile.protocol === 'http' ? 'HTTP unencrypted' : 'HTTPS TLS'}
                      {hasProxy ? ' · HTTPS proxy enabled' : ''}
                      {' · '}
                      {item.profile.mode === 'direct' ? 'Direct Cockpit' : 'Interactive Lab'}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Edit ${item.profile.label}`}
                    onClick={() => openEditSheet(item.profile)}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  {fleet.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove ${item.profile.label}`}
                      onClick={() => onDeleteHost(item.profile.id)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Android ARM64 Deployment & Server / Proxy Snippets */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Android arm64-v8a Deployment
            </h2>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Install Helm as a standalone Android PWA, or export the Capacitor Android arm64-v8a kit pre-configured with cleartext HTTP support (for Cockpit <code className="font-mono text-xs">AllowUnencrypted = true</code>) and user CA trust for LAN hosts.
          </p>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <PWAInstallButton />
            <button
              type="button"
              onClick={handleDownloadArm64Kit}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium hover:opacity-90 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Export ARM64 Kit</span>
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Interface Theme
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                OLED dark slate recommended for mobile sysadmin work
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-2 cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
          </div>
        </section>

        <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto max-w-full">
              {(
                [
                  { id: 'cockpit', label: 'cockpit.conf' },
                  { id: 'proxy', label: 'HTTPS Proxy' },
                  { id: 'github', label: 'GitHub APK' },
                  { id: 'gradle', label: 'arm64 Gradle' },
                  { id: 'network', label: 'Android HTTP/TLS' },
                  { id: 'script', label: 'APK Script' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setKitTab(tab.id)}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    kitTab === tab.id
                      ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleCopySnippet}
              className="min-h-[38px] px-3 rounded-lg text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedTab === kitTab ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedTab === kitTab ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <div className="p-4">
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mb-2">
              {kitSnippetMap[kitTab].filename}
            </div>
            <pre className="rounded-xl bg-[#0B0F14] border border-slate-800 p-4 font-mono text-xs text-slate-200 overflow-x-auto leading-relaxed">
              {kitSnippetMap[kitTab].code}
            </pre>
          </div>
        </section>
      </div>

      {/* Add / Edit Cockpit Host Bottom Sheet */}
      <BottomSheet
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingProfile ? `Edit ${editingProfile.label}` : 'Connect Cockpit Host'}
        subtitle="Supports HTTPS, plain HTTP (AllowUnencrypted), and external HTTPS reverse proxies"
        footer={
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing}
              className="min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Wifi className="w-4 h-4" />
              <span>{testing ? 'Testing handshake...' : 'Test /cockpit/login'}</span>
            </button>
            <button
              type="button"
              onClick={handleSaveHost}
              className="min-h-[46px] px-4 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-500 cursor-pointer"
            >
              {editingProfile ? 'Save Changes' : 'Save Host'}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Display Label
            </span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Homelab Rack 01"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100"
            />
          </label>

          {/* Protocol Segmented Control: HTTPS vs HTTP (AllowUnencrypted) */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Cockpit Protocol
            </span>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setProtocol('https')}
                className={`min-h-[42px] px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  protocol === 'https'
                    ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>HTTPS (TLS)</span>
              </button>
              <button
                type="button"
                onClick={() => setProtocol('http')}
                className={`min-h-[42px] px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  protocol === 'http'
                    ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LockOpen className="w-3.5 h-3.5" />
                <span>HTTP (No TLS)</span>
              </button>
            </div>
            {protocol === 'http' && (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Uses plain <code className="font-mono">http://</code> &amp; <code className="font-mono">ws://</code> for servers with{' '}
                <code className="font-mono">AllowUnencrypted = true</code> in <code className="font-mono">cockpit.conf</code>.
              </p>
            )}
          </div>

          <div className="grid grid-cols-12 gap-2.5">
            <label className="col-span-8 sm:col-span-9 space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Cockpit Hostname or Internal IP
              </span>
              <input
                type="text"
                value={hostname}
                onChange={(e) => setHostname(e.target.value)}
                placeholder="192.168.10.2"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="col-span-4 sm:col-span-3 space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Port</span>
              <input
                type="number"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </label>
          </div>

          {/* HTTPS Reverse Proxy Section */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                  <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>Route via HTTPS Proxy</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Reach internal LAN hosts (like 192.168.10.2:9090) from outside your network
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={proxyEnabled}
                onClick={() => setProxyEnabled((prev) => !prev)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium transition-colors shrink-0 cursor-pointer ${
                  proxyEnabled
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {proxyEnabled ? 'Enabled' : 'Off'}
              </button>
            </div>

            {proxyEnabled && (
              <div className="space-y-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    HTTPS Proxy Address
                  </span>
                  <input
                    type="url"
                    value={proxyUrl}
                    onChange={(e) => setProxyUrl(e.target.value)}
                    placeholder="https://cockpit.yourdomain.com"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={forwardTargetHeader}
                    onChange={(e) => setForwardTargetHeader(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-blue-600 w-4 h-4 shrink-0"
                  />
                  <span>
                    Send <code className="font-mono">X-Cockpit-Target: {upstreamPreview}</code> header for dynamic multi-host reverse proxies
                  </span>
                </label>
              </div>
            )}

            {/* Resolved Endpoint Preview */}
            <div className="rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 p-3 font-mono text-[11px] space-y-1 text-slate-600 dark:text-slate-300 break-all">
              <div>
                <span className="text-slate-400">Upstream:</span> {upstreamPreview}
              </div>
              <div>
                <span className="text-slate-400">HTTP API:</span> {resolvedHttpPreview}/cockpit/login
              </div>
              <div>
                <span className="text-slate-400">Socket:</span> {resolvedWsPreview}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Linux Username
              </span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Password (test only, not saved)
              </span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100"
              />
            </label>
          </div>

          {testResult && (
            <div
              className={`rounded-xl p-3.5 text-xs space-y-1.5 border ${
                testResult.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-300'
              }`}
            >
              <div className="font-medium">{testResult.message}</div>
              {testResult.hint && <p className="opacity-90 leading-relaxed">{testResult.hint}</p>}
            </div>
          )}
        </div>
      </BottomSheet>
    </div>
  );
};
