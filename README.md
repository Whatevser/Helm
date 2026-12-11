# Helm

A dark-only Android (`arm64-v8a`) client for managing Linux servers running [Cockpit](https://cockpit-project.org/) and installed Cockpit plugins—directly over LAN/WireGuard, behind a reverse proxy, or tunneled through an HTTP/HTTPS `CONNECT` forward proxy—**without editing `/etc/cockpit/cockpit.conf`**.

![Platform](https://img.shields.io/badge/Android-arm64--v8a-3DDC84?logo=android&logoColor=white)
![Protocol](https://img.shields.io/badge/Protocol-Cockpit%20cockpit1-3B82F6)
![Stack](https://img.shields.io/badge/Stack-React%20%2B%20Capacitor%207%20%2B%20Java-1E293B)

---

## Features

- **Live Cockpit Overview & Metrics** — Real-time CPU, memory, swap, disk I/O, network throughput, load averages, and top processes over Cockpit's native `cockpit1` WebSocket protocol (plus direct link to Cockpit's `metrics`/PCP history view).
- **Interactive PTY Shell** — Persistent terminal that stays mounted across tabs, supports switching to a non-root Linux user, and posts a silent multi-line Android output preview notification while running in the background.
- **Systemd Journal Viewer** — Live `journalctl` log streaming with severity filtering.
- **Universal Cockpit Plugin Runner** — Auto-discovers installed Cockpit plugins from `/cockpit/manifests.json`, adapts standard Cockpit pages into a mobile-native dark UI, and provides a per-plugin **Live WebView** fallback for complex plugins.
- **Native Forward & Reverse Proxy Support** — Connects directly, through an authenticated HTTP/HTTPS `CONNECT` forward proxy (reaching private LAN IPs like `https://192.168.x.x:9090` behind a single exposed proxy port), or through a reverse proxy with optional `X-Cockpit-Target` routing.
- **Native Android Background Keep-Alive** — Runs the upstream Cockpit WebSocket in a foreground service independently of Chromium WebView so backgrounding the app doesn't kill your session or open Shell.
- **Native Downloads & Notifications** — Intercepts plugin HTTP and `blob:`/`data:` file exports straight into Android `Downloads` (`MediaStore`), with live progress + Cancel notifications separate from Shell and Keep-Alive notifications.
- **On-Device Encrypted Vault** — Saved hosts, Cockpit credentials, and proxy auth stay encrypted locally on the device.

---

## How It Works (and Why It Works)

Stock `cockpit-ws` enforces strict same-origin WebSocket checks (`Origin` must match `Host`), uses `HttpOnly` session cookies, and often runs with self-signed TLS certificates on private networks. Normally, a mobile WebView app cannot talk to Cockpit without weakening `/etc/cockpit/cockpit.conf` (`Origins = ...`).

Helm avoids touching your server config by running a **local-only `127.0.0.1` loopback bridge** inside the Android app process:

```
┌──────────────────────────────── Android App Process ────────────────────────────────┐
│                                                                                     │
│  ┌──────────────────────┐       ┌───────────────────────────────────────────────┐   │
│  │  Capacitor WebView   │       │  HelmKeepAliveService + CockpitLoopbackProxy  │   │
│  │  (React UI / Shell)  │<=====>│  • 127.0.0.1 HTTP + WebSocket bridge (token)  │   │
│  │                      │ local │  • Rewrites Host/Origin & stores session jar  │   │
│  │  May freeze/suspend  │  WS   │  • Owns persistent upstream /cockpit/socket   │   │
│  │  when backgrounded   │       │  • Answers cockpit-ws 5s ping -> pong natively│   │
│  └──────────────────────┘       │  • Buffers PTY output & watches real liveness │   │
│                                 │  • Handles HTTP/HTTPS CONNECT proxy & TLS     │   │
│  ┌──────────────────────┐       └──────────────────────┬────────────────────────┘   │
│  │  Plugin WebView      │<─────────────────────────────┘                            │
│  │  (Semantic / Raw)    │                                                           │
│  └──────────────────────┘                                                           │
└────────────────────────────────────────────────────────┼────────────────────────────┘
                                                         │ Direct / WireGuard /
                                                         │ Reverse Proxy /
                                                         │ Forward CONNECT Proxy
                                                         ▼
                                      ┌─────────────────────────────────────┐
                                      │  Linux Server (stock cockpit-ws)    │
                                      │  • /cockpit/login + /cockpit/socket │
                                      │  • Sends {"command":"ping"} every 5s│
                                      │  • Zero cockpit.conf edits needed   │
                                      └─────────────────────────────────────┘
```

### Why the Session Actually Stays Alive in the Background
1. **Cockpit's defaults are already persistent:** In upstream `cockpit-ws`, `IdleTimeout` is disabled by default and the server emits a `\n{"command":"ping"}` frame every 5 seconds. Cockpit only destroys an authenticated session 15 seconds *after* its WebSocket closes.
2. **Decoupled from WebView suspension:** When Android moves Helm to the background, Chromium freezes JS timers and can stall or drop its local loopback socket. Because `HelmKeepAliveService` owns the **upstream** socket in native Java:
   - Native Java keeps answering Cockpit's 5-second `ping` with `pong` (keeping NAT, WireGuard, forward proxies, and `cockpit-ws` alive).
   - Downstream output (e.g., an active Shell) flows through a non-blocking bounded buffer so a frozen WebView never stalls upstream reads.
   - When you return to Helm, the WebView seamlessly re-attaches (`_helm_resume=1`) to the already-live upstream socket and replays buffered output without re-authenticating or losing your Shell.
3. **Truthful Keep-Alive status:** A native watchdog monitors real inbound traffic from `cockpit-ws` (probing at 15s of silence and timing out at 27s) plus Android `ConnectivityManager` network transitions. If the tunnel genuinely drops while backgrounded, Helm immediately releases wake/Wi-Fi locks, updates the notification to **Disconnected** (tap to open and reconnect), and reconnects cleanly when you open the app.

### How Proxy Modes Work
- **Forward Proxy (`CONNECT`, default when proxy is enabled):** Connects to your HTTP/HTTPS proxy (e.g., `https://proxy.example.com:56335`), authenticates with `Proxy-Authorization` if configured, issues `CONNECT <local-ip>:<port> HTTP/1.1`, and then speaks HTTP or layered inner TLS directly to your internal Cockpit host (`https://192.168.x.x:9090`).
- **Reverse Proxy:** Connects directly to the proxy URL as the Cockpit endpoint, optionally passing Basic `Authorization` and `X-Cockpit-Target`.

---

## Working Around Poorly Adapted Plugins

Cockpit plugins are full standalone web apps (PatternFly 4/5/6, React, Vue, vanilla DOM, canvases, iframes, custom CSS). By default, Helm runs each plugin inside an off-screen top-level Android WebView with a lightweight semantic bridge (`helm-semantic-bridge.js`) that extracts headings, status, metrics, lists/tables, actions, and modals into Helm's native dark cards.

That works well for standard list/detail/service plugins, **but complex or custom plugins will inevitably break or lose controls under DOM adaptation** (examples: interactive graphs/canvases, file managers with custom drag/context menus, VMs/VNC consoles, `cockpit-metrics` charts, rich code/config editors, or nested iframes).

Helm includes built-in escape hatches for this:

1. **Instant `Web` / `Native` toggle (per session):**
   Open any plugin and tap **`Web`** in the top bar to drop straight into the live interactive Cockpit WebView without reloading your session. Tap **`Native`** to switch back.
2. **Permanent Raw WebView Override (best fix for broken plugins):**
   Tap the **globe icon** next to a plugin in the **Plugins** list (or inside the slide-out plugin drawer) to mark it as **Always WebView**.
   - This loads the plugin with `_helm_raw=1`, completely skipping semantic DOM scraping while keeping Helm's dark-theme injection (`pf-v5-theme-dark`, `pf-v6-theme-dark`, `data-theme="dark"`), mobile CSS polish (`helm-mobile-fallback.css`), and native Android download interception.
   - `Metrics & History` uses raw WebView automatically because chart canvases cannot be meaningfully scraped.
3. **Navigating out of a full-screen WebView plugin:**
   - Tap the floating **`Plugins`** button at the bottom-right,
   - **Swipe right from the left edge** of the screen to open the quick plugin drawer, or
   - Use the Android **Back** button or top bar back arrow.
4. **Forced dark mode looks off or unreadable?**
   Some third-party plugins hardcode light backgrounds or inline styles that fight injected dark classes. Reloading in **Always WebView** (`_helm_raw=1`) avoids semantic-bridge layout interference; if a specific plugin's own CSS still clashes, toggling Cockpit's built-in appearance or using the plugin's own theme toggle inside WebView usually resolves it.
5. **Downloads failing inside a plugin:**
   Helm intercepts both standard HTTP downloads and JavaScript `blob:`/`data:` exports in `pluginWebView` and writes them via Android `MediaStore` into `Downloads`. If a plugin uses a non-standard fetch/stream download, trigger it from **Web** mode rather than **Native** mode so the click runs directly in the plugin's real DOM context.

---

## Known Flaws & Trade-Offs

- **Semantic UI adaptation is heuristic, not universal:** Because Cockpit plugins do not share a single UI schema, scraping DOM elements into native cards can miss custom widgets, dropdown menus, or multi-step modals. Use **Always WebView** for any plugin that feels incomplete.
- **Android Doze & OEM battery killers:** Even with a foreground service, Android Doze and aggressive vendor battery managers (Samsung, Xiaomi/HyperOS, OnePlus, etc.) throttle background network sockets.
  - **Fix:** In Helm, open **Servers → Background Keep-Alive → Allow Unrestricted** to exclude Helm from battery optimization.
- **Android 15 `dataSync` 6-hour OS limit:** Android 15 caps `FOREGROUND_SERVICE_TYPE_DATA_SYNC` runtime at 6 hours per session. Helm handles `onTimeout()` gracefully (closes cleanly and posts a tap-to-reconnect notification) instead of crashing, so opening Helm starts a fresh session.
- **Web browser preview vs. Android APK:** Running `npm run dev` in a desktop browser does *not* have the native `127.0.0.1` Java loopback bridge—browser requests hit Cockpit directly and are subject to browser CORS, `Origins` rules in `cockpit.conf`, and no forward `CONNECT` proxy support. Helm is designed primarily to run as the Android APK.
- **Self-signed TLS opt-in:** Enabling **Allow self-signed TLS** disables certificate/hostname verification for that host's loopback tunnel. Only enable it on trusted LAN or WireGuard connections.
- **Aggressive intermediate proxies:** While Helm exchanges Cockpit `ping`/`pong` frames every 5 seconds, some reverse/forward proxies enforce a hard maximum lifetime on `CONNECT` or WebSocket tunnels regardless of activity. When that happens, Helm marks the notification **Disconnected** and reconnects immediately when opened.
- **No background auto-reconnect loop by design:** If your phone loses signal or switches networks and the upstream socket dies while Helm is backgrounded, Helm intentionally stops wake locks and waits to reconnect when you reopen the app so it won't drain battery retrying against an unreachable tunnel.

---

## Building Upgradable Signed ARM64 APKs (GitHub Actions)

The workflow at `.github/workflows/build-android-arm64.yml` builds a signed `arm64-v8a` release APK with an auto-incrementing `versionCode` (`100 + github.run_number`) and `versionName` (`1.0.<run_number>`) so every new build installs **in place** over the previous one without uninstalling or losing your saved server vault.

### 1. Generate a Persistent Signing Keystore (Once)

```bash
keytool -genkeypair -v \
  -keystore helm-release.keystore \
  -storetype PKCS12 \
  -alias helm \
  -keyalg RSA -keysize 2048 \
  -validity 10000

base64 -w 0 helm-release.keystore
```

*(On macOS, use `base64 -i helm-release.keystore | tr -d '\n'`.)*

### 2. Add Repository Secrets

In your GitHub repository go to **Settings → Secrets and variables → Actions** and add:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64-encoded contents of `helm-release.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias (e.g., `helm`) |
| `ANDROID_KEY_PASSWORD` | Key password (for PKCS12, use the same value as `ANDROID_KEYSTORE_PASSWORD`) |

Push to `main`/`master` or trigger **Build Android ARM64 APK** manually from the **Actions** tab, then download the signed APK artifact.

---

## Local Development

```bash
npm install
npm run dev       # Vite dev server on http://localhost:3000
npm run build     # Production web bundle (dist/)
npm run lint      # TypeScript check (tsc --noEmit)
```

### Project Layout

- `src/` — React + TypeScript + Tailwind UI, Cockpit `cockpit1` client, encrypted credential vault, and semantic plugin renderer.
- `android-native/` — Java Android bridge (`MainActivity`, `CockpitLoopbackProxy`, `HelmKeepAliveService`, `HelmNotificationHelper`), injected plugin scripts (`helm-semantic-bridge.js`, `helm-download-bridge.js`, `helm-mobile-fallback.css`), and vector notification icon.
- `.github/workflows/build-android-arm64.yml` — Capacitor 7 Android wrapper assembly, manifest/permission injection, signing, and ARM64 release APK build.
