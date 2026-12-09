import {
  DiscoveredPlugin,
  DiskMountInfo,
  HostConnection,
  JournalSeverity,
  LiveJournalEntry,
  LiveSystemSnapshot,
} from '../types/cockpit';

declare global {
  interface Window {
    HelmAndroidAuth?: {
      setBasicAuth?: (host: string, username: string, password: string) => void;
      clearBasicAuth?: () => void;
    };
  }
}

export function encodeBasicAuth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return `Basic ${btoa(bin)}`;
}

export function isValidHostnameInput(hostname: string): boolean {
  const trimmed = hostname.trim();
  if (!trimmed || trimmed.length > 253) return false;
  if (/[\s/?#@]/.test(trimmed)) return false;
  return /^[a-zA-Z0-9.:-]+$/.test(trimmed);
}

export function normalizeProxyUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function isValidProxyUrl(raw: string): boolean {
  const cleaned = normalizeProxyUrl(raw);
  if (!cleaned) return false;
  try {
    const parsed = new URL(cleaned);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function buildUpstreamCockpitUrl(
  host: Pick<HostConnection, 'protocol' | 'hostname' | 'port'>
): string {
  const cleanHost = host.hostname.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return `${host.protocol}://${cleanHost}:${host.port}`;
}

export function buildCockpitBaseUrl(
  host: Pick<HostConnection, 'protocol' | 'hostname' | 'port' | 'proxy'>
): string {
  if (host.proxy?.enabled && isValidProxyUrl(host.proxy.url)) {
    return normalizeProxyUrl(host.proxy.url);
  }
  return buildUpstreamCockpitUrl(host);
}

export function buildCockpitWebSocketUrl(
  host: Pick<HostConnection, 'protocol' | 'hostname' | 'port' | 'proxy'>
): string {
  const base = buildCockpitBaseUrl(host);
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return `${wsBase}/cockpit/socket`;
}

/**
 * Registers HTTP Basic Auth credentials with the native Android WebView bridge
 * (injected in the Android APK build) so proxied plugin frames & WebSockets
 * automatically answer Android WebView HTTP Basic Auth challenges.
 */
export function syncNativeAndroidProxyAuth(host: HostConnection): void {
  const bridge = typeof window !== 'undefined' ? window.HelmAndroidAuth : undefined;
  if (!bridge) return;

  if (host.proxy?.enabled && host.proxy.authEnabled && isValidProxyUrl(host.proxy.url)) {
    try {
      const parsed = new URL(normalizeProxyUrl(host.proxy.url));
      bridge.setBasicAuth?.(parsed.host, host.proxy.username, host.proxy.password);
      return;
    } catch {
      // ignore invalid URL
    }
  }
  bridge.clearBasicAuth?.();
}

function buildRequestHeaders(
  host: HostConnection,
  mode: 'proxy-gate' | 'cockpit-login' | 'session'
): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'HelmCockpitClient',
  };

  if (host.proxy?.enabled && host.proxy.forwardTargetHeader) {
    headers['X-Cockpit-Target'] = buildUpstreamCockpitUrl(host);
  }

  const hasProxyAuth = Boolean(
    host.proxy?.enabled && host.proxy.authEnabled && host.proxy.username
  );

  if (mode === 'proxy-gate' && hasProxyAuth) {
    headers['Authorization'] = encodeBasicAuth(host.proxy.username, host.proxy.password);
    return headers;
  }

  if (mode === 'cockpit-login') {
    if (hasProxyAuth) {
      headers['Authorization'] = encodeBasicAuth(host.proxy.username, host.proxy.password);
      if (!host.proxy.useSameCredsForCockpit && host.username) {
        headers['X-Authorize'] = encodeBasicAuth(host.username, host.password);
      }
    } else if (host.username) {
      headers['Authorization'] = encodeBasicAuth(host.username, host.password);
    }
    return headers;
  }

  if (mode === 'session' && hasProxyAuth) {
    headers['Authorization'] = encodeBasicAuth(host.proxy.username, host.proxy.password);
  }

  return headers;
}

export interface AuthHandshakeResult {
  ok: boolean;
  cockpitVersion?: string;
  loggedInUser?: string;
  resolvedHttpUrl: string;
  resolvedWsUrl: string;
  errorTitle?: string;
  errorDetail?: string;
}

export async function authenticateCockpitHost(host: HostConnection): Promise<AuthHandshakeResult> {
  const resolvedHttpUrl = buildCockpitBaseUrl(host);
  const resolvedWsUrl = buildCockpitWebSocketUrl(host);

  if (!isValidHostnameInput(host.hostname)) {
    return {
      ok: false,
      resolvedHttpUrl,
      resolvedWsUrl,
      errorTitle: 'Invalid host address',
      errorDetail: 'Enter a valid IP address or hostname without spaces or URL schemes.',
    };
  }

  if (host.proxy?.enabled && !isValidProxyUrl(host.proxy.url)) {
    return {
      ok: false,
      resolvedHttpUrl,
      resolvedWsUrl,
      errorTitle: 'Invalid proxy URL',
      errorDetail: 'Enter a full https:// or http:// proxy address.',
    };
  }

  syncNativeAndroidProxyAuth(host);

  const isMixedContent =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    resolvedHttpUrl.startsWith('http://');

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);

  try {
    const loginRes = await fetch(`${resolvedHttpUrl}/cockpit/login`, {
      method: 'GET',
      headers: buildRequestHeaders(host, 'cockpit-login'),
      credentials: 'include',
      mode: 'cors',
      signal: controller.signal,
    });

    if (loginRes.status === 401) {
      const wwwAuth = loginRes.headers.get('www-authenticate') || '';
      const looksLikeCockpit =
        wwwAuth.toLowerCase().includes('cockpit') ||
        loginRes.headers.has('x-cockpit-version');

      if (host.proxy?.enabled && host.proxy.authEnabled && !looksLikeCockpit) {
        return {
          ok: false,
          resolvedHttpUrl,
          resolvedWsUrl,
          errorTitle: 'HTTPS Proxy Authentication Failed (401)',
          errorDetail:
            'Your reverse proxy rejected the HTTP Basic Auth username or password.',
        };
      }

      return {
        ok: false,
        resolvedHttpUrl,
        resolvedWsUrl,
        errorTitle: 'Cockpit Login Rejected (401)',
        errorDetail:
          'Cockpit rejected the Linux username or password. Check credentials and PAM/Basic auth configuration.',
      };
    }

    if (loginRes.status === 403) {
      return {
        ok: false,
        resolvedHttpUrl,
        resolvedWsUrl,
        errorTitle: 'Access Forbidden (403)',
        errorDetail:
          'Cockpit or the reverse proxy denied access. Verify Origins in /etc/cockpit/cockpit.conf.',
      };
    }

    if (!loginRes.ok) {
      return {
        ok: false,
        resolvedHttpUrl,
        resolvedWsUrl,
        errorTitle: `Endpoint Returned HTTP ${loginRes.status}`,
        errorDetail: `Unexpected response from ${resolvedHttpUrl}/cockpit/login.`,
      };
    }

    const payload = (await loginRes.json().catch(() => ({}))) as {
      version?: string;
      user?: string;
      name?: string;
    };

    return {
      ok: true,
      cockpitVersion: payload.version || 'Unknown',
      loggedInUser: payload.user || payload.name || host.username,
      resolvedHttpUrl,
      resolvedWsUrl,
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    if (isAbort) {
      return {
        ok: false,
        resolvedHttpUrl,
        resolvedWsUrl,
        errorTitle: 'Connection Timed Out',
        errorDetail: `No response from ${resolvedHttpUrl}/cockpit/login within 8 seconds.`,
      };
    }

    if (isMixedContent) {
      return {
        ok: false,
        resolvedHttpUrl,
        resolvedWsUrl,
        errorTitle: 'Blocked Unencrypted HTTP (Mixed Content)',
        errorDetail:
          'Web preview runs on HTTPS and blocks plain http:// requests. Enable an HTTPS Proxy for this host or run inside the Android APK.',
      };
    }

    return {
      ok: false,
      resolvedHttpUrl,
      resolvedWsUrl,
      errorTitle: 'Could Not Reach Cockpit Endpoint',
      errorDetail: `Failed to reach ${resolvedHttpUrl}. Check network reachability, TLS certificate trust, and Cockpit Origins/CORS headers.`,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

interface RawManifestEntry {
  label?: string;
  path?: string;
  order?: number;
  keywords?: Array<string | { matches?: string[] }>;
}

interface RawPackageManifest {
  menu?: Record<string, RawManifestEntry>;
  tools?: Record<string, RawManifestEntry>;
  dashboard?: Record<string, RawManifestEntry>;
}

function extractKeywords(raw: RawManifestEntry['keywords']): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') out.push(item);
    else if (item && Array.isArray(item.matches)) out.push(...item.matches);
  }
  return out;
}

function resolvePluginEntryUrl(baseUrl: string, pkgName: string, entryPath: string): string {
  const cleanPath = entryPath.replace(/^\/+/, '');
  if (cleanPath.startsWith('http://') || cleanPath.startsWith('https://')) {
    return cleanPath;
  }
  const finalPath = cleanPath || 'index.html';
  return `${baseUrl}/cockpit/@localhost/${encodeURIComponent(pkgName)}/${finalPath}`;
}

export async function discoverCockpitPlugins(
  host: HostConnection
): Promise<DiscoveredPlugin[]> {
  const baseUrl = buildCockpitBaseUrl(host);
  const headers = buildRequestHeaders(host, 'session');

  const urls = [
    `${baseUrl}/cockpit/manifests.json`,
    `${baseUrl}/cockpit/@localhost/manifests.json`,
  ];

  let manifests: Record<string, RawPackageManifest> | null = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers,
        credentials: 'include',
        mode: 'cors',
      });
      if (res.ok) {
        manifests = (await res.json()) as Record<string, RawPackageManifest>;
        break;
      }
    } catch {
      // try fallback
    }
  }

  if (!manifests || typeof manifests !== 'object') {
    return [];
  }

  const plugins: DiscoveredPlugin[] = [];
  const sections: Array<'menu' | 'tools' | 'dashboard'> = ['menu', 'tools', 'dashboard'];

  for (const [pkgName, pkgManifest] of Object.entries(manifests)) {
    if (!pkgManifest || typeof pkgManifest !== 'object') continue;
    for (const section of sections) {
      const group = pkgManifest[section];
      if (!group || typeof group !== 'object') continue;

      for (const [entryKey, entry] of Object.entries(group)) {
        if (!entry || typeof entry !== 'object') continue;
        const label = entry.label?.trim() || entryKey;
        const path = entry.path || `${entryKey}.html`;
        plugins.push({
          id: `${pkgName}:${section}:${entryKey}`,
          packageName: pkgName,
          entryKey,
          section,
          label,
          path,
          url: resolvePluginEntryUrl(baseUrl, pkgName, path),
          order: typeof entry.order === 'number' ? entry.order : 100,
          keywords: extractKeywords(entry.keywords),
        });
      }
    }
  }

  return plugins.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}

