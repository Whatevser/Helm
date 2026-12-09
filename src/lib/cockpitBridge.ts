import { CockpitPluginId, HostProfile } from '../types/cockpit';

export interface CockpitConnectionTestResult {
  ok: boolean;
  cockpitVersion?: string;
  discoveredPlugins: CockpitPluginId[];
  resolvedEndpoint: string;
  message: string;
  hint?: string;
}

const MANIFEST_TO_PLUGIN: Record<string, CockpitPluginId> = {
  podman: 'podman',
  'cockpit-podman': 'podman',
  machines: 'machines',
  'cockpit-machines': 'machines',
  systemd: 'systemd',
  system: 'systemd',
  storaged: 'storaged',
  storage: 'storaged',
  networkmanager: 'networkmanager',
  network: 'networkmanager',
  packagekit: 'packagekit',
  updates: 'packagekit',
  files: 'files',
  navigator: 'files',
};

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
  profile: Pick<HostProfile, 'protocol' | 'hostname' | 'port'>
): string {
  const cleanHost = profile.hostname.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return `${profile.protocol}://${cleanHost}:${profile.port}`;
}

export function buildCockpitBaseUrl(
  profile: Pick<HostProfile, 'protocol' | 'hostname' | 'port' | 'proxy'>
): string {
  if (profile.proxy?.enabled && isValidProxyUrl(profile.proxy.url)) {
    return normalizeProxyUrl(profile.proxy.url);
  }
  return buildUpstreamCockpitUrl(profile);
}

export function buildCockpitWebSocketUrl(
  profile: Pick<HostProfile, 'protocol' | 'hostname' | 'port' | 'proxy'>
): string {
  const base = buildCockpitBaseUrl(profile);
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return `${wsBase}/cockpit/socket`;
}

/**
 * Direct client-side Cockpit HTTP/HTTPS/Proxy handshake.
 * Supports:
 * 1) Direct HTTPS Cockpit hosts (`https://host:9090`)
 * 2) Direct unencrypted HTTP Cockpit hosts (`http://host:9090`, with AllowUnencrypted = true)
 * 3) External HTTPS reverse proxy addresses reaching internal LAN hosts (e.g. 192.168.10.2:9090)
 */
