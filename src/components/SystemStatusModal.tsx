import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Headphones,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import type { NavModule } from '../types/crm';

export type HealthLevel = 'green' | 'yellow' | 'red';

export interface SystemCheckItem {
  id: string;
  name: string;
  category: string;
  status: HealthLevel;
  summary: string;
  reasons: string[];
  metric?: string;
  actionLabel?: string;
  actionTarget?: NavModule | 'audio_check' | 'reconnect_google';
}

interface SystemStatusModalProps {
  checks: SystemCheckItem[];
  lastCheckedAt: string | null;
  isChecking: boolean;
  onRerunChecks: () => void;
  onOpenAudioCheck: () => void;
  onNavigate: (mod: NavModule) => void;
  onReconnectGoogle: () => void;
  onClose: () => void;
}

export function computeOverallHealth(checks: SystemCheckItem[]): {
  level: HealthLevel;
  greenCount: number;
  yellowCount: number;
  redCount: number;
  headline: string;
} {
  let greenCount = 0;
  let yellowCount = 0;
  let redCount = 0;
  for (const c of checks) {
    if (c.status === 'green') greenCount++;
    else if (c.status === 'yellow') yellowCount++;
    else redCount++;
  }
  if (redCount > 0) {
    return {
      level: 'red',
      greenCount,
      yellowCount,
      redCount,
      headline: `${redCount} system ${redCount === 1 ? 'issue' : 'issues'} detected`,
    };
  }
  if (yellowCount > 0) {
    return {
      level: 'yellow',
      greenCount,
      yellowCount,
      redCount,
      headline: `${yellowCount} system ${yellowCount === 1 ? 'warning' : 'warnings'} — action recommended`,
    };
  }
  return {
    level: 'green',
    greenCount,
    yellowCount,
    redCount,
    headline: 'All systems operational',
  };
}

export function StatusDot({ level, size = 'sm' }: { level: HealthLevel; size?: 'sm' | 'md' }) {
  const cls = size === 'md' ? 'h-3 w-3' : 'h-2.5 w-2.5';
  const color =
    level === 'green'
      ? 'bg-[#00e887] shadow-[0_0_10px_rgba(0,232,135,0.75)]'
      : level === 'yellow'
        ? 'bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.75)]'
        : 'bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.75)]';
  return <span className={`inline-block rounded-full shrink-0 ${cls} ${color}`} />;
}