export interface SpawnResult {
  stdout: string;
  problem?: string;
  exitStatus?: number;
}

export interface PtyHandle {
  channel: string;
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  close: () => void;
}

interface ChannelHandler {
  onData: (chunk: string) => void;
  onClose: (problem?: string, exitStatus?: number) => void;
}

interface CpuStatSample {
  idle: number;
  total: number;
}

interface NetStatSample {
  rx: number;
  tx: number;
  at: number;
}

/**
 * Real Cockpit WebSocket Bridge session (`/cockpit/socket`).
 * Implements Cockpit's `cockpit1` framing protocol (`<channel>\n<payload>`)
 * supporting multiplexed `spawn` commands and interactive PTY shell channels.
 */
export class CockpitSocketSession {
  private ws: WebSocket | null = null;
  private seq = 1;
  private ready = false;
  private channels = new Map<string, ChannelHandler>();
  private readyWaiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
  private lastCpuSample: CpuStatSample | null = null;
  private lastNetSample: NetStatSample | null = null;

  connect(
    host: HostConnection,
    callbacks: {
      onReady?: () => void;
      onClose?: (reason?: string) => void;
      onError?: (message: string) => void;
    }
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const wsUrl = buildCockpitWebSocketUrl(host);
      this.readyWaiters.push({ resolve, reject });

      try {
        this.ws = new WebSocket(wsUrl, ['cockpit1']);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to construct WebSocket';
        this.flushReadyError(new Error(msg));
        callbacks.onError?.(msg);
        return;
      }

      const openTimeout = window.setTimeout(() => {
        if (!this.ready) {
          const err = new Error(`Timed out waiting for Cockpit bridge init on ${wsUrl}`);
          this.flushReadyError(err);
          callbacks.onError?.(err.message);
          this.close();
        }
      }, 8000);

      this.ws.onopen = () => {
        this.sendControl({
          command: 'init',
          version: 1,
          host: 'localhost',
        });
      };

      this.ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        const nl = event.data.indexOf('\n');
        if (nl === -1) return;

        const channel = event.data.slice(0, nl);
        const payload = event.data.slice(nl + 1);

        if (channel === '') {
          try {
            const ctrl = JSON.parse(payload) as Record<string, unknown>;
            this.handleControlFrame(ctrl, openTimeout, callbacks.onReady);
          } catch {
            // ignore malformed control frame
          }
          return;
        }

        const handler = this.channels.get(channel);
        handler?.onData(payload);
      };

