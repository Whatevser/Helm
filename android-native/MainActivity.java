package dev.helm.cockpit;

import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private CockpitLoopbackProxy loopbackProxy;
    private View capacitorRoot;
    private WebView pluginWebView;
    private TextView nativeFab;

    private volatile boolean pluginActive = false;
    private volatile boolean webViewModeActive = false;
    private volatile boolean overlayOpen = false;
    private volatile int pluginTopCssPx = 56;

    private volatile String authHost = null;
    private volatile String authUser = null;
    private volatile String authPass = null;

    private final ExecutorService downloadExecutor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, PendingBlobTransfer> pendingBlobTransfers = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, AtomicBoolean> activeDownloadCancels = new ConcurrentHashMap<>();
    private volatile String pendingNavTarget = null;
    private BroadcastReceiver downloadCancelReceiver;

    private static final Pattern CD_FILENAME_STAR = Pattern.compile(
            "filename\\*\\s*=\\s*(?:UTF-8''|utf-8''|)([^;\\r\\n]+)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern CD_FILENAME_PLAIN = Pattern.compile(
            "filename\\s*=\\s*\"([^\"]+)\"|filename\\s*=\\s*([^;\\r\\n]+)",
            Pattern.CASE_INSENSITIVE
    );

    private static final class PendingBlobTransfer {
        final String id;
        final String filename;
        final String mimeType;
        final Uri mediaUri;
        final File legacyFile;
        final OutputStream out;
        final long totalBytes;
        final long startedAtMs;
        long bytesWritten = 0L;
        long lastEmitMs = 0L;
        volatile boolean cancelled = false;

        PendingBlobTransfer(
                String id,
                String filename,
                String mimeType,
                Uri mediaUri,
                File legacyFile,
                OutputStream out,
                long totalBytes
        ) {
            this.id = id;
            this.filename = filename;
            this.mimeType = mimeType;
            this.mediaUri = mediaUri;
            this.legacyFile = legacyFile;
            this.out = out;
            this.totalBytes = totalBytes;
            this.startedAtMs = System.currentTimeMillis();
        }
    }

    private String readAssetText(String filename) {
        try (InputStream in = getAssets().open(filename);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return "";
        }
    }

    private int dpToPx(int dp) {
        return Math.round(
                TypedValue.applyDimension(
                        TypedValue.COMPLEX_UNIT_DIP,
                        dp,
                        getResources().getDisplayMetrics()
                )
        );
    }

    private void syncPluginLayerVisibility() {
        runOnUiThread(() -> {
            if (capacitorRoot == null || pluginWebView == null) return;

            if (!pluginActive) {
                pluginWebView.setVisibility(View.GONE);
                if (nativeFab != null) nativeFab.setVisibility(View.GONE);
                capacitorRoot.bringToFront();
                return;
            }

            ViewGroup.LayoutParams rawLp = pluginWebView.getLayoutParams();
            if (rawLp instanceof ViewGroup.MarginLayoutParams) {
                ViewGroup.MarginLayoutParams mlp = (ViewGroup.MarginLayoutParams) rawLp;
                int topPx = dpToPx(Math.max(pluginTopCssPx, 48));
                if (mlp.topMargin != topPx) {
                    mlp.topMargin = topPx;
                    pluginWebView.setLayoutParams(mlp);
                }
            }

            // Keep pluginWebView VISIBLE so Chromium layouts DOM & runs JS at full speed
            pluginWebView.setVisibility(View.VISIBLE);

            if (webViewModeActive && !overlayOpen) {
                pluginWebView.bringToFront();
                if (nativeFab != null) {
                    nativeFab.setVisibility(View.VISIBLE);
                    nativeFab.bringToFront();
                }
            } else {
                if (nativeFab != null) nativeFab.setVisibility(View.GONE);
                capacitorRoot.bringToFront();
            }
        });
    }

    private void notifyMainWebView(String jsCall) {
        runOnUiThread(() -> {
            WebView mainWebView = getBridge() != null ? getBridge().getWebView() : null;
            if (mainWebView != null) {
                mainWebView.evaluateJavascript(jsCall, null);
            }
        });
    }

    private void emitDownloadEvent(
            String id,
            String status,
            String filename,
            String mimeType,
            String contentUri,
            long bytesReceived,
            long totalBytes,
            long speedBps,
            String error
    ) {
        String safeId = (id != null && !id.isEmpty()) ? id : UUID.randomUUID().toString();
        String safeName = filename != null ? filename : "download";
        long safeBytes = Math.max(bytesReceived, 0L);

        HelmNotificationHelper.notifyDownloadEvent(
                MainActivity.this,
                safeId,
                status,
                safeName,
                mimeType,
                contentUri,
                safeBytes,
                totalBytes,
                speedBps,
                error
        );

        try {
            JSONObject obj = new JSONObject();
            obj.put("id", safeId);
            obj.put("status", status);
            obj.put("filename", safeName);
            if (mimeType != null && !mimeType.isEmpty()) obj.put("mimeType", mimeType);
            if (contentUri != null && !contentUri.isEmpty()) obj.put("contentUri", contentUri);
            obj.put("bytesReceived", safeBytes);
            obj.put("totalBytes", totalBytes);
            if (speedBps >= 0) obj.put("speedBps", speedBps);
            if (error != null && !error.isEmpty()) obj.put("error", error);
            String quoted = JSONObject.quote(obj.toString());
            notifyMainWebView("window.__helmDownloadEvent && window.__helmDownloadEvent(" + quoted + ");");
        } catch (Exception ignored) {
        }
    }

    private boolean cancelDownloadInternal(String downloadId) {
        if (downloadId == null || downloadId.trim().isEmpty()) return false;
        AtomicBoolean flag = activeDownloadCancels.get(downloadId);
        if (flag != null) {
            flag.set(true);
            return true;
        }
        PendingBlobTransfer blob = pendingBlobTransfers.remove(downloadId);
        if (blob != null) {
            blob.cancelled = true;
            abortDownloadSink(blob, "cancelled", null);
            return true;
        }
        HelmNotificationHelper.notifyDownloadEvent(
                MainActivity.this,
                downloadId,
                "cancelled",
                "",
                "",
                "",
                0L,
                -1L,
                0L,
                null
        );
        return false;
    }

    private void dispatchNavIntent(Intent intent) {
        if (intent == null) return;
        String target = intent.getStringExtra(HelmNotificationHelper.EXTRA_NAV_TARGET);
        if (target == null || target.trim().isEmpty()) return;
        final String cleanTarget = target.trim();
        pendingNavTarget = cleanTarget;
        runOnUiThread(() -> {
            if (HelmNotificationHelper.NAV_TARGET_TERMINAL.equals(cleanTarget) && pluginActive) {
                pluginActive = false;
                webViewModeActive = false;
                overlayOpen = false;
                if (pluginWebView != null) {
                    pluginWebView.loadUrl("about:blank");
                }
                syncPluginLayerVisibility();
            } else if (HelmNotificationHelper.NAV_TARGET_DOWNLOADS.equals(cleanTarget) && pluginActive) {
                overlayOpen = true;
                syncPluginLayerVisibility();
            }
            notifyMainWebView(
                    "window.__helmHandleNotificationTap && window.__helmHandleNotificationTap("
                            + JSONObject.quote(cleanTarget) + ");"
            );
        });
    }

    private String sanitizeDownloadFilename(String rawName, String fallbackMime) {
        String name = rawName != null ? rawName.trim() : "";
        if (!name.isEmpty()) {
            name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_").trim();
        }
        if (name.isEmpty() || ".".equals(name) || "..".equals(name)) {
            String ext = "bin";
            String lower = fallbackMime != null ? fallbackMime.toLowerCase() : "";
            if (lower.contains("json")) ext = "json";
            else if (lower.contains("csv")) ext = "csv";
            else if (lower.contains("text/plain")) ext = "txt";
            else if (lower.contains("html")) ext = "html";
            else if (lower.contains("pdf")) ext = "pdf";
            else if (lower.contains("zip")) ext = "zip";
            else if (lower.contains("gzip")) ext = "gz";
            else if (lower.contains("tar")) ext = "tar";
            else if (lower.contains("png")) ext = "png";
            else if (lower.contains("jpeg") || lower.contains("jpg")) ext = "jpg";
            name = "download-" + System.currentTimeMillis() + "." + ext;
        }
        return name;
    }

    private String extractFilenameFromDisposition(String contentDisposition, String url, String mimeType) {
        if (contentDisposition != null && !contentDisposition.isEmpty()) {
            Matcher mStar = CD_FILENAME_STAR.matcher(contentDisposition);
            if (mStar.find()) {
                String raw = mStar.group(1);
                if (raw != null) {
                    try {
                        String decoded = URLDecoder.decode(raw.trim().replace("\"", ""), StandardCharsets.UTF_8.name());
                        if (!decoded.isEmpty()) return sanitizeDownloadFilename(decoded, mimeType);
                    } catch (Exception ignored) {
                    }
                }
            }
            Matcher mPlain = CD_FILENAME_PLAIN.matcher(contentDisposition);
            if (mPlain.find()) {
                String raw = mPlain.group(1) != null ? mPlain.group(1) : mPlain.group(2);
                if (raw != null && !raw.trim().isEmpty()) {
                    return sanitizeDownloadFilename(raw.trim(), mimeType);
                }
            }
        }
        String guessed = URLUtil.guessFileName(url, contentDisposition, mimeType);
        return sanitizeDownloadFilename(guessed, mimeType);
    }

    private PendingBlobTransfer openDownloadSink(String id, String filename, String mimeType, long totalBytes) throws IOException {
        String safeName = sanitizeDownloadFilename(filename, mimeType);
        String safeMime = (mimeType != null && !mimeType.trim().isEmpty())
                ? mimeType.split(";")[0].trim()
                : "application/octet-stream";

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
            values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            values.put(MediaStore.Downloads.IS_PENDING, 1);

            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IOException("Unable to create file in Downloads");
            }
            OutputStream out = resolver.openOutputStream(uri);
            if (out == null) {
                resolver.delete(uri, null, null);
                throw new IOException("Unable to open output stream for download");
            }
            return new PendingBlobTransfer(id, safeName, safeMime, uri, null, out, totalBytes);
        }

        File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!downloadsDir.exists()) {
            downloadsDir.mkdirs();
        }
        File outFile = new File(downloadsDir, safeName);
        if (outFile.exists()) {
            outFile = new File(downloadsDir, System.currentTimeMillis() + "-" + safeName);
        }
        return new PendingBlobTransfer(
                id,
                outFile.getName(),
                safeMime,
                Uri.fromFile(outFile),
                outFile,
                new FileOutputStream(outFile),
                totalBytes
        );
    }

    private void finalizeDownloadSink(PendingBlobTransfer transfer) {
        try {
            transfer.out.flush();
            transfer.out.close();
        } catch (IOException ignored) {
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && transfer.mediaUri != null) {
            try {
                ContentValues done = new ContentValues();
                done.put(MediaStore.Downloads.IS_PENDING, 0);
                getContentResolver().update(transfer.mediaUri, done, null, null);
            } catch (Exception ignored) {
            }
        }
        emitDownloadEvent(
                transfer.id,
                "completed",
                transfer.filename,
                transfer.mimeType,
                transfer.mediaUri != null ? transfer.mediaUri.toString() : "",
                transfer.bytesWritten,
                transfer.totalBytes > 0 ? transfer.totalBytes : transfer.bytesWritten,
                0L,
                null
        );
    }

    private void abortDownloadSink(PendingBlobTransfer transfer, String status, String errorMessage) {
        try {
            transfer.out.close();
        } catch (IOException ignored) {
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && transfer.mediaUri != null) {
            try {
                getContentResolver().delete(transfer.mediaUri, null, null);
            } catch (Exception ignored) {
            }
        } else if (transfer.legacyFile != null && transfer.legacyFile.exists()) {
            transfer.legacyFile.delete();
        }
        emitDownloadEvent(
                transfer.id,
                status,
                transfer.filename,
                transfer.mimeType,
                "",
                transfer.bytesWritten,
                transfer.totalBytes,
                0L,
                errorMessage
        );
    }

    private void startHttpDownload(
            String url,
            String userAgent,
            String contentDisposition,
            String mimeType,
            long hintLength
    ) {
        final String downloadId = UUID.randomUUID().toString();
        final AtomicBoolean cancelFlag = new AtomicBoolean(false);
        activeDownloadCancels.put(downloadId, cancelFlag);

        String initialName = extractFilenameFromDisposition(contentDisposition, url, mimeType);
        emitDownloadEvent(downloadId, "started", initialName, mimeType, "", 0L, hintLength, 0L, null);

        downloadExecutor.execute(() -> {
            HttpURLConnection conn = null;
            PendingBlobTransfer sink = null;
            try {
                URL targetUrl = new URL(url);
                conn = (HttpURLConnection) targetUrl.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(45000);
                conn.setInstanceFollowRedirects(true);
                if (userAgent != null && !userAgent.isEmpty()) {
                    conn.setRequestProperty("User-Agent", userAgent);
                }
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null && !cookies.isEmpty()) {
                    conn.setRequestProperty("Cookie", cookies);
                }
                if (loopbackProxy != null && url.startsWith("http://127.0.0.1:")) {
                    conn.setRequestProperty("X-Helm-Bridge-Token", loopbackProxy.getToken());
                }

                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    throw new IOException("Server returned HTTP " + code);
                }

                String serverDisp = conn.getHeaderField("Content-Disposition");
                String serverMime = conn.getContentType();
                String finalMime = (serverMime != null && !serverMime.isEmpty()) ? serverMime : mimeType;
                String finalName = extractFilenameFromDisposition(
                        serverDisp != null ? serverDisp : contentDisposition,
                        url,
                        finalMime
                );
                long headerLen = -1L;
                String lenHeader = conn.getHeaderField("Content-Length");
                if (lenHeader != null && !lenHeader.trim().isEmpty()) {
                    try {
                        headerLen = Long.parseLong(lenHeader.trim());
                    } catch (NumberFormatException ignored) {
                    }
                }
                if (headerLen <= 0) {
                    headerLen = conn.getContentLength();
                }
                long totalBytes = headerLen > 0 ? headerLen : (hintLength > 0 ? hintLength : -1L);

                sink = openDownloadSink(downloadId, finalName, finalMime, totalBytes);
                emitDownloadEvent(downloadId, "progress", sink.filename, sink.mimeType, "", 0L, totalBytes, 0L, null);

                long lastProgressEmitMs = System.currentTimeMillis();
                long lastProgressBytes = 0L;

                try (InputStream in = conn.getInputStream()) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        if (cancelFlag.get()) {
                            abortDownloadSink(sink, "cancelled", null);
                            sink = null;
                            return;
                        }
                        sink.out.write(buf, 0, n);
                        sink.bytesWritten += n;

                        long now = System.currentTimeMillis();
                        long dtMs = now - lastProgressEmitMs;
                        if (dtMs >= 200) {
                            long speedBps = Math.max(0L, ((sink.bytesWritten - lastProgressBytes) * 1000L) / Math.max(dtMs, 1L));
                            emitDownloadEvent(
                                    downloadId,
                                    "progress",
                                    sink.filename,
                                    sink.mimeType,
                                    "",
                                    sink.bytesWritten,
                                    totalBytes,
                                    speedBps,
                                    null
                            );
                            lastProgressEmitMs = now;
                            lastProgressBytes = sink.bytesWritten;
                        }
                    }
                }

                if (cancelFlag.get()) {
                    abortDownloadSink(sink, "cancelled", null);
                    sink = null;
                    return;
                }
                finalizeDownloadSink(sink);
            } catch (Exception e) {
                if (cancelFlag.get()) {
                    if (sink != null) {
                        abortDownloadSink(sink, "cancelled", null);
                    } else {
                        emitDownloadEvent(downloadId, "cancelled", initialName, mimeType, "", 0L, hintLength, 0L, null);
                    }
                    return;
                }
                String msg = e.getMessage() != null ? e.getMessage() : "Download failed";
                if (sink != null) {
                    abortDownloadSink(sink, "error", msg);
                } else {
                    emitDownloadEvent(downloadId, "error", initialName, mimeType, "", 0L, hintLength, 0L, msg);
                }
            } finally {
                activeDownloadCancels.remove(downloadId);
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    private class HelmDownloaderInterface {
        @JavascriptInterface
        public String beginBlobDownload(String filename, String mimeType) {
            return beginBlobDownloadWithSize(filename, mimeType, -1L);
        }

        @JavascriptInterface
        public String beginBlobDownloadWithSize(String filename, String mimeType, long totalBytes) {
            String id = UUID.randomUUID().toString();
            String safeName = sanitizeDownloadFilename(filename, mimeType);
            emitDownloadEvent(id, "started", safeName, mimeType, "", 0L, totalBytes, 0L, null);
            try {
                PendingBlobTransfer transfer = openDownloadSink(id, safeName, mimeType, totalBytes);
                pendingBlobTransfers.put(id, transfer);
                return id;
            } catch (Exception e) {
                emitDownloadEvent(
                        id,
                        "error",
                        safeName,
                        mimeType,
                        "",
                        0L,
                        totalBytes,
                        0L,
                        e.getMessage() != null ? e.getMessage() : "Unable to start download"
                );
                return "";
            }
        }

        @JavascriptInterface
        public boolean appendBlobChunk(String transferId, String base64Chunk) {
            if (transferId == null || base64Chunk == null) return false;
            PendingBlobTransfer transfer = pendingBlobTransfers.get(transferId);
            if (transfer == null || transfer.cancelled) return false;
            try {
                byte[] decoded = Base64.decode(base64Chunk, Base64.DEFAULT);
                transfer.out.write(decoded);
                transfer.bytesWritten += decoded.length;

                long now = System.currentTimeMillis();
                if (now - transfer.lastEmitMs >= 160 || (transfer.totalBytes > 0 && transfer.bytesWritten >= transfer.totalBytes)) {
                    long elapsedMs = Math.max(now - transfer.startedAtMs, 1L);
                    long speedBps = (transfer.bytesWritten * 1000L) / elapsedMs;
                    transfer.lastEmitMs = now;
                    emitDownloadEvent(
                            transfer.id,
                            "progress",
                            transfer.filename,
                            transfer.mimeType,
                            "",
                            transfer.bytesWritten,
                            transfer.totalBytes,
                            speedBps,
                            null
                    );
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void finishBlobDownload(String transferId) {
            if (transferId == null) return;
            PendingBlobTransfer transfer = pendingBlobTransfers.remove(transferId);
            if (transfer != null && !transfer.cancelled) {
                finalizeDownloadSink(transfer);
            }
        }

        @JavascriptInterface
        public void abortBlobDownload(String transferId, String reason) {
            if (transferId == null) return;
            PendingBlobTransfer transfer = pendingBlobTransfers.remove(transferId);
            if (transfer != null) {
                abortDownloadSink(
                        transfer,
                        transfer.cancelled ? "cancelled" : "error",
                        transfer.cancelled ? null : (reason != null ? reason : "Download aborted")
                );
            }
        }

        @JavascriptInterface
        public void reportDownloadError(String filename, String error) {
            emitDownloadEvent(
                    UUID.randomUUID().toString(),
                    "error",
                    sanitizeDownloadFilename(filename, null),
                    "",
                    "",
                    0L,
                    -1L,
                    0L,
                    error != null ? error : "Download failed"
            );
        }
    }

    private class PluginSnapshotBridge {
        @JavascriptInterface
        public void postSnapshot(String snapshotJson) {
            if (!pluginActive || snapshotJson == null) return;
            String quoted = JSONObject.quote(snapshotJson);
            notifyMainWebView(
                    "window.__helmReceivePluginSnapshot && window.__helmReceivePluginSnapshot(" + quoted + ");"
            );
        }
    }

    private class HelmPluginRuntimeInterface {
        @JavascriptInterface
        public boolean isAvailable() {
            return pluginWebView != null && loopbackProxy != null && loopbackProxy.getPort() > 0;
        }

        @JavascriptInterface
        public void openPlugin(String url, int topCssPx) {
            openPluginWithMode(url, topCssPx, "native");
        }

        @JavascriptInterface
        public void openPluginWithMode(String url, int topCssPx, String initialMode) {
            if (url == null || !url.startsWith("http://127.0.0.1:")) return;
            pluginTopCssPx = topCssPx > 0 ? topCssPx : 56;
            pluginActive = true;
            webViewModeActive = "webview".equalsIgnoreCase(initialMode);
            overlayOpen = false;

            runOnUiThread(() -> {
                if (pluginWebView == null) return;
                CookieManager cm = CookieManager.getInstance();
                if (loopbackProxy != null) {
                    cm.setCookie(
                            loopbackProxy.getBaseUrl(),
                            "helm_bridge_tok=" + loopbackProxy.getToken() + "; Path=/; HttpOnly"
                    );
                    cm.flush();
                }
                pluginWebView.loadUrl(url);
                syncPluginLayerVisibility();
            });
        }

        @JavascriptInterface
        public void setRenderMode(String mode, int topCssPx) {
            if (topCssPx > 0) pluginTopCssPx = topCssPx;
            webViewModeActive = "webview".equalsIgnoreCase(mode);
            syncPluginLayerVisibility();
        }

        @JavascriptInterface
        public void setOverlayVisible(boolean open) {
            overlayOpen = open;
            syncPluginLayerVisibility();
        }

        @JavascriptInterface
        public void execAction(String cmdJson) {
            if (!pluginActive || cmdJson == null) return;
            String quoted = JSONObject.quote(cmdJson);
            runOnUiThread(() -> {
                if (pluginWebView != null) {
                    pluginWebView.evaluateJavascript(
                            "window.__helmExec && window.__helmExec(" + quoted + ");",
                            null
                    );
                }
            });
        }

        @JavascriptInterface
        public void reloadPlugin() {
            runOnUiThread(() -> {
                if (pluginWebView != null && pluginActive) {
                    pluginWebView.reload();
                }
            });
        }

        @JavascriptInterface
        public void closePlugin() {
            pluginActive = false;
            webViewModeActive = false;
            overlayOpen = false;
            runOnUiThread(() -> {
                if (pluginWebView != null) {
                    pluginWebView.stopLoading();
                    pluginWebView.loadUrl("about:blank");
                }
                syncPluginLayerVisibility();
            });
        }

        @JavascriptInterface
        public boolean openDownloadedFile(String contentUri, String mimeType) {
            if (contentUri == null || contentUri.trim().isEmpty()) return false;
            try {
                Uri uri = Uri.parse(contentUri);
                String effectiveMime = (mimeType != null && !mimeType.trim().isEmpty()) ? mimeType : "*/*";
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, effectiveMime);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    startActivity(Intent.createChooser(intent, "Open downloaded file"));
                    return true;
                } catch (Exception firstErr) {
                    Intent fallback = new Intent(Intent.ACTION_VIEW);
                    fallback.setDataAndType(uri, "*/*");
                    fallback.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(Intent.createChooser(fallback, "Open downloaded file"));
                    return true;
                }
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean cancelDownload(String downloadId) {
            return cancelDownloadInternal(downloadId);
        }

        @JavascriptInterface
        public void updateShellNotification(String title, String summary, String preview) {
            HelmNotificationHelper.updateShellNotification(MainActivity.this, title, summary, preview);
        }

        @JavascriptInterface
        public void clearShellNotification() {
            HelmNotificationHelper.clearShellNotification(MainActivity.this);
        }

        @JavascriptInterface
        public String consumePendingNavTarget() {
            String target = pendingNavTarget;
            pendingNavTarget = null;
            return target != null ? target : "";
        }
    }

    private class HelmBridgeInterface {
        @JavascriptInterface
        public boolean isAvailable() {
            return loopbackProxy != null && loopbackProxy.getPort() > 0;
        }

        @JavascriptInterface
        public String getLoopbackBaseUrl() {
            return loopbackProxy != null ? loopbackProxy.getBaseUrl() : "";
        }

        @JavascriptInterface
        public String getBridgeToken() {
            return loopbackProxy != null ? loopbackProxy.getToken() : "";
        }

        @JavascriptInterface
        public String configureTarget(
                String targetBaseUrl,
                String proxyBasicAuthHeader,
                String cockpitTargetHeader,
                boolean allowSelfSignedTls
        ) {
            if (loopbackProxy == null) {
                return "Loopback bridge not running";
            }
            return loopbackProxy.configureTarget(
                    targetBaseUrl,
                    proxyBasicAuthHeader,
                    cockpitTargetHeader,
                    allowSelfSignedTls
            );
        }

        @JavascriptInterface
        public String configureTargetWithProxy(
                String targetBaseUrl,
                String forwardProxyUrl,
                String forwardProxyAuthHeader,
                String reverseProxyAuthHeader,
                String cockpitTargetHeader,
                boolean allowSelfSignedTls
        ) {
            if (loopbackProxy == null) {
                return "Loopback bridge not running";
            }
            return loopbackProxy.configureTargetWithProxy(
                    targetBaseUrl,
                    forwardProxyUrl,
                    forwardProxyAuthHeader,
                    reverseProxyAuthHeader,
                    cockpitTargetHeader,
                    allowSelfSignedTls
            );
        }

        @JavascriptInterface
        public void clearSession() {
            if (loopbackProxy != null) {
                loopbackProxy.clearSession();
            }
        }

        @JavascriptInterface
        public String getLastUpstreamError() {
            return loopbackProxy != null ? loopbackProxy.getLastUpstreamError() : "";
        }

        @JavascriptInterface
        public void setActiveHostLabel(String label) {
            if (loopbackProxy != null) {
                loopbackProxy.setActiveHostLabel(label);
            }
        }

        @JavascriptInterface
        public String getPersistentSessionState() {
            if (loopbackProxy == null) {
                return "{\"state\":\"idle\",\"hostLabel\":\"Cockpit\",\"clientAttached\":false,\"lastInboundAgoMs\":-1,\"reason\":\"\"}";
            }
            return loopbackProxy.getPersistentSessionStateJson();
        }

        @JavascriptInterface
        public void disconnectPersistentSession() {
            if (loopbackProxy != null) {
                loopbackProxy.closePersistentSession(true, "");
            }
        }

        @JavascriptInterface
        public void probePersistentSession() {
            if (loopbackProxy != null) {
                loopbackProxy.probePersistentSessionNow();
            }
        }

        @JavascriptInterface
        public void setKeepAliveActive(boolean active, String hostLabel) {
            // Cockpit socket keep-alive is driven strictly by real native socket state.
            // This hook now only tracks active background downloads.
            HelmKeepAliveService.setDownloadKeepAlive(MainActivity.this, active, hostLabel);
        }

        @JavascriptInterface
        public void setDownloadKeepAliveActive(boolean active, String hostLabel) {
            HelmKeepAliveService.setDownloadKeepAlive(MainActivity.this, active, hostLabel);
        }

        @JavascriptInterface
        public boolean isIgnoringBatteryOptimizations() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                return true;
            }
            try {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean requestIgnoreBatteryOptimizations() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                return true;
            }
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(intent);
                } catch (Exception firstErr) {
                    try {
                        startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                    } catch (Exception secondErr) {
                        try {
                            Intent appDetails = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                            appDetails.setData(Uri.parse("package:" + getPackageName()));
                            startActivity(appDetails);
                        } catch (Exception ignored) {
                        }
                    }
                }
            });
            return true;
        }
    }

    private class HelmAuthBridge {
        @JavascriptInterface
        public void setBasicAuth(String host, String username, String password) {
            authHost = host != null ? host.toLowerCase() : null;
            authUser = username;
            authPass = password;
        }

        @JavascriptInterface
        public void clearBasicAuth() {
            authHost = null;
            authUser = null;
            authPass = null;
        }
    }

    private void applySystemBarInsets(FrameLayout contentRoot) {
        int darkBg = Color.parseColor("#0B0F14");
        contentRoot.setBackgroundColor(darkBg);
        getWindow().setStatusBarColor(darkBg);
        getWindow().setNavigationBarColor(darkBg);

        WindowInsetsControllerCompat insetsCtrl =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsCtrl != null) {
            insetsCtrl.setAppearanceLightStatusBars(false);
            insetsCtrl.setAppearanceLightNavigationBars(false);
        }

        ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            int bottom = Math.max(bars.bottom, ime.bottom);
            v.setPadding(bars.left, bars.top, bars.right, bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(contentRoot);
    }

    private void initPluginWebView(WebView mainWebView) {
        FrameLayout contentRoot = findViewById(android.R.id.content);
        if (contentRoot == null || contentRoot.getChildCount() == 0) return;
        applySystemBarInsets(contentRoot);
        capacitorRoot = contentRoot.getChildAt(0);

        pluginWebView = new WebView(this);
        pluginWebView.setBackgroundColor(Color.parseColor("#0B0F14"));
        WebSettings settings = pluginWebView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

        CookieManager.getInstance().setAcceptThirdPartyCookies(pluginWebView, true);
        pluginWebView.addJavascriptInterface(new PluginSnapshotBridge(), "HelmPluginBridge");
        pluginWebView.addJavascriptInterface(new HelmDownloaderInterface(), "HelmDownloader");
        pluginWebView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (url == null || url.isEmpty()) return;
            if (url.startsWith("blob:") || url.startsWith("data:")) {
                String suggested = extractFilenameFromDisposition(contentDisposition, url, mimetype);
                String js = "window.__helmFetchBlobForDownload && window.__helmFetchBlobForDownload("
                        + JSONObject.quote(url) + ","
                        + JSONObject.quote(suggested) + ","
                        + JSONObject.quote(mimetype != null ? mimetype : "") + ");";
                runOnUiThread(() -> {
                    if (pluginWebView != null) {
                        pluginWebView.evaluateJavascript(js, null);
                    }
                });
                return;
            }
            startHttpDownload(url, userAgent, contentDisposition, mimetype, contentLength);
        });
        pluginWebView.setWebChromeClient(new WebChromeClient());
        pluginWebView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (pluginActive && url != null && url.startsWith("http://127.0.0.1:")) {
                    view.evaluateJavascript(
                            "window.__helmExec && window.__helmExec('{\"type\":\"refreshSnapshot\"}');",
                            null
                    );
                }
            }
        });

        // Edge-swipe left detector inside WebView fallback mode to open Helm's plugin drawer
        final int edgeThresholdPx = dpToPx(28);
        final int swipeTriggerPx = dpToPx(52);
        final float[] downPos = new float[]{-1f, -1f};
        final boolean[] trackingEdge = new boolean[]{false};

        pluginWebView.setOnTouchListener((v, event) -> {
            if (!webViewModeActive || overlayOpen) return false;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    if (event.getX() <= edgeThresholdPx) {
                        downPos[0] = event.getX();
                        downPos[1] = event.getY();
                        trackingEdge[0] = true;
                    } else {
                        trackingEdge[0] = false;
                    }
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (trackingEdge[0]) {
                        float dx = event.getX() - downPos[0];
                        float dy = Math.abs(event.getY() - downPos[1]);
                        if (dx > swipeTriggerPx && dx > dy * 1.4f) {
                            trackingEdge[0] = false;
                            overlayOpen = true;
                            syncPluginLayerVisibility();
                            notifyMainWebView("window.__helmOpenPluginDrawer && window.__helmOpenPluginDrawer();");
                            return true;
                        }
                    }
                    break;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    trackingEdge[0] = false;
                    break;
                default:
                    break;
            }
            return false;
        });

        FrameLayout.LayoutParams webLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        );
        webLp.topMargin = dpToPx(pluginTopCssPx);
        pluginWebView.setLayoutParams(webLp);
        pluginWebView.setVisibility(View.GONE);
        contentRoot.addView(pluginWebView, 0);

        // Floating quick-switch button shown over Live WebView Fallback mode
        nativeFab = new TextView(this);
        nativeFab.setText("Plugins");
        nativeFab.setTextColor(Color.parseColor("#E6EDF3"));
        nativeFab.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        nativeFab.setGravity(Gravity.CENTER);
        nativeFab.setPadding(dpToPx(14), dpToPx(10), dpToPx(14), dpToPx(10));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#EE121821"));
        bg.setCornerRadius(dpToPx(22));
        bg.setStroke(dpToPx(1), Color.parseColor("#3B82F6"));
        nativeFab.setBackground(bg);
        nativeFab.setElevation(dpToPx(8));
        nativeFab.setVisibility(View.GONE);
        nativeFab.setOnClickListener(v -> {
            overlayOpen = true;
            syncPluginLayerVisibility();
            notifyMainWebView("window.__helmOpenPluginDrawer && window.__helmOpenPluginDrawer();");
        });

        FrameLayout.LayoutParams fabLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        fabLp.gravity = Gravity.BOTTOM | Gravity.END;
        fabLp.rightMargin = dpToPx(16);
        fabLp.bottomMargin = dpToPx(20);
        contentRoot.addView(nativeFab, fabLp);

        capacitorRoot.bringToFront();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        String semanticJs = readAssetText("helm-semantic-bridge.js");
        String downloadJs = readAssetText("helm-download-bridge.js");
        String fallbackCss = readAssetText("helm-mobile-fallback.css");

        loopbackProxy = HelmKeepAliveService.ensureProxy(this, semanticJs, downloadJs, fallbackCss);
        HelmKeepAliveService.setUiBridge((state, hostLabel, reason) -> {
            try {
                JSONObject obj = new JSONObject();
                obj.put("state", state);
                obj.put("hostLabel", hostLabel);
                obj.put("reason", reason);
                String quoted = JSONObject.quote(obj.toString());
                notifyMainWebView(
                        "window.__helmNativeSessionState && window.__helmNativeSessionState(" + quoted + ");"
                );
            } catch (Exception ignored) {
            }
        });

        super.onCreate(savedInstanceState);

        WebView webView = getBridge().getWebView();
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        if (loopbackProxy != null && loopbackProxy.getPort() > 0) {
            cookieManager.setCookie(
                    loopbackProxy.getBaseUrl(),
                    "helm_bridge_tok=" + loopbackProxy.getToken() + "; Path=/; HttpOnly"
            );
            cookieManager.flush();
        }

        initPluginWebView(webView);

        webView.addJavascriptInterface(new HelmBridgeInterface(), "HelmAndroidBridge");
        webView.addJavascriptInterface(new HelmPluginRuntimeInterface(), "HelmPluginRuntime");
        webView.addJavascriptInterface(new HelmAuthBridge(), "HelmAndroidAuth");
        webView.setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public void onReceivedHttpAuthRequest(
                    WebView view,
                    HttpAuthHandler handler,
                    String host,
                    String realm
            ) {
                if (authHost != null && authUser != null && authPass != null && host != null) {
                    String normalized = host.toLowerCase();
                    if (normalized.equals(authHost) || authHost.startsWith(normalized + ":")) {
                        handler.proceed(authUser, authPass);
                        return;
                    }
                }
                super.onReceivedHttpAuthRequest(view, handler, host, realm);
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (pluginActive) {
                    notifyMainWebView("window.__helmHandleAndroidBack && window.__helmHandleAndroidBack();");
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });

        HelmNotificationHelper.ensureChannels(this);
        HelmNotificationHelper.requestPermissionIfNeeded(this);

        downloadCancelReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent != null && HelmNotificationHelper.ACTION_CANCEL_DOWNLOAD.equals(intent.getAction())) {
                    String downloadId = intent.getStringExtra(HelmNotificationHelper.EXTRA_DOWNLOAD_ID);
                    cancelDownloadInternal(downloadId);
                }
            }
        };
        try {
            ContextCompat.registerReceiver(
                    this,
                    downloadCancelReceiver,
                    new IntentFilter(HelmNotificationHelper.ACTION_CANCEL_DOWNLOAD),
                    ContextCompat.RECEIVER_NOT_EXPORTED
            );
        } catch (Exception ignored) {
        }

        dispatchNavIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        dispatchNavIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        notifyMainWebView("window.__helmNativeResumed && window.__helmNativeResumed();");
    }

    @Override
    public void onDestroy() {
        HelmKeepAliveService.setUiBridge(null);
        if (downloadCancelReceiver != null) {
            try {
                unregisterReceiver(downloadCancelReceiver);
            } catch (Exception ignored) {
            }
            downloadCancelReceiver = null;
        }
        downloadExecutor.shutdownNow();
        for (AtomicBoolean flag : activeDownloadCancels.values()) {
            flag.set(true);
        }
        activeDownloadCancels.clear();
        for (PendingBlobTransfer transfer : pendingBlobTransfers.values()) {
            try {
                transfer.out.close();
            } catch (IOException ignored) {
            }
        }
        pendingBlobTransfers.clear();
        if (pluginWebView != null) {
            pluginWebView.destroy();
            pluginWebView = null;
        }
        // Only tear down the shared persistent session if the user explicitly exited the Activity;
        // configuration changes or OS Activity reclamation keep the foreground service session alive.
        if (isFinishing() && !isChangingConfigurations()) {
            HelmNotificationHelper.clearAllActiveOnDestroy(this);
            if (loopbackProxy != null) {
                loopbackProxy.closePersistentSession(true, "");
            }
            HelmKeepAliveService.stop(this);
        }
        super.onDestroy();
    }
}
