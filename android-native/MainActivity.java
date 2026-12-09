package dev.helm.cockpit;

import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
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
        public void clearSession() {
            if (loopbackProxy != null) {
                loopbackProxy.clearSession();
            }
        }

        @JavascriptInterface
        public String getLastUpstreamError() {
            return loopbackProxy != null ? loopbackProxy.getLastUpstreamError() : "";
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
        String fallbackCss = readAssetText("helm-mobile-fallback.css");

        loopbackProxy = new CockpitLoopbackProxy(semanticJs, fallbackCss);
        try {
            loopbackProxy.start();
        } catch (IOException e) {
            loopbackProxy = null;
        }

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
    }

    @Override
    public void onDestroy() {
        if (pluginWebView != null) {
            pluginWebView.destroy();
            pluginWebView = null;
        }
        if (loopbackProxy != null) {
            loopbackProxy.stop();
            loopbackProxy = null;
        }
        super.onDestroy();
    }
}
