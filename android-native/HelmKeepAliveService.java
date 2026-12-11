package dev.helm.cockpit;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import java.io.IOException;

/**
 * Foreground service & process-wide owner of Helm's loopback proxy.
 *
 * Drives the keep-alive notification directly from the real native Cockpit
 * WebSocket session state (never stale React state):
 * - Connected: silent foreground notification + wake/Wi-Fi locks + network probe callback.
 * - Disconnected: immediately releases locks, stops foreground service, and shows a truthful
 *   tap-to-open disconnected notification so Helm reconnects when opened.
 * - Idle: releases locks, clears notification, and stops service.
 */
public class HelmKeepAliveService extends Service {
    public static final String ACTION_STATE_UPDATE = "dev.helm.cockpit.action.KEEPALIVE_STATE";
    public static final String ACTION_STOP = "dev.helm.cockpit.action.KEEPALIVE_STOP";
    public static final String EXTRA_STATE = "session_state";
    public static final String EXTRA_HOST_LABEL = "host_label";
    public static final String EXTRA_REASON = "disconnect_reason";
    public static final String EXTRA_DOWNLOAD_ACTIVE = "download_active";

    public static final String NAV_TARGET_RECONNECT = "reconnect";

    private static final String CHANNEL_ID = "helm_session_keepalive";
    private static final int NOTIFICATION_ID = 4107;

    public interface SessionUiBridge {
        void onNativeSessionStateChanged(String state, String hostLabel, String reason);
    }

    private static final Object PROXY_LOCK = new Object();
    private static CockpitLoopbackProxy sharedProxy = null;
    private static volatile Context appContext = null;
    private static volatile SessionUiBridge uiBridge = null;
    private static volatile boolean downloadsActive = false;
    private static volatile String lastKnownState = CockpitLoopbackProxy.STATE_IDLE;
    private static volatile String lastKnownHost = "Cockpit";
    private static volatile String lastKnownReason = "";

    private static volatile boolean serviceRunning = false;

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private ConnectivityManager.NetworkCallback networkCallback;

    public static void setUiBridge(SessionUiBridge bridge) {
        uiBridge = bridge;
    }

    public static CockpitLoopbackProxy getProxy() {
        synchronized (PROXY_LOCK) {
            return sharedProxy;
        }
    }

    public static CockpitLoopbackProxy ensureProxy(
            Context context,
            String semanticJs,
            String downloadJs,
            String fallbackCss
    ) {
        if (context != null) {
            appContext = context.getApplicationContext();
        }
        synchronized (PROXY_LOCK) {
            if (sharedProxy != null && sharedProxy.isRunning()) {
                return sharedProxy;
            }
            CockpitLoopbackProxy proxy = new CockpitLoopbackProxy(semanticJs, downloadJs, fallbackCss);
            proxy.setSessionStateListener(HelmKeepAliveService::handleProxySessionState);
            try {
                proxy.start();
                sharedProxy = proxy;
                return proxy;
            } catch (IOException e) {
                return null;
            }
        }
    }

    public static void setDownloadKeepAlive(Context context, boolean active, String hostLabel) {
        if (context != null) {
            appContext = context.getApplicationContext();
        }
        downloadsActive = active;
        if (hostLabel != null && !hostLabel.trim().isEmpty()) {
            lastKnownHost = hostLabel.trim();
        }
        syncServiceState(appContext, lastKnownState, lastKnownHost, lastKnownReason);
    }

    public static void stop(Context context) {
        Context ctx = context != null ? context.getApplicationContext() : appContext;
        downloadsActive = false;
        lastKnownState = CockpitLoopbackProxy.STATE_IDLE;
        lastKnownReason = "";
        if (ctx == null) return;
        if (serviceRunning) {
            try {
                Intent intent = new Intent(ctx, HelmKeepAliveService.class);
                intent.setAction(ACTION_STOP);
                ctx.startService(intent);
                return;
            } catch (Exception ignored) {
            }
        }
        cancelNotification(ctx);
        try {
            ctx.stopService(new Intent(ctx, HelmKeepAliveService.class));
        } catch (Exception ignored) {
        }
    }

