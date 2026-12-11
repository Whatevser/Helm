import {
  DetailedMetricsSample,
  DiscoveredPlugin,
  DiskMountInfo,
  HostConnection,
  JournalSeverity,
  LiveJournalEntry,
  LiveSystemSnapshot,
  MetricsDiskRate,
  MetricsInterfaceRate,
  PcpStatusInfo,
  TopProcessInfo,
  TransportMode,
} from '../types/cockpit';

interface HelmAndroidBridgeApi {
  isAvailable?: () => boolean;
  getLoopbackBaseUrl?: () => string;
  getBridgeToken?: () => string;
  configureTarget?: (
    targetBaseUrl: string,
    proxyBasicAuthHeader: string,
    cockpitTargetHeader: string,
    allowSelfSignedTls: boolean
  ) => string;
  configureTargetWithProxy?: (
    targetBaseUrl: string,
    forwardProxyUrl: string,
    forwardProxyAuthHeader: string,
    reverseProxyAuthHeader: string,
    cockpitTargetHeader: string,
    allowSelfSignedTls: boolean
  ) => string;
  clearSession?: () => void;
  getLastUpstreamError?: () => string;
  setActiveHostLabel?: (label: string) => void;
  getPersistentSessionState?: () => string;
  disconnectPersistentSession?: () => void;
  probePersistentSession?: () => void;
  setKeepAliveActive?: (active: boolean, hostLabel: string) => void;
  setDownloadKeepAliveActive?: (active: boolean, hostLabel: string) => void;
  isIgnoringBatteryOptimizations?: () => boolean;
  requestIgnoreBatteryOptimizations?: () => boolean;
}

export type NativeSessionStatus = 'idle' | 'connected' | 'disconnected';

export interface NativePersistentSessionState {
  state: NativeSessionStatus;
  hostLabel: string;
  clientAttached: boolean;
  lastInboundAgoMs: number;
  reason: string;
}

export interface NativeSessionStateEvent {
  state: NativeSessionStatus;
  hostLabel: string;
  reason: string;
}

declare global {
  interface Window {
    HelmAndroidBridge?: HelmAndroidBridgeApi;
    HelmAndroidAuth?: {
      setBasicAuth?: (host: string, username: string, password: string) => void;
      clearBasicAuth?: () => void;
    };
    __helmNativeResumed?: () => void;
    __helmNativeSessionState?: (rawJson: string) => void;
  }
}

interface ActiveAndroidBridge {
  baseUrl: string;
  token: string;
  api: HelmAndroidBridgeApi;
}

const nativeResumeListeners = new Set<() => void>();
const nativeSessionStateListeners = new Set<(ev: NativeSessionStateEvent) => void>();

function ensureNativeLifecycleHooks() {
  if (typeof window === 'undefined') return;
  if (!window.__helmNativeResumed) {
    window.__helmNativeResumed = () => {
      nativeResumeListeners.forEach((cb) => {
        try {
          cb();
        } catch {
          // ignore listener failure
        }
      });
    };
  }
  if (!window.__helmNativeSessionState) {
    window.__helmNativeSessionState = (rawJson: string) => {
      try {
        const parsed = JSON.parse(rawJson) as Partial<NativeSessionStateEvent>;
        const state: NativeSessionStatus =
          parsed.state === 'connected' || parsed.state === 'disconnected'
            ? parsed.state
            : 'idle';
        const ev: NativeSessionStateEvent = {
          state,
          hostLabel: typeof parsed.hostLabel === 'string' ? parsed.hostLabel : 'Cockpit',
          reason: typeof parsed.reason === 'string' ? parsed.reason : '',
        };
        nativeSessionStateListeners.forEach((cb) => {
          try {
            cb(ev);
          } catch {
            // ignore listener failure
          }
        });
      } catch {
        // ignore malformed native event
      }
    };
  }
}

export function getActiveAndroidBridge(): ActiveAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const api = window.HelmAndroidBridge;
  if (!api?.isAvailable?.()) return null;
  const baseUrl = (api.getLoopbackBaseUrl?.() || '').replace(/\/+$/, '');
  const token = api.getBridgeToken?.() || '';
  if (!baseUrl.startsWith('http://127.0.0.1:') || !token) return null;
  return { baseUrl, token, api };
}

export function clearNativeBridgeSession(): void {
  const active = getActiveAndroidBridge();
  active?.api.clearSession?.();
}

export function setNativeDownloadKeepAlive(active: boolean, hostLabel = 'Cockpit'): void {
  const bridge = getActiveAndroidBridge();
  if (bridge?.api.setDownloadKeepAliveActive) {
    bridge.api.setDownloadKeepAliveActive(active, hostLabel);
  } else {
    bridge?.api.setKeepAliveActive?.(active, hostLabel);
  }
}

export function getNativePersistentSessionState(): NativePersistentSessionState | null {
  const bridge = getActiveAndroidBridge();
  const raw = bridge?.api.getPersistentSessionState?.();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<NativePersistentSessionState>;
    const state: NativeSessionStatus =
      parsed.state === 'connected' || parsed.state === 'disconnected' ? parsed.state : 'idle';
    return {
      state,
      hostLabel: typeof parsed.hostLabel === 'string' ? parsed.hostLabel : 'Cockpit',
      clientAttached: Boolean(parsed.clientAttached),
      lastInboundAgoMs: typeof parsed.lastInboundAgoMs === 'number' ? parsed.lastInboundAgoMs : -1,
      reason: typeof parsed.reason === 'string' ? parsed.reason : '',
    };
  } catch {
    return null;
  }
}

export function probeNativePersistentSession(): void {
  const bridge = getActiveAndroidBridge();
  bridge?.api.probePersistentSession?.();
}

export function disconnectNativePersistentSession(): void {
  const bridge = getActiveAndroidBridge();
  bridge?.api.disconnectPersistentSession?.();
}

export function isAndroidBatteryUnrestricted(): boolean | null {
  const bridge = getActiveAndroidBridge();
  if (!bridge?.api.isIgnoringBatteryOptimizations) return null;
  try {
    return Boolean(bridge.api.isIgnoringBatteryOptimizations());
  } catch {
    return null;
  }
}

export function requestAndroidBatteryUnrestricted(): boolean {
  const bridge = getActiveAndroidBridge();
  if (!bridge?.api.requestIgnoreBatteryOptimizations) return false;
  try {
    return Boolean(bridge.api.requestIgnoreBatteryOptimizations());
  } catch {
    return false;
  }
}

