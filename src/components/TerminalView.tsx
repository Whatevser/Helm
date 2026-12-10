import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  CornerDownLeft,
  RefreshCw,
  Terminal as TerminalIcon,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { CockpitSocketSession, PtyHandle } from '../lib/cockpitClient';
import {
  clearNativeShellNotification,
  updateNativeShellNotification,
} from '../lib/pluginRuntime';
import { ConnectionPhase, HostConnection } from '../types/cockpit';
import { BottomSheet } from './BottomSheet';

interface TerminalViewProps {
  host: HostConnection;
  phase: ConnectionPhase;
  session: CockpitSocketSession | null;
  onReconnect: () => void;
  onChangeShellUser?: (username: string) => void;
  onCloseShell?: () => void;
  onShellActiveChange?: (active: boolean) => void;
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
    .replace(/\u001b[@-Z\\-_]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '');
}

function buildShellNotificationPreview(
  buffer: string,
  lastCommand: string
): { summary: string; preview: string } {
  const cleanLines = buffer
    .split('\n')
    .map((line) => line.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trimEnd())
    .filter((line) => line.trim().length > 0);

  const recent = cleanLines
    .slice(-6)
    .map((line) => (line.length > 96 ? `${line.slice(0, 93)}...` : line));

  const latestLine = recent[recent.length - 1] || '';
  const trimmedCmd = lastCommand.trim();

  const summary = latestLine
    ? trimmedCmd && !latestLine.includes(trimmedCmd)
      ? `${trimmedCmd} · ${latestLine}`
      : latestLine
    : trimmedCmd
    ? `Running: ${trimmedCmd}`
    : 'Interactive shell ready';

  const previewLines =
    recent.length > 0
      ? recent
      : [trimmedCmd ? `$ ${trimmedCmd}` : 'Interactive shell session active'];

  return {
    summary: summary.length > 100 ? `${summary.slice(0, 97)}...` : summary,
    preview: previewLines.join('\n'),
  };
}

