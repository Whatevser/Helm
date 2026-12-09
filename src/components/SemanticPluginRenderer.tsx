import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Copy,
  Globe,
  Info,
  Search,
  X,
} from 'lucide-react';
import {
  SemanticButton,
  SemanticField,
  SemanticPluginAction,
  SemanticPluginSnapshot,
  SemanticTableSection,
  SemanticTone,
} from '../types/semanticPlugin';
import { BottomSheet } from './BottomSheet';

interface SemanticPluginRendererProps {
  snapshot: SemanticPluginSnapshot | null;
  pluginLabel: string;
  onAction: (action: SemanticPluginAction) => void;
  onSwitchToWebView: () => void;
}

function toneTextClass(tone?: SemanticTone): string {
  switch (tone) {
    case 'success':
      return 'text-emerald-400';
    case 'warning':
      return 'text-amber-400';
    case 'error':
      return 'text-rose-400';
    default:
      return 'text-slate-300';
  }
}

function toneDotClass(tone?: SemanticTone): string {
  switch (tone) {
    case 'success':
      return 'bg-emerald-400';
    case 'warning':
      return 'bg-amber-400';
    case 'error':
      return 'bg-rose-400';
    default:
      return 'bg-slate-400';
  }
}

function buttonClasses(btn: SemanticButton, compact?: boolean): string {
  const base = compact
    ? 'min-h-[38px] px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap'
    : 'min-h-[44px] px-3.5 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap';

  if (btn.variant === 'primary') {
    return `${base} bg-blue-600 hover:bg-blue-500 text-white`;
  }
  if (btn.variant === 'danger') {
    return `${base} bg-rose-950/50 border border-rose-800/70 text-rose-300 hover:bg-rose-950/80`;
  }
  if (btn.active) {
    return `${base} bg-[#1E293B] border border-blue-500/60 text-white`;
  }
  return `${base} bg-[#0B0F14] border border-[#1E293B] text-slate-200 hover:bg-[#192230]`;
}

const BufferedField: React.FC<{
  field: SemanticField;
  onAction: (action: SemanticPluginAction) => void;
}> = ({ field, onAction }) => {
  const [draft, setDraft] = useState(field.value ?? '');
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(field.value ?? '');
    }
  }, [field.value, focused]);

  if (field.kind === 'toggle') {
    return (
      <div className="flex items-center justify-between gap-3 py-1">
        <div className="min-w-0">
          <div className="text-sm font-medium text-[#E6EDF3]">{field.label || 'Toggle'}</div>
          {field.hint && <p className="text-xs text-slate-400 mt-0.5">{field.hint}</p>}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(field.checked)}
          disabled={field.disabled}
          onClick={() =>
            onAction({ type: 'setChecked', id: field.id, checked: !field.checked })
          }
          className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 disabled:opacity-40 cursor-pointer ${
            field.checked ? 'bg-blue-600' : 'bg-[#0B0F14] border border-[#1E293B]'
          }`}
        >
          <span
            className={`block w-5 h-5 rounded-full bg-white transition-transform ${
              field.checked ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>
    );
  }

  if (field.kind === 'select') {
    return (
      <label className="block space-y-1.5">
        {field.label && <span className="text-xs font-medium text-slate-300">{field.label}</span>}
        <select
          value={field.value ?? ''}
          disabled={field.disabled}
          onChange={(e) => onAction({ type: 'setValue', id: field.id, value: e.target.value })}
          className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm text-[#E6EDF3] focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
        >
          {(field.options ?? []).map((opt) => (
            <option key={opt.value} value={opt.value} className="bg-[#0B0F14] text-[#E6EDF3]">
              {opt.label}
            </option>
          ))}
        </select>
        {field.hint && <p className="text-xs text-slate-400">{field.hint}</p>}
      </label>
    );
  }

  if (field.kind === 'textarea') {
    return (
      <label className="block space-y-1.5">
        {field.label && <span className="text-xs font-medium text-slate-300">{field.label}</span>}
        <textarea
          rows={3}
          value={draft}
          disabled={field.disabled}
          placeholder={field.placeholder}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            const next = e.target.value;
            setDraft(next);
            onAction({ type: 'setValue', id: field.id, value: next });
          }}
          className="w-full p-3 rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm font-mono text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
        />
        {field.hint && <p className="text-xs text-slate-400">{field.hint}</p>}
      </label>
    );
  }

  return (
    <label className="block space-y-1.5">
      {field.label && field.kind !== 'search' && (
        <span className="text-xs font-medium text-slate-300">{field.label}</span>
      )}
      <div className="relative">
        {field.kind === 'search' && (
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        )}
        <input
          type={field.kind === 'password' ? 'password' : field.kind === 'number' ? 'number' : field.kind === 'search' ? 'search' : 'text'}
          value={draft}
          disabled={field.disabled}
          placeholder={field.placeholder || field.label || ''}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            const next = e.target.value;
            setDraft(next);
            onAction({ type: 'setValue', id: field.id, value: next });
          }}
          className={`w-full min-h-[44px] ${
            field.kind === 'search' ? 'pl-10 pr-3.5' : 'px-3.5'
          } rounded-xl bg-[#0B0F14] border border-[#1E293B] text-sm text-[#E6EDF3] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50`}
        />
      </div>
      {field.hint && <p className="text-xs text-slate-400">{field.hint}</p>}
    </label>
  );
};