export function SystemStatusModal({
  checks,
  lastCheckedAt,
  isChecking,
  onRerunChecks,
  onOpenAudioCheck,
  onNavigate,
  onReconnectGoogle,
  onClose,
}: SystemStatusModalProps) {
  const overall = computeOverallHealth(checks);
  const issues = checks.filter((c) => c.status !== 'green');

  const bannerClasses =
    overall.level === 'green'
      ? 'border-emerald-500/40 bg-emerald-500/10'
      : overall.level === 'yellow'
        ? 'border-amber-500/45 bg-amber-500/10'
        : 'border-red-500/45 bg-red-500/10';

  const statusBadge = (level: HealthLevel) => {
    if (level === 'green') {
      return (
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#00e887]">
          <CheckCircle2 className="h-3.5 w-3.5" />
          GREEN
        </span>
      );
    }
    if (level === 'yellow') {
      return (
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-amber-300">
          <AlertTriangle className="h-3.5 w-3.5" />
          YELLOW
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-red-300">
        <XCircle className="h-3.5 w-3.5" />
        RED
      </span>
    );
  };

  const handleAction = (item: SystemCheckItem) => {
    if (!item.actionTarget) return;
    if (item.actionTarget === 'audio_check') {
      onOpenAudioCheck();
    } else if (item.actionTarget === 'reconnect_google') {
      onReconnectGoogle();
    } else {
      onNavigate(item.actionTarget);
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="omni-surface-3d rounded-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden border border-emerald-500/25">
        {/* Header */}
        <div className="px-6 py-4 border-b border-emerald-500/15 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Activity className="h-5 w-5 text-[#00e887]" />
            <div>
              <h2 className="text-lg font-semibold text-[#eefbf4]">All Systems Status</h2>
              <p className="text-xs text-[#98b4a6]">
                Real-time diagnostics across database, server AI, telecom, compliance, chat, and audio hardware.
                {lastCheckedAt && (
                  <span className="ml-2 font-mono text-[11px] text-[#79998a]">
                    Checked {new Date(lastCheckedAt).toLocaleTimeString()}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAudioCheck}
              className="omni-btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Headphones className="h-3.5 w-3.5 text-[#00e887]" />
              <span>Test Audio & Mic</span>
            </button>
            <button
              type="button"
              onClick={onRerunChecks}
              disabled={isChecking}
              className="omni-btn-primary rounded-xl px-3.5 py-2 text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
              <span>{isChecking ? 'Checking...' : 'Re-run Checks'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="omni-btn-secondary rounded-xl p-2 text-[#98b4a6] hover:text-[#eefbf4] cursor-pointer"
              aria-label="Close system status"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto omni-scrollbar p-6 space-y-5">
          {/* Overall Status Summary */}
          <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-4 ${bannerClasses}`}>
            <div className="flex items-center gap-3">
              <StatusDot level={overall.level} size="md" />
              <div>
                <div className="text-sm font-semibold text-[#eefbf4]">{overall.headline}</div>
                <div className="text-xs text-[#b5d6c5] mt-0.5">
                  {overall.level === 'green'
                    ? 'Every monitored service, permission, and connection passed health checks.'
                    : 'Review the flagged Yellow/Red items below for the exact reason and recommended fix.'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-4 font-mono text-xs omni-tabular">
              <span className="text-[#00e887]">{overall.greenCount} Green</span>
              <span className="text-amber-300">{overall.yellowCount} Yellow</span>
              <span className="text-red-300">{overall.redCount} Red</span>
            </div>
          </div>

          {/* Highlighted Issues & Reasons */}
          {issues.length > 0 && (
            <div className="rounded-2xl bg-black/40 border border-amber-500/20 p-4 space-y-2.5">
              <div className="text-xs font-semibold text-[#eefbf4]">
                Why items are Yellow or Red ({issues.length})
              </div>
              <div className="space-y-2">
                {issues.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-start justify-between gap-2 text-xs border-b border-white/5 pb-2 last:border-b-0 last:pb-0"
                  >
                    <div className="min-w-0 flex-1">
                      <span
                        className={`font-semibold mr-2 ${
                          item.status === 'red' ? 'text-red-300' : 'text-amber-300'
                        }`}
                      >
                        [{item.status.toUpperCase()}] {item.name}:
                      </span>
                      <span className="text-[#d1fae5]">
                        {item.reasons.length > 0 ? item.reasons.join(' ') : item.summary}
                      </span>
                    </div>
                    {item.actionLabel && item.actionTarget && (
                      <button
                        type="button"
                        onClick={() => handleAction(item)}
                        className="text-[11px] font-medium text-[#00e887] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        {item.actionLabel}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Individual Subsystem Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {checks.map((item) => (
              <div
                key={item.id}
                className={`rounded-2xl border p-4 space-y-2 ${
                  item.status === 'green'
                    ? 'border-emerald-500/18 bg-[#08100d]'
                    : item.status === 'yellow'
                      ? 'border-amber-500/35 bg-[#151107]'
                      : 'border-red-500/40 bg-[#170909]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-[#79998a]">
                      {item.category}
                    </div>
                    <div className="text-sm font-semibold text-[#eefbf4] truncate">{item.name}</div>
                  </div>
                  <div className="shrink-0 flex flex-col items-end gap-0.5">
                    {statusBadge(item.status)}
                    {item.metric && (
                      <span className="font-mono text-[10px] text-[#79998a] omni-tabular">
                        {item.metric}
                      </span>
                    )}
                  </div>
                </div>

                <p className="text-xs text-[#98b4a6] leading-relaxed">{item.summary}</p>

                {item.status !== 'green' && item.reasons.length > 0 && (
                  <div
                    className={`rounded-xl px-3 py-2 text-xs leading-relaxed border ${
                      item.status === 'red'
                        ? 'bg-red-950/50 border-red-500/25 text-red-200'
                        : 'bg-amber-950/40 border-amber-500/25 text-amber-100'
                    }`}
                  >
                    <span className="font-semibold">Why: </span>
                    {item.reasons.join(' ')}
                  </div>
                )}

                {item.actionLabel && item.actionTarget && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => handleAction(item)}
                      className="text-xs font-medium text-[#00e887] hover:underline cursor-pointer"
                    >
                      {item.actionLabel} →
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
