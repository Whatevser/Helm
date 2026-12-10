package dev.helm.cockpit;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import java.util.Collections;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Manages separate Android system notifications for:
 *  1) Live file downloads (progress bar + Cancel + tap completed file to open)
 *  2) Active Shell sessions (silent ongoing multi-line output preview, tap to open Shell)
 */
public final class HelmNotificationHelper {
    public static final String ACTION_CANCEL_DOWNLOAD = "dev.helm.cockpit.ACTION_CANCEL_DOWNLOAD";
    public static final String EXTRA_DOWNLOAD_ID = "helm_download_id";
    public static final String EXTRA_NAV_TARGET = "helm_nav_target";
    public static final String NAV_TARGET_TERMINAL = "terminal";
    public static final String NAV_TARGET_DOWNLOADS = "downloads";

    private static final String CHANNEL_DOWNLOADS_ACTIVE = "helm_downloads_active";
    private static final String CHANNEL_DOWNLOADS_DONE = "helm_downloads_done";
    private static final String CHANNEL_SHELL_SESSION = "helm_shell_session";

    private static final int NOTIFICATION_ID_SHELL = 4109;
    private static final int REQUEST_CODE_POST_NOTIFICATIONS = 4108;
    private static final long PROGRESS_THROTTLE_MS = 450L;

    private static final ConcurrentHashMap<String, Long> lastDownloadNotifyMs = new ConcurrentHashMap<>();
    private static final Set<Integer> activeDownloadNotifIds =
            Collections.newSetFromMap(new ConcurrentHashMap<Integer, Boolean>());

    private HelmNotificationHelper() {}

