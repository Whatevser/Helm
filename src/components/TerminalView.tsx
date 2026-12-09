import React, { useEffect, useRef, useState } from 'react';
import { CornerDownLeft, Trash2 } from 'lucide-react';
import { CockpitDirectSocket } from '../lib/cockpitBridge';
import { HostState } from '../types/cockpit';

interface TerminalViewProps {
  host: HostState;
}

interface TermLine {
  id: string;
  kind: 'cmd' | 'out' | 'sys';
  text: string;
}

const ACCESSORY_KEYS = [
  { label: 'ESC', insert: '\u001b' },
  { label: 'TAB', action: 'tab' as const },
  { label: 'Ctrl+C', action: 'ctrl-c' as const },
  { label: '|', insert: ' | ' },
  { label: '/', insert: '/' },
  { label: '~', insert: '~/' },
  { label: '-', insert: '-' },
  { label: '↑', action: 'hist-up' as const },
  { label: '↓', action: 'hist-down' as const },
];

const QUICK_SNIPPETS = [
  'uname -a',
  'podman ps',
  'systemctl --failed',
  'free -h',
  'df -h',
  'ip addr',
  'journalctl -n 5',
];

export const TerminalView: React.FC<TerminalViewProps> = ({ host }) => {
  const [lines, setLines] = useState<TermLine[]>([]);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [directStatus, setDirectStatus] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const socketRef = useRef<CockpitDirectSocket | null>(null);
  const channelRef = useRef<string | null>(null);

  const prompt = `${host.profile.username}@${host.profile.id}:~$`;

  useEffect(() => {
    setLines([
      {
        id: `banner-${host.profile.id}`,
        kind: 'sys',
        text: `Connected to ${host.profile.label} (${host.profile.protocol}://${host.profile.hostname}:${host.profile.port}${
          host.profile.proxy?.enabled && host.profile.proxy.url
            ? ` via ${host.profile.proxy.url}`
            : ''
        }) · ${host.profile.osName} (${host.profile.arch})`,
      },
      {
        id: `hint-${host.profile.id}`,
        kind: 'sys',
        text:
          host.profile.mode === 'direct'
            ? `Direct Cockpit WebSocket PTY mode (${
                host.profile.proxy?.enabled && host.profile.proxy.url
                  ? host.profile.proxy.url.replace(/^http/, 'ws')
                  : `${host.profile.protocol === 'https' ? 'wss' : 'ws'}://${host.profile.hostname}:${host.profile.port}`
              }/cockpit/socket).`
            : 'Interactive Cockpit shell ready. Type "help" or tap a quick command below.',
      },
    ]);
    setInput('');
    setDirectStatus(null);

    if (host.profile.mode === 'direct') {
      const sock = new CockpitDirectSocket();
      socketRef.current = sock;
      sock.connect(host.profile, {
        onStatus: (st, detail) => {
          if (st === 'open') {
            channelRef.current = sock.openShellChannel(80, 24);
            setDirectStatus('WebSocket PTY open');
          } else if (st === 'error') {
            setDirectStatus(detail ?? 'Direct WebSocket unavailable — local shell fallback active');
          } else {
            setDirectStatus('WebSocket closed');
          }
        },
        onData: (_ch, data) => {
          setLines((prev) => [...prev, { id: `ws-${Date.now()}-${Math.random()}`, kind: 'out', text: data }]);
        },
      });
      return () => {
        sock.close();
        socketRef.current = null;
        channelRef.current = null;
      };
    }
  }, [host.profile]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [lines]);

  const evaluateCommand = (rawCmd: string): string => {
    const cmd = rawCmd.trim();
    if (!cmd) return '';

    if (cmd === 'help') {
      return [
        'Available commands:',
        '  uname -a             Kernel and architecture details',
        '  uptime               Host uptime and load average',
        '  free -h              Memory and swap utilization',
        '  df -h                Mounted storage volumes',
        '  podman ps            List containers on this host',
        '  systemctl --failed   Inspect failed systemd units',
        '  systemctl status     Summary of tracked units',
        '  virsh list --all     List KVM virtual machines',
        '  ip addr              Network interfaces and IPs',
        '  journalctl -n 5      Tail recent systemd journal lines',
        '  ls /etc/cockpit      List config files',
        '  cat <path>           Print file contents (e.g. cat /etc/cockpit/cockpit.conf)',
        '  clear                Clear terminal scrollback',
      ].join('\n');
    }

    if (cmd.startsWith('uname')) {
      return `Linux ${host.profile.id} ${host.profile.kernel} #1 SMP PREEMPT_DYNAMIC ${host.profile.arch} GNU/Linux`;
    }

    if (cmd === 'whoami') return host.profile.username;
    if (cmd === 'hostname') return host.profile.id;

    if (cmd === 'uptime') {
      const days = Math.floor(host.profile.uptimeSeconds / 86400);
      const hrs = Math.floor((host.profile.uptimeSeconds % 86400) / 3600);
      return ` 14:50:46 up ${days} days, ${hrs} hours,  1 user,  load average: ${host.metrics.loadAvg
        .map((n) => n.toFixed(2))
        .join(', ')}`;
    }

    if (cmd.startsWith('free')) {
      const total = (host.metrics.memTotalMb / 1024).toFixed(1);
      const used = (host.metrics.memUsedMb / 1024).toFixed(1);
      const avail = ((host.metrics.memTotalMb - host.metrics.memUsedMb) / 1024).toFixed(1);
      return [
        '               total        used        free      available',
        `Mem:           ${total}Gi       ${used}Gi       ${avail}Gi       ${avail}Gi`,
        `Swap:          ${(host.metrics.swapTotalMb / 1024).toFixed(1)}Gi       ${(host.metrics.swapUsedMb / 1024).toFixed(1)}Gi`,
      ].join('\n');
    }

    if (cmd.startsWith('df')) {
      const rows = host.storage.map((s) => {
        const pct = Math.round((s.usedGb / s.sizeGb) * 100);
        return `${s.path.padEnd(18)} ${String(s.sizeGb + 'G').padEnd(8)} ${String(s.usedGb + 'G').padEnd(8)} ${String(pct + '%').padEnd(6)} ${s.mountPoint}`;
      });
      return ['Filesystem         Size     Used     Use%   Mounted on', ...rows].join('\n');
    }

    if (cmd.startsWith('podman ps')) {
      if (host.containers.length === 0) return 'No containers found.';
      const rows = host.containers.map(
        (c) => `${c.shortId}  ${c.name.padEnd(16)} ${c.status.padEnd(9)} ${c.image}`
      );
      return ['CONTAINER ID  NAME             STATUS    IMAGE', ...rows].join('\n');
    }

    if (cmd === 'systemctl --failed') {
      const failed = host.units.filter((u) => u.activeState === 'failed');
      if (failed.length === 0) return '0 loaded units listed.';
      return failed.map((u) => `● ${u.name.padEnd(26)} loaded failed failed  ${u.description}`).join('\n');
    }

    if (cmd.startsWith('systemctl')) {
      return host.units
        .map((u) => `${u.name.padEnd(26)} ${u.activeState.padEnd(9)} (${u.subState})`)
        .join('\n');
    }

    if (cmd.startsWith('virsh')) {
      if (host.vms.length === 0) return 'No KVM virtual machines defined on this host.';
      return [
        ' Name                      State',
        '-------------------------------------',
        ...host.vms.map((v) => ` ${v.name.padEnd(25)} ${v.state}`),
      ].join('\n');
    }

    if (cmd.startsWith('ip ')) {
      return host.interfaces
        .map((i, idx) => `${idx + 1}: ${i.name}: <${i.state.toUpperCase()}> mtu ${i.mtu}\n    inet ${i.ipv4} link/ether ${i.mac}`)
        .join('\n');
    }

    if (cmd.startsWith('journalctl')) {
      return host.journal
        .slice(0, 5)
        .map((j) => `${j.timestamp} ${host.profile.id} ${j.unit}[${j.pid}]: ${j.message}`)
        .join('\n');
    }

    if (cmd.startsWith('ls')) {
      const target = cmd.split(/\s+/)[1] || '/';
      const matches = host.files.filter((f) => f.parent === target);
      if (matches.length === 0) return `ls: cannot access '${target}': No such directory in snapshot`;
      return matches.map((m) => `${m.permissions}  ${m.owner.padEnd(12)} ${m.name}`).join('\n');
    }

    if (cmd.startsWith('cat ')) {
      const target = cmd.slice(4).trim();
      const found = host.files.find((f) => f.path === target && !f.isDir);
      if (!found) return `cat: ${target}: No such file or directory`;
      return found.content ?? '';
    }

    return `bash: ${cmd.split(' ')[0]}: command not found (type "help" for available commands)`;
  };

  const runCommand = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;

    if (trimmed === 'clear') {
      setLines([]);
      setInput('');
      return;
    }

    setHistory((prev) => [trimmed, ...prev.slice(0, 29)]);
    setHistIdx(-1);

    if (host.profile.mode === 'direct' && socketRef.current && channelRef.current) {
      socketRef.current.sendChannelInput(channelRef.current, `${trimmed}\n`);
      setInput('');
      return;
    }

    const output = evaluateCommand(trimmed);
    setLines((prev) => [
      ...prev,
      { id: `c-${Date.now()}`, kind: 'cmd', text: `${prompt} ${trimmed}` },
      ...(output ? [{ id: `o-${Date.now() + 1}`, kind: 'out' as const, text: output }] : []),
    ]);
    setInput('');
  };

  const handleAccessory = (key: (typeof ACCESSORY_KEYS)[number]) => {
    if ('insert' in key && key.insert) {
      setInput((prev) => prev + key.insert);
      inputRef.current?.focus();
      return;
    }

    if (key.action === 'ctrl-c') {
      setLines((prev) => [
        ...prev,
        { id: `sig-${Date.now()}`, kind: 'cmd', text: `${prompt} ${input}^C` },
      ]);
      setInput('');
    } else if (key.action === 'tab') {
      const match = QUICK_SNIPPETS.find((s) => s.startsWith(input.trim()) && input.trim().length > 0);
      if (match) setInput(match);
    } else if (key.action === 'hist-up') {
      const nextIdx = Math.min(histIdx + 1, history.length - 1);
      if (history[nextIdx]) {
        setHistIdx(nextIdx);
        setInput(history[nextIdx]);
      }
    } else if (key.action === 'hist-down') {
      const nextIdx = histIdx - 1;
      if (nextIdx < 0) {
        setHistIdx(-1);
        setInput('');
      } else {
        setHistIdx(nextIdx);
        setInput(history[nextIdx]);
      }
    }
    inputRef.current?.focus();
  };

  return (
    <div className="flex flex-col h-[calc(100dvh-160px)] lg:h-[calc(100dvh-116px)] rounded-2xl bg-[#0B0F14] border border-slate-800 overflow-hidden">
      {/* Terminal Top Bar */}
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 bg-[#0E131B] shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-mono font-medium text-slate-200 truncate">
            {host.profile.username}@{host.profile.hostname}:{host.profile.port}
          </div>
          {directStatus && (
            <div className="text-[11px] text-amber-400 truncate">{directStatus}</div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setLines([])}
          aria-label="Clear terminal"
          className="min-h-[40px] px-3 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Clear</span>
        </button>
      </div>

      {/* Quick Snippet Strip */}
      <div className="px-3 py-2 border-b border-slate-800/80 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0 bg-[#0D1219]">
        {QUICK_SNIPPETS.map((snippet) => (
          <button
            key={snippet}
            type="button"
            onClick={() => runCommand(snippet)}
            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#151D28] hover:bg-[#1E293B] border border-slate-800 text-xs font-mono text-slate-300 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            {snippet}
          </button>
        ))}
      </div>

      {/* Scrollback Buffer */}
      <div
        ref={scrollRef}
        onClick={() => inputRef.current?.focus()}
        className="flex-1 overflow-y-auto p-4 font-mono text-xs leading-relaxed space-y-2 text-slate-200"
      >
        {lines.map((line) => (
          <pre
            key={line.id}
            className={`whitespace-pre-wrap break-words font-mono ${
              line.kind === 'sys'
                ? 'text-blue-400'
                : line.kind === 'cmd'
                ? 'text-emerald-400 font-medium'
                : 'text-slate-200'
            }`}
          >
            {line.text}
          </pre>
        ))}
      </div>

      {/* Android Accessory Key Row (Thumb-friendly terminal modifier keys) */}
      <div className="px-2.5 py-2 border-t border-slate-800 bg-[#0E131B] flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
        {ACCESSORY_KEYS.map((k) => (
          <button
            key={k.label}
            type="button"
            onClick={() => handleAccessory(k)}
            className="min-h-[40px] min-w-[44px] px-2.5 rounded-lg bg-[#18212F] hover:bg-[#223044] active:scale-95 text-xs font-mono font-medium text-slate-200 whitespace-nowrap shrink-0 transition-transform cursor-pointer"
          >
            {k.label}
          </button>
        ))}
      </div>

      {/* Command Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runCommand(input);
        }}
        className="px-3 py-2.5 border-t border-slate-800 bg-[#0B0F14] flex items-center gap-2 shrink-0"
      >
        <span className="text-xs font-mono text-emerald-400 shrink-0 hidden sm:inline">
          {prompt}
        </span>
        <span className="text-xs font-mono text-emerald-400 shrink-0 sm:hidden">$</span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Enter Linux command..."
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="flex-1 min-h-[44px] bg-transparent text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none"
        />
        <button
          type="submit"
          aria-label="Run command"
          className="min-h-[44px] min-w-[44px] rounded-xl bg-blue-600 text-white flex items-center justify-center hover:bg-blue-500 active:scale-95 transition-all cursor-pointer shrink-0"
        >
          <CornerDownLeft className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
