package dev.helm.cockpit;

import android.os.Build;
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
import java.util.ArrayList;
import java.util.Collections;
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

/**
 * Local-only (127.0.0.1) HTTP/1.1 & WebSocket loopback bridge for Cockpit.
 *
 * Translates requests from Helm's Capacitor WebView (http://localhost) into
 * genuine same-origin requests against cockpit-ws so direct HTTP/HTTPS WireGuard
 * and Basic-Auth proxied servers work without editing /etc/cockpit/cockpit.conf.
 */
public class CockpitLoopbackProxy {
    private static final int CONNECT_TIMEOUT_MS = 10000;
    private static final int HTTP_READ_TIMEOUT_MS = 20000;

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
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {
            }
            serverSocket = null;
        }
        executor.shutdownNow();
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

    public synchronized void clearSession() {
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

            // Strip optional _helm_tok and _helm_raw query parameters while verifying local authorization
            String queryToken = null;
            boolean skipSemanticBridge = false;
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

        OutputStream upOut = upstream.getOutputStream();
        upOut.write(outReq.toString().getBytes(StandardCharsets.ISO_8859_1));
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

        // Disable read timeouts and enable OS-level TCP keepalive for persistent WebSocket tunnels
        client.setSoTimeout(0);
        upstream.setSoTimeout(0);
        try {
            client.setKeepAlive(true);
            client.setTcpNoDelay(true);
        } catch (Exception ignored) {
        }
        try {
            upstream.setKeepAlive(true);
            upstream.setTcpNoDelay(true);
        } catch (Exception ignored) {
        }

        final Object upWriteLock = new Object();
        final AtomicBoolean tunnelAlive = new AtomicBoolean(true);
        final AtomicLong lastUpWriteMs = new AtomicLong(System.currentTimeMillis());

        // Frame-aware client -> upstream pump so native RFC 6455 pings only ever inject cleanly between frames
        Thread pumpClientToUpstream = new Thread(() -> {
            byte[] headerBuf = new byte[14];
            byte[] payloadBuf = new byte[16384];
            try {
                while (tunnelAlive.get()) {
                    int b0 = clientIn.read();
                    if (b0 == -1) break;
                    int b1 = clientIn.read();
                    if (b1 == -1) break;

                    boolean masked = (b1 & 0x80) != 0;
                    int len7 = b1 & 0x7F;
                    int hdrLen = 2;
                    headerBuf[0] = (byte) b0;
                    headerBuf[1] = (byte) b1;

                    long payloadLen;
                    if (len7 < 126) {
                        payloadLen = len7;
                    } else if (len7 == 126) {
                        if (!readExactBytes(clientIn, headerBuf, 2, 2)) break;
                        hdrLen += 2;
                        payloadLen = ((headerBuf[2] & 0xFF) << 8) | (headerBuf[3] & 0xFF);
                    } else {
                        if (!readExactBytes(clientIn, headerBuf, 2, 8)) break;
                        hdrLen += 8;
                        payloadLen = 0L;
                        for (int i = 0; i < 8; i++) {
                            payloadLen = (payloadLen << 8) | (headerBuf[2 + i] & 0xFFL);
                        }
                    }

                    if (masked) {
                        if (!readExactBytes(clientIn, headerBuf, hdrLen, 4)) break;
                        hdrLen += 4;
                    }

                    synchronized (upWriteLock) {
                        upOut.write(headerBuf, 0, hdrLen);
                        long remaining = payloadLen;
                        while (remaining > 0) {
                            int chunk = (int) Math.min(payloadBuf.length, remaining);
                            int n = clientIn.read(payloadBuf, 0, chunk);
                            if (n == -1) {
                                remaining = -1;
                                break;
                            }
                            upOut.write(payloadBuf, 0, n);
                            remaining -= n;
                        }
                        if (remaining < 0) break;
                        upOut.flush();
                        lastUpWriteMs.set(System.currentTimeMillis());
                    }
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

        // Native RFC 6455 Ping heartbeat (independent of Chromium WebView JS suspension in background)
        Thread nativePingThread = new Thread(() -> {
            SecureRandom rng = new SecureRandom();
            byte[] mask = new byte[4];
            byte[] pingFrame = new byte[6];
            pingFrame[0] = (byte) 0x89; // FIN=1, opcode=0x9 (Ping)
            pingFrame[1] = (byte) 0x80; // MASK=1, payloadLen=0
            while (tunnelAlive.get()) {
                try {
                    Thread.sleep(15000);
                } catch (InterruptedException e) {
                    break;
                }
                if (!tunnelAlive.get()) break;
                long idleMs = System.currentTimeMillis() - lastUpWriteMs.get();
                if (idleMs < 14000) continue;
                try {
                    rng.nextBytes(mask);
                    System.arraycopy(mask, 0, pingFrame, 2, 4);
                    synchronized (upWriteLock) {
                        if (!tunnelAlive.get()) break;
                        upOut.write(pingFrame);
                        upOut.flush();
                        lastUpWriteMs.set(System.currentTimeMillis());
                    }
                } catch (IOException e) {
                    tunnelAlive.set(false);
                    try {
                        upstream.close();
                    } catch (Exception ignored) {
                    }
                    break;
                }
            }
        });
        nativePingThread.setDaemon(true);
        nativePingThread.start();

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
            nativePingThread.interrupt();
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

    private boolean readExactBytes(InputStream in, byte[] dest, int offset, int count) throws IOException {
        int readTotal = 0;
        while (readTotal < count) {
            int n = in.read(dest, offset + readTotal, count - readTotal);
            if (n == -1) return false;
            readTotal += n;
        }
        return true;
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
