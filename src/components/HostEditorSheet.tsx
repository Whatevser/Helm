import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Globe, Lock, LockOpen, ShieldCheck, Wifi } from 'lucide-react';
import {
  authenticateCockpitHost,
  buildCockpitBaseUrl,
  buildCockpitWebSocketUrl,
  buildUpstreamCockpitUrl,
  discoverCockpitPlugins,
  isValidHostnameInput,
  isValidProxyUrl,
  normalizeProxyUrl,
} from '../lib/cockpitClient';
import { HostConnection } from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface HostFormFieldsProps {
  initial?: HostConnection | null;
  onSave: (host: HostConnection) => void;
  submitLabel?: string;
}

export const HostConnectionForm: React.FC<HostFormFieldsProps> = ({
  initial,
  onSave,
  submitLabel = 'Save & Connect',
}) => {
  const [label, setLabel] = useState(initial?.label ?? '');
  const [protocol, setProtocol] = useState<'https' | 'http'>(initial?.protocol ?? 'http');
  const [hostname, setHostname] = useState(initial?.hostname ?? '');
  const [port, setPort] = useState(String(initial?.port ?? 9090));
  const [username, setUsername] = useState(initial?.username ?? '');
  const [password, setPassword] = useState(initial?.password ?? '');
  const [shellUser, setShellUser] = useState(initial?.shellUser ?? '');
  const [showCockpitPass, setShowCockpitPass] = useState(false);
  const [allowSelfSignedTls, setAllowSelfSignedTls] = useState(
    initial?.allowSelfSignedTls ?? false
  );

  const [proxyEnabled, setProxyEnabled] = useState(initial?.proxy.enabled ?? false);
  const [proxyMode, setProxyMode] = useState<'forward' | 'reverse'>(
    initial?.proxy.mode === 'reverse' ? 'reverse' : 'forward'
  );
  const [proxyUrl, setProxyUrl] = useState(initial?.proxy.url ?? '');
  const [proxyAuthEnabled, setProxyAuthEnabled] = useState(initial?.proxy.authEnabled ?? true);
  const [proxyUsername, setProxyUsername] = useState(initial?.proxy.username ?? '');
  const [proxyPassword, setProxyPassword] = useState(initial?.proxy.password ?? '');
  const [showProxyPass, setShowProxyPass] = useState(false);
  const [useSameCreds, setUseSameCreds] = useState(
    initial?.proxy.useSameCredsForCockpit ?? false
  );
  const [forwardTargetHeader, setForwardTargetHeader] = useState(
    initial?.proxy.forwardTargetHeader ?? false
  );

  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    title: string;
    detail?: string;
  } | null>(null);

  useEffect(() => {
    if (!initial) return;
    setLabel(initial.label);
    setProtocol(initial.protocol);
    setHostname(initial.hostname);
    setPort(String(initial.port));
    setUsername(initial.username);
    setPassword(initial.password);
    setShellUser(initial.shellUser ?? '');
    setAllowSelfSignedTls(Boolean(initial.allowSelfSignedTls));
    setProxyEnabled(initial.proxy.enabled);
    setProxyMode(initial.proxy.mode === 'reverse' ? 'reverse' : 'forward');
    setProxyUrl(initial.proxy.url);
    setProxyAuthEnabled(initial.proxy.authEnabled);
    setProxyUsername(initial.proxy.username);
    setProxyPassword(initial.proxy.password);
    setUseSameCreds(initial.proxy.useSameCredsForCockpit);
    setForwardTargetHeader(initial.proxy.forwardTargetHeader);
    setFeedback(null);
  }, [initial]);

  const buildDraft = (): HostConnection => {
    const parsedPort = Math.min(Math.max(parseInt(port, 10) || 9090, 1), 65535);
    const effectiveCockpitUser =
      proxyEnabled && proxyAuthEnabled && useSameCreds ? proxyUsername.trim() : username.trim();
    const effectiveCockpitPass =
      proxyEnabled && proxyAuthEnabled && useSameCreds ? proxyPassword : password;

    return {
      id: initial?.id ?? `host-${Date.now().toString(36)}`,
      label: label.trim() || hostname.trim() || 'Cockpit Server',
      protocol,
      hostname: hostname.trim(),
      port: parsedPort,
      username: effectiveCockpitUser,
      password: effectiveCockpitPass,
      shellUser: shellUser.trim() || undefined,
      allowSelfSignedTls,
      proxy: {
        enabled: proxyEnabled,
        mode: proxyMode,
        url: normalizeProxyUrl(proxyUrl),
        authEnabled: proxyEnabled && proxyAuthEnabled,
        username: proxyUsername.trim(),
        password: proxyPassword,
        useSameCredsForCockpit: proxyEnabled && proxyAuthEnabled && useSameCreds,
        forwardTargetHeader: proxyEnabled && proxyMode === 'reverse' && forwardTargetHeader,
      },
      pinnedPluginIds: initial?.pinnedPluginIds ?? [],
      webViewPluginIds: initial?.webViewPluginIds ?? [],
      lastConnectedAt: initial?.lastConnectedAt,
    };
  };

  const validate = (): string | null => {
    if (!hostname.trim() || !isValidHostnameInput(hostname)) {
      return 'Enter a valid Cockpit hostname or IP address (e.g. 192.168.10.2).';
    }
    if (proxyEnabled && !isValidProxyUrl(proxyUrl)) {
      return 'Enter a valid HTTPS or HTTP proxy URL (e.g. https://cockpit.yourdomain.com).';
    }
    if (proxyEnabled && proxyAuthEnabled && !proxyUsername.trim()) {
      return 'Enter your HTTPS proxy Basic Auth username.';
    }
    return null;
  };

  const handleTest = async () => {
    const err = validate();
    if (err) {
      setFeedback({ ok: false, title: 'Invalid settings', detail: err });
      return;
    }

    setTesting(true);
    setFeedback(null);
    const draft = buildDraft();
    const res = await authenticateCockpitHost(draft);
    if (res.ok) {
      const plugins = await discoverCockpitPlugins(draft);
      setFeedback({
        ok: true,
        title: `Authenticated to Cockpit ${res.cockpitVersion ?? ''}`.trim(),
        detail: `Discovered ${plugins.length} installed ${
          plugins.length === 1 ? 'plugin' : 'plugins'
        } via ${res.resolvedHttpUrl}.`,
      });
    } else {
      setFeedback({
        ok: false,
        title: res.errorTitle || 'Connection failed',
        detail: res.errorDetail,
      });
    }
    setTesting(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = validate();
    if (err) {
      setFeedback({ ok: false, title: 'Invalid settings', detail: err });
      return;
    }
    onSave(buildDraft());
  };

  const previewHost = {
    protocol,
    hostname: hostname.trim() || '192.168.10.2',
    port: Math.min(Math.max(parseInt(port, 10) || 9090, 1), 65535),
    proxy: {
      enabled: proxyEnabled,
      mode: proxyMode,
      url: normalizeProxyUrl(proxyUrl),
      authEnabled: proxyAuthEnabled,
      username: proxyUsername,
      password: proxyPassword,
      useSameCredsForCockpit: useSameCreds,
      forwardTargetHeader,
    },
  };

  const showSeparateCockpitCreds = !(proxyEnabled && proxyAuthEnabled && useSameCreds);

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-slate-300">Server Name</span>
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="e.g. Homelab Server"
          className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </label>

      {/* Protocol Toggle */}
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-slate-300">Cockpit Protocol</span>
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0F14] border border-[#1E293B]">
          <button
            type="button"
            onClick={() => setProtocol('https')}
            className={`min-h-[42px] px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              protocol === 'https'
                ? 'bg-[#1E293B] text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>HTTPS</span>
          </button>
          <button
            type="button"
            onClick={() => setProtocol('http')}
            className={`min-h-[42px] px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              protocol === 'http'
                ? 'bg-[#1E293B] text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <LockOpen className="w-3.5 h-3.5" />
            <span>HTTP (No TLS)</span>
          </button>
        </div>
      </div>

      {/* Hostname + Port */}
      <div className="grid grid-cols-12 gap-2.5">
        <label className="col-span-8 sm:col-span-9 space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Host IP or Domain</span>
          <input
            type="text"
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
            placeholder="192.168.10.2"
            autoCapitalize="none"
            autoCorrect="off"
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm font-mono text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </label>
        <label className="col-span-4 sm:col-span-3 space-y-1.5">
          <span className="text-xs font-medium text-slate-300">Port</span>
          <input
            type="number"
            value={port}
            onChange={(e) => setPort(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm font-mono text-[#E6EDF3] focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </label>
      </div>

      {(protocol === 'https' || (proxyEnabled && proxyUrl.trim().toLowerCase().startsWith('https://'))) && (
        <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={allowSelfSignedTls}
            onChange={(e) => setAllowSelfSignedTls(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-blue-600 rounded shrink-0"
          />
          <span>Allow self-signed HTTPS certificate (default Cockpit TLS cert)</span>
        </label>
      )}

      {/* HTTPS Proxy + HTTP Basic Auth */}
      <div className="pt-3 border-t border-[#1E293B] space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-medium text-[#E6EDF3]">
              <Globe className="w-4 h-4 text-blue-400 shrink-0" />
              <span>HTTPS Proxy</span>
            </div>
            <p className="text-xs text-slate-400">
              Tunnel to local LAN IPs via HTTPS/HTTP CONNECT proxy or use a reverse proxy
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={proxyEnabled}
            onClick={() => setProxyEnabled((v) => !v)}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium transition-colors shrink-0 cursor-pointer ${
              proxyEnabled ? 'bg-blue-600 text-white' : 'bg-[#0B0F14] border border-[#1E293B] text-slate-400'
            }`}
          >
            {proxyEnabled ? 'Enabled' : 'Off'}
          </button>
        </div>

        {proxyEnabled && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-300">Proxy Mode</span>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0F14] border border-[#1E293B]">
                <button
                  type="button"
                  onClick={() => setProxyMode('forward')}
                  className={`min-h-[40px] px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    proxyMode === 'forward'
                      ? 'bg-[#1E293B] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Forward Proxy (CONNECT)
                </button>
                <button
                  type="button"
                  onClick={() => setProxyMode('reverse')}
                  className={`min-h-[40px] px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    proxyMode === 'reverse'
                      ? 'bg-[#1E293B] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Reverse Proxy
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                {proxyMode === 'forward'
                  ? 'Connects to the proxy host:port and opens an HTTP CONNECT tunnel to your local Cockpit IP & port.'
                  : 'Sends Cockpit requests directly to the reverse proxy URL.'}
              </p>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">Proxy URL</span>
              <input
                type="url"
                value={proxyUrl}
                onChange={(e) => setProxyUrl(e.target.value)}
                placeholder={
                  proxyMode === 'forward'
                    ? 'https://proxy.example.com:56335'
                    : 'https://cockpit.yourdomain.com'
                }
                autoCapitalize="none"
                autoCorrect="off"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm font-mono text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>

            {/* Proxy HTTP Basic Auth Toggle */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Proxy HTTP Basic Auth</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={proxyAuthEnabled}
                onClick={() => setProxyAuthEnabled((v) => !v)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium cursor-pointer ${
                  proxyAuthEnabled
                    ? 'bg-emerald-600/20 border border-emerald-700/60 text-emerald-300'
                    : 'bg-[#0B0F14] border border-[#1E293B] text-slate-400'
                }`}
              >
                {proxyAuthEnabled ? 'Required' : 'None'}
              </button>
            </div>

            {proxyAuthEnabled && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-300">Proxy Username</span>
                    <input
                      type="text"
                      value={proxyUsername}
                      onChange={(e) => setProxyUsername(e.target.value)}
                      autoCapitalize="none"
                      autoCorrect="off"
                      placeholder="proxy-user"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm font-mono text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-300">Proxy Password</span>
                    <div className="relative">
                      <input
                        type={showProxyPass ? 'text' : 'password'}
                        value={proxyPassword}
                        onChange={(e) => setProxyPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowProxyPass((s) => !s)}
                        aria-label="Toggle proxy password visibility"
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                      >
                        {showProxyPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </label>
                </div>

                <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={useSameCreds}
                    onChange={(e) => setUseSameCreds(e.target.checked)}
                    className="w-4 h-4 accent-blue-600 rounded"
                  />
                  <span>Use same username &amp; password for Cockpit login</span>
                </label>
              </div>
            )}

            {proxyMode === 'reverse' && (
              <label className="flex items-start gap-2.5 text-xs text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={forwardTargetHeader}
                  onChange={(e) => setForwardTargetHeader(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-blue-600 rounded shrink-0"
                />
                <span>
                  Send <code className="font-mono text-slate-300">X-Cockpit-Target</code> header ({buildUpstreamCockpitUrl(previewHost)})
                </span>
              </label>
            )}
          </div>
        )}
      </div>

      {/* Cockpit Linux Login */}
      {showSeparateCockpitCreds && (
        <div className="pt-3 border-t border-[#1E293B] space-y-2.5">
          <div className="text-xs font-medium text-slate-300">Cockpit Linux Credentials</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Linux Username</span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="root or admin"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm font-mono text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Linux Password</span>
              <div className="relative">
                <input
                  type={showCockpitPass ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowCockpitPass((s) => !s)}
                  aria-label="Toggle Cockpit password visibility"
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                >
                  {showCockpitPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>
          </div>
        </div>
      )}

      {/* Optional Non-Root Shell User */}
      <div className="pt-3 border-t border-[#1E293B] space-y-1.5">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-slate-300">
            Shell User (Non-Root, Optional)
          </span>
          <input
            type="text"
            value={shellUser}
            onChange={(e) => setShellUser(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            placeholder="Auto-detect non-root Linux user"
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm font-mono text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </label>
        <p className="text-[11px] text-slate-500">
          Keeps Cockpit admin access for plugins while starting the Shell tab as a regular user.
        </p>
      </div>

      {/* Resolved Endpoint Preview */}
      <div className="rounded-xl bg-[#0B0F14] border border-[#1E293B] p-3 font-mono text-[11px] space-y-1 text-slate-400 break-all">
        {proxyEnabled && proxyMode === 'forward' && isValidProxyUrl(proxyUrl) && (
          <div>
            <span className="text-slate-500">Tunnel:</span> {normalizeProxyUrl(proxyUrl)} →{' '}
            {previewHost.hostname}:{previewHost.port}
          </div>
        )}
        <div>
          <span className="text-slate-500">HTTP:</span> {buildCockpitBaseUrl(previewHost)}/cockpit/login
        </div>
        <div>
          <span className="text-slate-500">Socket:</span> {buildCockpitWebSocketUrl(previewHost)}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl p-3.5 text-xs space-y-1 border ${
            feedback.ok
              ? 'bg-emerald-950/30 border-emerald-800/70 text-emerald-300'
              : 'bg-rose-950/30 border-rose-800/70 text-rose-300'
          }`}
        >
          <div className="font-medium">{feedback.title}</div>
          {feedback.detail && <p className="opacity-90 leading-relaxed">{feedback.detail}</p>}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
        <button
          type="button"
          onClick={handleTest}
          disabled={testing}
          className="min-h-[46px] px-4 rounded-xl border border-[#1E293B] bg-[#0B0F14] hover:bg-[#18212E] text-slate-200 text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
        >
          <Wifi className="w-4 h-4" />
          <span>{testing ? 'Testing...' : 'Test Connection'}</span>
        </button>
        <button
          type="submit"
          className="min-h-[46px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium cursor-pointer"
        >
          {submitLabel}
        </button>
      </div>
    </form>
  );
};

interface HostEditorSheetProps {
  open: boolean;
  onClose: () => void;
  initial?: HostConnection | null;
  onSave: (host: HostConnection) => void;
}

export const HostEditorSheet: React.FC<HostEditorSheetProps> = ({
  open,
  onClose,
  initial,
  onSave,
}) => {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={initial ? `Edit ${initial.label}` : 'Add Cockpit Server'}
      subtitle="Credentials are encrypted locally on this device"
    >
      <HostConnectionForm
        initial={initial}
        submitLabel={initial ? 'Save & Reconnect' : 'Save & Connect'}
        onSave={(host) => {
          onSave(host);
          onClose();
        }}
      />
    </BottomSheet>
  );
};
