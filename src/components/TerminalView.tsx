import React, { useEffect, useRef, useState } from 'react';
import { CornerDownLeft, RefreshCw, Terminal as TerminalIcon, Trash2 } from 'lucide-react';
import { CockpitSocketSession, PtyHandle } from '../lib/cockpitClient';
import { ConnectionPhase, HostConnection } from '../types/cockpit';

interface TerminalViewProps {
  host: HostConnection;
  phase: ConnectionPhase;
  session: CockpitSocketSession | null;
  onReconnect: () => void;
}

const ACCESSORY_KEYS: Array<{ label: string; send: string }> = [
  { label: 'ESC', send: '\u001b' },
  { label: 'TAB', send: '\t' },
  { label: 'Ctrl+C', send: '\u0003' },
  { label: 'Ctrl+D', send: '\u0004' },
  { label: '|', send: '|' },
  { label: '/', send: '/' },
  { label: '~', send: '~' },
  { label: '-', send: '-' },
  { label: '↑', send: '\u001b[A' },
  { label: '↓', send: '\u001b[B' },
];

// Strip ANSI/OSC terminal escape codes for crisp mobile display
function stripAnsi(raw: string): string {
  return raw
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '');
}

export const TerminalView: React.FC<TerminalViewProps> = ({
  host,
  phase,
  session,
  onReconnect,
}) => {
  const [buffer, setBuffer] = useState('');
  const [lineInput, setLineInput] = useState('');
  const [ptyState, setPtyState] = useState<'idle' | 'open' | 'closed'>('idle');
  const [activeShellUser, setActiveShellUser] = useState<string>('');
  const [droppedFromRoot, setDroppedFromRoot] = useState(false);
  const [restartNonce, setRestartNonce] = useState(0);

  const ptyRef = useRef<PtyHandle | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (phase !== 'connected' || !session || !session.isOpen()) {
      setPtyState('idle');
      setActiveShellUser('');
      setDroppedFromRoot(false);
      return;
    }

    let cancelled = false;
    setBuffer('');

    session
      .resolveShellUser(host.shellUser)
      .then((info) => {
        if (!cancelled) {
          setActiveShellUser(info.user);
          setDroppedFromRoot(info.droppedFromRoot);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setActiveShellUser(host.shellUser || (host.username !== 'root' ? host.username : 'user'));
          setDroppedFromRoot(false);
        }
      });

    const handle = session.openShell(
      90,
      28,
      {
        onData: (chunk) => {
          const cleaned = stripAnsi(chunk);
          if (!cleaned) return;
          setBuffer((prev) => {
            const next = prev + cleaned;
            return next.length > 60000 ? next.slice(next.length - 50000) : next;
          });
        },
        onClose: (problem) => {
          setPtyState('closed');
          setBuffer((prev) =>
            prev + `\n[Shell closed${problem ? `: ${problem}` : ''}]\n`
          );
        },
      },
      { preferredUser: host.shellUser }
    );

    if (handle) {
      ptyRef.current = handle;
      setPtyState('open');
    }

    return () => {
      cancelled = true;
      handle?.close();
      ptyRef.current = null;
    };
  }, [phase, session, host.id, host.shellUser, host.username, restartNonce]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [buffer]);

  if (phase !== 'connected') {
    return (
      <section className="rounded-2xl bg-[#121821] border border-[#1E293B] p-6 text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-[#0B0F14] border border-[#1E293B] flex items-center justify-center text-slate-400">
          <TerminalIcon className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#E6EDF3]">Shell Disconnected</h2>
          <p className="text-sm text-slate-400">
            Connect to {host.label} to open a non-root interactive PTY over /cockpit/socket.
          </p>
        </div>
        <button
          type="button"
          onClick={onReconnect}
          className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium cursor-pointer"
        >
          Connect
        </button>
      </section>
    );
  }

  const sendLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ptyRef.current) return;
    ptyRef.current.write(`${lineInput}\n`);
    setLineInput('');
  };

  const handleAccessory = (item: (typeof ACCESSORY_KEYS)[number]) => {
    if (!ptyRef.current) return;
    if (item.label === '|' || item.label === '/' || item.label === '~' || item.label === '-') {
      setLineInput((prev) => prev + item.send);
      inputRef.current?.focus();
      return;
    }
    ptyRef.current.write(item.send);
    inputRef.current?.focus();
  };

  const displayUser =
    activeShellUser || host.shellUser || (host.username !== 'root' ? host.username : 'user');

  return (
    <div className="flex flex-col h-[calc(100dvh-152px)] lg:h-[calc(100dvh-108px)] rounded-2xl bg-[#0B0F14] border border-[#1E293B] overflow-hidden">
      {/* Terminal Header */}
      <div className="px-4 py-2.5 border-b border-[#1E293B] bg-[#0E131B] flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-mono font-medium text-slate-200 truncate">
            {displayUser}@{host.hostname}:{host.port}
          </div>
          <div className="text-[11px] font-mono text-slate-400 truncate">
            {ptyState === 'open'
              ? droppedFromRoot
                ? 'Non-root user shell · use sudo if needed'
                : 'User shell active'
              : 'PTY closed'}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setRestartNonce((n) => n + 1)}
            aria-label="Restart shell session"
            className="min-h-[38px] px-2.5 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Restart</span>
          </button>
          <button
            type="button"
            onClick={() => setBuffer('')}
            aria-label="Clear scrollback"
            className="min-h-[38px] px-2.5 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear</span>
          </button>
        </div>
      </div>

      {/* Live PTY Output */}
      <div
        ref={scrollRef}
        onClick={() => inputRef.current?.focus()}
        className="flex-1 overflow-y-auto p-4 font-mono text-xs leading-relaxed text-slate-200"
      >
        <pre className="whitespace-pre-wrap break-words font-mono">
          {buffer || 'Opening PTY session...'}
        </pre>
      </div>

      {/* Android Accessory Keys */}
      <div className="px-2.5 py-2 border-t border-[#1E293B] bg-[#0E131B] flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
        {ACCESSORY_KEYS.map((key) => (
          <button
            key={key.label}
            type="button"
            onClick={() => handleAccessory(key)}
            className="min-h-[40px] min-w-[44px] px-2.5 rounded-lg bg-[#161F2D] hover:bg-[#1E293B] active:scale-95 text-xs font-mono font-medium text-slate-200 whitespace-nowrap shrink-0 transition-transform cursor-pointer"
          >
            {key.label}
          </button>
        ))}
      </div>

      {/* Direct Line Input */}
      <form
        onSubmit={sendLine}
        className="px-3 py-2 border-t border-[#1E293B] bg-[#0B0F14] flex items-center gap-2 shrink-0"
      >
        <span className="text-xs font-mono text-emerald-400 shrink-0">$</span>
        <input
          ref={inputRef}
          type="text"
          value={lineInput}
          onChange={(e) => setLineInput(e.target.value)}
          placeholder="Send command to PTY..."
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="flex-1 min-h-[44px] bg-transparent text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none"
        />
        <button
          type="submit"
          aria-label="Send command"
          className="min-h-[44px] min-w-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
        >
          <CornerDownLeft className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