export function subscribeNativeLifecycle(handlers: {
  onResumed?: () => void;
  onSessionState?: (ev: NativeSessionStateEvent) => void;
}): () => void {
  ensureNativeLifecycleHooks();
  if (handlers.onResumed) nativeResumeListeners.add(handlers.onResumed);
  if (handlers.onSessionState) nativeSessionStateListeners.add(handlers.onSessionState);
  return () => {
    if (handlers.onResumed) nativeResumeListeners.delete(handlers.onResumed);
    if (handlers.onSessionState) nativeSessionStateListeners.delete(handlers.onSessionState);
  };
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

export function getEffectiveProxyMode(
  host: Pick<HostConnection, 'proxy'>
): 'forward' | 'reverse' {
  return host.proxy?.mode === 'reverse' ? 'reverse' : 'forward';
}

export function isForwardProxyEnabled(
  host: Pick<HostConnection, 'proxy'>
): boolean {
  return Boolean(
    host.proxy?.enabled &&
      isValidProxyUrl(host.proxy.url) &&
      getEffectiveProxyMode(host) === 'forward'
  );
}

export function isReverseProxyEnabled(
  host: Pick<HostConnection, 'proxy'>
): boolean {
  return Boolean(
    host.proxy?.enabled &&
      isValidProxyUrl(host.proxy.url) &&
      getEffectiveProxyMode(host) === 'reverse'
  );
}

export function buildCockpitBaseUrl(
  host: Pick<HostConnection, 'protocol' | 'hostname' | 'port' | 'proxy'>
): string {
  if (isReverseProxyEnabled(host)) {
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

export function formatResolvedEndpointLabel(
  host: Pick<HostConnection, 'protocol' | 'hostname' | 'port' | 'proxy'>
): string {
  const base = buildCockpitBaseUrl(host);
  if (isForwardProxyEnabled(host)) {
    return `${base} via ${normalizeProxyUrl(host.proxy.url)}`;
  }
  return base;
}

/**
 * Registers HTTP Basic Auth credentials with the legacy WebView auth handler
 * and configures the native 127.0.0.1 loopback bridge when running inside the Android APK.
 */
export function syncNativeAndroidProxyAuth(host: HostConnection): void {
  const authBridge = typeof window !== 'undefined' ? window.HelmAndroidAuth : undefined;
  if (authBridge) {
    if (isReverseProxyEnabled(host) && host.proxy.authEnabled) {
      try {
        const parsed = new URL(normalizeProxyUrl(host.proxy.url));
        authBridge.setBasicAuth?.(parsed.host, host.proxy.username, host.proxy.password);
      } catch {
        authBridge.clearBasicAuth?.();
      }
    } else {
      authBridge.clearBasicAuth?.();
    }
  }
}

function configureAndroidBridge(host: HostConnection): {
  mode: TransportMode;
  httpBaseUrl: string;
  wsUrl: string;
  bridgeToken?: string;
  api?: HelmAndroidBridgeApi;
  configError?: string;
} {
  const directHttpBase = buildCockpitBaseUrl(host);
  const directWsUrl = buildCockpitWebSocketUrl(host);
  const active = getActiveAndroidBridge();

  if (!active) {
    return {
      mode: 'direct',
      httpBaseUrl: directHttpBase,
      wsUrl: directWsUrl,
    };
  }

  const forwardProxy = isForwardProxyEnabled(host);
  const reverseProxy = isReverseProxyEnabled(host);
  const proxyBasicAuth =
    host.proxy?.enabled && host.proxy.authEnabled && host.proxy.username
      ? encodeBasicAuth(host.proxy.username, host.proxy.password)
      : '';
  const targetHeader =
    reverseProxy && host.proxy.forwardTargetHeader
      ? buildUpstreamCockpitUrl(host)
      : '';

  let res: string | undefined;
  if (active.api.configureTargetWithProxy) {
    res = active.api.configureTargetWithProxy(
      directHttpBase,
      forwardProxy ? normalizeProxyUrl(host.proxy.url) : '',
      forwardProxy ? proxyBasicAuth : '',
      reverseProxy ? proxyBasicAuth : '',
      targetHeader,
      Boolean(host.allowSelfSignedTls)
    );
  } else {
    res = active.api.configureTarget?.(
      directHttpBase,
      reverseProxy ? proxyBasicAuth : '',
      targetHeader,
      Boolean(host.allowSelfSignedTls)
    );
  }

  active.api.setActiveHostLabel?.(host.label || host.hostname || 'Cockpit');

  const wsUrl = `${active.baseUrl.replace(/^http:\/\//i, 'ws://')}/cockpit/socket?_helm_tok=${encodeURIComponent(active.token)}&_helm_persist=1`;

  if (res && res !== 'ok') {
    return {
      mode: 'android-bridge',
      httpBaseUrl: active.baseUrl,
      wsUrl,
      bridgeToken: active.token,
      api: active.api,
      configError: res,
    };
  }

  return {
    mode: 'android-bridge',
    httpBaseUrl: active.baseUrl,
    wsUrl,
    bridgeToken: active.token,
    api: active.api,
  };
}

function buildRequestHeaders(
  host: HostConnection,
  mode: 'cockpit-login' | 'session',
  bridgeToken?: string
): Record<string, string> {
  const headers: Record<string, string> = {};

  if (bridgeToken) {
    headers['X-Helm-Bridge-Token'] = bridgeToken;
  }

  const reverseProxy = isReverseProxyEnabled(host);
  if (reverseProxy && host.proxy.forwardTargetHeader) {
    headers['X-Cockpit-Target'] = buildUpstreamCockpitUrl(host);
  }

  const hasReverseProxyAuth = Boolean(
    reverseProxy && host.proxy.authEnabled && host.proxy.username
  );

  if (mode === 'cockpit-login') {
    headers['X-Superuser'] = 'any';
    if (hasReverseProxyAuth) {
      headers['Authorization'] = encodeBasicAuth(host.proxy.username, host.proxy.password);
      if (!host.proxy.useSameCredsForCockpit && host.username) {
        headers['X-Authorize'] = encodeBasicAuth(host.username, host.password);
      }
    } else if (host.username) {
      headers['Authorization'] = encodeBasicAuth(host.username, host.password);
    }
    return headers;
  }

  if (mode === 'session' && hasReverseProxyAuth) {
    headers['Authorization'] = encodeBasicAuth(host.proxy.username, host.proxy.password);
  }

  return headers;
}

export interface AuthHandshakeResult {
  ok: boolean;
  httpStatus?: number;
  transportMode: TransportMode;
  cockpitVersion?: string;
  loggedInUser?: string;
  resolvedHttpUrl: string;
  resolvedWsUrl: string;
  errorTitle?: string;
  errorDetail?: string;
}

export async function authenticateCockpitHost(host: HostConnection): Promise<AuthHandshakeResult> {
  const resolvedHttpUrl = formatResolvedEndpointLabel(host);
  const resolvedWsUrl = buildCockpitWebSocketUrl(host);

  if (!isValidHostnameInput(host.hostname)) {
    return {
      ok: false,
      transportMode: 'direct',
      resolvedHttpUrl,
      resolvedWsUrl,
      errorTitle: 'Invalid host address',
      errorDetail: 'Enter a valid IP address or hostname without spaces or URL schemes.',
    };
  }

  if (host.proxy?.enabled && !isValidProxyUrl(host.proxy.url)) {
    return {
      ok: false,
      transportMode: 'direct',
      resolvedHttpUrl,
      resolvedWsUrl,
      errorTitle: 'Invalid proxy URL',
      errorDetail: 'Enter a full https:// or http:// proxy address (e.g. https://proxy.example.com:56335).',
    };
  }

  syncNativeAndroidProxyAuth(host);
  const transport = configureAndroidBridge(host);

  if (transport.configError) {
    return {
      ok: false,
      transportMode: transport.mode,
      resolvedHttpUrl,
      resolvedWsUrl,
      errorTitle: 'Android Bridge Configuration Error',
      errorDetail: transport.configError,
    };
  }

  const isMixedContent =
    transport.mode === 'direct' &&
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    buildCockpitBaseUrl(host).startsWith('http://');

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);

  try {
    const loginRes = await fetch(`${transport.httpBaseUrl}/cockpit/login`, {
      method: 'GET',
      headers: buildRequestHeaders(host, 'cockpit-login', transport.bridgeToken),
      credentials: 'include',
      mode: 'cors',
      signal: controller.signal,
    });

    if (loginRes.status === 502) {
      const nativeErr =
        transport.api?.getLastUpstreamError?.() ||
        (await loginRes.text().catch(() => '')).trim();
      const isTlsErr = /ssl|cert|handshake|trust|pkix/i.test(nativeErr);
      const isProxyAuthErr = /407|proxy authentication/i.test(nativeErr);
      return {
        ok: false,
        httpStatus: 502,
        transportMode: transport.mode,
        resolvedHttpUrl,
        resolvedWsUrl,
        errorTitle: isProxyAuthErr
          ? 'Proxy Authentication Failed (407)'
          : isTlsErr
          ? 'TLS Certificate Rejected'
          : 'Upstream Connection Failed',
        errorDetail: isTlsErr
          ? `${nativeErr}. Enable "Allow Self-Signed HTTPS Certificate" in this host's settings if your proxy or Cockpit uses a self-signed certificate.`
          : nativeErr || `Android bridge could not reach ${resolvedHttpUrl}.`,
      };
    }

    if (loginRes.status === 401) {
      const wwwAuth = loginRes.headers.get('www-authenticate') || '';
      const looksLikeCockpit =
        wwwAuth.toLowerCase().includes('cockpit') ||
        loginRes.headers.has('x-cockpit-version');

      if (isReverseProxyEnabled(host) && host.proxy.authEnabled && !looksLikeCockpit) {
        return {
          ok: false,
          httpStatus: 401,
          transportMode: transport.mode,
          resolvedHttpUrl,
          resolvedWsUrl,
          errorTitle: 'HTTPS Proxy Authentication Failed (401)',
          errorDetail:
            'Your reverse proxy rejected the HTTP Basic Auth username or password.',
        };
      }

      return {
        ok: false,
        httpStatus: 401,
        transportMode: transport.mode,
        resolvedHttpUrl,
        resolvedWsUrl,
        errorTitle: 'Cockpit Login Rejected (401)',
        errorDetail:
          'Cockpit rejected the Linux username or password. Check credentials and PAM login access on the server.',
      };
    }

    if (loginRes.status === 403) {
      return {
        ok: false,
        httpStatus: 403,
        transportMode: transport.mode,
        resolvedHttpUrl,
        resolvedWsUrl,
        errorTitle: 'Access Forbidden (403)',
        errorDetail:
          transport.mode === 'android-bridge'
            ? 'Cockpit or the reverse proxy denied access to /cockpit/login.'
            : 'Cockpit denied cross-origin access. Run inside the Android APK or add this origin to /etc/cockpit/cockpit.conf.',
      };
    }

    if (!loginRes.ok) {
      return {
        ok: false,
        httpStatus: loginRes.status,
        transportMode: transport.mode,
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
      transportMode: transport.mode,
      cockpitVersion: payload.version || loginRes.headers.get('x-cockpit-version') || 'Unknown',
      loggedInUser: payload.user || payload.name || host.username,
      resolvedHttpUrl,
      resolvedWsUrl,
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    if (isAbort) {
      return {
        ok: false,
        transportMode: transport.mode,
        resolvedHttpUrl,
        resolvedWsUrl,
        errorTitle: 'Connection Timed Out',
        errorDetail: `No response from ${resolvedHttpUrl}/cockpit/login within 12 seconds.`,
      };
    }

    if (isMixedContent) {
      return {
        ok: false,
        transportMode: transport.mode,
        resolvedHttpUrl,
        resolvedWsUrl,
        errorTitle: 'Blocked Unencrypted HTTP (Mixed Content)',
        errorDetail:
          'Web preview runs on HTTPS and blocks plain http:// requests. Use the Android APK or an HTTPS proxy.',
      };
    }

    const nativeErr = transport.api?.getLastUpstreamError?.();
    return {
      ok: false,
      transportMode: transport.mode,
      resolvedHttpUrl,
      resolvedWsUrl,
      errorTitle: 'Could Not Reach Cockpit Endpoint',
      errorDetail:
        nativeErr ||
        (transport.mode === 'android-bridge'
          ? `Native Android bridge failed to reach ${resolvedHttpUrl}. Verify WireGuard routing and port ${host.port}.`
          : `Failed to reach ${resolvedHttpUrl}. Direct browser access is blocked by Cockpit CORS/Origin rules unless running inside the Android APK.`),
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

function resolvePluginEntryUrl(
  baseUrl: string,
  pkgName: string,
  entryPath: string,
  bridgeToken?: string
): string {
  const cleanPath = entryPath.replace(/^\/+/, '');
  if (cleanPath.startsWith('http://') || cleanPath.startsWith('https://')) {
    return cleanPath;
  }
  const finalPath = cleanPath || 'index.html';
  const rawUrl = `${baseUrl}/cockpit/@localhost/${encodeURIComponent(pkgName)}/${finalPath}`;
  if (!bridgeToken) return rawUrl;
  const joiner = rawUrl.includes('?') ? '&' : '?';
  return `${rawUrl}${joiner}_helm_tok=${encodeURIComponent(bridgeToken)}`;
}

export async function discoverCockpitPlugins(
  host: HostConnection
): Promise<DiscoveredPlugin[]> {
  const transport = configureAndroidBridge(host);
  const headers = buildRequestHeaders(host, 'session', transport.bridgeToken);

  const urls = [
    `${transport.httpBaseUrl}/cockpit/manifests.json`,
    `${transport.httpBaseUrl}/cockpit/@localhost/manifests.json`,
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
          url: resolvePluginEntryUrl(transport.httpBaseUrl, pkgName, path, transport.bridgeToken),
          order: typeof entry.order === 'number' ? entry.order : 100,
          keywords: extractKeywords(entry.keywords),
        });
      }
    }
  }

  return plugins.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}

export function buildCockpitMetricsPlugin(
  host: HostConnection,
  discovered: DiscoveredPlugin[]
): DiscoveredPlugin {
  const existing = discovered.find(
    (p) =>
      p.packageName === 'metrics' ||
      p.id.toLowerCase().includes('metrics') ||
      p.path.toLowerCase().includes('metrics')
  );
  if (existing) {
    return { ...existing, forceRawWebView: true };
  }
  const transport = configureAndroidBridge(host);
  return {
    id: 'metrics:system:index',
    packageName: 'metrics',
    entryKey: 'metrics',
    section: 'menu',
    label: 'Metrics & History',
    path: 'index.html',
    url: resolvePluginEntryUrl(transport.httpBaseUrl, 'metrics', 'index.html', transport.bridgeToken),
    order: 5,
    keywords: ['metrics', 'cpu', 'memory', 'disk', 'network', 'pcp'],
    forceRawWebView: true,
  };
}

function sanitizePosixUsername(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'root') return '';
  return /^[a-z_][a-z0-9_-]{0,31}\$?$/.test(trimmed) ? trimmed : '';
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

interface DetailedCpuSample {
  user: number;
  nice: number;
  system: number;
  idle: number;
  iowait: number;
  irq: number;
  softirq: number;
  steal: number;
  total: number;
}

interface DetailedDiskSample {
  at: number;
  devices: Record<string, { readBytes: number; writeBytes: number }>;
}

interface DetailedNetSample {
  at: number;
  interfaces: Record<string, { rx: number; tx: number }>;
}

/**
 * Real Cockpit WebSocket Bridge session (`/cockpit/socket`).
 * Implements Cockpit's `cockpit1` framing protocol (`<channel>\n<payload>`)
 * supporting multiplexed `spawn` commands and interactive PTY shell channels.
 */
export class CockpitSocketSession {
  private static readonly PING_INTERVAL_MS = 20000;
  private static readonly PONG_TIMEOUT_MS = 10000;

  private ws: WebSocket | null = null;
  private seq = 1;
  private ready = false;
  private manualClose = false;
  private detachedWhileNativeAlive = false;
  private reattachingPromise: Promise<boolean> | null = null;
  private lastCallbacks: {
    onReady?: () => void;
    onClose?: (reason?: string, wasManual?: boolean) => void;
    onError?: (message: string) => void;
  } = {};
  private pingTimer: number | null = null;
  private pongGraceTimer: number | null = null;
  private lastTickAt = 0;
  private lastMessageAt = 0;
  private channels = new Map<string, ChannelHandler>();
  private readyWaiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
  private lastCpuSample: CpuStatSample | null = null;
  private lastNetSample: NetStatSample | null = null;
  private lastDetailedCpu: DetailedCpuSample | null = null;
  private lastDetailedDisk: DetailedDiskSample | null = null;
  private lastDetailedNet: DetailedNetSample | null = null;

  connect(
    host: HostConnection,
    callbacks: {
      onReady?: () => void;
      onClose?: (reason?: string, wasManual?: boolean) => void;
      onError?: (message: string) => void;
    },
    options?: { resumeExisting?: boolean }
  ): Promise<void> {
    this.lastCallbacks = callbacks;
    return this.openLocalSocket(host, callbacks, Boolean(options?.resumeExisting));
  }

  private openLocalSocket(
    host: HostConnection,
    callbacks: {
      onReady?: () => void;
      onClose?: (reason?: string, wasManual?: boolean) => void;
      onError?: (message: string) => void;
    },
    resumeExisting: boolean
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const transport = configureAndroidBridge(host);
      const displayWsUrl = buildCockpitWebSocketUrl(host);
      const targetWsUrl =
        resumeExisting && transport.mode === 'android-bridge'
          ? `${transport.wsUrl}&_helm_resume=1`
          : transport.wsUrl;

      this.manualClose = false;
      this.detachedWhileNativeAlive = false;
      this.stopKeepalive();
      this.readyWaiters.push({ resolve, reject });

      let socket: WebSocket;
      try {
        socket = new WebSocket(targetWsUrl, ['cockpit1']);
        socket.binaryType = 'arraybuffer';
        this.ws = socket;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to construct WebSocket';
        this.flushReadyError(new Error(msg));
        callbacks.onError?.(msg);
        return;
      }

      const openTimeout = window.setTimeout(() => {
        if (this.ws !== socket) return;
        if (!this.ready) {
          const nativeErr = transport.api?.getLastUpstreamError?.();
          const err = new Error(
            nativeErr || `Timed out waiting for Cockpit bridge init on ${displayWsUrl}`
          );
          this.flushReadyError(err);
          if (!resumeExisting) {
            callbacks.onError?.(err.message);
          }
          try {
            socket.close();
          } catch {
            // ignore close error
          }
        }
      }, resumeExisting ? 5000 : 10000);

      socket.onopen = () => {
        if (this.ws !== socket) return;
        this.lastMessageAt = Date.now();
        if (!resumeExisting) {
          this.sendControl({
            command: 'init',
            version: 1,
            host: 'localhost',
          });
        }
      };

      const dispatchFrame = (rawFrame: string) => {
        this.lastMessageAt = Date.now();
        const nl = rawFrame.indexOf('\n');
        if (nl === -1) return;

        const channel = rawFrame.slice(0, nl);
        const payload = rawFrame.slice(nl + 1);

        if (channel === '') {
          try {
            const ctrl = JSON.parse(payload) as Record<string, unknown>;
            this.handleControlFrame(ctrl, openTimeout, callbacks.onReady, callbacks.onError);
          } catch {
            // ignore malformed control frame
          }
          return;
        }

        const handler = this.channels.get(channel);
        handler?.onData(payload);
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        this.markAlive();
        if (typeof event.data === 'string') {
          dispatchFrame(event.data);
        } else if (event.data instanceof ArrayBuffer) {
          dispatchFrame(new TextDecoder().decode(event.data));
        } else if (event.data instanceof Blob) {
          event.data.text().then(dispatchFrame).catch(() => {});
        }
      };

      socket.onerror = () => {
        if (this.ws !== socket) return;
        window.clearTimeout(openTimeout);
        const nativeErr = transport.api?.getLastUpstreamError?.();
        const msg = nativeErr || `WebSocket error connecting to ${displayWsUrl}`;
        if (!this.ready) {
          this.flushReadyError(new Error(msg));
        }
        if (!resumeExisting) {
          callbacks.onError?.(msg);
        }
      };

      socket.onclose = (ev) => {
        if (this.ws !== socket) return;
        window.clearTimeout(openTimeout);
        this.stopKeepalive();
        this.ready = false;
        this.ws = null;
        const wasManual = this.manualClose;

        // If Chromium suspended/dropped only the local 127.0.0.1 WebView socket while
        // Helm is backgrounded, check whether the native upstream Cockpit session is
        // still genuinely alive. If so, keep channel handlers intact for seamless re-attach!
        if (
          !wasManual &&
          !resumeExisting &&
          transport.mode === 'android-bridge' &&
          typeof document !== 'undefined' &&
          document.visibilityState === 'hidden'
        ) {
          const nativeState = getNativePersistentSessionState();
          if (nativeState?.state === 'connected') {
            this.detachedWhileNativeAlive = true;
            return;
          }
        }

        const nativeState =
          transport.mode === 'android-bridge' ? getNativePersistentSessionState() : null;
        const nativeErr =
          nativeState?.state === 'disconnected' && nativeState.reason
            ? nativeState.reason
            : transport.api?.getLastUpstreamError?.();
        const reason = nativeErr || ev.reason || `Socket closed (code ${ev.code})`;
        this.flushReadyError(new Error(reason));
        if (!resumeExisting) {
          for (const [, handler] of this.channels) {
            handler.onClose('disconnected');
          }
          this.channels.clear();
          callbacks.onClose?.(reason, wasManual);
        }
      };
    });
  }

  isDetachedNativeAlive(): boolean {
    return this.detachedWhileNativeAlive;
  }

  /**
   * Re-attaches the WebView to an already-live native upstream Cockpit session after
   * Android background suspension, preserving existing channels (e.g., an open PTY shell).
   */
  reattachIfDetached(host: HostConnection): Promise<boolean> {
    if (this.isOpen()) return Promise.resolve(true);
    if (!this.detachedWhileNativeAlive) return Promise.resolve(false);
    if (this.reattachingPromise) return this.reattachingPromise;

    const nativeState = getNativePersistentSessionState();
    if (!nativeState || nativeState.state !== 'connected') {
      this.handleNativeUpstreamDropped(nativeState?.reason || 'Cockpit connection lost while in background');
      return Promise.resolve(false);
    }

    const promise = this.openLocalSocket(host, this.lastCallbacks, true)
      .then(() => true)
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Cockpit session closed while in background';
        this.handleNativeUpstreamDropped(msg);
        return false;
      })
      .finally(() => {
        this.reattachingPromise = null;
      });
    this.reattachingPromise = promise;
    return promise;
  }

  handleNativeUpstreamDropped(reason: string) {
    if (!this.detachedWhileNativeAlive && !this.ws) return;
    this.detachedWhileNativeAlive = false;
    this.stopKeepalive();
    this.ready = false;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.close();
      } catch {
        // ignore close failure
      }
    }
    this.flushReadyError(new Error(reason));
    for (const [, handler] of this.channels) {
      handler.onClose('disconnected');
    }
    this.channels.clear();
    this.lastCallbacks.onClose?.(reason, false);
  }

  private markAlive() {
    this.lastMessageAt = Date.now();
    if (this.pongGraceTimer !== null) {
      window.clearTimeout(this.pongGraceTimer);
      this.pongGraceTimer = null;
    }
  }

  private schedulePongTimeout(timeoutMs: number) {
    if (this.pongGraceTimer !== null) return;
    const sentAt = Date.now();
    this.pongGraceTimer = window.setTimeout(() => {
      this.pongGraceTimer = null;
      if (!this.isOpen()) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (this.lastMessageAt >= sentAt) return;
      this.stopKeepalive();
      try {
        this.ws?.close(4000, 'Connection timed out (no heartbeat reply)');
      } catch {
        // ignore close failure
      }
    }, timeoutMs);
  }

  private startKeepalive() {
    this.stopKeepalive();
    this.lastMessageAt = Date.now();
    this.lastTickAt = Date.now();
    this.pingTimer = window.setInterval(() => {
      if (!this.isOpen()) {
        this.stopKeepalive();
        return;
      }
      const now = Date.now();
      const tickDelta = now - this.lastTickAt;
      this.lastTickAt = now;

      // Never self-terminate while Android has suspended the WebView in background;
      // the native loopback proxy maintains RFC 6455 pings while backgrounded.
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }

      // If waking from background sleep, probe freshly instead of killing a healthy socket
      if (tickDelta > CockpitSocketSession.PING_INTERVAL_MS * 1.8) {
        this.sendPingNow();
        return;
      }

      this.sendControl({ command: 'ping' });
      this.schedulePongTimeout(CockpitSocketSession.PONG_TIMEOUT_MS);
    }, CockpitSocketSession.PING_INTERVAL_MS);
  }

  private stopKeepalive() {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.pongGraceTimer !== null) {
      window.clearTimeout(this.pongGraceTimer);
      this.pongGraceTimer = null;
    }
  }

  sendPingNow() {
    if (!this.isOpen()) return;
    this.lastTickAt = Date.now();
    this.sendControl({ command: 'ping' });
    this.schedulePongTimeout(8000);
  }

  private handleControlFrame(
    ctrl: Record<string, unknown>,
    openTimeout: number,
    onReady?: () => void,
    onError?: (message: string) => void
  ) {
    const command = ctrl.command;
    if (command === 'init') {
      window.clearTimeout(openTimeout);
      this.ready = true;
      this.startKeepalive();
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

    if (command === 'pong') {
      this.lastMessageAt = Date.now();
      return;
    }

    if (command === 'close') {
      const ch = typeof ctrl.channel === 'string' ? ctrl.channel : '';
      if (!ch) {
        window.clearTimeout(openTimeout);
        const problem = typeof ctrl.problem === 'string' ? ctrl.problem : 'Cockpit closed session';
        const message =
          typeof ctrl.message === 'string' ? `${problem}: ${ctrl.message}` : problem;
        if (!this.ready) {
          this.flushReadyError(new Error(message));
        }
        onError?.(message);
        return;
      }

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
    try {
      this.ws.send(`\n${JSON.stringify(frame)}`);
    } catch {
      // socket will close and trigger reconnect
    }
  }

  private sendChannel(channel: string, data: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(`${channel}\n${data}`);
    } catch {
      // socket will close and trigger reconnect
    }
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

  async listNonRootUsers(): Promise<Array<{ username: string; uid: number; shell: string }>> {
    const script = [
      'export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"',
      '(getent passwd 2>/dev/null || cat /etc/passwd 2>/dev/null) | while IFS=: read -r u _ uid _ _ _ sh; do',
      '  case "$uid" in ""|*[!0-9]*) continue ;; esac',
      '  if [ "$uid" -eq 0 ]; then continue; fi',
      '  case "$sh" in *nologin|*false|*/sync|*/halt|*/shutdown) continue ;; esac',
      '  if [ "$uid" -ge 500 ] && [ "$uid" -lt 65534 ]; then',
      '    printf "%s\\t%s\\t%s\\n" "$u" "$uid" "${sh:-/bin/sh}"',
      '  fi',
      'done',
    ].join('\n');

    try {
      const res = await this.spawn(['/bin/sh', '-c', script], { superuser: 'none', timeoutMs: 5000 });
      const seen = new Set<string>();
      const out: Array<{ username: string; uid: number; shell: string }> = [];
      for (const line of res.stdout.split('\n')) {
        const [username, uidRaw, shell] = line.trim().split('\t');
        const uid = parseInt(uidRaw || '', 10);
        if (!username || username === 'root' || Number.isNaN(uid) || uid <= 0 || seen.has(username)) {
          continue;
        }
        seen.add(username);
        out.push({ username, uid, shell: shell || '/bin/sh' });
      }
      return out.sort((a, b) => a.uid - b.uid);
    } catch {
      return [];
    }
  }

  async resolveShellUser(
    preferredUser?: string,
    loginHint?: string
  ): Promise<{
    user: string;
    uid: number;
    droppedFromRoot: boolean;
  }> {
    const safePreferred = sanitizePosixUsername(preferredUser);
    const safeLogin = sanitizePosixUsername(loginHint);
    const script = [
      'export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"',
      'CUR_UID="$(id -u 2>/dev/null || echo 0)"',
      'CUR_USER="$(id -un 2>/dev/null || echo user)"',
      'if [ "$CUR_UID" -ne 0 ]; then',
      '  printf "%s\\t%s\\t0\\n" "$CUR_USER" "$CUR_UID"',
      '  exit 0',
      'fi',
      'find_entry() {',
      '  { getent passwd "$1" 2>/dev/null || grep -m1 "^$1:" /etc/passwd 2>/dev/null; } | head -n 1',
      '}',
      'pick_target() {',
      `  for cand in '${safePreferred}' '${safeLogin}'; do`,
      '    [ -n "$cand" ] || continue',
      '    entry="$(find_entry "$cand")"',
      '    [ -n "$entry" ] || continue',
      '    IFS=: read -r u _ uid _ _ _ _ <<EOF',
      '$entry',
      'EOF',
      '    case "$uid" in ""|*[!0-9]*) continue ;; esac',
      '    if [ "$uid" -ne 0 ]; then printf "%s\\t%s\\n" "$u" "$uid"; return 0; fi',
      '  done',
      '  for min_uid in 1000 500; do',
      '    found="$({ getent passwd 2>/dev/null || cat /etc/passwd 2>/dev/null; } | while IFS=: read -r u _ uid _ _ _ sh; do',
      '      case "$uid" in ""|*[!0-9]*) continue ;; esac',
      '      [ "$uid" -ge "$min_uid" ] && [ "$uid" -lt 65534 ] || continue',
      '      case "$sh" in *nologin|*false|*/sync|*/halt|*/shutdown) continue ;; esac',
      '      printf "%s\\t%s\\n" "$u" "$uid"; break',
      '    done)"',
      '    if [ -n "$found" ]; then printf "%s\\n" "$found"; return 0; fi',
      '  done',
      '  printf "nobody\\t65534\\n"',
      '}',
      'PICKED="$(pick_target)"',
      'printf "%s\\t1\\n" "$PICKED"',
    ].join('\n');

    const res = await this.spawn(['/bin/sh', '-c', script], { superuser: 'none', timeoutMs: 5000 });
    const line = res.stdout.trim().split('\n')[0] || '';
    const [user, uidRaw, dropped] = line.split('\t');
    const uid = parseInt(uidRaw || '', 10);
    return {
      user: user?.trim() || safePreferred || safeLogin || 'user',
      uid: Number.isNaN(uid) ? 1000 : uid,
      droppedFromRoot: dropped?.trim() === '1',
    };
  }

  openShell(
    cols: number,
    rows: number,
    callbacks: { onData: (chunk: string) => void; onClose: (problem?: string) => void },
    opts?: { preferredUser?: string; loginHint?: string }
  ): PtyHandle | null {
    if (!this.isOpen()) return null;
    const channel = `helm-pty-${this.seq++}`;
    const safePreferred = sanitizePosixUsername(opts?.preferredUser);
    const safeLogin = sanitizePosixUsername(opts?.loginHint);

    this.channels.set(channel, {
      onData: callbacks.onData,
      onClose: (problem) => callbacks.onClose(problem),
    });

    const bootstrap = [
      'export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"',
      'CUR_UID="$(id -u 2>/dev/null || echo 0)"',
      'if [ "$CUR_UID" -ne 0 ]; then',
      '  SH_BIN="${SHELL:-/bin/bash}"',
      '  [ -x "$SH_BIN" ] || SH_BIN="/bin/bash"',
      '  [ -x "$SH_BIN" ] || SH_BIN="/bin/sh"',
      '  cd "${HOME:-/}" 2>/dev/null || true',
      '  exec "$SH_BIN" -l',
      'fi',
      'find_entry() {',
      '  { getent passwd "$1" 2>/dev/null || grep -m1 "^$1:" /etc/passwd 2>/dev/null; } | head -n 1',
      '}',
      'ENTRY=""',
      `for cand in '${safePreferred}' '${safeLogin}'; do`,
      '  [ -n "$cand" ] || continue',
      '  e="$(find_entry "$cand")"',
      '  [ -n "$e" ] || continue',
      '  IFS=: read -r _u _p _uid _gid _g _h _s <<EOF',
      '$e',
      'EOF',
      '  case "$_uid" in ""|*[!0-9]*) continue ;; esac',
      '  if [ "$_uid" -ne 0 ]; then ENTRY="$e"; break; fi',
      'done',
      'if [ -z "$ENTRY" ]; then',
      '  for min_uid in 1000 500; do',
      '    ENTRY="$({ getent passwd 2>/dev/null || cat /etc/passwd 2>/dev/null; } | while IFS=: read -r u p uid gid gecos home sh; do',
      '      case "$uid" in ""|*[!0-9]*) continue ;; esac',
      '      [ "$uid" -ge "$min_uid" ] && [ "$uid" -lt 65534 ] || continue',
      '      case "$sh" in *nologin|*false|*/sync|*/halt|*/shutdown) continue ;; esac',
      '      printf "%s:%s:%s:%s:%s:%s:%s\\n" "$u" "$p" "$uid" "$gid" "$gecos" "$home" "$sh"; break',
      '    done)"',
      '    [ -n "$ENTRY" ] && break',
      '  done',
      'fi',
      'if [ -z "$ENTRY" ]; then',
      '  ENTRY="$(find_entry nobody)"',
      'fi',
      'if [ -z "$ENTRY" ]; then',
      '  ENTRY="nobody:x:65534:65534:nobody:/:/bin/sh"',
      'fi',
      'IFS=: read -r TARGET _ T_UID T_GID _ T_HOME T_SHELL <<EOF',
      '$ENTRY',
      'EOF',
      'case "$T_UID" in ""|0|*[!0-9]*) printf "\\n[Helm] Refused to open root shell: no non-root user available.\\n"; exit 1 ;; esac',
      '[ -n "$T_HOME" ] && [ -d "$T_HOME" ] || T_HOME="/"',
      'case "$T_SHELL" in ""|*nologin|*false) T_SHELL="/bin/bash" ;; esac',
      '[ -x "$T_SHELL" ] || T_SHELL="/bin/bash"',
      '[ -x "$T_SHELL" ] || T_SHELL="/bin/sh"',
      'SETPRIV_BIN="$(command -v setpriv 2>/dev/null || true)"',
      'if [ -n "$SETPRIV_BIN" ]; then',
      '  if "$SETPRIV_BIN" --reuid="$T_UID" --regid="$T_GID" --init-groups true 2>/dev/null; then',
      '    exec env -i HOME="$T_HOME" USER="$TARGET" LOGNAME="$TARGET" SHELL="$T_SHELL" TERM="xterm-256color" LANG="C.UTF-8" PATH="/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin" "$SETPRIV_BIN" --reuid="$T_UID" --regid="$T_GID" --init-groups -- /bin/sh -c \'cd "$1" 2>/dev/null || cd /; exec "$2" -l\' _ "$T_HOME" "$T_SHELL"',
      '  elif "$SETPRIV_BIN" --reuid="$T_UID" --regid="$T_GID" --clear-groups true 2>/dev/null; then',
      '    exec env -i HOME="$T_HOME" USER="$TARGET" LOGNAME="$TARGET" SHELL="$T_SHELL" TERM="xterm-256color" LANG="C.UTF-8" PATH="/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin" "$SETPRIV_BIN" --reuid="$T_UID" --regid="$T_GID" --clear-groups -- /bin/sh -c \'cd "$1" 2>/dev/null || cd /; exec "$2" -l\' _ "$T_HOME" "$T_SHELL"',
      '  fi',
      'fi',
      'CHROOT_BIN="$(command -v chroot 2>/dev/null || true)"',
      'if [ -n "$CHROOT_BIN" ] && "$CHROOT_BIN" --userspec="$T_UID:$T_GID" / /bin/true 2>/dev/null; then',
      '  exec env -i HOME="$T_HOME" USER="$TARGET" LOGNAME="$TARGET" SHELL="$T_SHELL" TERM="xterm-256color" LANG="C.UTF-8" PATH="/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin" "$CHROOT_BIN" --userspec="$T_UID:$T_GID" / /bin/sh -c \'cd "$1" 2>/dev/null || cd /; exec "$2" -l\' _ "$T_HOME" "$T_SHELL"',
      'fi',
      'if command -v runuser >/dev/null 2>&1; then',
      '  exec runuser -u "$TARGET" -- "$T_SHELL" -l',
      'fi',
      'if command -v su >/dev/null 2>&1; then',
      '  exec su - "$TARGET" -s "$T_SHELL"',
      'fi',
      'if command -v sudo >/dev/null 2>&1; then',
      '  exec sudo -n -H -u "$TARGET" "$T_SHELL" -l',
      'fi',
      'if command -v python3 >/dev/null 2>&1; then',
      '  exec python3 -c "import os,sys; os.setgid(int(sys.argv[1])); os.setuid(int(sys.argv[2])); os.environ.update(HOME=sys.argv[3],USER=sys.argv[4],LOGNAME=sys.argv[4],SHELL=sys.argv[5],TERM=\'xterm-256color\'); os.chdir(sys.argv[3]); os.execv(sys.argv[5],[sys.argv[5],\'-l\'])" "$T_GID" "$T_UID" "$T_HOME" "$TARGET" "$T_SHELL"',
      'fi',
      'printf "\\n[Helm] Refused to open root shell: unable to drop privileges to %s (uid=%s).\\n" "$TARGET" "$T_UID"',
      'exit 1',
    ].join('\n');

    this.sendControl({
      command: 'open',
      channel,
      payload: 'stream',
      spawn: ['/bin/sh', '-c', bootstrap],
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

  async checkPcpStatus(): Promise<PcpStatusInfo> {
    try {
      const res = await this.spawn(
        [
          '/bin/sh',
          '-c',
          'printf "%s\\n%s\\n" "$(systemctl is-active pmcd 2>/dev/null || echo inactive)" "$(systemctl is-active pmlogger 2>/dev/null || echo inactive)"',
        ],
        { timeoutMs: 5000 }
      );
      const lines = res.stdout.trim().split('\n');
      return {
        pmcdActive: (lines[0] || '').trim() === 'active',
        pmloggerActive: (lines[1] || '').trim() === 'active',
        checked: true,
      };
    } catch {
      return { pmcdActive: false, pmloggerActive: false, checked: true };
    }
  }

  async fetchDetailedMetricsSample(): Promise<DetailedMetricsSample> {
    const script = [
      'echo "===CPU==="',
      'head -n 1 /proc/stat 2>/dev/null',
      'nproc 2>/dev/null || echo 1',
      'cat /proc/loadavg 2>/dev/null || echo "0 0 0"',
      'echo "===MEM==="',
      'grep -E "^(MemTotal|MemAvailable|Buffers|Cached|SReclaimable|SwapTotal|SwapFree):" /proc/meminfo 2>/dev/null',
      'echo "===DISKIO==="',
      'for d in /sys/block/*; do',
      '  name="$(basename "$d")"',
      '  case "$name" in loop*|ram*|dm-*|sr*) continue ;; esac',
      '  if [ -r "$d/stat" ]; then printf "%s %s\\n" "$name" "$(cat "$d/stat")"; fi',
      'done 2>/dev/null',
      'echo "===NET==="',
      'tail -n +3 /proc/net/dev 2>/dev/null',
      'echo "===PS==="',
      'ps -eo pid=,comm=,pcpu=,pmem= --sort=-pcpu 2>/dev/null | head -n 8',
    ].join('\n');

    const res = await this.spawn(['/bin/sh', '-c', script], { timeoutMs: 8000 });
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

    const now = Date.now();
    const cpuLines = sections.CPU ?? [];
    const cpuNums = (cpuLines[0] || '')
      .replace(/^cpu\s+/, '')
      .trim()
      .split(/\s+/)
      .map((n) => parseInt(n, 10) || 0);
    const cpuCores = Math.max(parseInt(cpuLines[1] || '1', 10) || 1, 1);
    const loadParts = (cpuLines[2] || '0 0 0').split(/\s+/).map((n) => parseFloat(n) || 0);
    const loadAvg: [number, number, number] = [
      loadParts[0] ?? 0,
      loadParts[1] ?? 0,
      loadParts[2] ?? 0,
    ];

    let cpuTotalPct = 0;
    let cpuUserPct = 0;
    let cpuSystemPct = 0;
    let cpuIowaitPct = 0;

    if (cpuNums.length >= 5) {
      const user = cpuNums[0] ?? 0;
      const nice = cpuNums[1] ?? 0;
      const system = cpuNums[2] ?? 0;
      const idle = cpuNums[3] ?? 0;
      const iowait = cpuNums[4] ?? 0;
      const irq = cpuNums[5] ?? 0;
      const softirq = cpuNums[6] ?? 0;
      const steal = cpuNums[7] ?? 0;
      const total = user + nice + system + idle + iowait + irq + softirq + steal;

      if (this.lastDetailedCpu && total > this.lastDetailedCpu.total) {
        const dTotal = total - this.lastDetailedCpu.total;
        const dUser = Math.max(0, user + nice - (this.lastDetailedCpu.user + this.lastDetailedCpu.nice));
        const dSys = Math.max(
          0,
          system + irq + softirq + steal - (this.lastDetailedCpu.system + this.lastDetailedCpu.irq + this.lastDetailedCpu.softirq + this.lastDetailedCpu.steal)
        );
        const dIowait = Math.max(0, iowait - this.lastDetailedCpu.iowait);
        const dIdle = Math.max(0, idle + iowait - (this.lastDetailedCpu.idle + this.lastDetailedCpu.iowait));

        cpuUserPct = Math.min(100, Math.round((dUser / dTotal) * 1000) / 10);
        cpuSystemPct = Math.min(100, Math.round((dSys / dTotal) * 1000) / 10);
        cpuIowaitPct = Math.min(100, Math.round((dIowait / dTotal) * 1000) / 10);
        cpuTotalPct = Math.min(100, Math.max(0, Math.round(((dTotal - dIdle) / dTotal) * 1000) / 10));
      }
      this.lastDetailedCpu = { user, nice, system, idle, iowait, irq, softirq, steal, total };
    }

    const memMap: Record<string, number> = {};
    for (const line of sections.MEM ?? []) {
      const m = /^(\w+):\s+(\d+)/.exec(line);
      if (m) memMap[m[1]] = parseInt(m[2], 10) * 1024;
    }
    const memTotalBytes = memMap.MemTotal ?? 0;
    const memAvailBytes = memMap.MemAvailable ?? 0;
    const memUsedBytes = Math.max(0, memTotalBytes - memAvailBytes);
    const memCachedBytes = (memMap.Cached ?? 0) + (memMap.SReclaimable ?? 0);
    const memBuffersBytes = memMap.Buffers ?? 0;
    const swapTotalBytes = memMap.SwapTotal ?? 0;
    const swapFreeBytes = memMap.SwapFree ?? 0;
    const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);

    const currDisks: Record<string, { readBytes: number; writeBytes: number }> = {};
    for (const line of sections.DISKIO ?? []) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 8) {
        const device = parts[0];
        // /sys/block/<dev>/stat: field 3 (idx 3) = sectors read, field 7 (idx 7) = sectors written (512B each)
        const sectorsRead = parseInt(parts[3], 10) || 0;
        const sectorsWritten = parseInt(parts[7], 10) || 0;
        currDisks[device] = {
          readBytes: sectorsRead * 512,
          writeBytes: sectorsWritten * 512,
        };
      }
    }

    let diskReadBps = 0;
    let diskWriteBps = 0;
    const diskDevices: MetricsDiskRate[] = [];
    if (this.lastDetailedDisk && now > this.lastDetailedDisk.at) {
      const dtSec = Math.max((now - this.lastDetailedDisk.at) / 1000, 0.25);
      for (const [device, cur] of Object.entries(currDisks)) {
        const prev = this.lastDetailedDisk.devices[device];
        const rBps = prev ? Math.max(0, (cur.readBytes - prev.readBytes) / dtSec) : 0;
        const wBps = prev ? Math.max(0, (cur.writeBytes - prev.writeBytes) / dtSec) : 0;
        diskReadBps += rBps;
        diskWriteBps += wBps;
        diskDevices.push({ device, readBps: rBps, writeBps: wBps });
      }
    } else {
      for (const device of Object.keys(currDisks)) {
        diskDevices.push({ device, readBps: 0, writeBps: 0 });
      }
    }
    this.lastDetailedDisk = { at: now, devices: currDisks };

    const currNets: Record<string, { rx: number; tx: number }> = {};
    for (const line of sections.NET ?? []) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const iface = line.slice(0, colonIdx).trim();
      if (!iface || iface === 'lo') continue;
      const stats = line.slice(colonIdx + 1).trim().split(/\s+/);
      if (stats.length >= 9) {
        currNets[iface] = {
          rx: parseInt(stats[0], 10) || 0,
          tx: parseInt(stats[8], 10) || 0,
        };
      }
    }

    let netRxBps = 0;
    let netTxBps = 0;
    const netInterfaces: MetricsInterfaceRate[] = [];
    if (this.lastDetailedNet && now > this.lastDetailedNet.at) {
      const dtSec = Math.max((now - this.lastDetailedNet.at) / 1000, 0.25);
      for (const [name, cur] of Object.entries(currNets)) {
        const prev = this.lastDetailedNet.interfaces[name];
        const rxBps = prev ? Math.max(0, (cur.rx - prev.rx) / dtSec) : 0;
        const txBps = prev ? Math.max(0, (cur.tx - prev.tx) / dtSec) : 0;
        netRxBps += rxBps;
        netTxBps += txBps;
        netInterfaces.push({ name, rxBps, txBps });
      }
    } else {
      for (const name of Object.keys(currNets)) {
        netInterfaces.push({ name, rxBps: 0, txBps: 0 });
      }
    }
    this.lastDetailedNet = { at: now, interfaces: currNets };

    const topProcesses: TopProcessInfo[] = [];
    for (const line of sections.PS ?? []) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 4) {
        topProcesses.push({
          pid: parts[0],
          command: parts.slice(1, parts.length - 2).join(' '),
          cpuPercent: parseFloat(parts[parts.length - 2]) || 0,
          memPercent: parseFloat(parts[parts.length - 1]) || 0,
        });
      }
    }

    return {
      timestamp: now,
      cpuTotalPct,
      cpuUserPct,
      cpuSystemPct,
      cpuIowaitPct,
      cpuCores,
      loadAvg,
      memTotalBytes,
      memUsedBytes,
      memCachedBytes,
      memBuffersBytes,
      swapTotalBytes,
      swapUsedBytes,
      diskReadBps,
      diskWriteBps,
      diskDevices,
      netRxBps,
      netTxBps,
      netInterfaces,
      topProcesses,
    };
  }

  async triggerPower(action: 'reboot' | 'poweroff'): Promise<SpawnResult> {
    return this.spawn(['systemctl', action], { superuser: 'try' });
  }

  close() {
    this.manualClose = true;
    this.detachedWhileNativeAlive = false;
    this.stopKeepalive();
    this.ready = false;
    this.channels.clear();
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.close();
      } catch {
        // ignore close failure
      }
    }
  }
}