    private static void handleProxySessionState(String state, String hostLabel, String reason) {
        String safeState = state != null ? state : CockpitLoopbackProxy.STATE_IDLE;
        String safeHost = (hostLabel != null && !hostLabel.trim().isEmpty()) ? hostLabel.trim() : "Cockpit";
        String safeReason = reason != null ? reason : "";

        lastKnownState = safeState;
        lastKnownHost = safeHost;
        lastKnownReason = safeReason;

        SessionUiBridge bridge = uiBridge;
        if (bridge != null) {
            try {
                bridge.onNativeSessionStateChanged(safeState, safeHost, safeReason);
            } catch (Exception ignored) {
            }
        }

        syncServiceState(appContext, safeState, safeHost, safeReason);
    }

    private static void syncServiceState(Context ctx, String state, String hostLabel, String reason) {
        if (ctx == null) return;
        boolean needForeground = CockpitLoopbackProxy.STATE_CONNECTED.equals(state) || downloadsActive;

        if (needForeground) {
            try {
                Intent intent = new Intent(ctx, HelmKeepAliveService.class);
                intent.setAction(ACTION_STATE_UPDATE);
                intent.putExtra(EXTRA_STATE, state);
                intent.putExtra(EXTRA_HOST_LABEL, hostLabel);
                intent.putExtra(EXTRA_REASON, reason);
                intent.putExtra(EXTRA_DOWNLOAD_ACTIVE, downloadsActive);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !serviceRunning) {
                    ctx.startForegroundService(intent);
                } else {
                    ctx.startService(intent);
                }
            } catch (Exception ignored) {
                // Best effort if OS restricts background foreground-service start
            }
            return;
        }

        // Service is currently running in foreground -> transition cleanly inside onStartCommand
        // so stopForeground(true) completes before posting any disconnected notification.
        if (serviceRunning) {
            try {
                Intent intent = new Intent(ctx, HelmKeepAliveService.class);
                intent.setAction(ACTION_STATE_UPDATE);
                intent.putExtra(EXTRA_STATE, state);
                intent.putExtra(EXTRA_HOST_LABEL, hostLabel);
                intent.putExtra(EXTRA_REASON, reason);
                intent.putExtra(EXTRA_DOWNLOAD_ACTIVE, false);
                ctx.startService(intent);
                return;
            } catch (Exception ignored) {
            }
        }

