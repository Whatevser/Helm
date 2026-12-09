export type CockpitPluginId =
  | 'podman'
  | 'machines'
  | 'systemd'
  | 'storaged'
  | 'networkmanager'
  | 'packagekit'
  | 'files';

export type NavTabId = 'overview' | 'plugins' | 'logs' | 'terminal' | 'hosts';

export interface HostProxyConfig {
  enabled: boolean;
  url: string;
  forwardTargetHeader?: boolean;
}

export interface HostProfile {
  id: string;
  label: string;
  hostname: string;
  port: number;
  protocol: 'https' | 'http';
  allowUnencryptedHttp?: boolean;
  proxy?: HostProxyConfig;
  username: string;
  mode: 'demo' | 'direct';
  arch: 'aarch64' | 'x86_64';
  osName: string;
  kernel: string;
  cockpitVersion: string;
  uptimeSeconds: number;
  installedPlugins: CockpitPluginId[];
  status: 'connected' | 'connecting' | 'offline';
  lastError?: string;
}

export interface SystemMetrics {
  cpuTotal: number;
  cpuCores: number[];
  loadAvg: [number, number, number];
  memUsedMb: number;
  memTotalMb: number;
  swapUsedMb: number;
  swapTotalMb: number;
  diskReadMbps: number;
  diskWriteMbps: number;
  netRxMbps: number;
  netTxMbps: number;
  tempC: number;
  history: {
    cpu: number[];
    mem: number[];
    net: number[];
  };
}

export interface PodmanContainer {
  id: string;
  shortId: string;
  name: string;
  image: string;
  status: 'running' | 'exited' | 'paused';
  pod?: string;
  ports: string[];
  cpuPct: number;
  memMb: number;
  uptime: string;
  restartPolicy: 'always' | 'unless-stopped' | 'on-failure' | 'no';
  env: Record<string, string>;
  logs: string[];
}

export interface VMSnapshot {
  id: string;
  name: string;
  created: string;
  sizeMb: number;
}

export interface VirtualMachine {
  id: string;
  name: string;
  state: 'running' | 'shut off' | 'paused';
  vcpus: number;
  memGb: number;
  diskGb: number;
  ip: string;
  os: string;
  autostart: boolean;
  snapshots: VMSnapshot[];
}

export interface SystemdUnit {
  name: string;
  description: string;
  activeState: 'active' | 'failed' | 'inactive';
  subState: string;
  unitType: 'service' | 'timer' | 'socket';
  enabled: boolean;
  pid?: number;
  memoryMb?: number;
  uptime?: string;
  recentLogs: string[];
}

export interface StorageDevice {
  id: string;
  path: string;
  model: string;
  sizeGb: number;
  usedGb: number;
  mountPoint: string;
  fsType: string;
  tempC: number;
  health: 'Passed' | 'Warning';
  wearPct: number;
  mounted: boolean;
  poolName?: string;
}

export interface NetworkInterface {
  name: string;
  kind: 'ethernet' | 'wireguard' | 'bridge' | 'wifi';
  state: 'up' | 'down';
  ipv4: string;
  ipv6?: string;
  mac: string;
  rxMbps: number;
  txMbps: number;
  mtu: number;
}

export interface FirewallRule {
  id: string;
  zone: string;
  service: string;
  port: string;
  protocol: 'tcp' | 'udp';
  enabled: boolean;
}

export interface SoftwareUpdate {
  id: string;
  pkgName: string;
  currentVersion: string;
  newVersion: string;
  severity: 'security' | 'bugfix' | 'enhancement';
  sizeMb: number;
  summary: string;
  installed?: boolean;
}

export type JournalPriority = 'err' | 'warning' | 'notice' | 'info';

export interface JournalEntry {
  id: string;
  timestamp: string;
  priority: JournalPriority;
  unit: string;
  pid: number;
  bootId: string;
  message: string;
}

export interface FileNode {
  path: string;
  name: string;
  parent: string;
  isDir: boolean;
  sizeBytes: number;
  permissions: string;
  owner: string;
  modified: string;
  content?: string;
}

export interface HostState {
  profile: HostProfile;
  metrics: SystemMetrics;
  containers: PodmanContainer[];
  vms: VirtualMachine[];
  units: SystemdUnit[];
  storage: StorageDevice[];
  interfaces: NetworkInterface[];
  firewall: FirewallRule[];
  updates: SoftwareUpdate[];
  journal: JournalEntry[];
  files: FileNode[];
}
