import {
  PluginRenderMode,
  SemanticPluginAction,
  SemanticPluginSnapshot,
} from '../types/semanticPlugin';

export interface PluginDownloadEvent {
  id: string;
  status: 'started' | 'progress' | 'completed' | 'error' | 'cancelled';
  filename: string;
  mimeType?: string;
  contentUri?: string;
  bytesReceived: number;
  totalBytes: number;
  speedBps?: number;
  error?: string;
}

interface HelmPluginRuntimeApi {
  isAvailable?: () => boolean;
  openPlugin?: (url: string, topCssPx: number) => void;
  openPluginWithMode?: (url: string, topCssPx: number, initialMode: PluginRenderMode) => void;
  setRenderMode?: (mode: PluginRenderMode, topCssPx: number) => void;
  setOverlayVisible?: (open: boolean) => void;
  execAction?: (cmdJson: string) => void;
  reloadPlugin?: () => void;
  closePlugin?: () => void;
  openDownloadedFile?: (contentUri: string, mimeType: string) => boolean;
  cancelDownload?: (downloadId: string) => boolean;
  updateShellNotification?: (title: string, summary: string, preview: string) => void;
  clearShellNotification?: () => void;
  consumePendingNavTarget?: () => string;
}

export type NotificationNavTarget = 'terminal' | 'downloads' | 'reconnect';

declare global {
  interface Window {
    HelmPluginRuntime?: HelmPluginRuntimeApi;
    __helmReceivePluginSnapshot?: (rawJson: string) => void;
    __helmOpenPluginDrawer?: () => void;
    __helmHandleAndroidBack?: () => void;
    __helmDownloadEvent?: (rawJson: string) => void;
    __helmHandleNotificationTap?: (target: string) => void;
  }
}

const snapshotListeners = new Set<(snapshot: SemanticPluginSnapshot) => void>();
const drawerListeners = new Set<() => void>();
const backListeners = new Set<() => void>();
const downloadListeners = new Set<(event: PluginDownloadEvent) => void>();
const notificationTapListeners = new Set<(target: NotificationNavTarget) => void>();

function ensureGlobalHooksInstalled() {
  if (typeof window === 'undefined') return;

  if (!window.__helmReceivePluginSnapshot) {
    window.__helmReceivePluginSnapshot = (rawJson: string) => {
      try {
        const parsed = JSON.parse(rawJson) as SemanticPluginSnapshot;
        snapshotListeners.forEach((cb) => cb(parsed));
      } catch {
        // ignore malformed snapshot
      }
    };
  }

  if (!window.__helmOpenPluginDrawer) {
    window.__helmOpenPluginDrawer = () => {
      drawerListeners.forEach((cb) => cb());
    };
  }

  if (!window.__helmHandleAndroidBack) {
    window.__helmHandleAndroidBack = () => {
      backListeners.forEach((cb) => cb());
    };
  }

  if (!window.__helmDownloadEvent) {
    window.__helmDownloadEvent = (rawJson: string) => {
      try {
        const parsed = JSON.parse(rawJson) as PluginDownloadEvent;
        downloadListeners.forEach((cb) => cb(parsed));
      } catch {
        // ignore malformed download event
      }
    };
  }

  if (!window.__helmHandleNotificationTap) {
    window.__helmHandleNotificationTap = (target: string) => {
      if (target === 'terminal' || target === 'downloads' || target === 'reconnect') {
        notificationTapListeners.forEach((cb) => cb(target));
      }
    };
  }
}

export function isNativePluginRuntimeAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.HelmPluginRuntime?.isAvailable?.());
}