    public static void requestPermissionIfNeeded(Activity activity) {
        if (activity == null) return;
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                if (activity.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                        != PackageManager.PERMISSION_GRANTED) {
                    activity.requestPermissions(
                            new String[]{"android.permission.POST_NOTIFICATIONS"},
                            REQUEST_CODE_POST_NOTIFICATIONS
                    );
                }
            } catch (Exception ignored) {
            }
        }
    }

    public static void ensureChannels(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        if (nm.getNotificationChannel(CHANNEL_DOWNLOADS_ACTIVE) == null) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_DOWNLOADS_ACTIVE,
                    "Active Downloads",
                    NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Live progress for files downloading from Cockpit plugins.");
            ch.setShowBadge(false);
            ch.enableLights(false);
            ch.enableVibration(false);
            ch.setSound(null, null);
            nm.createNotificationChannel(ch);
        }

        if (nm.getNotificationChannel(CHANNEL_DOWNLOADS_DONE) == null) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_DOWNLOADS_DONE,
                    "Completed Downloads",
                    NotificationManager.IMPORTANCE_DEFAULT
            );
            ch.setDescription("Alerts when a downloaded file is saved or fails.");
            ch.setShowBadge(true);
            nm.createNotificationChannel(ch);
        }

        if (nm.getNotificationChannel(CHANNEL_SHELL_SESSION) == null) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_SHELL_SESSION,
                    "Active Shell",
                    NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Live preview of an open Helm terminal session.");
            ch.setShowBadge(false);
            ch.enableLights(false);
            ch.enableVibration(false);
            ch.setSound(null, null);
            nm.createNotificationChannel(ch);
        }
    }

    private static int notifIdForDownload(String downloadId) {
        String key = (downloadId != null && !downloadId.isEmpty()) ? downloadId : "default";
        return 50000 + ((key.hashCode() & 0x7FFFFFFF) % 40000);
    }

    private static int pendingIntentFlags() {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return flags;
    }

    private static PendingIntent buildMainNavIntent(Context context, String navTarget, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (navTarget != null && !navTarget.isEmpty()) {
            intent.putExtra(EXTRA_NAV_TARGET, navTarget);
        }
        return PendingIntent.getActivity(context, requestCode, intent, pendingIntentFlags());
    }

    private static int resolveTerminalIcon(Context context) {
        try {
            int resId = context.getResources().getIdentifier(
                    "ic_stat_helm_terminal",
                    "drawable",
                    context.getPackageName()
            );
            if (resId != 0) return resId;
        } catch (Exception ignored) {
        }
        return android.R.drawable.stat_notify_sync_noanim;
    }

    public static void notifyDownloadEvent(
            Context context,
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
        if (context == null || status == null) return;
        ensureChannels(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String safeId = (id != null && !id.isEmpty()) ? id : "dl";
        String safeName = (filename != null && !filename.trim().isEmpty()) ? filename.trim() : "download";
        int notifId = notifIdForDownload(safeId);

        if ("cancelled".equals(status)) {
            lastDownloadNotifyMs.remove(safeId);
            activeDownloadNotifIds.remove(notifId);
            nm.cancel(notifId);
            return;
        }

        if ("progress".equals(status)) {
            long now = System.currentTimeMillis();
            Long prev = lastDownloadNotifyMs.get(safeId);
            if (prev != null && (now - prev) < PROGRESS_THROTTLE_MS) {
                return;
            }
            lastDownloadNotifyMs.put(safeId, now);
        }

        if ("started".equals(status) || "progress".equals(status)) {
            activeDownloadNotifIds.add(notifId);
            boolean indeterminate = totalBytes <= 0;
            int pct = indeterminate
                    ? 0
                    : (int) Math.min(100L, Math.max(0L, (bytesReceived * 100L) / Math.max(totalBytes, 1L)));

            String detail = buildProgressDetail(bytesReceived, totalBytes, speedBps, pct, indeterminate);
            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(context, CHANNEL_DOWNLOADS_ACTIVE)
                    : new Notification.Builder(context);

            Intent cancelIntent = new Intent(ACTION_CANCEL_DOWNLOAD);
            cancelIntent.setPackage(context.getPackageName());
            cancelIntent.putExtra(EXTRA_DOWNLOAD_ID, safeId);
            PendingIntent cancelPi = PendingIntent.getBroadcast(
                    context,
                    notifId + 1,
                    cancelIntent,
                    pendingIntentFlags()
            );

            builder.setContentTitle(safeName)
                    .setContentText(detail)
                    .setSmallIcon(android.R.drawable.stat_sys_download)
                    .setProgress(100, pct, indeterminate)
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .setContentIntent(buildMainNavIntent(context, NAV_TARGET_DOWNLOADS, notifId));

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                builder.addAction(new Notification.Action.Builder((Icon) null, "Cancel", cancelPi).build());
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                builder.setPriority(Notification.PRIORITY_LOW);
            }

            try {
                nm.notify(notifId, builder.build());
            } catch (SecurityException ignored) {
                // POST_NOTIFICATIONS not granted yet
            }
            return;
        }

        lastDownloadNotifyMs.remove(safeId);
        activeDownloadNotifIds.remove(notifId);
        // Cancel progress notification before posting completion/error on the default channel
        nm.cancel(notifId);

        if ("completed".equals(status)) {
            long finalSize = bytesReceived > 0 ? bytesReceived : Math.max(totalBytes, 0L);
            String text = finalSize > 0
                    ? "Saved to Downloads · " + formatBytes(finalSize) + " · Tap to open"
                    : "Saved to Downloads · Tap to open";

            PendingIntent tapIntent;
            if (contentUri != null && !contentUri.trim().isEmpty()) {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                String effectiveMime = (mimeType != null && !mimeType.trim().isEmpty()) ? mimeType : "*/*";
                viewIntent.setDataAndType(Uri.parse(contentUri), effectiveMime);
                viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                tapIntent = PendingIntent.getActivity(context, notifId + 2, viewIntent, pendingIntentFlags());
            } else {
                tapIntent = buildMainNavIntent(context, NAV_TARGET_DOWNLOADS, notifId + 2);
            }

            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(context, CHANNEL_DOWNLOADS_DONE)
                    : new Notification.Builder(context);

            builder.setContentTitle(safeName)
                    .setContentText(text)
                    .setSmallIcon(android.R.drawable.stat_sys_download_done)
                    .setOngoing(false)
                    .setAutoCancel(true)
                    .setContentIntent(tapIntent);

            try {
                nm.notify(notifId, builder.build());
            } catch (SecurityException ignored) {
            }
            return;
        }

        if ("error".equals(status)) {
            String errText = (error != null && !error.trim().isEmpty()) ? error.trim() : "Download failed";
            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(context, CHANNEL_DOWNLOADS_DONE)
                    : new Notification.Builder(context);

            builder.setContentTitle("Download failed: " + safeName)
                    .setContentText(errText)
                    .setSmallIcon(android.R.drawable.stat_notify_error)
                    .setOngoing(false)
                    .setAutoCancel(true)
                    .setContentIntent(buildMainNavIntent(context, NAV_TARGET_DOWNLOADS, notifId + 3));

            try {
                nm.notify(notifId, builder.build());
            } catch (SecurityException ignored) {
            }
        }
    }

    public static void updateShellNotification(
            Context context,
            String title,
            String summary,
            String preview
    ) {
        if (context == null) return;
        ensureChannels(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "Helm Shell";
        String safeSummary = (summary != null && !summary.trim().isEmpty())
                ? summary.trim()
                : "Terminal session active";
        String safePreview = (preview != null && !preview.trim().isEmpty())
                ? preview.trim()
                : safeSummary;

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, CHANNEL_SHELL_SESSION)
                : new Notification.Builder(context);

        builder.setContentTitle(safeTitle)
                .setContentText(safeSummary)
                .setSmallIcon(resolveTerminalIcon(context))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(buildMainNavIntent(context, NAV_TARGET_TERMINAL, NOTIFICATION_ID_SHELL))
                .setStyle(new Notification.BigTextStyle()
                        .bigText(safePreview)
                        .setBigContentTitle(safeTitle)
                        .setSummaryText("Live terminal preview"));

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_LOW);
        }

        try {
            nm.notify(NOTIFICATION_ID_SHELL, builder.build());
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS not granted yet
        }
    }

    public static void clearShellNotification(Context context) {
        if (context == null) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(NOTIFICATION_ID_SHELL);
        }
    }

    public static void clearAllActiveOnDestroy(Context context) {
        if (context == null) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.cancel(NOTIFICATION_ID_SHELL);
        for (Integer id : activeDownloadNotifIds) {
            nm.cancel(id);
        }
        activeDownloadNotifIds.clear();
        lastDownloadNotifyMs.clear();
    }

    private static String buildProgressDetail(
            long bytesReceived,
            long totalBytes,
            long speedBps,
            int pct,
            boolean indeterminate
    ) {
        StringBuilder sb = new StringBuilder();
        if (!indeterminate) {
            sb.append(pct).append("% · ")
                    .append(formatBytes(bytesReceived))
                    .append(" / ")
                    .append(formatBytes(totalBytes));
        } else if (bytesReceived > 0) {
            sb.append(formatBytes(bytesReceived));
        } else {
            sb.append("Starting download...");
        }
        if (speedBps > 0) {
            sb.append(" · ").append(formatBytes(speedBps)).append("/s");
        }
        return sb.toString();
    }

    private static String formatBytes(long bytes) {
        if (bytes < 1024L) return bytes + " B";
        double kb = bytes / 1024.0;
        if (kb < 1024.0) return String.format(Locale.US, "%.0f KB", kb);
        double mb = kb / 1024.0;
        if (mb < 1024.0) return String.format(Locale.US, "%.1f MB", mb);
        double gb = mb / 1024.0;
        return String.format(Locale.US, "%.2f GB", gb);
    }
}
