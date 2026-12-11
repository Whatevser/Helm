package dev.helm.cockpit;

import android.os.Build;
import android.util.Base64;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.zip.GZIPInputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONObject;

/**
 * Local-only (127.0.0.1) HTTP/1.1 & WebSocket loopback bridge for Cockpit.
 *
 * Translates requests from Helm's Capacitor WebView (http://localhost) into
 * genuine same-origin requests against cockpit-ws so direct HTTP/HTTPS WireGuard
 * and Basic-Auth proxied servers work without editing /etc/cockpit/cockpit.conf.
 *
 * Also owns a decoupled persistent native WebSocket session for /cockpit/socket
 * so backgrounding Android's WebView does not sever the upstream Cockpit session.
 */
public class CockpitLoopbackProxy {
    public interface SessionStateListener {
        void onSessionStateChanged(String state, String hostLabel, String reason);
    }

    public static final String STATE_IDLE = "idle";
    public static final String STATE_CONNECTED = "connected";
    public static final String STATE_DISCONNECTED = "disconnected";

    private static final int CONNECT_TIMEOUT_MS = 10000;
    private static final int HTTP_READ_TIMEOUT_MS = 20000;
    private static final String WS_ACCEPT_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final int MAX_WS_MESSAGE_BYTES = 8 * 1024 * 1024;
    private static final int MAX_CLIENT_QUEUE_BYTES = 512 * 1024;
    private static final long WATCHDOG_PROBE_IDLE_MS = 15000L;
    private static final long WATCHDOG_DEAD_IDLE_MS = 27000L;

    private final String bridgeToken;
    private final String semanticBridgeJs;
    private final String downloadBridgeJs;
    private final String mobileFallbackCss;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, String> cookieJar = new ConcurrentHashMap<>();

    private ServerSocket serverSocket;
    private volatile boolean running = false;
    private volatile int localPort = -1;

    private volatile TargetConfig target = null;
    private volatile String lastUpstreamError = "";
    private volatile String activeHostLabel = "Cockpit";
    private volatile SessionStateListener sessionStateListener = null;

    private final Object persistentLock = new Object();
    private volatile PersistentCockpitSession activePersistentSession = null;
    private volatile String persistentState = STATE_IDLE;
    private volatile String persistentDisconnectReason = "";
    private volatile long lastPersistentInboundMs = 0L;

    private static final class TargetConfig {
        final String scheme;
        final String host;
        final int port;
        final String basePath;
        final String hostHeader;
        final String originHeader;
        final String proxyAuthHeader;
        final String cockpitTargetHeader;
        final boolean allowSelfSignedTls;
        final String forwardProxyScheme;
        final String forwardProxyHost;
        final int forwardProxyPort;
        final String forwardProxyAuthHeader;

        TargetConfig(
                String scheme,
                String host,
                int port,
                String basePath,
                String proxyAuthHeader,
                String cockpitTargetHeader,
                boolean allowSelfSignedTls,
                String forwardProxyScheme,
                String forwardProxyHost,
                int forwardProxyPort,
                String forwardProxyAuthHeader
        ) {
            this.scheme = scheme;
            this.host = host;
            this.port = port;
            this.basePath = basePath;
            boolean isDefaultPort =
                    ("http".equals(scheme) && port == 80) ||
                    ("https".equals(scheme) && port == 443);
            String formattedHost = host.contains(":") && !host.startsWith("[") ? ("[" + host + "]") : host;
            this.hostHeader = isDefaultPort ? formattedHost : (formattedHost + ":" + port);
            this.originHeader = scheme + "://" + this.hostHeader;
            this.proxyAuthHeader = proxyAuthHeader;
            this.cockpitTargetHeader = cockpitTargetHeader;
            this.allowSelfSignedTls = allowSelfSignedTls;
            this.forwardProxyScheme = forwardProxyScheme;
            this.forwardProxyHost = forwardProxyHost;
            this.forwardProxyPort = forwardProxyPort;
            this.forwardProxyAuthHeader = forwardProxyAuthHeader;
        }
    }

    public CockpitLoopbackProxy() {
        this("", "", "");
    }

    public CockpitLoopbackProxy(String semanticBridgeJs, String mobileFallbackCss) {
        this(semanticBridgeJs, "", mobileFallbackCss);
    }

    public CockpitLoopbackProxy(String semanticBridgeJs, String downloadBridgeJs, String mobileFallbackCss) {
        this.semanticBridgeJs = semanticBridgeJs != null ? semanticBridgeJs : "";
        this.downloadBridgeJs = downloadBridgeJs != null ? downloadBridgeJs : "";
        this.mobileFallbackCss = mobileFallbackCss != null ? mobileFallbackCss : "";
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        this.bridgeToken = sb.toString();
    }

    public synchronized void start() throws IOException {
        if (running) return;
        serverSocket = new ServerSocket(0, 64, InetAddress.getByAddress(new byte[]{127, 0, 0, 1}));
        localPort = serverSocket.getLocalPort();
        running = true;

        executor.execute(() -> {
            while (running) {
                try {
                    Socket client = serverSocket.accept();
                    executor.execute(() -> handleClient(client));
                } catch (IOException e) {
                    if (!running) break;
                }
            }
        });
    }