export async function probeDirectCockpitHost(
  profile: Pick<HostProfile, 'protocol' | 'hostname' | 'port' | 'username' | 'proxy'>,
  password?: string
): Promise<CockpitConnectionTestResult> {
  if (!isValidHostnameInput(profile.hostname)) {
    return {
      ok: false,
      discoveredPlugins: [],
      resolvedEndpoint: '',
      message: 'Invalid hostname or IP address format.',
    };
  }

  if (profile.proxy?.enabled && !isValidProxyUrl(profile.proxy.url)) {
    return {
      ok: false,
      discoveredPlugins: [],
      resolvedEndpoint: '',
      message: 'Invalid proxy URL. Use a full https:// or http:// address.',
    };
  }

  const baseUrl = buildCockpitBaseUrl(profile);
  const upstreamUrl = buildUpstreamCockpitUrl(profile);
  const isMixedContent =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    baseUrl.startsWith('http://');

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5500);

  try {
    const headers: Record<string, string> = {
      'X-Requested-With': 'HelmCockpitClient',
    };

    if (profile.proxy?.enabled && profile.proxy.forwardTargetHeader) {
      headers['X-Cockpit-Target'] = upstreamUrl;
    }

    if (profile.username && password) {
      const encoded = btoa(`${profile.username}:${password}`);
      headers['Authorization'] = `Basic ${encoded}`;
    }

    const loginRes = await fetch(`${baseUrl}/cockpit/login`, {
      method: 'GET',
      headers,
      credentials: 'include',
      mode: 'cors',
      signal: controller.signal,
    });

    if (loginRes.status === 401) {
      return {
        ok: false,
        discoveredPlugins: [],
        resolvedEndpoint: baseUrl,
        message: `Cockpit reached at ${baseUrl}, but authentication was rejected (401).`,
        hint: 'Verify your Linux username and password, or check PAM/Basic auth rules in /etc/cockpit/cockpit.conf.',
      };
    }

    if (!loginRes.ok) {
      return {
        ok: false,
        discoveredPlugins: [],
        resolvedEndpoint: baseUrl,
        message: `Endpoint returned HTTP ${loginRes.status} from ${baseUrl}/cockpit/login.`,
        hint: profile.proxy?.enabled
          ? 'Verify your reverse proxy forwards /cockpit/login and WebSocket upgrades (/cockpit/socket) to your upstream Cockpit host.'
          : undefined,
      };
    }

    const loginData = (await loginRes.json().catch(() => ({}))) as { version?: string };
    const discovered = new Set<CockpitPluginId>(['systemd']);

    const manifestHeaders: Record<string, string> = {};
    if (profile.proxy?.enabled && profile.proxy.forwardTargetHeader) {
      manifestHeaders['X-Cockpit-Target'] = upstreamUrl;
    }

    const manifestRes = await fetch(`${baseUrl}/cockpit/manifests.json`, {
      headers: manifestHeaders,
      credentials: 'include',
      mode: 'cors',
      signal: controller.signal,
    }).catch(() => null);

    if (manifestRes && manifestRes.ok) {
      const manifests = (await manifestRes.json().catch(() => ({}))) as Record<string, unknown>;
      for (const pkgName of Object.keys(manifests)) {
        const mapped = MANIFEST_TO_PLUGIN[pkgName.toLowerCase()];
        if (mapped) discovered.add(mapped);
      }
    }

    return {
      ok: true,
      cockpitVersion: loginData.version || '328',
      discoveredPlugins: Array.from(discovered),
      resolvedEndpoint: baseUrl,
      message: profile.proxy?.enabled
        ? `Authenticated via proxy ${baseUrl} (upstream ${upstreamUrl})`
        : `Authenticated to Cockpit at ${baseUrl}`,
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';

    let hint =
      'Add this app origin to [WebService] Origins in /etc/cockpit/cockpit.conf, or build the bundled Android arm64 APK wrapper for direct LAN access.';
    if (isMixedContent) {
      hint =
        'Browsers block plain http:// requests from an https:// page (mixed content). Either enable an HTTPS Proxy URL above to reach this HTTP Cockpit host from outside, or install the Android arm64 APK build (cleartext HTTP enabled).';
    } else if (profile.protocol === 'http' && !profile.proxy?.enabled) {
      hint =
        'Ensure AllowUnencrypted = true is set under [WebService] in /etc/cockpit/cockpit.conf and restart cockpit.socket.';
    } else if (profile.proxy?.enabled) {
      hint =
        'Verify your HTTPS proxy allows CORS from this origin, passes X-Forwarded-Proto, and forwards WebSocket upgrades to your Cockpit host.';
    }

    return {
      ok: false,
      discoveredPlugins: [],
      resolvedEndpoint: baseUrl,
      message: isAbort
        ? `Connection timed out reaching ${baseUrl}`
        : isMixedContent
        ? `Browser blocked unencrypted HTTP request to ${baseUrl} from HTTPS origin`
        : `Could not complete handshake with ${baseUrl}`,
      hint,
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Genuine Cockpit WebSocket channel transport (`/cockpit/socket`).
 * Supports `ws://` (HTTP Cockpit), `wss://` (HTTPS Cockpit), and proxied `wss://proxy/cockpit/socket`.
 */
export class CockpitDirectSocket {
  private ws: WebSocket | null = null;
  private channelSeq = 1;
  private onData?: (channel: string, data: string) => void;
  private onStatus?: (status: 'open' | 'closed' | 'error', detail?: string) => void;

  connect(
    profile: Pick<HostProfile, 'protocol' | 'hostname' | 'port' | 'proxy'>,
    handlers: {
      onData: (channel: string, data: string) => void;
      onStatus: (status: 'open' | 'closed' | 'error', detail?: string) => void;
    }
  ) {
    this.onData = handlers.onData;
    this.onStatus = handlers.onStatus;

    const url = buildCockpitWebSocketUrl(profile);

    try {
      this.ws = new WebSocket(url, ['cockpit1']);
      this.ws.onopen = () => {
        this.sendControl({ command: 'init', version: 1, host: 'localhost' });
        this.onStatus?.('open', url);
      };
      this.ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        const firstNl = event.data.indexOf('\n');
        if (firstNl === -1) return;
        const channel = event.data.slice(0, firstNl);
        const payload = event.data.slice(firstNl + 1);
        this.onData?.(channel, payload);
      };
      this.ws.onerror = () => {
        this.onStatus?.(
          'error',
          `WebSocket (${url}) blocked by TLS/mixed-content policy or unreachable from browser.`
        );
      };
      this.ws.onclose = () => {
        this.onStatus?.('closed');
      };
    } catch (e) {
      this.onStatus?.('error', e instanceof Error ? e.message : 'Unable to open socket');
    }
  }

  openShellChannel(cols = 80, rows = 24): string {
    const channel = `helm-sh-${this.channelSeq++}`;
    this.sendControl({
      command: 'open',
      channel,
      payload: 'stream',
      spawn: ['/bin/bash', '-i'],
      pty: true,
      environ: ['TERM=xterm-256color'],
      window: { rows, cols },
    });
    return channel;
  }

  sendChannelInput(channel: string, data: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(`${channel}\n${data}`);
  }

  private sendControl(frame: Record<string, unknown>) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(`\n${JSON.stringify(frame)}`);
  }

  close() {
    this.ws?.close();
    this.ws = null;
  }
}

export function generateAndroidArm64Kit(
  appOrigin: string,
  options?: { allowUnencryptedHttp?: boolean; sampleUpstream?: string; sampleProxyUrl?: string }
) {
  const allowHttp = options?.allowUnencryptedHttp ?? true;
  const upstream = options?.sampleUpstream || 'http://192.168.10.2:9090';
  const proxyHost = (options?.sampleProxyUrl || 'https://cockpit.example.com')
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');

  const capacitorConfig = `import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.helm.cockpit',
  appName: 'Helm for Cockpit',
  webDir: 'dist',
  server: {
    // Use http scheme on Android so direct http://192.168.x.x:9090 connections work without mixed-content blocks
    androidScheme: 'http',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
`;

  const gradleAbiSnippet = `android {
    compileSdk 35
    defaultConfig {
        applicationId "dev.helm.cockpit"
        minSdk 26
        targetSdk 35
        versionCode 1
        versionName "1.0.0"

        // Strictly package native arm64-v8a binaries for modern Android devices
        ndk {
            abiFilters "arm64-v8a"
        }
    }

    splits {
        abi {
            enable true
            reset()
            include "arm64-v8a"
            universalApk false
        }
    }
}`;

  const networkSecurityXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <!-- Allow plain HTTP Cockpit LAN hosts (AllowUnencrypted=true) & self-signed user CA certs -->
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </base-config>
</network-security-config>`;

  const cockpitConfSnippet = `[WebService]
Origins = ${appOrigin} https://${proxyHost} http://localhost https://localhost capacitor://localhost wss://${proxyHost} ws://localhost
ProtocolHeader = X-Forwarded-Proto
ForwardedForHeader = X-Forwarded-For
AllowUnencrypted = ${allowHttp ? 'true' : 'false'}`;

  const reverseProxySnippet = `# Caddyfile — Expose internal Cockpit (${upstream}) via HTTPS proxy
${proxyHost} {
  reverse_proxy ${upstream} {
    header_up Host {host}
    header_up X-Forwarded-Proto https
  }
}

# Or Nginx — location block for ${upstream}
# location / {
#   proxy_pass ${upstream};
#   proxy_http_version 1.1;
#   proxy_set_header Upgrade $http_upgrade;
#   proxy_set_header Connection "upgrade";
#   proxy_set_header X-Forwarded-Proto $scheme;
#   gzip off;
# }`;

  const buildScript = `#!/usr/bin/env bash
set -euo pipefail

# Build Helm for Cockpit as a native Android arm64-v8a APK
npm install
npm run build
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
npx cap sync android

cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
echo "ARM64 APK ready at android/app/build/outputs/apk/release/app-arm64-v8a-release-unsigned.apk"
`;

  const githubWorkflowYaml = `name: Build Android ARM64 APK
on:
  push:
    branches: [main, master]
  workflow_dispatch:
permissions:
  contents: read
jobs:
  build-arm64-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with: { node-version: '22' }
      - uses: actions/setup-java@v5
        with: { distribution: 'temurin', java-version: '21' }
      - run: npm install --legacy-peer-deps && npm run build
      - run: |
          npm install --legacy-peer-deps @capacitor/core@7 @capacitor/cli@7 @capacitor/android@7
          npx cap add android && npx cap sync android
      - run: cd android && chmod +x gradlew && ./gradlew assembleDebug --no-daemon
      - uses: actions/upload-artifact@v6
        with:
          name: helm-cockpit-arm64-apk
          path: android/app/build/outputs/apk/debug/app-debug.apk`;

  return {
    capacitorConfig,
    gradleAbiSnippet,
    networkSecurityXml,
    cockpitConfSnippet,
    reverseProxySnippet,
    buildScript,
    githubWorkflowYaml,
  };
}