export const TerminalView: React.FC<TerminalViewProps> = ({
  host,
  phase,
  session,
  onReconnect,
  onChangeShellUser,
  onCloseShell,
  onShellActiveChange,
}) => {
  const [buffer, setBuffer] = useState('');
  const [lineInput, setLineInput] = useState('');
  const [lastCommand, setLastCommand] = useState('');
  const [ptyState, setPtyState] = useState<'idle' | 'open' | 'closed'>('idle');
  const [activeShellUser, setActiveShellUser] = useState<string>('');
  const [activeShellUid, setActiveShellUid] = useState<number | null>(null);
  const [droppedFromRoot, setDroppedFromRoot] = useState(false);
  const [availableUsers, setAvailableUsers] = useState<
    Array<{ username: string; uid: number; shell: string }>
  >([]);
  const [userPickerOpen, setUserPickerOpen] = useState(false);
  const [restartNonce, setRestartNonce] = useState(0);

  const ptyRef = useRef<PtyHandle | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const notifTimerRef = useRef<number | null>(null);
  const lastNotifSentRef = useRef<number>(0);

  useEffect(() => {
    if (phase !== 'connected' || !session || !session.isOpen()) {
      setPtyState('idle');
      setActiveShellUser('');
      setActiveShellUid(null);
      setDroppedFromRoot(false);
      setAvailableUsers([]);
      return;
    }

    let cancelled = false;
    setBuffer('');

    const loginHint = host.username && host.username !== 'root' ? host.username : undefined;

    session
      .resolveShellUser(host.shellUser, loginHint)
      .then((info) => {
        if (!cancelled) {
          setActiveShellUser(info.user);
          setActiveShellUid(info.uid);
          setDroppedFromRoot(info.droppedFromRoot);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setActiveShellUser(host.shellUser || loginHint || 'user');
          setActiveShellUid(null);
          setDroppedFromRoot(false);
        }
      });

    session
      .listNonRootUsers()
      .then((list) => {
        if (!cancelled) {
          setAvailableUsers(list);
        }
      })
      .catch(() => {});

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
      { preferredUser: host.shellUser, loginHint }
    );

    if (handle) {
      ptyRef.current = handle;
      setPtyState('open');
    }

    return () => {
      cancelled = true;
      handle?.close();
      ptyRef.current = null;
      clearNativeShellNotification();
    };
  }, [phase, session, host.id, host.shellUser, host.username, restartNonce]);

  useEffect(() => {
    const isOpen = phase === 'connected' && ptyState === 'open';
    onShellActiveChange?.(isOpen);
    return () => {
      onShellActiveChange?.(false);
    };
  }, [phase, ptyState, onShellActiveChange]);

  const resolvedUserForNotif =
    activeShellUser || host.shellUser || (host.username !== 'root' ? host.username : 'user');

  // Stream throttled multi-line terminal preview to the Android Shell notification
  useEffect(() => {
    const isOpen = phase === 'connected' && ptyState === 'open';
    if (!isOpen) {
      if (notifTimerRef.current !== null) {
        window.clearTimeout(notifTimerRef.current);
        notifTimerRef.current = null;
      }
      clearNativeShellNotification();
      return;
    }

    const title = `Shell · ${resolvedUserForNotif}@${host.label}`;
    const pushNow = () => {
      notifTimerRef.current = null;
      lastNotifSentRef.current = Date.now();
      const { summary, preview } = buildShellNotificationPreview(buffer, lastCommand);
      updateNativeShellNotification(title, summary, preview);
    };

    const elapsed = Date.now() - lastNotifSentRef.current;
    if (elapsed >= 600) {
      pushNow();
    } else if (notifTimerRef.current === null) {
      notifTimerRef.current = window.setTimeout(pushNow, 600 - elapsed);
    }

    return () => {
      if (notifTimerRef.current !== null) {
        window.clearTimeout(notifTimerRef.current);
        notifTimerRef.current = null;
      }
    };
  }, [phase, ptyState, buffer, lastCommand, resolvedUserForNotif, host.label]);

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
    if (lineInput.trim()) {
      setLastCommand(lineInput.trim());
    }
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
  const canSwitchUser = droppedFromRoot && availableUsers.length > 0 && Boolean(onChangeShellUser);

  return (
    <div className="flex flex-col h-[calc(100dvh-152px)] lg:h-[calc(100dvh-108px)] rounded-2xl bg-[#0B0F14] border border-[#1E293B] overflow-hidden">
      {/* Terminal Header */}
      <div className="px-4 py-2.5 border-b border-[#1E293B] bg-[#0E131B] flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          {canSwitchUser ? (
            <button
              type="button"
              onClick={() => setUserPickerOpen(true)}
              className="inline-flex items-center gap-1.5 text-xs font-mono font-medium text-slate-200 hover:text-white truncate max-w-full cursor-pointer"
            >
              <span className="truncate">
                {displayUser}@{host.hostname}:{host.port}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>
          ) : (
            <div className="text-xs font-mono font-medium text-slate-200 truncate">
              {displayUser}@{host.hostname}:{host.port}
            </div>
          )}
          <div className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
            {ptyState === 'open'
              ? activeShellUid !== null
                ? `uid=${activeShellUid} · non-root shell${droppedFromRoot ? ' · tap user to switch' : ''}`
                : 'Non-root shell active'
              : 'PTY closed'}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setLastCommand('');
              setRestartNonce((n) => n + 1);
            }}
            aria-label="Restart shell session"
            className="min-h-[38px] px-2.5 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Restart</span>
          </button>
          <button
            type="button"
            onClick={() => setBuffer('')}
            aria-label="Clear scrollback"
            className="min-h-[38px] px-2.5 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Clear</span>
          </button>
          {onCloseShell && (
            <button
              type="button"
              onClick={() => {
                ptyRef.current?.close();
                clearNativeShellNotification();
                onCloseShell();
              }}
              aria-label="Close shell session"
              className="min-h-[38px] px-2.5 rounded-lg text-xs text-slate-400 hover:text-rose-300 hover:bg-rose-950/50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Close</span>
            </button>
          )}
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

      <BottomSheet
        open={userPickerOpen}
        onClose={() => setUserPickerOpen(false)}
        title="Shell User"
        subtitle="Choose which non-root Linux account opens in Shell"
      >
        <div className="space-y-1.5">
          {availableUsers.map((u) => {
            const selected = u.username === displayUser;
            return (
              <button
                key={u.username}
                type="button"
                onClick={() => {
                  onChangeShellUser?.(u.username);
                  setUserPickerOpen(false);
                }}
                className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                  selected
                    ? 'bg-blue-950/40 border-blue-500/60 text-white'
                    : 'bg-[#0B0F14] border-[#1E293B] text-slate-200 hover:bg-[#161F2C]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <User className="w-4 h-4 text-slate-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-mono font-medium truncate">{u.username}</div>
                    <div className="text-xs font-mono tabular-nums text-slate-400 truncate">
                      uid {u.uid} · {u.shell}
                    </div>
                  </div>
                </div>
                {selected && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
              </button>
            );
          })}
        </div>
      </BottomSheet>
    </div>
  );
};
