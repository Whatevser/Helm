package dev.helm.cockpit;

import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.IOException;

public class MainActivity extends BridgeActivity {
    private CockpitLoopbackProxy loopbackProxy;

    private volatile String authHost = null;
    private volatile String authUser = null;
    private volatile String authPass = null;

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

    @Override
    public void onCreate(Bundle savedInstanceState) {
        loopbackProxy = new CockpitLoopbackProxy();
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

        webView.addJavascriptInterface(new HelmBridgeInterface(), "HelmAndroidBridge");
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
    }

    @Override
    public void onDestroy() {
        if (loopbackProxy != null) {
            loopbackProxy.stop();
            loopbackProxy = null;
        }
        super.onDestroy();
    }
}