        if (CockpitLoopbackProxy.STATE_DISCONNECTED.equals(state)) {
            postDisconnectedNotification(ctx, hostLabel);
        } else {
            cancelNotification(ctx);
        }
    }

    private static void ensureChannel(Context ctx) {
        if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;

        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Cockpit Session Keep-Alive",
                NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Shows live Cockpit connection status and keeps the native session alive in the background.");
        channel.setShowBadge(false);
        channel.enableLights(false);
        channel.enableVibration(false);
        channel.setSound(null, null);
        nm.createNotificationChannel(channel);
    }

    private static PendingIntent buildOpenHelmIntent(Context ctx, boolean requestReconnect) {
        Intent launchIntent = new Intent(ctx, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (requestReconnect) {
            launchIntent.putExtra(HelmNotificationHelper.EXTRA_NAV_TARGET, NAV_TARGET_RECONNECT);
        }
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(ctx, requestReconnect ? 4108 : 4107, launchIntent, piFlags);
    }

    private static Notification buildNotification(
            Context ctx,
            String title,
            String text,
            boolean ongoing,
            boolean requestReconnect
    ) {
        ensureChannel(ctx);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(ctx, CHANNEL_ID)
                : new Notification.Builder(ctx);

        int iconRes = ctx.getResources().getIdentifier(
                "ic_stat_helm_terminal",
                "drawable",
                ctx.getPackageName()
        );
        if (iconRes == 0) {
            iconRes = android.R.drawable.stat_notify_sync_noanim;
        }

        builder.setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(iconRes)
                .setOngoing(ongoing)
                .setAutoCancel(!ongoing)
                .setOnlyAlertOnce(true)
                .setContentIntent(buildOpenHelmIntent(ctx, requestReconnect));

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_LOW);
        }
        return builder.build();
    }

    private static void postDisconnectedNotification(Context ctx, String hostLabel) {
        if (ctx == null) return;
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            String label = (hostLabel != null && !hostLabel.trim().isEmpty()) ? hostLabel.trim() : "Cockpit";
            Notification n = buildNotification(
                    ctx,
                    "Disconnected · " + label,
                    "Connection lost · Tap to open and reconnect",
                    false,
                    true
            );
            nm.notify(NOTIFICATION_ID, n);
        } catch (Exception ignored) {
        }
    }

    private static void cancelNotification(Context ctx) {
        if (ctx == null) return;
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(NOTIFICATION_ID);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        appContext = getApplicationContext();

        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            cleanupForeground();
            stopSelf();
            return START_NOT_STICKY;
        }

        String state = intent != null ? intent.getStringExtra(EXTRA_STATE) : lastKnownState;
        if (state == null || state.isEmpty()) {
            state = lastKnownState;
        }
        String hostLabel = intent != null ? intent.getStringExtra(EXTRA_HOST_LABEL) : lastKnownHost;
        if (hostLabel == null || hostLabel.trim().isEmpty()) {
            hostLabel = "Cockpit";
        } else {
            hostLabel = hostLabel.trim();
        }
        boolean dlActive = intent != null
                ? intent.getBooleanExtra(EXTRA_DOWNLOAD_ACTIVE, downloadsActive)
                : downloadsActive;

        boolean connected = CockpitLoopbackProxy.STATE_CONNECTED.equals(state);
        if (!connected && !dlActive) {
            cleanupForeground();
            if (CockpitLoopbackProxy.STATE_DISCONNECTED.equals(state)) {
                postDisconnectedNotification(this, hostLabel);
            } else {
                cancelNotification(this);
            }
            stopSelf();
            return START_NOT_STICKY;
        }

        String title = connected ? ("Connected · " + hostLabel) : "Helm transfer active";
        String text = connected
                ? "Cockpit session live in background"
                : "Keeping active download running";
        Notification notification = buildNotification(this, title, text, true, false);

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception e) {
            try {
                startForeground(NOTIFICATION_ID, notification);
            } catch (Exception ignored) {
            }
        }

        acquireLocks();
        serviceRunning = true;
        if (connected) {
            registerNetworkProbeCallback();
        } else {
            unregisterNetworkProbeCallback();
        }
        return START_NOT_STICKY;
    }

    private void registerNetworkProbeCallback() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        if (networkCallback != null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    CockpitLoopbackProxy proxy = getProxy();
                    if (proxy != null) {
                        proxy.probePersistentSessionNow();
                    }
                }

                @Override
                public void onLost(Network network) {
                    CockpitLoopbackProxy proxy = getProxy();
                    if (proxy != null) {
                        proxy.probePersistentSessionNow();
                    }
                }
            };
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception ignored) {
            networkCallback = null;
        }
    }

    private void unregisterNetworkProbeCallback() {
        if (networkCallback == null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                cm.unregisterNetworkCallback(networkCallback);
            }
        } catch (Exception ignored) {
        }
        networkCallback = null;
    }

    private void acquireLocks() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(
                            PowerManager.PARTIAL_WAKE_LOCK,
                            "HelmCockpit::SocketKeepAlive"
                    );
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(5L * 60L * 60L * 1000L);
            }
        } catch (Exception ignored) {
        }

        try {
            if (wifiLock == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                            ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                            : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    wifiLock = wm.createWifiLock(mode, "HelmCockpit::WifiKeepAlive");
                    wifiLock.setReferenceCounted(false);
                }
            }
            if (wifiLock != null && !wifiLock.isHeld()) {
                wifiLock.acquire();
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseLocks() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
        }
        try {
            if (wifiLock != null && wifiLock.isHeld()) {
                wifiLock.release();
            }
        } catch (Exception ignored) {
        }
    }

    private void cleanupForeground() {
        serviceRunning = false;
        unregisterNetworkProbeCallback();
        releaseLocks();
        try {
            stopForeground(true);
        } catch (Exception ignored) {
        }
    }

    // Android 15 (API 35) foreground-service timeout safeguard (intentionally no @Override for SDK compatibility)
    public void onTimeout(int startId, int fgsType) {
        CockpitLoopbackProxy proxy = getProxy();
        if (proxy != null) {
            proxy.closePersistentSession(false, "Android background service limit reached");
        }
        cleanupForeground();
        postDisconnectedNotification(this, lastKnownHost);
        stopSelf(startId);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        CockpitLoopbackProxy proxy = getProxy();
        if (proxy != null) {
            proxy.closePersistentSession(true, "");
        }
        downloadsActive = false;
        cleanupForeground();
        cancelNotification(this);
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        serviceRunning = false;
        unregisterNetworkProbeCallback();
        releaseLocks();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
