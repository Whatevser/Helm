import {
  PluginRenderMode,
  SemanticPluginAction,
  SemanticPluginSnapshot,
} from '../types/semanticPlugin';

interface HelmPluginRuntimeApi {
  isAvailable?: () => boolean;
  openPlugin?: (url: string, topCssPx: number) => void;
  setRenderMode?: (mode: PluginRenderMode, topCssPx: number) => void;
  setOverlayVisible?: (open: boolean) => void;
  execAction?: (cmdJson: string) => void;
  reloadPlugin?: () => void;
  closePlugin?: () => void;
}

declare global {
  interface Window {
    HelmPluginRuntime?: HelmPluginRuntimeApi;
    __helmReceivePluginSnapshot?: (rawJson: string) => void;
    __helmOpenPluginDrawer?: () => void;
    __helmHandleAndroidBack?: () => void;
  }
}

const snapshotListeners = new Set<(snapshot: SemanticPluginSnapshot) => void>();
const drawerListeners = new Set<() => void>();
const backListeners = new Set<() => void>();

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
}

export function isNativePluginRuntimeAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.HelmPluginRuntime?.isAvailable?.());
}

export function openNativePlugin(url: string, topCssPx: number): void {
  ensureGlobalHooksInstalled();
  window.HelmPluginRuntime?.openPlugin?.(url, Math.max(Math.round(topCssPx), 48));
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