    public synchronized void stop() {
        running = false;
        closePersistentSession(true, "");
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {
            }
            serverSocket = null;
        }
        executor.shutdownNow();
    }

    public boolean isRunning() {
        return running && localPort > 0;
    }

    public int getPort() {
        return localPort;
    }

    public String getToken() {
        return bridgeToken;
    }

    public String getBaseUrl() {
        return localPort > 0 ? ("http://127.0.0.1:" + localPort) : "";
    }

    public String getLastUpstreamError() {
        return lastUpstreamError != null ? lastUpstreamError : "";
    }

    public void setSessionStateListener(SessionStateListener listener) {
        this.sessionStateListener = listener;
    }

    public void setActiveHostLabel(String label) {
        if (label != null && !label.trim().isEmpty()) {
            this.activeHostLabel = label.trim();
        }
    }

    public String getActiveHostLabel() {
        return activeHostLabel != null ? activeHostLabel : "Cockpit";
    }

    public void probePersistentSessionNow() {
        PersistentCockpitSession session = activePersistentSession;
        if (session != null && session.isUpstreamAlive()) {
            session.sendNativeProbeAsync();
        }
    }

    public String getPersistentSessionStateJson() {
        try {
            PersistentCockpitSession session = activePersistentSession;
            boolean alive = session != null && session.isUpstreamAlive();
            String state = alive ? STATE_CONNECTED : persistentState;
            boolean clientAttached = alive && session.isClientAttached();
            long lastMs = alive ? session.getLastUpstreamInboundMs() : lastPersistentInboundMs;
            long agoMs = lastMs > 0 ? Math.max(0L, System.currentTimeMillis() - lastMs) : -1L;

            JSONObject obj = new JSONObject();
            obj.put("state", state);
            obj.put("hostLabel", getActiveHostLabel());
            obj.put("clientAttached", clientAttached);
            obj.put("lastInboundAgoMs", agoMs);
            obj.put("reason", persistentDisconnectReason != null ? persistentDisconnectReason : "");
            return obj.toString();
        } catch (Exception e) {
            return "{\"state\":\"idle\",\"hostLabel\":\"Cockpit\",\"clientAttached\":false,\"lastInboundAgoMs\":-1,\"reason\":\"\"}";
        }
    }

    public void closePersistentSession(boolean resetToIdle, String reason) {
        PersistentCockpitSession prev;
        synchronized (persistentLock) {
            prev = activePersistentSession;
            activePersistentSession = null;
            if (resetToIdle) {
                persistentState = STATE_IDLE;
                persistentDisconnectReason = "";
            } else if (!STATE_IDLE.equals(persistentState)) {
                persistentState = STATE_DISCONNECTED;
                persistentDisconnectReason = reason != null ? reason : "Connection lost";
            }
        }
        if (prev != null) {
            prev.shutdownUpstream(resetToIdle, reason);
        }
        if (resetToIdle) {
            notifySessionState(STATE_IDLE, getActiveHostLabel(), "");
        }
    }

    private void notifySessionState(String state, String hostLabel, String reason) {
        SessionStateListener listener = this.sessionStateListener;
        if (listener != null) {
            try {
                listener.onSessionStateChanged(state, hostLabel, reason != null ? reason : "");
            } catch (Exception ignored) {
            }
        }
    }

    public synchronized void clearSession() {
        closePersistentSession(true, "");
        cookieJar.clear();
        lastUpstreamError = "";
    }

    public synchronized String configureTarget(
            String targetBaseUrl,
            String proxyBasicAuthHeader,
            String cockpitTargetHeader,
            boolean allowSelfSignedTls
    ) {
        return configureTargetWithProxy(
                targetBaseUrl,
                "",
                "",
                proxyBasicAuthHeader,
                cockpitTargetHeader,
                allowSelfSignedTls
        );
    }

    public synchronized String configureTargetWithProxy(
            String targetBaseUrl,
            String forwardProxyUrl,
            String forwardProxyAuthHeader,
            String reverseProxyAuthHeader,
            String cockpitTargetHeader,
            boolean allowSelfSignedTls
    ) {
        try {
            if (targetBaseUrl == null || targetBaseUrl.trim().isEmpty()) {
                return "Target URL is empty";
            }
            URI uri = URI.create(targetBaseUrl.trim());
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.US) : "";
            if (!"http".equals(scheme) && !"https".equals(scheme)) {
                return "Unsupported scheme: " + scheme;
            }
            String host = uri.getHost();
            if (host == null || host.isEmpty()) {
                return "Missing target host";
            }
            int port = uri.getPort();
            if (port <= 0) {
                port = "https".equals(scheme) ? 443 : 80;
            }
            String rawPath = uri.getRawPath();
            String basePath = rawPath != null ? rawPath.replaceAll("/+$", "") : "";

            String fwdScheme = null;
            String fwdHost = null;
            int fwdPort = -1;
            String fwdAuth = null;

            if (forwardProxyUrl != null && !forwardProxyUrl.trim().isEmpty()) {
                URI pUri = URI.create(forwardProxyUrl.trim());
                String pScheme = pUri.getScheme() != null ? pUri.getScheme().toLowerCase(Locale.US) : "";
                if (!"http".equals(pScheme) && !"https".equals(pScheme)) {
                    return "Unsupported proxy scheme: " + pScheme;
                }
                String pHost = pUri.getHost();
                if (pHost == null || pHost.isEmpty()) {
                    return "Missing proxy host";
                }
                int pPort = pUri.getPort();
                if (pPort <= 0) {
                    pPort = "https".equals(pScheme) ? 443 : 80;
                }
                fwdScheme = pScheme;
                fwdHost = pHost;
                fwdPort = pPort;
                if (forwardProxyAuthHeader != null && !forwardProxyAuthHeader.trim().isEmpty()) {
                    fwdAuth = forwardProxyAuthHeader.trim();
                }
            }

            TargetConfig prev = this.target;
            TargetConfig next = new TargetConfig(
                    scheme,
                    host,
                    port,
                    basePath,
                    reverseProxyAuthHeader != null && !reverseProxyAuthHeader.trim().isEmpty()
                            ? reverseProxyAuthHeader.trim()
                            : null,
                    cockpitTargetHeader != null && !cockpitTargetHeader.trim().isEmpty()
                            ? cockpitTargetHeader.trim()
                            : null,
                    allowSelfSignedTls,
                    fwdScheme,
                    fwdHost,
                    fwdPort,
                    fwdAuth
            );

            boolean prevHasFwd = prev != null && prev.forwardProxyHost != null;
            boolean nextHasFwd = next.forwardProxyHost != null;
            boolean proxyChanged = prevHasFwd != nextHasFwd
                    || (prevHasFwd && (!prev.forwardProxyHost.equals(next.forwardProxyHost)
                    || prev.forwardProxyPort != next.forwardProxyPort
                    || !prev.forwardProxyScheme.equals(next.forwardProxyScheme)));

            boolean hostChanged = prev == null
                    || !prev.originHeader.equals(next.originHeader)
                    || !prev.basePath.equals(next.basePath)
                    || proxyChanged;
            if (hostChanged) {
                closePersistentSession(true, "");
                cookieJar.clear();
            }

            this.target = next;
            this.lastUpstreamError = "";
            return "ok";
        } catch (Exception e) {
            return "Invalid target or proxy URL: " + e.getMessage();
        }
    }

    private boolean tokenMatches(String candidate) {
        if (candidate == null || candidate.isEmpty()) return false;
        return MessageDigest.isEqual(
                bridgeToken.getBytes(StandardCharsets.UTF_8),
                candidate.getBytes(StandardCharsets.UTF_8)
        );
    }

    private String extractCookieValue(String cookieHeader, String name) {
        if (cookieHeader == null || cookieHeader.isEmpty()) return null;
        String[] parts = cookieHeader.split(";");
        for (String part : parts) {
            String trimmed = part.trim();
            int eq = trimmed.indexOf('=');
            if (eq > 0 && trimmed.substring(0, eq).trim().equals(name)) {
                return trimmed.substring(eq + 1).trim();
            }
        }
        return null;
    }

    private String resolveAllowedCorsOrigin(String requestOrigin) {
        if (requestOrigin != null) {
            String trimmed = requestOrigin.trim();
            if (trimmed.equals("http://localhost")
                    || trimmed.equals("https://localhost")
                    || trimmed.startsWith("http://localhost:")
                    || trimmed.startsWith("http://127.0.0.1:")) {
                return trimmed;
            }
        }
        return "http://localhost";
    }

    private void handleClient(Socket client) {
        try {
            client.setSoTimeout(HTTP_READ_TIMEOUT_MS);
            BufferedInputStream clientIn = new BufferedInputStream(client.getInputStream());
            OutputStream clientOut = client.getOutputStream();

            String requestLine = readLine(clientIn);
            if (requestLine == null || requestLine.isEmpty()) {
                client.close();
                return;
            }

            String[] reqParts = requestLine.split(" ");
            if (reqParts.length < 3) {
                writeSimpleResponse(clientOut, 400, "Bad Request", "Malformed request line", "http://localhost");
                client.close();
                return;
            }

            String method = reqParts[0].trim().toUpperCase(Locale.US);
            String rawTarget = reqParts[1].trim();
            String httpVersion = reqParts[2].trim();

            List<String[]> rawHeaders = new ArrayList<>();
            Map<String, String> headerMap = new LinkedHashMap<>();
            String line;
            while ((line = readLine(clientIn)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String name = line.substring(0, colon).trim();
                    String val = line.substring(colon + 1).trim();
                    rawHeaders.add(new String[]{name, val});
                    String lower = name.toLowerCase(Locale.US);
                    if (headerMap.containsKey(lower)) {
                        headerMap.put(lower, headerMap.get(lower) + "; " + val);
                    } else {
                        headerMap.put(lower, val);
                    }
                }
            }

            String origin = headerMap.get("origin");
            String corsOrigin = resolveAllowedCorsOrigin(origin);

            // Answer WebView CORS preflight locally without hitting cockpit-ws
            if ("OPTIONS".equals(method)) {
                String reqHeaders = headerMap.get("access-control-request-headers");
                String allowHeaders = (reqHeaders != null && !reqHeaders.isEmpty())
                        ? reqHeaders
                        : "Authorization, X-Authorize, X-Superuser, X-Cockpit-Target, X-Helm-Bridge-Token, Content-Type";
                StringBuilder resp = new StringBuilder();
                resp.append("HTTP/1.1 204 No Content\r\n");
                resp.append("Access-Control-Allow-Origin: ").append(corsOrigin).append("\r\n");
                resp.append("Access-Control-Allow-Credentials: true\r\n");
                resp.append("Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS\r\n");
                resp.append("Access-Control-Allow-Headers: ").append(allowHeaders).append("\r\n");
                resp.append("Access-Control-Max-Age: 600\r\n");
                resp.append("Content-Length: 0\r\n");
                resp.append("Connection: close\r\n\r\n");
                clientOut.write(resp.toString().getBytes(StandardCharsets.ISO_8859_1));
                clientOut.flush();
                client.close();
                return;
            }

            // Strip internal Helm query parameters while verifying local authorization
            String queryToken = null;
            boolean skipSemanticBridge = false;
            boolean persistWebSocket = false;
            boolean resumePersistentWebSocket = false;
            String cleanTarget = rawTarget;
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                String pathPart = rawTarget.substring(0, qIdx);
                String queryPart = rawTarget.substring(qIdx + 1);
                String[] params = queryPart.split("&");
                StringBuilder rebuilt = new StringBuilder();
                for (String p : params) {
                    if (p.startsWith("_helm_tok=")) {
                        queryToken = p.substring("_helm_tok=".length());
                    } else if (p.equals("_helm_raw=1") || p.equals("_helm_raw=true")) {
                        skipSemanticBridge = true;
                    } else if (p.equals("_helm_persist=1") || p.equals("_helm_persist=true")) {
                        persistWebSocket = true;
                    } else if (p.equals("_helm_resume=1") || p.equals("_helm_resume=true")) {
                        resumePersistentWebSocket = true;
                    } else if (!p.isEmpty()) {
                        if (rebuilt.length() > 0) rebuilt.append('&');
                        rebuilt.append(p);
                    }
                }
                cleanTarget = rebuilt.length() > 0 ? (pathPart + "?" + rebuilt) : pathPart;
            }

            String headerToken = headerMap.get("x-helm-bridge-token");
            String cookieToken = extractCookieValue(headerMap.get("cookie"), "helm_bridge_tok");
            boolean authorized = tokenMatches(headerToken)
                    || tokenMatches(cookieToken)
                    || tokenMatches(queryToken);

            if (!authorized) {
                writeSimpleResponse(clientOut, 403, "Forbidden", "Unauthorized bridge request", corsOrigin);
                client.close();
                return;
            }

            // Serve local Helm injected assets directly from memory
            if ("GET".equals(method) && "/__helm/semantic-bridge.js".equals(cleanTarget)) {
                writeAssetResponse(clientOut, "application/javascript; charset=utf-8", semanticBridgeJs, corsOrigin);
                client.close();
                return;
            }
            if ("GET".equals(method) && "/__helm/download-bridge.js".equals(cleanTarget)) {
                writeAssetResponse(clientOut, "application/javascript; charset=utf-8", downloadBridgeJs, corsOrigin);
                client.close();
                return;
            }
            if ("GET".equals(method) && "/__helm/mobile-fallback.css".equals(cleanTarget)) {
                writeAssetResponse(clientOut, "text/css; charset=utf-8", mobileFallbackCss, corsOrigin);
                client.close();
                return;
            }

            TargetConfig cfg = this.target;
            if (cfg == null) {
                writeSimpleResponse(clientOut, 503, "Service Unavailable", "No Cockpit host configured", corsOrigin);
                client.close();
                return;
            }

            // Read optional request body
            byte[] reqBody = readRequestBody(clientIn, headerMap);

            // Compute upstream request path
            String upstreamPath = cleanTarget;
            if (!upstreamPath.startsWith("/")) {
                upstreamPath = "/" + upstreamPath;
            }
            if (!cfg.basePath.isEmpty() && !upstreamPath.startsWith(cfg.basePath + "/") && !upstreamPath.equals(cfg.basePath)) {
                upstreamPath = cfg.basePath + upstreamPath;
            }

            boolean isWebSocket = "websocket".equalsIgnoreCase(headerMap.get("upgrade"));
            boolean shouldSetBridgeCookie = queryToken != null && tokenMatches(queryToken) && !isWebSocket;

            if (isWebSocket && (persistWebSocket || resumePersistentWebSocket)) {
                handlePersistentWebSocket(
                        client,
                        clientIn,
                        clientOut,
                        cfg,
                        method,
                        upstreamPath,
                        httpVersion,
                        rawHeaders,
                        headerMap,
                        corsOrigin,
                        resumePersistentWebSocket
                );
                return;
            }

            Socket upstream;
            try {
                upstream = openUpstreamSocket(cfg);
            } catch (Exception e) {
                String errText = e.getClass().getSimpleName() + ": " + (e.getMessage() != null ? e.getMessage() : "Connection failed");
                lastUpstreamError = errText;
                writeSimpleResponse(clientOut, 502, "Bad Gateway", errText, corsOrigin);
                client.close();
                return;
            }

            try {
                if (isWebSocket) {
                    handleWebSocketTunnel(
                            client,
                            clientIn,
                            clientOut,
                            upstream,
                            cfg,
                            method,
                            upstreamPath,
                            httpVersion,
                            rawHeaders,
                            headerMap,
                            corsOrigin
                    );
                } else {
                    handleHttpForward(
                            client,
                            clientOut,
                            upstream,
                            cfg,
                            method,
                            upstreamPath,
                            rawHeaders,
                            headerMap,
                            reqBody,
                            corsOrigin,
                            shouldSetBridgeCookie,
                            skipSemanticBridge
                    );
                }
            } finally {
                try {
                    upstream.close();
                } catch (IOException ignored) {
                }
                try {
                    client.close();
                } catch (IOException ignored) {
                }
            }
        } catch (Exception e) {
            String msg = e.getClass().getSimpleName() + ": " + (e.getMessage() != null ? e.getMessage() : "Upstream error");
            if (lastUpstreamError == null || lastUpstreamError.isEmpty()) {
                lastUpstreamError = msg;
            }
            try {
                client.close();
            } catch (IOException ignored) {
            }
        }
    }

    private SSLSocket wrapTlsSocket(Socket baseSocket, String host, int port, boolean allowSelfSignedTls) throws Exception {
        SSLSocketFactory factory = createSslSocketFactory(allowSelfSignedTls);
        SSLSocket ssl = (SSLSocket) factory.createSocket(baseSocket, host, port, true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            SSLParameters params = ssl.getSSLParameters();
            if (!isIpLiteral(host)) {
                params.setServerNames(Collections.singletonList(new SNIHostName(host)));
            }
            if (!allowSelfSignedTls) {
                params.setEndpointIdentificationAlgorithm("HTTPS");
            }
            ssl.setSSLParameters(params);
        }
        ssl.setSoTimeout(HTTP_READ_TIMEOUT_MS);
        ssl.startHandshake();
        return ssl;
    }

    private Socket openForwardProxyTunnel(TargetConfig cfg) throws Exception {
        Socket proxySocket = new Socket();
        proxySocket.connect(new InetSocketAddress(cfg.forwardProxyHost, cfg.forwardProxyPort), CONNECT_TIMEOUT_MS);
        proxySocket.setSoTimeout(HTTP_READ_TIMEOUT_MS);

        try {
            if ("https".equals(cfg.forwardProxyScheme)) {
                proxySocket = wrapTlsSocket(
                        proxySocket,
                        cfg.forwardProxyHost,
                        cfg.forwardProxyPort,
                        cfg.allowSelfSignedTls
                );
            }

            String connectHost = cfg.host.contains(":") && !cfg.host.startsWith("[")
                    ? ("[" + cfg.host + "]")
                    : cfg.host;
            String authority = connectHost + ":" + cfg.port;

            StringBuilder req = new StringBuilder();
            req.append("CONNECT ").append(authority).append(" HTTP/1.1\r\n");
            req.append("Host: ").append(authority).append("\r\n");
            req.append("Proxy-Connection: Keep-Alive\r\n");
            if (cfg.forwardProxyAuthHeader != null && !cfg.forwardProxyAuthHeader.isEmpty()) {
                req.append("Proxy-Authorization: ").append(cfg.forwardProxyAuthHeader).append("\r\n");
            }
            req.append("\r\n");

            OutputStream proxyOut = proxySocket.getOutputStream();
            proxyOut.write(req.toString().getBytes(StandardCharsets.ISO_8859_1));
            proxyOut.flush();

            // Read CONNECT response directly from raw InputStream (no BufferedInputStream over-read)
            InputStream proxyIn = proxySocket.getInputStream();
            String statusLine = readLine(proxyIn);
            if (statusLine == null || statusLine.isEmpty()) {
                throw new IOException("Empty CONNECT response from proxy " + cfg.forwardProxyHost + ":" + cfg.forwardProxyPort);
            }
            int code = parseStatusCode(statusLine);
            String hdrLine;
            while ((hdrLine = readLine(proxyIn)) != null && !hdrLine.isEmpty()) {
                // drain CONNECT response headers
            }

            if (code == 407) {
                throw new IOException("Proxy authentication failed (HTTP 407) at " + cfg.forwardProxyHost + ":" + cfg.forwardProxyPort);
            }
            if (code < 200 || code >= 300) {
                throw new IOException("Proxy CONNECT to " + authority + " failed (" + statusLine + ")");
            }

            if ("https".equals(cfg.scheme)) {
                return wrapTlsSocket(proxySocket, cfg.host, cfg.port, cfg.allowSelfSignedTls);
            }
            return proxySocket;
        } catch (Exception e) {
            try {
                proxySocket.close();
            } catch (IOException ignored) {
            }
            throw e;
        }
    }

    private Socket openUpstreamSocket(TargetConfig cfg) throws Exception {
        if (cfg.forwardProxyHost != null && !cfg.forwardProxyHost.isEmpty()) {
            return openForwardProxyTunnel(cfg);
        }

        Socket raw = new Socket();
        raw.connect(new InetSocketAddress(cfg.host, cfg.port), CONNECT_TIMEOUT_MS);
        raw.setSoTimeout(HTTP_READ_TIMEOUT_MS);

        if ("https".equals(cfg.scheme)) {
            try {
                return wrapTlsSocket(raw, cfg.host, cfg.port, cfg.allowSelfSignedTls);
            } catch (Exception e) {
                try {
                    raw.close();
                } catch (IOException ignored) {
                }
                throw e;
            }
        }
        return raw;
    }

    private boolean isIpLiteral(String host) {
        return host.matches("^[0-9.]+$") || host.contains(":");
    }

    private SSLSocketFactory createSslSocketFactory(boolean allowSelfSigned) throws Exception {
        if (!allowSelfSigned) {
            return (SSLSocketFactory) SSLSocketFactory.getDefault();
        }
        TrustManager[] trustAll = new TrustManager[]{
            new X509TrustManager() {
                @Override
                public void checkClientTrusted(X509Certificate[] chain, String authType) {
                }

                @Override
                public void checkServerTrusted(X509Certificate[] chain, String authType) {
                }

                @Override
                public X509Certificate[] getAcceptedIssuers() {
                    return new X509Certificate[0];
                }
            }
        };
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(null, trustAll, new SecureRandom());
        return ctx.getSocketFactory();
    }

    private String buildUpstreamCookieHeader(String incomingCookieHeader) {
        Map<String, String> merged = new LinkedHashMap<>();
        if (incomingCookieHeader != null && !incomingCookieHeader.isEmpty()) {
            for (String part : incomingCookieHeader.split(";")) {
                String trimmed = part.trim();
                int eq = trimmed.indexOf('=');
                if (eq > 0) {
                    String name = trimmed.substring(0, eq).trim();
                    String val = trimmed.substring(eq + 1).trim();
                    if (!"helm_bridge_tok".equals(name)) {
                        merged.put(name, val);
                    }
                }
            }
        }
        merged.putAll(cookieJar);
        if (merged.isEmpty()) return null;

        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : merged.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey()).append('=').append(e.getValue());
        }
        return sb.toString();
    }

    private void recordUpstreamSetCookie(String setCookieHeader) {
        if (setCookieHeader == null || setCookieHeader.isEmpty()) return;
        String[] segments = setCookieHeader.split(";");
        if (segments.length == 0) return;
        String pair = segments[0].trim();
        int eq = pair.indexOf('=');
        if (eq <= 0) return;
        String name = pair.substring(0, eq).trim();
        String value = pair.substring(eq + 1).trim();

        boolean deleteCookie = value.isEmpty() || "deleted".equalsIgnoreCase(value);
        for (int i = 1; i < segments.length; i++) {
            String attr = segments[i].trim().toLowerCase(Locale.US);
            if (attr.equals("max-age=0")) {
                deleteCookie = true;
            }
        }

        if (deleteCookie) {
            cookieJar.remove(name);
        } else {
            cookieJar.put(name, value);
        }
    }

    private void handleHttpForward(
            Socket client,
            OutputStream clientOut,
            Socket upstream,
            TargetConfig cfg,
            String method,
            String upstreamPath,
            List<String[]> rawHeaders,
            Map<String, String> headerMap,
            byte[] reqBody,
            String corsOrigin,
            boolean shouldSetBridgeCookie,
            boolean skipSemanticBridge
    ) throws IOException {
        StringBuilder outReq = new StringBuilder();
        outReq.append(method).append(' ').append(upstreamPath).append(" HTTP/1.1\r\n");
        outReq.append("Host: ").append(cfg.hostHeader).append("\r\n");
        outReq.append("Origin: ").append(cfg.originHeader).append("\r\n");
        outReq.append("Connection: close\r\n");

        boolean wantsHtml = "GET".equals(method)
                && ((headerMap.get("accept") != null && headerMap.get("accept").contains("text/html"))
                    || upstreamPath.endsWith(".html")
                    || upstreamPath.endsWith("/"));

        boolean hasAuth = false;
        boolean hasCockpitTarget = false;
        for (String[] h : rawHeaders) {
            String lower = h[0].toLowerCase(Locale.US);
            if (lower.equals("host")
                    || lower.equals("origin")
                    || lower.equals("referer")
                    || lower.equals("connection")
                    || lower.equals("keep-alive")
                    || lower.equals("proxy-connection")
                    || lower.equals("cookie")
                    || lower.equals("content-length")
                    || lower.equals("transfer-encoding")
                    || lower.equals("x-helm-bridge-token")
                    || (wantsHtml && lower.equals("accept-encoding"))) {
                continue;
            }
            if (lower.equals("authorization")) hasAuth = true;
            if (lower.equals("x-cockpit-target")) hasCockpitTarget = true;
            outReq.append(h[0]).append(": ").append(h[1]).append("\r\n");
        }
        if (wantsHtml) {
            outReq.append("Accept-Encoding: identity\r\n");
        }

        if (headerMap.containsKey("referer")) {
            outReq.append("Referer: ").append(cfg.originHeader).append("/\r\n");
        }
        if (!hasAuth && cfg.proxyAuthHeader != null) {
            outReq.append("Authorization: ").append(cfg.proxyAuthHeader).append("\r\n");
        }
        if (!hasCockpitTarget && cfg.cockpitTargetHeader != null) {
            outReq.append("X-Cockpit-Target: ").append(cfg.cockpitTargetHeader).append("\r\n");
        }

        String mergedCookie = buildUpstreamCookieHeader(headerMap.get("cookie"));
        if (mergedCookie != null) {
            outReq.append("Cookie: ").append(mergedCookie).append("\r\n");
        }

        if (reqBody.length > 0) {
            outReq.append("Content-Length: ").append(reqBody.length).append("\r\n");
        }
        outReq.append("\r\n");

        OutputStream upOut = upstream.getOutputStream();
        upOut.write(outReq.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (reqBody.length > 0) {
            upOut.write(reqBody);
        }
        upOut.flush();

        BufferedInputStream upIn = new BufferedInputStream(upstream.getInputStream());
        String statusLine = readLine(upIn);
        if (statusLine == null || statusLine.isEmpty()) {
            lastUpstreamError = "Empty HTTP response from " + cfg.originHeader;
            writeSimpleResponse(clientOut, 502, "Bad Gateway", lastUpstreamError, corsOrigin);
            return;
        }

        int statusCode = parseStatusCode(statusLine);
        List<String[]> respHeaders = new ArrayList<>();
        long contentLength = -1;
        boolean isChunked = false;
        String contentType = "";
        String contentEncoding = "";
        String line;
        while ((line = readLine(upIn)) != null && !line.isEmpty()) {
            int colon = line.indexOf(':');
            if (colon > 0) {
                String name = line.substring(0, colon).trim();
                String val = line.substring(colon + 1).trim();
                if (name.equalsIgnoreCase("set-cookie")) {
                    recordUpstreamSetCookie(val);
                    continue;
                }
                String lower = name.toLowerCase(Locale.US);
                if (lower.equals("x-frame-options")
                        || lower.equals("content-security-policy")
                        || lower.equals("content-security-policy-report-only")
                        || lower.equals("access-control-allow-origin")
                        || lower.equals("access-control-allow-credentials")
                        || lower.equals("access-control-allow-headers")
                        || lower.equals("access-control-allow-methods")
                        || lower.equals("access-control-expose-headers")
                        || lower.equals("connection")
                        || lower.equals("keep-alive")) {
                    continue;
                }
                if (lower.equals("content-length")) {
                    try {
                        contentLength = Long.parseLong(val.trim());
                    } catch (NumberFormatException ignored) {
                    }
                } else if (lower.equals("transfer-encoding") && val.toLowerCase(Locale.US).contains("chunked")) {
                    isChunked = true;
                } else if (lower.equals("content-type")) {
                    contentType = val.toLowerCase(Locale.US);
                } else if (lower.equals("content-encoding")) {
                    contentEncoding = val.toLowerCase(Locale.US);
                } else if (lower.equals("location") && val.startsWith(cfg.originHeader)) {
                    String suffix = val.substring(cfg.originHeader.length());
                    val = suffix.isEmpty() ? "/" : suffix;
                }
                respHeaders.add(new String[]{name, val});
            }
        }

        boolean shouldInjectHtml = "GET".equals(method)
                && statusCode == 200
                && contentType.contains("text/html");

        if (shouldInjectHtml) {
            byte[] rawBytes = readAllResponseBody(upIn, contentLength, isChunked);
            if (contentEncoding.contains("gzip")) {
                rawBytes = gunzipBytes(rawBytes);
            }
            String html = new String(rawBytes, StandardCharsets.UTF_8);
            String injectedHtml = injectHelmBridgeIntoHtml(html, !skipSemanticBridge && !semanticBridgeJs.isEmpty());
            byte[] finalBytes = injectedHtml.getBytes(StandardCharsets.UTF_8);

            StringBuilder outResp = new StringBuilder();
            outResp.append(statusLine).append("\r\n");
            for (String[] h : respHeaders) {
                String lower = h[0].toLowerCase(Locale.US);
                if (lower.equals("content-length")
                        || lower.equals("content-encoding")
                        || lower.equals("transfer-encoding")) {
                    continue;
                }
                outResp.append(h[0]).append(": ").append(h[1]).append("\r\n");
            }
            outResp.append("Content-Length: ").append(finalBytes.length).append("\r\n");
            outResp.append("Access-Control-Allow-Origin: ").append(corsOrigin).append("\r\n");
            outResp.append("Access-Control-Allow-Credentials: true\r\n");
            outResp.append("Access-Control-Expose-Headers: WWW-Authenticate, X-Cockpit-Version, Content-Type\r\n");
            if (shouldSetBridgeCookie) {
                outResp.append("Set-Cookie: helm_bridge_tok=").append(bridgeToken).append("; Path=/; HttpOnly\r\n");
            }
            outResp.append("Connection: close\r\n\r\n");
            clientOut.write(outResp.toString().getBytes(StandardCharsets.ISO_8859_1));
            clientOut.write(finalBytes);
            clientOut.flush();
            return;
        }

        StringBuilder outResp = new StringBuilder();
        outResp.append(statusLine).append("\r\n");
        for (String[] h : respHeaders) {
            outResp.append(h[0]).append(": ").append(h[1]).append("\r\n");
        }
        outResp.append("Access-Control-Allow-Origin: ").append(corsOrigin).append("\r\n");
        outResp.append("Access-Control-Allow-Credentials: true\r\n");
        outResp.append("Access-Control-Expose-Headers: WWW-Authenticate, X-Cockpit-Version, Content-Type\r\n");
        if (shouldSetBridgeCookie) {
            outResp.append("Set-Cookie: helm_bridge_tok=").append(bridgeToken).append("; Path=/; HttpOnly\r\n");
        }
        outResp.append("Connection: close\r\n\r\n");

        clientOut.write(outResp.toString().getBytes(StandardCharsets.ISO_8859_1));
        clientOut.flush();

        if ("HEAD".equals(method) || statusCode == 204 || statusCode == 304) {
            return;
        }

        if (isChunked) {
            streamChunkedBody(upIn, clientOut);
            return;
        }

        byte[] buf = new byte[16384];
        if (contentLength >= 0) {
            long remaining = contentLength;
            while (remaining > 0) {
                int toRead = (int) Math.min(buf.length, remaining);
                int read = upIn.read(buf, 0, toRead);
                if (read == -1) break;
                clientOut.write(buf, 0, read);
                remaining -= read;
            }
            clientOut.flush();
            return;
        }

        int read;
        while ((read = upIn.read(buf)) != -1) {
            clientOut.write(buf, 0, read);
        }
        clientOut.flush();
    }

    private byte[] readAllResponseBody(BufferedInputStream upIn, long contentLength, boolean isChunked) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        if (isChunked) {
            while (true) {
                String sizeLine = readLine(upIn);
                if (sizeLine == null) break;
                int semi = sizeLine.indexOf(';');
                String hex = (semi >= 0 ? sizeLine.substring(0, semi) : sizeLine).trim();
                if (hex.isEmpty()) continue;
                int chunkSize;
                try {
                    chunkSize = Integer.parseInt(hex, 16);
                } catch (NumberFormatException e) {
                    break;
                }
                if (chunkSize == 0) {
                    String trailer;
                    while ((trailer = readLine(upIn)) != null && !trailer.isEmpty()) {
                        // consume trailers
                    }
                    break;
                }
                int remaining = chunkSize;
                while (remaining > 0) {
                    int n = upIn.read(buf, 0, Math.min(buf.length, remaining));
                    if (n == -1) return out.toByteArray();
                    out.write(buf, 0, n);
                    remaining -= n;
                }
                readLine(upIn);
            }
            return out.toByteArray();
        }
        if (contentLength >= 0) {
            long remaining = contentLength;
            while (remaining > 0) {
                int n = upIn.read(buf, 0, (int) Math.min(buf.length, remaining));
                if (n == -1) break;
                out.write(buf, 0, n);
                remaining -= n;
            }
            return out.toByteArray();
        }
        int n;
        while ((n = upIn.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    private byte[] gunzipBytes(byte[] compressed) throws IOException {
        try (GZIPInputStream gis = new GZIPInputStream(new ByteArrayInputStream(compressed));
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = gis.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        }
    }

    private String injectHelmBridgeIntoHtml(String html, boolean includeSemanticBridge) {
        String snippet = "<script>try{localStorage.setItem('shell:style','dark');"
                + "document.documentElement.classList.add('pf-v5-theme-dark','pf-v6-theme-dark');"
                + "document.documentElement.setAttribute('data-bs-theme','dark');"
                + "document.documentElement.setAttribute('data-theme','dark');}catch(e){}</script>"
                + "<link rel=\"stylesheet\" href=\"/__helm/mobile-fallback.css\">"
                + (!downloadBridgeJs.isEmpty() ? "<script src=\"/__helm/download-bridge.js\"></script>" : "")
                + (includeSemanticBridge ? "<script src=\"/__helm/semantic-bridge.js\"></script>" : "");
        String lower = html.toLowerCase(Locale.US);
        int headIdx = lower.indexOf("<head");
        if (headIdx >= 0) {
            int headClose = html.indexOf('>', headIdx);
            if (headClose >= 0) {
                return html.substring(0, headClose + 1) + snippet + html.substring(headClose + 1);
            }
        }
        return snippet + html;
    }

    private void writeAssetResponse(OutputStream out, String contentType, String body, String corsOrigin) throws IOException {
        byte[] payload = (body != null ? body : "").getBytes(StandardCharsets.UTF_8);
        StringBuilder resp = new StringBuilder();
        resp.append("HTTP/1.1 200 OK\r\n");
        resp.append("Content-Type: ").append(contentType).append("\r\n");
        resp.append("Content-Length: ").append(payload.length).append("\r\n");
        resp.append("Cache-Control: no-store\r\n");
        resp.append("Access-Control-Allow-Origin: ").append(corsOrigin).append("\r\n");
        resp.append("Access-Control-Allow-Credentials: true\r\n");
        resp.append("Connection: close\r\n\r\n");
        out.write(resp.toString().getBytes(StandardCharsets.ISO_8859_1));
        out.write(payload);
        out.flush();
    }

    private void streamChunkedBody(BufferedInputStream upIn, OutputStream clientOut) throws IOException {
        byte[] buf = new byte[16384];
        while (true) {
            String sizeLine = readLine(upIn);
            if (sizeLine == null) break;
            clientOut.write((sizeLine + "\r\n").getBytes(StandardCharsets.ISO_8859_1));

            int semi = sizeLine.indexOf(';');
            String hex = (semi >= 0 ? sizeLine.substring(0, semi) : sizeLine).trim();
            if (hex.isEmpty()) continue;

            int chunkSize;
            try {
                chunkSize = Integer.parseInt(hex, 16);
            } catch (NumberFormatException e) {
                break;
            }

            if (chunkSize == 0) {
                String trailer;
                while ((trailer = readLine(upIn)) != null && !trailer.isEmpty()) {
                    clientOut.write((trailer + "\r\n").getBytes(StandardCharsets.ISO_8859_1));
                }
                clientOut.write("\r\n".getBytes(StandardCharsets.ISO_8859_1));
                clientOut.flush();
                return;
            }

            int remaining = chunkSize;
            while (remaining > 0) {
                int toRead = Math.min(buf.length, remaining);
                int read = upIn.read(buf, 0, toRead);
                if (read == -1) {
                    clientOut.flush();
                    return;
                }
                clientOut.write(buf, 0, read);
                remaining -= read;
            }
            readLine(upIn); // consume chunk CRLF
            clientOut.write("\r\n".getBytes(StandardCharsets.ISO_8859_1));
            clientOut.flush();
        }
        clientOut.flush();
    }

    private static final class WsFrame {
        final boolean fin;
        final int opcode;
        final byte[] payload;

        WsFrame(boolean fin, int opcode, byte[] payload) {
            this.fin = fin;
            this.opcode = opcode;
            this.payload = payload;
        }
    }

    private static WsFrame readWsFrame(InputStream in) throws IOException {
        int b0 = in.read();
        if (b0 == -1) return null;
        int b1 = in.read();
        if (b1 == -1) return null;

        boolean fin = (b0 & 0x80) != 0;
        int opcode = b0 & 0x0F;
        boolean masked = (b1 & 0x80) != 0;
        int len7 = b1 & 0x7F;

        long payloadLen;
        if (len7 < 126) {
            payloadLen = len7;
        } else if (len7 == 126) {
            int h0 = in.read();
            int h1 = in.read();
            if (h0 == -1 || h1 == -1) return null;
            payloadLen = ((h0 & 0xFF) << 8) | (h1 & 0xFF);
        } else {
            payloadLen = 0L;
            for (int i = 0; i < 8; i++) {
                int bi = in.read();
                if (bi == -1) return null;
                payloadLen = (payloadLen << 8) | (bi & 0xFFL);
            }
        }

        if (payloadLen < 0 || payloadLen > MAX_WS_MESSAGE_BYTES) {
            throw new IOException("WebSocket frame too large: " + payloadLen);
        }

        byte[] mask = null;
        if (masked) {
            mask = new byte[4];
            if (!readExactBytesStatic(in, mask, 0, 4)) return null;
        }

        int len = (int) payloadLen;
        byte[] payload = new byte[len];
        if (len > 0 && !readExactBytesStatic(in, payload, 0, len)) {
            return null;
        }
        if (masked) {
            for (int i = 0; i < len; i++) {
                payload[i] = (byte) (payload[i] ^ mask[i & 3]);
            }
        }
        return new WsFrame(fin, opcode, payload);
    }

    private static void writeWsFrame(
            OutputStream out,
            int opcode,
            byte[] payload,
            boolean masked,
            SecureRandom rng
    ) throws IOException {
        byte[] data = payload != null ? payload : new byte[0];
        int len = data.length;
        int maskBit = masked ? 0x80 : 0x00;

        ByteArrayOutputStream header = new ByteArrayOutputStream(14);
        header.write(0x80 | (opcode & 0x0F));
        if (len < 126) {
            header.write(maskBit | len);
        } else if (len <= 65535) {
            header.write(maskBit | 126);
            header.write((len >>> 8) & 0xFF);
            header.write(len & 0xFF);
        } else {
            header.write(maskBit | 127);
            long l = len;
            for (int i = 7; i >= 0; i--) {
                header.write((int) ((l >>> (i * 8)) & 0xFF));
            }
        }

        byte[] maskKey = null;
        if (masked) {
            maskKey = new byte[4];
            rng.nextBytes(maskKey);
            header.write(maskKey);
        }

        out.write(header.toByteArray());
        if (len > 0) {
            if (!masked) {
                out.write(data);
            } else {
                byte[] copy = new byte[len];
                for (int i = 0; i < len; i++) {
                    copy[i] = (byte) (data[i] ^ maskKey[i & 3]);
                }
                out.write(copy);
            }
        }
        out.flush();
    }

    private static boolean readExactBytesStatic(InputStream in, byte[] dest, int offset, int count) throws IOException {
        int readTotal = 0;
        while (readTotal < count) {
            int n = in.read(dest, offset + readTotal, count - readTotal);
            if (n == -1) return false;
            readTotal += n;
        }
        return true;
    }

    private String computeWebSocketAcceptKey(String secKey) throws Exception {
        MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
        byte[] digest = sha1.digest((secKey.trim() + WS_ACCEPT_GUID).getBytes(StandardCharsets.ISO_8859_1));
        return Base64.encodeToString(digest, Base64.NO_WRAP);
    }

    private String buildUpstreamWsUpgradeRequest(
            TargetConfig cfg,
            String method,
            String upstreamPath,
            String httpVersion,
            List<String[]> rawHeaders,
            Map<String, String> headerMap
    ) {
        StringBuilder outReq = new StringBuilder();
        outReq.append(method).append(' ').append(upstreamPath).append(' ').append(httpVersion).append("\r\n");
        outReq.append("Host: ").append(cfg.hostHeader).append("\r\n");
        outReq.append("Origin: ").append(cfg.originHeader).append("\r\n");

        boolean hasAuth = false;
        boolean hasCockpitTarget = false;
        for (String[] h : rawHeaders) {
            String lower = h[0].toLowerCase(Locale.US);
            if (lower.equals("host")
                    || lower.equals("origin")
                    || lower.equals("referer")
                    || lower.equals("cookie")
                    || lower.equals("x-helm-bridge-token")) {
                continue;
            }
            if (lower.equals("authorization")) hasAuth = true;
            if (lower.equals("x-cockpit-target")) hasCockpitTarget = true;
            outReq.append(h[0]).append(": ").append(h[1]).append("\r\n");
        }

        if (!hasAuth && cfg.proxyAuthHeader != null) {
            outReq.append("Authorization: ").append(cfg.proxyAuthHeader).append("\r\n");
        }
        if (!hasCockpitTarget && cfg.cockpitTargetHeader != null) {
            outReq.append("X-Cockpit-Target: ").append(cfg.cockpitTargetHeader).append("\r\n");
        }

        String mergedCookie = buildUpstreamCookieHeader(headerMap.get("cookie"));
        if (mergedCookie != null) {
            outReq.append("Cookie: ").append(mergedCookie).append("\r\n");
        }
        outReq.append("\r\n");
        return outReq.toString();
    }

    private void handlePersistentWebSocket(
            Socket client,
            BufferedInputStream clientIn,
            OutputStream clientOut,
            TargetConfig cfg,
            String method,
            String upstreamPath,
            String httpVersion,
            List<String[]> rawHeaders,
            Map<String, String> headerMap,
            String corsOrigin,
            boolean resumeOnly
    ) {
        if (resumeOnly) {
            PersistentCockpitSession existing;
            synchronized (persistentLock) {
                existing = activePersistentSession;
            }
            if (existing == null || !existing.isUpstreamAlive() || !existing.matchesTarget(cfg)) {
                try {
                    writeSimpleResponse(clientOut, 410, "Gone", "Persistent session is no longer active", corsOrigin);
                } catch (IOException ignored) {
                }
                try {
                    client.close();
                } catch (IOException ignored) {
                }
                return;
            }

            try {
                String secKey = headerMap.get("sec-websocket-key");
                if (secKey == null || secKey.trim().isEmpty()) {
                    writeSimpleResponse(clientOut, 400, "Bad Request", "Missing Sec-WebSocket-Key", corsOrigin);
                    client.close();
                    return;
                }
                String accept = computeWebSocketAcceptKey(secKey);
                StringBuilder resp = new StringBuilder();
                resp.append("HTTP/1.1 101 Switching Protocols\r\n");
                resp.append("Upgrade: websocket\r\n");
                resp.append("Connection: Upgrade\r\n");
                resp.append("Sec-WebSocket-Accept: ").append(accept).append("\r\n");
                String reqProto = headerMap.get("sec-websocket-protocol");
                if (reqProto != null && reqProto.toLowerCase(Locale.US).contains("cockpit1")) {
                    resp.append("Sec-WebSocket-Protocol: cockpit1\r\n");
                }
                resp.append("\r\n");
                clientOut.write(resp.toString().getBytes(StandardCharsets.ISO_8859_1));
                clientOut.flush();

                configureSocketForTunnel(client);
                existing.attachClient(client, clientIn, clientOut, true);
            } catch (Exception e) {
                try {
                    client.close();
                } catch (IOException ignored) {
                }
            }
            return;
        }

        // Fresh persistent session: tear down any prior persistent upstream session first
        closePersistentSession(true, "");

        Socket upstream = null;
        try {
            upstream = openUpstreamSocket(cfg);
            OutputStream upOut = upstream.getOutputStream();
            String reqStr = buildUpstreamWsUpgradeRequest(cfg, method, upstreamPath, httpVersion, rawHeaders, headerMap);
            upOut.write(reqStr.getBytes(StandardCharsets.ISO_8859_1));
            upOut.flush();

            BufferedInputStream upIn = new BufferedInputStream(upstream.getInputStream());
            String statusLine = readLine(upIn);
            if (statusLine == null || statusLine.isEmpty()) {
                lastUpstreamError = "Upstream closed during WebSocket handshake";
                writeSimpleResponse(clientOut, 502, "Bad Gateway", lastUpstreamError, corsOrigin);
                safeClose(upstream);
                safeClose(client);
                return;
            }

            int statusCode = parseStatusCode(statusLine);
            StringBuilder resp = new StringBuilder();
            resp.append(statusLine).append("\r\n");
            String line;
            while ((line = readLine(upIn)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String name = line.substring(0, colon).trim();
                    String val = line.substring(colon + 1).trim();
                    if (name.equalsIgnoreCase("set-cookie")) {
                        recordUpstreamSetCookie(val);
                    }
                }
                resp.append(line).append("\r\n");
            }
            resp.append("\r\n");

            clientOut.write(resp.toString().getBytes(StandardCharsets.ISO_8859_1));
            clientOut.flush();

            if (statusCode != 101) {
                lastUpstreamError = "WebSocket upgrade rejected: " + statusLine;
                byte[] buf = new byte[4096];
                int n;
                while ((n = upIn.read(buf)) != -1) {
                    clientOut.write(buf, 0, n);
                }
                clientOut.flush();
                safeClose(upstream);
                safeClose(client);
                return;
            }

            configureSocketForTunnel(client);
            configureSocketForTunnel(upstream);

            PersistentCockpitSession session = new PersistentCockpitSession(
                    cfg,
                    getActiveHostLabel(),
                    upstream,
                    upIn,
                    upOut
            );
            synchronized (persistentLock) {
                activePersistentSession = session;
                persistentState = STATE_CONNECTED;
                persistentDisconnectReason = "";
                lastPersistentInboundMs = System.currentTimeMillis();
            }
            notifySessionState(STATE_CONNECTED, session.hostLabel, "");
            session.startWithInitialClient(client, clientIn, clientOut);
        } catch (Exception e) {
            String errText = e.getClass().getSimpleName() + ": " + (e.getMessage() != null ? e.getMessage() : "Connection failed");
            lastUpstreamError = errText;
            try {
                writeSimpleResponse(clientOut, 502, "Bad Gateway", errText, corsOrigin);
            } catch (IOException ignored) {
            }
            safeClose(upstream);
            safeClose(client);
        }
    }

    private void configureSocketForTunnel(Socket socket) {
        try {
            socket.setSoTimeout(0);
        } catch (Exception ignored) {
        }
        try {
            socket.setKeepAlive(true);
            socket.setTcpNoDelay(true);
        } catch (Exception ignored) {
        }
    }

    private static void safeClose(Socket socket) {
        if (socket != null) {
            try {
                socket.close();
            } catch (Exception ignored) {
            }
        }
    }

    /**
     * Decoupled persistent native Cockpit WebSocket session.
     *
     * Owns the upstream TCP/TLS/Forward-Proxy WebSocket independently of Chromium WebView:
     * - Answers cockpit-ws 5-second {"command":"ping"} control frames natively with {"command":"pong"}
     *   so NAT, WireGuard, forward proxies, and cockpit-ws stay genuinely alive when WebView freezes.
     * - Runs a real upstream liveness watchdog (15s probe, 27s timeout) that immediately transitions
     *   to DISCONNECTED on dead tunnels instead of faking a healthy connection.
     * - Uses a non-blocking bounded client queue so a frozen WebView can never stall upstream reads.
     * - Allows the WebView to seamlessly re-attach after background suspension without losing the
     *   upstream Cockpit session or open PTY shell channels.
     */
    private final class PersistentCockpitSession {
        private final TargetConfig cfg;
        private final String hostLabel;
        private final Socket upstream;
        private final BufferedInputStream upIn;
        private final OutputStream upOut;
        private final Object upWriteLock = new Object();
        private final SecureRandom rng = new SecureRandom();

        private final AtomicBoolean upstreamAlive = new AtomicBoolean(true);
        private final AtomicBoolean manualShutdown = new AtomicBoolean(false);
        private final AtomicLong lastUpstreamInboundMs = new AtomicLong(System.currentTimeMillis());
        private final AtomicLong lastProbeSentMs = new AtomicLong(0L);

        private volatile boolean upstreamInitialized = false;
        private volatile byte[] cachedServerInitPayload = null;

        private final Object clientLock = new Object();
        private volatile AttachedClient currentClient = null;
        private final Deque<WsFrame> detachedQueue = new ArrayDeque<>();
        private int detachedQueueBytes = 0;

        private Thread upstreamReaderThread;
        private Thread watchdogThread;

        private final class AttachedClient {
            final Socket socket;
            final BufferedInputStream in;
            final OutputStream out;
            final AtomicBoolean active = new AtomicBoolean(true);
            final Object queueLock = new Object();
            final Deque<WsFrame> outQueue = new ArrayDeque<>();
            int outQueueBytes = 0;
            Thread readerThread;
            Thread writerThread;

            AttachedClient(Socket socket, BufferedInputStream in, OutputStream out) {
                this.socket = socket;
                this.in = in;
                this.out = out;
            }

            void enqueue(WsFrame frame) {
                if (!active.get()) return;
                synchronized (queueLock) {
                    int sz = frame.payload != null ? frame.payload.length : 0;
                    while (outQueueBytes + sz > MAX_CLIENT_QUEUE_BYTES && !outQueue.isEmpty()) {
                        WsFrame dropped = outQueue.pollFirst();
                        if (dropped != null && dropped.payload != null) {
                            outQueueBytes -= dropped.payload.length;
                        }
                    }
                    outQueue.addLast(frame);
                    outQueueBytes += sz;
                    queueLock.notifyAll();
                }
            }

            void detach(boolean sendCloseFrame) {
                if (!active.compareAndSet(true, false)) return;
                if (sendCloseFrame) {
                    try {
                        writeWsFrame(out, 0x8, new byte[0], false, rng);
                    } catch (Exception ignored) {
                    }
                }
                synchronized (queueLock) {
                    queueLock.notifyAll();
                }
                safeClose(socket);
                synchronized (clientLock) {
                    if (currentClient == this) {
                        currentClient = null;
                    }
                }
            }
        }

        PersistentCockpitSession(
                TargetConfig cfg,
                String hostLabel,
                Socket upstream,
                BufferedInputStream upIn,
                OutputStream upOut
        ) {
            this.cfg = cfg;
            this.hostLabel = hostLabel != null && !hostLabel.isEmpty() ? hostLabel : "Cockpit";
            this.upstream = upstream;
            this.upIn = upIn;
            this.upOut = upOut;
        }

        boolean isUpstreamAlive() {
            return upstreamAlive.get();
        }

        boolean isClientAttached() {
            AttachedClient c = currentClient;
            return c != null && c.active.get();
        }

        long getLastUpstreamInboundMs() {
            return lastUpstreamInboundMs.get();
        }

        boolean matchesTarget(TargetConfig other) {
            if (other == null) return false;
            boolean sameOrigin = cfg.originHeader.equals(other.originHeader)
                    && cfg.basePath.equals(other.basePath);
            boolean thisFwd = cfg.forwardProxyHost != null;
            boolean otherFwd = other.forwardProxyHost != null;
            if (thisFwd != otherFwd) return false;
            if (thisFwd) {
                if (!cfg.forwardProxyHost.equals(other.forwardProxyHost)
                        || cfg.forwardProxyPort != other.forwardProxyPort
                        || !cfg.forwardProxyScheme.equals(other.forwardProxyScheme)) {
                    return false;
                }
            }
            return sameOrigin;
        }

        void startWithInitialClient(Socket client, BufferedInputStream clientIn, OutputStream clientOut) {
            attachClient(client, clientIn, clientOut, false);

            upstreamReaderThread = new Thread(this::upstreamReaderLoop, "HelmCockpitUpRead");
            upstreamReaderThread.setDaemon(true);
            upstreamReaderThread.start();

            watchdogThread = new Thread(this::watchdogLoop, "HelmCockpitWatchdog");
            watchdogThread.setDaemon(true);
            watchdogThread.start();
        }

        void attachClient(
                Socket client,
                BufferedInputStream clientIn,
                OutputStream clientOut,
                boolean replayState
        ) {
            AttachedClient next = new AttachedClient(client, clientIn, clientOut);
            AttachedClient prev;
            List<WsFrame> replayFrames = new ArrayList<>();

            synchronized (clientLock) {
                prev = currentClient;
                currentClient = next;
                if (replayState) {
                    byte[] initBytes = cachedServerInitPayload;
                    if (initBytes != null) {
                        replayFrames.add(new WsFrame(true, 0x1, initBytes));
                    }
                    while (!detachedQueue.isEmpty()) {
                        replayFrames.add(detachedQueue.pollFirst());
                    }
                    detachedQueueBytes = 0;
                }
            }

            if (prev != null) {
                prev.detach(false);
            }

            for (WsFrame f : replayFrames) {
                next.enqueue(f);
            }

            next.writerThread = new Thread(() -> clientWriterLoop(next), "HelmCockpitCliWrite");
            next.writerThread.setDaemon(true);
            next.writerThread.start();

            next.readerThread = new Thread(() -> clientReaderLoop(next), "HelmCockpitCliRead");
            next.readerThread.setDaemon(true);
            next.readerThread.start();
        }

        void sendNativeProbeAsync() {
            executor.execute(() -> {
                if (!upstreamAlive.get()) return;
                try {
                    byte[] cockpitPing = "\n{\"command\":\"ping\",\"helm_probe\":1}".getBytes(StandardCharsets.UTF_8);
                    sendUpstreamFrame(0x1, cockpitPing);
                    sendUpstreamFrame(0x9, new byte[0]);
                    lastProbeSentMs.set(System.currentTimeMillis());
                } catch (IOException e) {
                    handleUpstreamDead("Network probe failed: " + e.getMessage());
                }
            });
        }

        void shutdownUpstream(boolean isManual, String reason) {
            if (isManual) {
                manualShutdown.set(true);
            }
            if (!upstreamAlive.compareAndSet(true, false)) {
                return;
            }
            if (watchdogThread != null) {
                watchdogThread.interrupt();
            }
            try {
                if (isManual) {
                    sendUpstreamFrame(0x8, new byte[0]);
                }
            } catch (Exception ignored) {
            }
            safeClose(upstream);
            AttachedClient c = currentClient;
            if (c != null) {
                c.detach(true);
            }
            if (!isManual) {
                reportUnexpectedDisconnect(reason);
            }
        }

        private void sendUpstreamFrame(int opcode, byte[] payload) throws IOException {
            synchronized (upWriteLock) {
                if (!upstreamAlive.get()) {
                    throw new IOException("Upstream closed");
                }
                writeWsFrame(upOut, opcode, payload, true, rng);
            }
        }

        private void dispatchToClientOrBuffer(WsFrame frame) {
            synchronized (clientLock) {
                AttachedClient c = currentClient;
                if (c != null && c.active.get()) {
                    c.enqueue(frame);
                    return;
                }
                int sz = frame.payload != null ? frame.payload.length : 0;
                while (detachedQueueBytes + sz > MAX_CLIENT_QUEUE_BYTES && !detachedQueue.isEmpty()) {
                    WsFrame dropped = detachedQueue.pollFirst();
                    if (dropped != null && dropped.payload != null) {
                        detachedQueueBytes -= dropped.payload.length;
                    }
                }
                detachedQueue.addLast(frame);
                detachedQueueBytes += sz;
            }
        }

        private void handleUpstreamDead(String reason) {
            if (manualShutdown.get()) {
                upstreamAlive.set(false);
                safeClose(upstream);
                return;
            }
            if (!upstreamAlive.compareAndSet(true, false)) {
                return;
            }
            if (watchdogThread != null) {
                watchdogThread.interrupt();
            }
            safeClose(upstream);
            AttachedClient c = currentClient;
            if (c != null) {
                c.detach(true);
            }
            reportUnexpectedDisconnect(reason);
        }

        private void reportUnexpectedDisconnect(String reason) {
            String cleanReason = (reason != null && !reason.trim().isEmpty())
                    ? reason.trim()
                    : "Cockpit connection lost";
            lastUpstreamError = cleanReason;
            boolean shouldNotify = false;
            synchronized (persistentLock) {
                if (activePersistentSession == this) {
                    activePersistentSession = null;
                    persistentState = STATE_DISCONNECTED;
                    persistentDisconnectReason = cleanReason;
                    lastPersistentInboundMs = lastUpstreamInboundMs.get();
                    shouldNotify = true;
                }
            }
            if (shouldNotify) {
                notifySessionState(STATE_DISCONNECTED, hostLabel, cleanReason);
            }
        }

        private void upstreamReaderLoop() {
            int fragOpcode = -1;
            ByteArrayOutputStream fragBuf = null;
            try {
                while (upstreamAlive.get()) {
                    WsFrame frame = readWsFrame(upIn);
                    if (frame == null) {
                        handleUpstreamDead("Server closed Cockpit connection");
                        return;
                    }
                    long now = System.currentTimeMillis();
                    lastUpstreamInboundMs.set(now);
                    lastPersistentInboundMs = now;

                    // Control frames may be interleaved inside fragmented messages per RFC 6455
                    if (frame.opcode == 0x9) {
                        // RFC 6455 Ping -> reply Pong natively
                        try {
                            sendUpstreamFrame(0xA, frame.payload);
                        } catch (IOException e) {
                            handleUpstreamDead("Failed to reply to WebSocket ping");
                            return;
                        }
                        continue;
                    }
                    if (frame.opcode == 0xA) {
                        // RFC 6455 Pong -> absorb natively (never leak unsolicited pongs to WebView)
                        continue;
                    }
                    if (frame.opcode == 0x8) {
                        handleUpstreamDead("Cockpit server closed session");
                        return;
                    }

                    int msgOpcode;
                    byte[] msgPayload;
                    if (frame.opcode == 0x0) {
                        if (fragBuf == null) continue;
                        if (fragBuf.size() + frame.payload.length > MAX_WS_MESSAGE_BYTES) {
                            throw new IOException("Fragmented WebSocket message exceeded limit");
                        }
                        fragBuf.write(frame.payload);
                        if (!frame.fin) continue;
                        msgOpcode = fragOpcode;
                        msgPayload = fragBuf.toByteArray();
                        fragOpcode = -1;
                        fragBuf = null;
                    } else if (!frame.fin) {
                        fragOpcode = frame.opcode;
                        fragBuf = new ByteArrayOutputStream(Math.max(frame.payload.length * 2, 1024));
                        fragBuf.write(frame.payload);
                        continue;
                    } else {
                        msgOpcode = frame.opcode;
                        msgPayload = frame.payload;
                    }

                    if (handleUpstreamCockpitControl(msgOpcode, msgPayload)) {
                        continue;
                    }

                    dispatchToClientOrBuffer(new WsFrame(true, msgOpcode, msgPayload));
                }
            } catch (IOException e) {
                handleUpstreamDead(e.getMessage() != null ? e.getMessage() : "Upstream read error");
            }
        }

        /**
         * Inspects Cockpit control channel frames (`\n{...}`).
         * Returns true if consumed natively (should not be forwarded to WebView).
         */
        private boolean handleUpstreamCockpitControl(int opcode, byte[] payload) {
            if (payload == null || payload.length < 3 || payload[0] != '\n') {
                return false;
            }
            if (opcode != 0x1 && opcode != 0x2) {
                return false;
            }
            String jsonText = new String(payload, 1, payload.length - 1, StandardCharsets.UTF_8).trim();
            if (!jsonText.startsWith("{")) {
                return false;
            }
            try {
                JSONObject ctrl = new JSONObject(jsonText);
                String command = ctrl.optString("command", "");
                if ("init".equals(command)) {
                    upstreamInitialized = true;
                    cachedServerInitPayload = payload;
                    return false; // forward to client too
                }
                if ("ping".equals(command)) {
                    // Always answer cockpit-ws's 5s ping natively so the tunnel stays alive
                    // even when Android suspends Chromium WebView, without spamming WebView buffers.
                    ctrl.put("command", "pong");
                    byte[] pongBytes = ("\n" + ctrl.toString()).getBytes(StandardCharsets.UTF_8);
                    try {
                        sendUpstreamFrame(0x1, pongBytes);
                    } catch (IOException e) {
                        handleUpstreamDead("Failed sending Cockpit pong");
                    }
                    return true;
                }
                if ("pong".equals(command) && ctrl.has("helm_probe")) {
                    // Absorb our own native watchdog probe reply
                    return true;
                }
            } catch (Exception ignored) {
            }
            return false;
        }

        private void watchdogLoop() {
            while (upstreamAlive.get()) {
                try {
                    Thread.sleep(5000L);
                } catch (InterruptedException e) {
                    break;
                }
                if (!upstreamAlive.get()) break;

                long now = System.currentTimeMillis();
                long idleMs = now - lastUpstreamInboundMs.get();
                if (idleMs >= WATCHDOG_DEAD_IDLE_MS) {
                    handleUpstreamDead("Cockpit keep-alive timed out (no response from server)");
                    return;
                }
                if (idleMs >= WATCHDOG_PROBE_IDLE_MS && (now - lastProbeSentMs.get()) >= 8000L) {
                    try {
                        byte[] probe = "\n{\"command\":\"ping\",\"helm_probe\":1}".getBytes(StandardCharsets.UTF_8);
                        sendUpstreamFrame(0x1, probe);
                        sendUpstreamFrame(0x9, new byte[0]);
                        lastProbeSentMs.set(now);
                    } catch (IOException e) {
                        handleUpstreamDead("Upstream tunnel unreachable");
                        return;
                    }
                }
            }
        }

        private void clientWriterLoop(AttachedClient client) {
            try {
                while (client.active.get() && upstreamAlive.get()) {
                    WsFrame next;
                    synchronized (client.queueLock) {
                        while (client.active.get() && upstreamAlive.get() && client.outQueue.isEmpty()) {
                            try {
                                client.queueLock.wait(2000L);
                            } catch (InterruptedException e) {
                                return;
                            }
                        }
                        if (!client.active.get() || !upstreamAlive.get()) return;
                        next = client.outQueue.pollFirst();
                        if (next != null && next.payload != null) {
                            client.outQueueBytes = Math.max(0, client.outQueueBytes - next.payload.length);
                        }
                    }
                    if (next != null) {
                        writeWsFrame(client.out, next.opcode, next.payload, false, rng);
                    }
                }
            } catch (IOException ignored) {
                // Local WebView closed/froze: detach only, keep upstream Cockpit session alive!
            } finally {
                client.detach(false);
            }
        }

        private void clientReaderLoop(AttachedClient client) {
            int fragOpcode = -1;
            ByteArrayOutputStream fragBuf = null;
            try {
                while (client.active.get() && upstreamAlive.get()) {
                    WsFrame frame = readWsFrame(client.in);
                    if (frame == null) {
                        // Local WebView dropped its loopback socket (e.g. Android background suspend).
                        // Detach locally ONLY; keep upstream Cockpit session alive!
                        break;
                    }
                    if (frame.opcode == 0x9) {
                        client.enqueue(new WsFrame(true, 0xA, frame.payload));
                        continue;
                    }
                    if (frame.opcode == 0xA) {
                        continue;
                    }
                    if (frame.opcode == 0x8) {
                        // WebView closed loopback socket; detach cleanly without killing upstream.
                        break;
                    }

                    int msgOpcode;
                    byte[] msgPayload;
                    if (frame.opcode == 0x0) {
                        if (fragBuf == null) continue;
                        if (fragBuf.size() + frame.payload.length > MAX_WS_MESSAGE_BYTES) {
                            break;
                        }
                        fragBuf.write(frame.payload);
                        if (!frame.fin) continue;
                        msgOpcode = fragOpcode;
                        msgPayload = fragBuf.toByteArray();
                        fragOpcode = -1;
                        fragBuf = null;
                    } else if (!frame.fin) {
                        fragOpcode = frame.opcode;
                        fragBuf = new ByteArrayOutputStream(Math.max(frame.payload.length * 2, 1024));
                        fragBuf.write(frame.payload);
                        continue;
                    } else {
                        msgOpcode = frame.opcode;
                        msgPayload = frame.payload;
                    }

                    // Suppress duplicate client init frames when re-attaching to an already-live upstream session
                    if (upstreamInitialized && isClientInitFrame(msgOpcode, msgPayload)) {
                        continue;
                    }

                    try {
                        sendUpstreamFrame(msgOpcode, msgPayload);
                    } catch (IOException e) {
                        handleUpstreamDead("Upstream write failed: " + e.getMessage());
                        break;
                    }
                }
            } catch (IOException ignored) {
                // Local WebView loopback disconnect -> detach only
            } finally {
                client.detach(false);
            }
        }

        private boolean isClientInitFrame(int opcode, byte[] payload) {
            if (payload == null || payload.length < 3 || payload[0] != '\n') return false;
            if (opcode != 0x1 && opcode != 0x2) return false;
            String text = new String(payload, 1, payload.length - 1, StandardCharsets.UTF_8).trim();
            if (!text.startsWith("{")) return false;
            try {
                JSONObject obj = new JSONObject(text);
                return "init".equals(obj.optString("command", ""));
            } catch (Exception ignored) {
                return false;
            }
        }
    }

    private void handleWebSocketTunnel(
            Socket client,
            BufferedInputStream clientIn,
            OutputStream clientOut,
            Socket upstream,
            TargetConfig cfg,
            String method,
            String upstreamPath,
            String httpVersion,
            List<String[]> rawHeaders,
            Map<String, String> headerMap,
            String corsOrigin
    ) throws IOException {
        String reqStr = buildUpstreamWsUpgradeRequest(cfg, method, upstreamPath, httpVersion, rawHeaders, headerMap);
        OutputStream upOut = upstream.getOutputStream();
        upOut.write(reqStr.getBytes(StandardCharsets.ISO_8859_1));
        upOut.flush();

        BufferedInputStream upIn = new BufferedInputStream(upstream.getInputStream());
        String statusLine = readLine(upIn);
        if (statusLine == null || statusLine.isEmpty()) {
            lastUpstreamError = "Upstream closed during WebSocket handshake";
            writeSimpleResponse(clientOut, 502, "Bad Gateway", lastUpstreamError, corsOrigin);
            return;
        }

        int statusCode = parseStatusCode(statusLine);
        StringBuilder resp = new StringBuilder();
        resp.append(statusLine).append("\r\n");
        String line;
        while ((line = readLine(upIn)) != null && !line.isEmpty()) {
            int colon = line.indexOf(':');
            if (colon > 0) {
                String name = line.substring(0, colon).trim();
                String val = line.substring(colon + 1).trim();
                if (name.equalsIgnoreCase("set-cookie")) {
                    recordUpstreamSetCookie(val);
                }
            }
            resp.append(line).append("\r\n");
        }
        resp.append("\r\n");

        clientOut.write(resp.toString().getBytes(StandardCharsets.ISO_8859_1));
        clientOut.flush();

        if (statusCode != 101) {
            lastUpstreamError = "WebSocket upgrade rejected: " + statusLine;
            byte[] buf = new byte[4096];
            int n;
            while ((n = upIn.read(buf)) != -1) {
                clientOut.write(buf, 0, n);
            }
            clientOut.flush();
            return;
        }

        configureSocketForTunnel(client);
        configureSocketForTunnel(upstream);

        final AtomicBoolean tunnelAlive = new AtomicBoolean(true);

        // Clean bidirectional pass-through for secondary plugin WebSockets
        Thread pumpClientToUpstream = new Thread(() -> {
            byte[] buf = new byte[16384];
            try {
                int n;
                while (tunnelAlive.get() && (n = clientIn.read(buf)) != -1) {
                    upOut.write(buf, 0, n);
                    upOut.flush();
                }
            } catch (IOException ignored) {
            } finally {
                tunnelAlive.set(false);
                try {
                    upstream.shutdownOutput();
                } catch (Exception ignored) {
                }
            }
        });
        pumpClientToUpstream.setDaemon(true);
        pumpClientToUpstream.start();

        byte[] buf = new byte[16384];
        try {
            int n;
            while ((n = upIn.read(buf)) != -1) {
                clientOut.write(buf, 0, n);
                clientOut.flush();
            }
        } catch (IOException ignored) {
        } finally {
            tunnelAlive.set(false);
            try {
                client.shutdownOutput();
            } catch (Exception ignored) {
            }
        }

        try {
            pumpClientToUpstream.join(1000);
        } catch (InterruptedException ignored) {
        }
    }

    private byte[] readRequestBody(BufferedInputStream in, Map<String, String> headers) throws IOException {
        String te = headers.get("transfer-encoding");
        if (te != null && te.toLowerCase(Locale.US).contains("chunked")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            while (true) {
                String sizeLine = readLine(in);
                if (sizeLine == null) break;
                int semi = sizeLine.indexOf(';');
                String hex = (semi >= 0 ? sizeLine.substring(0, semi) : sizeLine).trim();
                if (hex.isEmpty()) continue;
                int chunkSize = Integer.parseInt(hex, 16);
                if (chunkSize == 0) {
                    String trailer;
                    while ((trailer = readLine(in)) != null && !trailer.isEmpty()) {
                        // consume trailing headers
                    }
                    break;
                }
                byte[] chunk = new byte[chunkSize];
                int offset = 0;
                while (offset < chunkSize) {
                    int n = in.read(chunk, offset, chunkSize - offset);
                    if (n == -1) break;
                    offset += n;
                }
                out.write(chunk, 0, offset);
                readLine(in); // trailing CRLF
            }
            return out.toByteArray();
        }

        String cl = headers.get("content-length");
        if (cl == null || cl.isEmpty()) {
            return new byte[0];
        }
        int contentLength;
        try {
            contentLength = Integer.parseInt(cl.trim());
        } catch (NumberFormatException e) {
            return new byte[0];
        }
        if (contentLength <= 0) {
            return new byte[0];
        }
        byte[] body = new byte[contentLength];
        int offset = 0;
        while (offset < contentLength) {
            int n = in.read(body, offset, contentLength - offset);
            if (n == -1) break;
            offset += n;
        }
        if (offset == contentLength) {
            return body;
        }
        byte[] trimmed = new byte[offset];
        System.arraycopy(body, 0, trimmed, 0, offset);
        return trimmed;
    }

    private int parseStatusCode(String statusLine) {
        String[] parts = statusLine.split(" ");
        if (parts.length < 2) return 502;
        try {
            return Integer.parseInt(parts[1].trim());
        } catch (NumberFormatException e) {
            return 502;
        }
    }

    private String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        boolean any = false;
        while ((b = in.read()) != -1) {
            any = true;
            if (b == '\n') {
                break;
            }
            if (b != '\r') {
                buf.write(b);
            }
        }
        if (!any) return null;
        return new String(buf.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private void writeSimpleResponse(
            OutputStream out,
            int status,
            String reason,
            String body,
            String corsOrigin
    ) throws IOException {
        byte[] payload = (body != null ? body : "").getBytes(StandardCharsets.UTF_8);
        StringBuilder resp = new StringBuilder();
        resp.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
        resp.append("Content-Type: text/plain; charset=utf-8\r\n");
        resp.append("Content-Length: ").append(payload.length).append("\r\n");
        resp.append("Access-Control-Allow-Origin: ").append(corsOrigin).append("\r\n");
        resp.append("Access-Control-Allow-Credentials: true\r\n");
        resp.append("Connection: close\r\n\r\n");
        out.write(resp.toString().getBytes(StandardCharsets.ISO_8859_1));
        out.write(payload);
        out.flush();
    }
}