export function appendRawWebViewFlag(url: string): string {
  if (!url) return url;
  if (/(?:[?&])_helm_raw=1(?:&|#|$)/.test(url)) return url;
  const hashIdx = url.indexOf('#');
  const base = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
  const joiner = base.includes('?') ? '&' : '?';
  return `${base}${joiner}_helm_raw=1${hash}`;
}

export function openNativePlugin(
  url: string,
  topCssPx: number,
  initialMode: PluginRenderMode = 'native'
): void {
  ensureGlobalHooksInstalled();
  const top = Math.max(Math.round(topCssPx), 48);
  if (window.HelmPluginRuntime?.openPluginWithMode) {
    window.HelmPluginRuntime.openPluginWithMode(url, top, initialMode);
  } else {
    window.HelmPluginRuntime?.openPlugin?.(url, top);
    if (initialMode === 'webview') {
      window.HelmPluginRuntime?.setRenderMode?.('webview', top);
    }
  }
}

export function setNativePluginRenderMode(mode: PluginRenderMode, topCssPx: number): void {
  window.HelmPluginRuntime?.setRenderMode?.(mode, Math.max(Math.round(topCssPx), 48));
}

export function setNativePluginOverlayVisible(open: boolean): void {
  window.HelmPluginRuntime?.setOverlayVisible?.(open);
}

export function execNativePluginAction(action: SemanticPluginAction): void {
  window.HelmPluginRuntime?.execAction?.(JSON.stringify(action));
}

export function reloadNativePlugin(): void {
  window.HelmPluginRuntime?.reloadPlugin?.();
}

export function closeNativePlugin(): void {
  window.HelmPluginRuntime?.closePlugin?.();
}

export function openNativeDownloadedFile(contentUri: string, mimeType?: string): boolean {
  if (!contentUri) return false;
  return Boolean(window.HelmPluginRuntime?.openDownloadedFile?.(contentUri, mimeType || '*/*'));
}

export function cancelNativeDownload(downloadId: string): boolean {
  if (!downloadId) return false;
  return Boolean(window.HelmPluginRuntime?.cancelDownload?.(downloadId));
}

export function subscribePluginSnapshots(
  cb: (snapshot: SemanticPluginSnapshot) => void
): () => void {
  ensureGlobalHooksInstalled();
  snapshotListeners.add(cb);
  return () => {
    snapshotListeners.delete(cb);
  };
}

export function subscribeNativeDrawerOpen(cb: () => void): () => void {
  ensureGlobalHooksInstalled();
  drawerListeners.add(cb);
  return () => {
    drawerListeners.delete(cb);
  };
}

export function subscribeNativeBackPress(cb: () => void): () => void {
  ensureGlobalHooksInstalled();
  backListeners.add(cb);
  return () => {
    backListeners.delete(cb);
  };
}

export function updateNativeShellNotification(
  title: string,
  summary: string,
  preview: string
): void {
  try {
    window.HelmPluginRuntime?.updateShellNotification?.(title, summary, preview);
  } catch {
    // ignore outside native Android runtime
  }
}

export function clearNativeShellNotification(): void {
  try {
    window.HelmPluginRuntime?.clearShellNotification?.();
  } catch {
    // ignore outside native Android runtime
  }
}

export function consumePendingNotificationTarget(): NotificationNavTarget | null {
  try {
    const raw = window.HelmPluginRuntime?.consumePendingNavTarget?.() || '';
    if (raw === 'terminal' || raw === 'downloads' || raw === 'reconnect') {
      return raw;
    }
  } catch {
    // ignore outside native Android runtime
  }
  return null;
}

export function subscribePluginDownloads(cb: (event: PluginDownloadEvent) => void): () => void {
  ensureGlobalHooksInstalled();
  downloadListeners.add(cb);
  return () => {
    downloadListeners.delete(cb);
  };
}

export function subscribeNotificationTaps(
  cb: (target: NotificationNavTarget) => void
): () => void {
  ensureGlobalHooksInstalled();
  notificationTapListeners.add(cb);
  const pending = consumePendingNotificationTarget();
  if (pending) {
    cb(pending);
  }
  return () => {
    notificationTapListeners.delete(cb);
  };
}
