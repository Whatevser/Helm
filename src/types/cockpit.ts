export type NavTabId = 'overview' | 'plugins' | 'logs' | 'terminal' | 'hosts';

export interface HostProxyConfig {
  enabled: boolean;
  mode?: 'forward' | 'reverse';
  url: string;
  authEnabled: boolean;
  username: string;
  password: string;
  useSameCredsForCockpit: boolean;
  forwardTargetHeader: boolean;
}

export interface HostConnection {
  id: string;
  label: string;
  protocol: 'https' | 'http';
  hostname: string;
  port: number;
  username: string;
  password: string;
  shellUser?: string;
  allowSelfSignedTls?: boolean;
  proxy: HostProxyConfig;
  pinnedPluginIds: string[];
  webViewPluginIds?: string[];
  lastConnectedAt?: number;
}

export interface DiscoveredPlugin {
  id: string;
  packageName: string;
  entryKey: string;
  section: 'menu' | 'tools' | 'dashboard';
  label: string;
  path: string;
  url: string;
  order: number;
  keywords: string[];
  forceRawWebView?: boolean;
}

export interface DiskMountInfo {
  mount: string;
  filesystem: string;
  usedBytes: number;
  totalBytes: number;
}

export interface LiveSystemSnapshot {
  hostname: string;
  osName: string;
  kernel: string;
  arch: string;
  uptimeSeconds: number;
  cpuPercent: number | null;
  cpuCores: number;
  loadAvg: [number, number, number];
  memUsedBytes: number;
  memTotalBytes: number;
  swapUsedBytes: number;
  swapTotalBytes: number;
  disks: DiskMountInfo[];
  netRxBytes: number;
  netTxBytes: number;
  netRxRateBps: number | null;
  netTxRateBps: number | null;
  failedUnits: string[];
  sampledAt: number;
}

export type MetricsSectionId = 'all' | 'cpu' | 'memory' | 'disk' | 'network';

export interface TopProcessInfo {
  pid: string;
  command: string;
  cpuPercent: number;
  memPercent: number;
}

export interface MetricsInterfaceRate {
  name: string;
  rxBps: number;
  txBps: number;
}

export interface MetricsDiskRate {
  device: string;
  readBps: number;
  writeBps: number;
}

export interface DetailedMetricsSample {
  timestamp: number;
  cpuTotalPct: number;
  cpuUserPct: number;
  cpuSystemPct: number;
  cpuIowaitPct: number;
  cpuCores: number;
  loadAvg: [number, number, number];
  memTotalBytes: number;
  memUsedBytes: number;
  memCachedBytes: number;
  memBuffersBytes: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
  diskReadBps: number;
  diskWriteBps: number;
  diskDevices: MetricsDiskRate[];
  netRxBps: number;
  netTxBps: number;
  netInterfaces: MetricsInterfaceRate[];
  topProcesses: TopProcessInfo[];
}

export interface PcpStatusInfo {
  pmcdActive: boolean;
  pmloggerActive: boolean;
  checked: boolean;
}

export type JournalSeverity = 'crit' | 'err' | 'warning' | 'notice' | 'info';

export interface LiveJournalEntry {
  id: string;
  timestamp: string;
  priorityNum: number;
  priorityLabel: JournalSeverity;
  unit: string;
  pid: string;
  bootId: string;
  message: string;
}

export type ConnectionPhase =
  | 'idle'
  | 'authenticating'
  | 'opening-socket'
  | 'connected'
  | 'error';

export type TransportMode = 'android-bridge' | 'direct';

export interface SessionDiagnostic {
  phase: ConnectionPhase;
  transportMode?: TransportMode;
  cockpitVersion?: string;
  loggedInUser?: string;
  errorTitle?: string;
  errorDetail?: string;
  resolvedHttpUrl?: string;
  resolvedWsUrl?: string;
}