      this.ws.onerror = () => {
        window.clearTimeout(openTimeout);
        const msg = `WebSocket error connecting to ${wsUrl}`;
        if (!this.ready) {
          this.flushReadyError(new Error(msg));
        }
        callbacks.onError?.(msg);
      };

      this.ws.onclose = (ev) => {
        window.clearTimeout(openTimeout);
        this.ready = false;
        const reason = ev.reason || `Socket closed (code ${ev.code})`;
        this.flushReadyError(new Error(reason));
        for (const [, handler] of this.channels) {
          handler.onClose('disconnected');
        }
        this.channels.clear();
        callbacks.onClose?.(reason);
      };
    });
  }

  private handleControlFrame(
    ctrl: Record<string, unknown>,
    openTimeout: number,
    onReady?: () => void
  ) {
    const command = ctrl.command;
    if (command === 'init') {
      window.clearTimeout(openTimeout);
      this.ready = true;
      const waiters = [...this.readyWaiters];
      this.readyWaiters = [];
      waiters.forEach((w) => w.resolve());
      onReady?.();
      return;
    }

    if (command === 'ping') {
      this.sendControl({ ...ctrl, command: 'pong' });
      return;
    }

    if (command === 'close') {
      const ch = String(ctrl.channel ?? '');
      const handler = this.channels.get(ch);
      if (handler) {
        this.channels.delete(ch);
        handler.onClose(
          typeof ctrl.problem === 'string' ? ctrl.problem : undefined,
          typeof ctrl['exit-status'] === 'number' ? ctrl['exit-status'] : undefined
        );
      }
    }
  }

  private flushReadyError(err: Error) {
    const waiters = [...this.readyWaiters];
    this.readyWaiters = [];
    waiters.forEach((w) => w.reject(err));
  }

  private sendControl(frame: Record<string, unknown>) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(`\n${JSON.stringify(frame)}`);
  }

  private sendChannel(channel: string, data: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(`${channel}\n${data}`);
  }

  isOpen(): boolean {
    return this.ready && Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  spawn(
    argv: string[],
    opts?: { superuser?: 'try' | 'require' | 'none'; timeoutMs?: number }
  ): Promise<SpawnResult> {
    if (!this.isOpen()) {
      return Promise.reject(new Error('Cockpit socket is not connected'));
    }

    const channel = `helm-cmd-${this.seq++}`;
    return new Promise((resolve, reject) => {
      let stdout = '';
      const timeout = window.setTimeout(() => {
        this.channels.delete(channel);
        this.sendControl({ command: 'close', channel });
        reject(new Error(`Command timed out: ${argv[0]}`));
      }, opts?.timeoutMs ?? 12000);

      this.channels.set(channel, {
        onData: (chunk) => {
          stdout += chunk;
        },
        onClose: (problem, exitStatus) => {
          window.clearTimeout(timeout);
          resolve({ stdout, problem, exitStatus });
        },
      });

      this.sendControl({
        command: 'open',
        channel,
        payload: 'stream',
        spawn: argv,
        err: 'message',
        ...(opts?.superuser && opts.superuser !== 'none' ? { superuser: opts.superuser } : {}),
      });
    });
  }

  openShell(
    cols: number,
    rows: number,
    callbacks: { onData: (chunk: string) => void; onClose: (problem?: string) => void }
  ): PtyHandle | null {
    if (!this.isOpen()) return null;
    const channel = `helm-pty-${this.seq++}`;

    this.channels.set(channel, {
      onData: callbacks.onData,
      onClose: (problem) => callbacks.onClose(problem),
    });

    this.sendControl({
      command: 'open',
      channel,
      payload: 'stream',
      spawn: ['/bin/bash', '-i'],
      pty: true,
      environ: ['TERM=xterm-256color', 'LANG=C.UTF-8'],
      window: { rows, cols },
    });

    return {
      channel,
      write: (data: string) => this.sendChannel(channel, data),
      resize: (nextCols: number, nextRows: number) => {
        this.sendControl({
          command: 'options',
          channel,
          window: { rows: nextRows, cols: nextCols },
        });
      },
      close: () => {
        this.channels.delete(channel);
        this.sendControl({ command: 'close', channel });
      },
    };
  }

  async fetchLiveMetrics(): Promise<LiveSystemSnapshot> {
    const probeScript = [
      'echo "===HOST==="',
      'hostname 2>/dev/null || uname -n',
      'uname -r',
      'uname -m',
      'grep -m1 "^PRETTY_NAME=" /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d \'"\' || uname -s',
      'nproc 2>/dev/null || echo 1',
      'echo "===UPTIME==="',
      'cat /proc/uptime 2>/dev/null || echo "0 0"',
      'echo "===LOAD==="',
      'cat /proc/loadavg 2>/dev/null || echo "0 0 0"',
      'echo "===CPU==="',
      'head -n 1 /proc/stat 2>/dev/null',
      'echo "===MEM==="',
      'grep -E "^(MemTotal|MemAvailable|SwapTotal|SwapFree):" /proc/meminfo 2>/dev/null',
      'echo "===DISK==="',
      'df -B1 -P -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null | tail -n +2',
      'echo "===NET==="',
      'tail -n +3 /proc/net/dev 2>/dev/null',
      'echo "===FAILED==="',
      'systemctl --failed --no-legend --plain 2>/dev/null | awk \'{print $1}\'',
    ].join('\n');

    const res = await this.spawn(['/bin/sh', '-c', probeScript]);
    if (res.problem && !res.stdout) {
      throw new Error(`Cockpit bridge error: ${res.problem}`);
    }

    const sections: Record<string, string[]> = {};
    let current = '';
    for (const rawLine of res.stdout.split('\n')) {
      const line = rawLine.trimEnd();
      const marker = /^===([A-Z]+)===$/.exec(line.trim());
      if (marker) {
        current = marker[1];
        sections[current] = [];
      } else if (current && line.trim() !== '') {
        sections[current].push(line);
      }
    }

    const hostLines = sections.HOST ?? [];
    const hostname = hostLines[0] || 'localhost';
    const kernel = hostLines[1] || '';
    const arch = hostLines[2] || '';
    const osName = hostLines[3] || 'Linux';
    const cpuCores = Math.max(parseInt(hostLines[4] || '1', 10) || 1, 1);

    const uptimeSeconds = Math.floor(parseFloat((sections.UPTIME?.[0] || '0').split(/\s+/)[0]) || 0);

    const loadParts = (sections.LOAD?.[0] || '0 0 0').split(/\s+/).map((n) => parseFloat(n) || 0);
    const loadAvg: [number, number, number] = [
      loadParts[0] ?? 0,
      loadParts[1] ?? 0,
      loadParts[2] ?? 0,
    ];

    let cpuPercent: number | null = null;
    const cpuLine = sections.CPU?.[0] || '';
    const cpuNums = cpuLine
      .replace(/^cpu\s+/, '')
      .trim()
      .split(/\s+/)
      .map((n) => parseInt(n, 10) || 0);

    if (cpuNums.length >= 4) {
      const idle = (cpuNums[3] ?? 0) + (cpuNums[4] ?? 0);
      const total = cpuNums.reduce((acc, v) => acc + v, 0);
      if (this.lastCpuSample && total > this.lastCpuSample.total) {
        const dTotal = total - this.lastCpuSample.total;
        const dIdle = idle - this.lastCpuSample.idle;
        cpuPercent = Math.round(Math.max(0, Math.min(100, ((dTotal - dIdle) / dTotal) * 100)));
      }
      this.lastCpuSample = { idle, total };
    }

    const memMap: Record<string, number> = {};
    for (const line of sections.MEM ?? []) {
      const match = /^(\w+):\s+(\d+)/.exec(line);
      if (match) memMap[match[1]] = parseInt(match[2], 10) * 1024;
    }
    const memTotalBytes = memMap.MemTotal ?? 0;
    const memAvailBytes = memMap.MemAvailable ?? 0;
    const memUsedBytes = Math.max(0, memTotalBytes - memAvailBytes);
    const swapTotalBytes = memMap.SwapTotal ?? 0;
    const swapFreeBytes = memMap.SwapFree ?? 0;
    const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);

    const disks: DiskMountInfo[] = [];
    for (const line of sections.DISK ?? []) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 6) {
        const totalBytes = parseInt(parts[1], 10) || 0;
        const usedBytes = parseInt(parts[2], 10) || 0;
        const mount = parts.slice(5).join(' ');
        if (totalBytes > 0) {
          disks.push({ filesystem: parts[0], totalBytes, usedBytes, mount });
        }
      }
    }

    let netRxBytes = 0;
    let netTxBytes = 0;
    for (const line of sections.NET ?? []) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const iface = line.slice(0, colonIdx).trim();
      if (iface === 'lo') continue;
      const stats = line.slice(colonIdx + 1).trim().split(/\s+/);
      if (stats.length >= 9) {
        netRxBytes += parseInt(stats[0], 10) || 0;
        netTxBytes += parseInt(stats[8], 10) || 0;
      }
    }

    const now = Date.now();
    let netRxRateBps: number | null = null;
    let netTxRateBps: number | null = null;
    if (this.lastNetSample && now > this.lastNetSample.at) {
      const dtSec = (now - this.lastNetSample.at) / 1000;
      if (dtSec > 0.2) {
        netRxRateBps = Math.max(0, (netRxBytes - this.lastNetSample.rx) / dtSec);
        netTxRateBps = Math.max(0, (netTxBytes - this.lastNetSample.tx) / dtSec);
      }
    }
    this.lastNetSample = { rx: netRxBytes, tx: netTxBytes, at: now };

    const failedUnits = (sections.FAILED ?? []).map((u) => u.trim()).filter(Boolean);

    return {
      hostname,
      osName,
      kernel,
      arch,
      uptimeSeconds,
      cpuPercent,
      cpuCores,
      loadAvg,
      memUsedBytes,
      memTotalBytes,
      swapUsedBytes,
      swapTotalBytes,
      disks,
      netRxBytes,
      netTxBytes,
      netRxRateBps,
      netTxRateBps,
      failedUnits,
      sampledAt: now,
    };
  }

  async fetchLiveJournal(opts?: {
    priority?: string;
    unit?: string;
    limit?: number;
  }): Promise<LiveJournalEntry[]> {
    const argv = ['journalctl', '--no-pager', '-o', 'json', '-n', String(opts?.limit ?? 120), '-r'];
    if (opts?.priority && opts.priority !== 'all') {
      argv.push('-p', opts.priority);
    }
    if (opts?.unit && opts.unit !== 'all') {
      argv.push('-u', opts.unit);
    }

    const res = await this.spawn(argv, { superuser: 'try' });
    const entries: LiveJournalEntry[] = [];

    for (const line of res.stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        const rawPri = parseInt(String(obj.PRIORITY ?? '6'), 10);
        const priorityNum = Number.isNaN(rawPri) ? 6 : rawPri;
        const priorityLabel: JournalSeverity =
          priorityNum <= 2
            ? 'crit'
            : priorityNum === 3
            ? 'err'
            : priorityNum === 4
            ? 'warning'
            : priorityNum === 5
            ? 'notice'
            : 'info';

        const usec = parseInt(String(obj.__REALTIME_TIMESTAMP ?? '0'), 10);
        const dt = usec > 0 ? new Date(Math.floor(usec / 1000)) : new Date();
        const timestamp = dt.toTimeString().slice(0, 8);

        const msgVal = obj.MESSAGE;
        const message = Array.isArray(msgVal)
          ? new TextDecoder().decode(new Uint8Array(msgVal as number[]))
          : String(msgVal ?? '');

        entries.push({
          id: String(obj.__CURSOR ?? `${usec}-${entries.length}`),
          timestamp,
          priorityNum,
          priorityLabel,
          unit: String(obj._SYSTEMD_UNIT ?? obj.SYSLOG_IDENTIFIER ?? 'kernel'),
          pid: String(obj._PID ?? '—'),
          bootId: String(obj._BOOT_ID ?? '').slice(0, 8) || '—',
          message,
        });
      } catch {
        // skip unparseable journal line
      }
    }

    return entries;
  }

  async triggerPower(action: 'reboot' | 'poweroff'): Promise<SpawnResult> {
    return this.spawn(['systemctl', action], { superuser: 'try' });
  }

  close() {
    this.ready = false;
    this.channels.clear();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