const LogPanel: React.FC<{ text: string }> = ({ text }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="rounded-2xl bg-[#080B10] border border-[#1E293B] overflow-hidden">
      <div className="px-3.5 py-2 border-b border-[#1E293B] flex items-center justify-between">
        <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
          Output
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="min-h-[32px] px-2.5 rounded-lg text-xs text-slate-300 hover:bg-[#192230] inline-flex items-center gap-1.5 cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 text-xs font-mono text-slate-200 overflow-x-auto max-h-72 leading-relaxed whitespace-pre-wrap break-words">
        {text}
      </pre>
    </div>
  );
};

const TableCardsSection: React.FC<{
  section: SemanticTableSection;
  onAction: (action: SemanticPluginAction) => void;
}> = ({ section, onAction }) => {
  if (section.rows.length === 0) {
    return (
      <div className="rounded-2xl bg-[#121821] border border-[#1E293B] p-6 text-center text-sm text-slate-400">
        {section.emptyText || 'No items found.'}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {section.rows.map((row) => (
        <article
          key={row.id}
          className="rounded-2xl bg-[#121821] border border-[#1E293B] p-4 space-y-3"
        >
          {/* Card Header */}
          <div className="flex items-start justify-between gap-3">
            <div
              className={`min-w-0 flex-1 ${row.rowClickId ? 'cursor-pointer' : ''}`}
              onClick={() => {
                if (row.rowClickId) onAction({ type: 'click', id: row.rowClickId });
              }}
            >
              <div className="flex items-center gap-1.5">
                <h3 className="text-sm font-semibold text-[#E6EDF3] truncate">{row.title}</h3>
                {row.rowClickId && <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />}
              </div>
              {row.subtitle && (
                <p className="mt-0.5 text-xs font-mono text-slate-400 truncate">{row.subtitle}</p>
              )}
            </div>

            {row.status && (
              <div
                className={`inline-flex items-center gap-1.5 text-xs font-medium shrink-0 ${toneTextClass(
                  row.statusTone
                )}`}
              >
                <span className={`w-2 h-2 rounded-full ${toneDotClass(row.statusTone)}`} />
                <span className="truncate max-w-[120px]">{row.status}</span>
              </div>
            )}
          </div>

          {/* Structured Key-Value Metadata */}
          {row.fields.length > 0 && (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 pt-2 border-t border-[#1E293B]/80">
              {row.fields.map((f, idx) => (
                <div key={`${row.id}-f-${idx}`} className="min-w-0">
                  <dt className="text-[11px] text-slate-500 truncate">{f.label}</dt>
                  <dd className="text-xs font-mono text-slate-200 truncate">{f.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {/* Row Toggles */}
          {row.toggles.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-[#1E293B]/80">
              {row.toggles.map((tg) => (
                <div key={tg.id} className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-300">{tg.label}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={tg.checked}
                    disabled={tg.disabled}
                    onClick={() =>
                      onAction({ type: 'setChecked', id: tg.id, checked: !tg.checked })
                    }
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors disabled:opacity-40 cursor-pointer ${
                      tg.checked ? 'bg-blue-600' : 'bg-[#0B0F14] border border-[#1E293B]'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        tg.checked ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Row Action Buttons */}
          {row.actions.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-2 border-t border-[#1E293B]/80">
              {row.actions.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  disabled={btn.disabled}
                  onClick={() => onAction({ type: 'click', id: btn.id })}
                  className={buttonClasses(btn, true)}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          )}
        </article>
      ))}
    </div>
  );
};

export const SemanticPluginRenderer: React.FC<SemanticPluginRendererProps> = ({
  snapshot,
  pluginLabel,
  onAction,
  onSwitchToWebView,
}) => {
  if (!snapshot || snapshot.loading) {
    return (
      <div className="space-y-4 py-6">
        <div className="rounded-2xl bg-[#121821] border border-[#1E293B] p-5 space-y-3 animate-pulse">
          <div className="h-4 w-36 bg-[#1E293B] rounded" />
          <div className="h-3 w-56 bg-[#1E293B]/70 rounded" />
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="h-16 bg-[#0B0F14] rounded-xl" />
            <div className="h-16 bg-[#0B0F14] rounded-xl" />
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 px-1">
          <p className="text-xs text-slate-400">
            Loading {pluginLabel} via Cockpit bridge...
          </p>
          <button
            type="button"
            onClick={onSwitchToWebView}
            className="min-h-[36px] px-3 rounded-lg bg-[#121821] border border-[#1E293B] text-xs font-medium text-blue-400 hover:bg-[#192230] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Live WebView</span>
          </button>
        </div>
      </div>
    );
  }

  const hasContent =
    snapshot.tabs.length > 0 ||
    snapshot.alerts.length > 0 ||
    snapshot.toolbar.searches.length > 0 ||
    snapshot.toolbar.filterGroups.length > 0 ||
    snapshot.toolbar.actions.length > 0 ||
    snapshot.sections.length > 0;

  return (
    <div className="space-y-4 pb-24">
      {/* Complex Interactive Widget Notice */}
      {snapshot.hasComplexWidgets && (
        <div className="rounded-xl bg-blue-950/30 border border-blue-800/60 px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-blue-200 min-w-0">
            <Info className="w-4 h-4 text-blue-400 shrink-0" />
            <span className="truncate">Interactive canvas or terminal view detected</span>
          </div>
          <button
            type="button"
            onClick={onSwitchToWebView}
            className="min-h-[34px] px-3 rounded-lg bg-blue-600 text-white text-xs font-medium shrink-0 cursor-pointer"
          >
            Open WebView
          </button>
        </div>
      )}

      {/* Horizontal Native Tab Strip */}
      {snapshot.tabs.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
          {snapshot.tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              disabled={tab.disabled}
              onClick={() => onAction({ type: 'click', id: tab.id })}
              className={`min-h-[42px] px-3.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors shrink-0 cursor-pointer ${
                tab.active
                  ? 'bg-blue-600 text-white'
                  : 'bg-[#121821] border border-[#1E293B] text-slate-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* Alerts / Notices */}
      {snapshot.alerts.map((al) => (
        <div
          key={al.id}
          className={`rounded-xl p-3.5 border flex items-start justify-between gap-3 text-xs ${
            al.severity === 'error'
              ? 'bg-rose-950/35 border-rose-800/70 text-rose-200'
              : al.severity === 'warning'
              ? 'bg-amber-950/35 border-amber-800/70 text-amber-200'
              : al.severity === 'success'
              ? 'bg-emerald-950/35 border-emerald-800/70 text-emerald-200'
              : 'bg-[#121821] border-[#1E293B] text-slate-200'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 opacity-80" />
            <p className="leading-relaxed">{al.text}</p>
          </div>
          {al.dismissId && (
            <button
              type="button"
              aria-label="Dismiss alert"
              onClick={() => onAction({ type: 'click', id: al.dismissId as string })}
              className="min-h-[32px] min-w-[32px] rounded-lg flex items-center justify-center hover:bg-white/10 shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      ))}

      {/* Toolbar: Search, Filter Groups, Primary Actions */}
      {(snapshot.toolbar.searches.length > 0 ||
        snapshot.toolbar.filterGroups.length > 0 ||
        snapshot.toolbar.actions.length > 0) && (
        <div className="space-y-2.5">
          {snapshot.toolbar.searches.map((sf) => (
            <BufferedField key={sf.id} field={sf} onAction={onAction} />
          ))}

          {snapshot.toolbar.filterGroups.map((grp) => (
            <div
              key={grp.id}
              className="flex items-center gap-1 p-1 rounded-xl bg-[#121821] border border-[#1E293B] overflow-x-auto"
            >
              {grp.items.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  disabled={btn.disabled}
                  onClick={() => onAction({ type: 'click', id: btn.id })}
                  className={`flex-1 min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    btn.active
                      ? 'bg-[#1E293B] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          ))}

          {snapshot.toolbar.actions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {snapshot.toolbar.actions.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  disabled={btn.disabled}
                  onClick={() => onAction({ type: 'click', id: btn.id })}
                  className={buttonClasses(btn)}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Semantic Content Sections */}
      {snapshot.sections.map((sec) => {
        if (sec.type === 'metrics') {
          return (
            <div key={sec.id} className="grid grid-cols-2 gap-2.5">
              {sec.items.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl bg-[#121821] border border-[#1E293B] p-3.5 space-y-1"
                >
                  <div className="text-[11px] font-medium text-slate-400 truncate">
                    {item.label}
                  </div>
                  <div
                    className={`text-lg font-bold font-mono tabular-nums truncate ${toneTextClass(
                      item.tone
                    )}`}
                  >
                    {item.value || '—'}
                  </div>
                  {item.detail && (
                    <div className="text-[11px] text-slate-400 truncate">{item.detail}</div>
                  )}
                </div>
              ))}
            </div>
          );
        }

        if (sec.type === 'table') {
          return <TableCardsSection key={sec.id} section={sec} onAction={onAction} />;
        }

        if (sec.type === 'card') {
          return (
            <section
              key={sec.id}
              className="rounded-2xl bg-[#121821] border border-[#1E293B] p-4 space-y-3"
            >
              <h3 className="text-sm font-semibold text-[#E6EDF3]">{sec.title}</h3>
              {sec.lines.length > 0 && (
                <div className="space-y-1 text-xs text-slate-300 leading-relaxed">
                  {sec.lines.map((line, i) => (
                    <p key={i}>{line}</p>
                  ))}
                </div>
              )}
              {sec.actions.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {sec.actions.map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      disabled={btn.disabled}
                      onClick={() => onAction({ type: 'click', id: btn.id })}
                      className={buttonClasses(btn, true)}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              )}
            </section>
          );
        }

        if (sec.type === 'form') {
          return (
            <section
              key={sec.id}
              className="rounded-2xl bg-[#121821] border border-[#1E293B] p-4 space-y-4"
            >
              {sec.title && <h3 className="text-sm font-semibold text-[#E6EDF3]">{sec.title}</h3>}
              <div className="space-y-3.5">
                {sec.fields.map((field) => (
                  <BufferedField key={field.id} field={field} onAction={onAction} />
                ))}
              </div>
              {sec.actions.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-[#1E293B]">
                  {sec.actions.map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      disabled={btn.disabled}
                      onClick={() => onAction({ type: 'click', id: btn.id })}
                      className={buttonClasses(btn)}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              )}
            </section>
          );
        }

        if (sec.type === 'progress') {
          return (
            <div
              key={sec.id}
              className="rounded-2xl bg-[#121821] border border-[#1E293B] p-4 space-y-2"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 truncate">{sec.label || 'Progress'}</span>
                <span className="font-mono tabular-nums text-blue-400">{sec.value}%</span>
              </div>
              <div className="h-2 rounded-full bg-[#0B0F14] overflow-hidden">
                <div
                  className="h-full rounded-full bg-blue-500 transition-all"
                  style={{ width: `${sec.value}%` }}
                />
              </div>
            </div>
          );
        }

        if (sec.type === 'log') {
          return <LogPanel key={sec.id} text={sec.text} />;
        }

        return null;
      })}

      {/* Fallback CTA if plugin DOM rendered custom non-semantic markup */}
      {!hasContent && (
        <div className="rounded-2xl bg-[#121821] border border-[#1E293B] p-6 text-center space-y-3">
          <p className="text-sm text-slate-300">
            This view uses custom markup that didn&apos;t expose standard tables or controls.
          </p>
          <button
            type="button"
            onClick={onSwitchToWebView}
            className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <Globe className="w-4 h-4" />
            <span>Switch to Live WebView</span>
          </button>
        </div>
      )}

      {/* Active Plugin Dialog -> Native Bottom Sheet */}
      <BottomSheet
        open={Boolean(snapshot.modal)}
        onClose={() => {
          if (snapshot.modal?.closeId) {
            onAction({ type: 'click', id: snapshot.modal.closeId });
          } else {
            const cancelBtn = snapshot.modal?.actions.find((a) =>
              /cancel|close|dismiss/i.test(a.label)
            );
            if (cancelBtn) onAction({ type: 'click', id: cancelBtn.id });
          }
        }}
        title={snapshot.modal?.title || 'Dialog'}
      >
        {snapshot.modal && (
          <div className="space-y-4">
            {snapshot.modal.paragraphs.map((p, idx) => (
              <p key={idx} className="text-xs text-slate-300 leading-relaxed">
                {p}
              </p>
            ))}

            {snapshot.modal.fields.length > 0 && (
              <div className="space-y-3">
                {snapshot.modal.fields.map((field) => (
                  <BufferedField key={field.id} field={field} onAction={onAction} />
                ))}
              </div>
            )}

            {snapshot.modal.tables.map((tbl) => (
              <TableCardsSection key={tbl.id} section={tbl} onAction={onAction} />
            ))}

            {snapshot.modal.logs.map((logText, idx) => (
              <LogPanel key={idx} text={logText} />
            ))}

            {snapshot.modal.actions.length > 0 && (
              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#1E293B]">
                {snapshot.modal.actions.map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    disabled={btn.disabled}
                    onClick={() => onAction({ type: 'click', id: btn.id })}
                    className={buttonClasses(btn)}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </BottomSheet>

      {/* Open Plugin Dropdown / Kebab Menu -> Native Action Sheet */}
      <BottomSheet
        open={Boolean(snapshot.openMenu && !snapshot.modal)}
        onClose={() => onAction({ type: 'refreshSnapshot' })}
        title="Actions"
      >
        {snapshot.openMenu && (
          <div className="divide-y divide-[#1E293B]">
            {snapshot.openMenu.items.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={item.disabled}
                onClick={() => onAction({ type: 'click', id: item.id })}
                className={`w-full min-h-[50px] px-2 text-left text-sm font-medium flex items-center justify-between cursor-pointer disabled:opacity-40 ${
                  item.variant === 'danger' ? 'text-rose-400' : 'text-[#E6EDF3]'
                }`}
              >
                <span>{item.label}</span>
                <ChevronRight className="w-4 h-4 text-slate-500" />
              </button>
            ))}
          </div>
        )}
      </BottomSheet>
    </div>
  );
};
