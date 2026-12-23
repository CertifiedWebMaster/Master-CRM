import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Headphones,
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneCall,
  PhoneForwarded,
  PhoneOff,
  Play,
  Radio,
  ShieldCheck,
  Voicemail,
} from 'lucide-react';
import { OmniScene3D } from './OmniScene3D';
import { AudioCheckPanel } from './AudioCheckPanel';
import { applyCallDisposition } from '../lib/crmService';
import type { AudioCheckSnapshot } from '../lib/audioCheck';
import {
  activeTelecomAdapter,
  buildSuppressionSet,
  evaluateContactEligibility,
  formatDisplayPhone,
  interpolateTemplate,
} from '../lib/telecom';
import {
  ALL_DISPOSITIONS,
  DEFAULT_CONTACT_CATEGORIES,
  getContactCategory,
  isOnCallingList,
} from '../types/crm';
import type {
  CallDisposition,
  Contact,
  DialerLineState,
  MessageTemplate,
  SuppressionRecord,
  Tenant,
} from '../types/crm';

interface PowerDialerViewProps {
  tenant: Tenant;
  userUid: string;
  userName: string;
  contacts: Contact[];
  suppression: SuppressionRecord[];
  templates: MessageTemplate[];
  audioSnapshot: AudioCheckSnapshot;
  onUpdateAudioSnapshot: (next: Partial<AudioCheckSnapshot>) => void;
  preselectedContact: Contact | null;
  onClearPreselected: () => void;
  onOpenConversation: (contactId: string) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'warn') => void;
}

interface ActiveLine {
  slot: 1 | 2 | 3;
  contact: Contact;
  providerCallId: string;
  state: DialerLineState;
  transcript: string;
  note: string;
}

export function PowerDialerView({
  tenant,
  userUid,
  userName,
  contacts,
  suppression,
  templates,
  audioSnapshot,
  onUpdateAudioSnapshot,
  preselectedContact,
  onClearPreselected,
  onOpenConversation,
  onToast,
}: PowerDialerViewProps) {
  const [dialMode, setDialMode] = useState<'three_line' | 'single' | 'manual'>('three_line');
  const [queueFilter, setQueueFilter] = useState<'all' | 'calling'>('all');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [selectedScriptId, setSelectedScriptId] = useState('');
  const [showAudioCheck, setShowAudioCheck] = useState(false);
  const [callerId] = useState('(813) 555-0190');
  const [agentAvailable, setAgentAvailable] = useState(true);
  const [manualNumber, setManualNumber] = useState('');

  const [sessionState, setSessionState] = useState<'idle' | 'dialing' | 'connected' | 'disposition'>('idle');
  const [lines, setLines] = useState<ActiveLine[]>([]);
  const [connectedLine, setConnectedLine] = useState<ActiveLine | null>(null);
  const [callSeconds, setCallSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [onHold, setOnHold] = useState(false);
  const [recording, setRecording] = useState(true);
  const [dispositionNote, setDispositionNote] = useState('');
  const [busyDisposition, setBusyDisposition] = useState(false);
  const [queueIndex, setQueueIndex] = useState(0);
  const [abandonedCount, setAbandonedCount] = useState(0);

  const timersRef = useRef<number[]>([]);
  const connectedLockRef = useRef(false);

  const callScripts = useMemo(
    () => templates.filter((t) => t.channel === 'call_script' || t.channel === 'both'),
    [templates],
  );
  const activeScript = useMemo(
    () => callScripts.find((t) => t.id === selectedScriptId) || callScripts[0] || null,
    [callScripts, selectedScriptId],
  );

  const categoryOptions = useMemo(() => {
    const custom = contacts.map((c) => getContactCategory(c)).filter(Boolean);
    return ['All', ...Array.from(new Set([...DEFAULT_CONTACT_CATEGORIES, ...custom]))];
  }, [contacts]);

  const suppressionSet = useMemo(() => buildSuppressionSet(suppression), [suppression]);
  const filteredPool = useMemo(() => {
    return contacts.filter((c) => {
      if (queueFilter === 'calling' && !isOnCallingList(c)) return false;
      if (categoryFilter !== 'All' && getContactCategory(c) !== categoryFilter) return false;
      return true;
    });
  }, [contacts, queueFilter, categoryFilter]);

  const eligibleQueue = useMemo(
    () =>
      filteredPool.filter((c) => evaluateContactEligibility(c, 'voice', suppressionSet).eligible),
    [filteredPool, suppressionSet],
  );
  const blockedCount = filteredPool.length - eligibleQueue.length;

  useEffect(() => {
    return () => {
      timersRef.current.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  useEffect(() => {
    if (sessionState !== 'connected' || onHold) return;
    const id = window.setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [sessionState, onHold]);

  useEffect(() => {
    if (preselectedContact) {
      setDialMode('single');
      setManualNumber(preselectedContact.displayPhone);
      onClearPreselected();
      launchSession([preselectedContact]);
    }
  }, [preselectedContact]);

  const clearTimers = () => {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    timersRef.current = [];
  };

  const launchSession = (customTargets?: Contact[]) => {
    if (!agentAvailable) {
      onToast('Set agent status to Available before starting outbound dialing.', 'warn');
      return;
    }
    clearTimers();
    connectedLockRef.current = false;
    setConnectedLine(null);
    setCallSeconds(0);
    setMuted(false);
    setOnHold(false);
    setDispositionNote('');

    const targetCount = dialMode === 'three_line' ? 3 : 1;
    let targets: Contact[] = customTargets || [];
    if (!customTargets) {
      if (dialMode === 'manual') {
        const match = contacts.find((c) => c.displayPhone.includes(manualNumber) || c.normalizedPhone.includes(manualNumber.replace(/\D/g, '')));
        if (!match) {
          onToast('Enter a phone number matching an eligible CRM lead.', 'warn');
          return;
        }
        targets = [match];
      } else {
        for (let i = 0; i < targetCount; i++) {
          const lead = eligibleQueue[(queueIndex + i) % Math.max(eligibleQueue.length, 1)];
          if (lead && !targets.some((t) => t.id === lead.id)) targets.push(lead);
        }
      }
    }

    // Strict pre-dial compliance check
    const compliantTargets = targets.filter((t) => evaluateContactEligibility(t, 'voice', suppressionSet).eligible);
    if (compliantTargets.length === 0) {
      onToast('No eligible non-suppressed leads available to dial.', 'warn');
      return;
    }

    setSessionState('dialing');
    const planned: { line: ActiveLine; delay: number; outcome: 'answered' | 'voicemail' | 'no_answer' }[] =
      compliantTargets.map((contact, idx) => {
        const plan = activeTelecomAdapter.planOutboundAttempt({ contact, callerId, slot: idx + 1 });
        return {
          line: {
            slot: (idx + 1) as 1 | 2 | 3,
            contact,
            providerCallId: plan.providerCallId,
            state: 'ringing',
            transcript: plan.simulatedTranscript,
            note: 'Ringing · Answer supervision active',
          },
          delay: plan.answerDelayMs,
          outcome: plan.outcome,
        };
      });

    // Guarantee at least 1 answer in demo simulation when dialing 3 lines so users always experience routing
    if (planned.length >= 2 && planned.every((p) => p.outcome !== 'answered')) {
      planned[0].outcome = 'answered';
      planned[0].delay = 1900;
    }

    setLines(planned.map((p) => p.line));

    planned.forEach(({ line, delay, outcome }) => {
      const tid = window.setTimeout(() => {
        if (connectedLockRef.current) {
          // Agent already connected — protect against multi-connect abandonment
          if (outcome === 'answered') {
            setAbandonedCount((c) => c + 1);
          }
          activeTelecomAdapter.cancelOutboundAttempt(line.providerCallId);
          setLines((prev) =>
            prev.map((l) =>
              l.providerCallId === line.providerCallId
                ? { ...l, state: 'cancelled', note: 'Cancelled — agent connected on another line' }
                : l,
            ),
          );
          return;
        }

        if (outcome === 'answered') {
          connectedLockRef.current = true;
          const winner: ActiveLine = { ...line, state: 'connected', note: 'Connected · Recording enabled' };
          setConnectedLine(winner);
          setSessionState('connected');
          setAgentAvailable(false);
          setLines((prev) =>
            prev.map((l) => {
              if (l.providerCallId === line.providerCallId) return winner;
              activeTelecomAdapter.cancelOutboundAttempt(l.providerCallId);
              return { ...l, state: 'cancelled', note: 'Cancelled immediately on answer supervision' };
            }),
          );
          onToast(`Connected to ${line.contact.fullName} — other ringing lines cancelled.`, 'success');
        } else {
          setLines((prev) =>
            prev.map((l) =>
              l.providerCallId === line.providerCallId
                ? { ...l, state: outcome, note: outcome === 'voicemail' ? 'Voicemail detected' : 'No answer' }
                : l,
            ),
          );
        }
      }, delay);
      timersRef.current.push(tid);
    });

    // If single-line didn't answer, reset cleanly after max delay
    const finalizeTid = window.setTimeout(() => {
      if (!connectedLockRef.current) {
        setSessionState('idle');
        setQueueIndex((q) => q + compliantTargets.length);
        onToast('No line answered in this wave. Ready for next queue batch.', 'warn');
      }
    }, 5200);
    timersRef.current.push(finalizeTid);
  };

  const endActiveCall = () => {
    clearTimers();
    setSessionState('disposition');
  };

  const submitDisposition = async (disposition: CallDisposition) => {
    if (!connectedLine) return;
    setBusyDisposition(true);
    try {
      const actionMsg = await applyCallDisposition({
        tenantId: tenant.id,
        contact: connectedLine.contact,
        disposition,
        durationSec: Math.max(callSeconds, 12),
        transcript: connectedLine.transcript,
        actorUid: userUid,
        actorName: userName,
        notes: dispositionNote.trim(),
      });
      onToast(`Call logged (${disposition}) · ${actionMsg}`, 'success');
      setSessionState('idle');
      setConnectedLine(null);
      setLines([]);
      setCallSeconds(0);
      setAgentAvailable(true);
      setQueueIndex((q) => q + (dialMode === 'three_line' ? 3 : 1));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save call disposition.', 'error');
    } finally {
      setBusyDisposition(false);
    }
  };

  const formatTimer = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <div className="space-y-5">
      {/* Top Power Dialer Status & Controls */}
      <div className="omni-surface-3d rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-[#00e887]">
            Simulated Telecom Adapter · Caller ID {callerId}
          </div>
          <h2 className="text-2xl font-semibold text-[#eefbf4] mt-1">Three-Line Power Dialer</h2>
          <p className="text-xs text-[#98b4a6] mt-1">
            Launches up to 3 simultaneous outbound calls. First answered call routes to you and cancels the remaining unanswered lines automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-xl bg-black/50 p-1 border border-emerald-500/20">
            {[
              { id: 'three_line', label: '3-Line Power' },
              { id: 'single', label: 'Single-Line' },
              { id: 'manual', label: 'Manual' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={sessionState !== 'idle'}
                onClick={() => setDialMode(m.id as 'three_line' | 'single' | 'manual')}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                  dialMode === m.id ? 'bg-emerald-500/20 text-[#00e887]' : 'text-[#98b4a6]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowAudioCheck((v) => !v)}
            className={`rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer border transition-colors ${
              showAudioCheck
                ? 'bg-emerald-500/20 border-[#00e887] text-[#eefbf4]'
                : 'omni-btn-secondary'
            }`}
          >
            <Headphones className="h-3.5 w-3.5 text-[#00e887]" />
            <span>Test Audio & Mic</span>
            <span
              className={`h-2 w-2 rounded-full ${
                audioSnapshot.micPermission === 'denied' || audioSnapshot.dialToneError
                  ? 'bg-red-500'
                  : audioSnapshot.dialToneOk && audioSnapshot.micSignalOk
                    ? 'bg-[#00e887]'
                    : 'bg-amber-400'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => setAgentAvailable((v) => !v)}
            className="omni-btn-secondary rounded-xl px-3.5 py-2 text-xs whitespace-nowrap cursor-pointer"
          >
            Agent: <span className={agentAvailable ? 'text-[#00e887]' : 'text-amber-300'}>{agentAvailable ? 'Available' : 'Busy'}</span>
          </button>
        </div>
      </div>

      {/* Expandable Dial Tone & Microphone Check Panel */}
      {showAudioCheck && (
        <AudioCheckPanel
          snapshot={audioSnapshot}
          onUpdateSnapshot={onUpdateAudioSnapshot}
          onClose={() => setShowAudioCheck(false)}
          onToast={onToast}
        />
      )}

      {/* Queue Filters & Call Script Selector */}
      <div className="omni-surface rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={queueFilter}
            onChange={(e) => {
              setQueueFilter(e.target.value as 'all' | 'calling');
              setQueueIndex(0);
            }}
            className="omni-input rounded-xl px-3 py-1.5 text-xs"
            aria-label="Filter dialer queue list"
          >
            <option value="all">Queue: All Eligible Contacts</option>
            <option value="calling">Queue: Calling List Only</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setQueueIndex(0);
            }}
            className="omni-input rounded-xl px-3 py-1.5 text-xs"
            aria-label="Filter dialer queue category"
          >
            {categoryOptions.map((cat) => (
              <option key={cat} value={cat}>
                Category: {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-[#79998a]">Call script:</span>
          <select
            value={activeScript?.id || ''}
            onChange={(e) => setSelectedScriptId(e.target.value)}
            className="omni-input rounded-xl px-3 py-1.5 text-xs max-w-[240px]"
          >
            {callScripts.length === 0 ? (
              <option value="">No saved scripts yet</option>
            ) : (
              callScripts.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.category})
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {/* Key Counters */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="omni-surface rounded-2xl p-4">
          <div className="text-xs text-[#98b4a6]">Call lines</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#00e887] omni-tabular">
            {dialMode === 'three_line' ? '03' : '01'}
          </div>
        </div>
        <div className="omni-surface rounded-2xl p-4">
          <div className="text-xs text-[#98b4a6]">Eligible queue</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#eefbf4] omni-tabular">
            {eligibleQueue.length}
          </div>
        </div>
        <div className="omni-surface rounded-2xl p-4">
          <div className="text-xs text-[#98b4a6]">Suppressed skipped</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-amber-300 omni-tabular">
            {blockedCount}
          </div>
        </div>
        <div className="omni-surface rounded-2xl p-4">
          <div className="text-xs text-[#98b4a6]">Abandonment guard</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#eefbf4] omni-tabular">
            {abandonedCount}
          </div>
        </div>
      </div>

      {/* Main 3D Dialing Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 omni-surface-3d rounded-2xl p-6 flex flex-col justify-between gap-5">
          {dialMode === 'manual' && sessionState === 'idle' && (
            <div className="flex gap-2">
              <input
                type="text"
                value={manualNumber}
                onChange={(e) => setManualNumber(e.target.value)}
                placeholder="Enter customer phone (e.g., 813-555-0141)"
                className="omni-input flex-1 rounded-xl px-4 py-2.5 text-sm font-mono"
              />
            </div>
          )}

          {/* 3 Simultaneous Call Bays */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {[1, 2, 3].map((slot) => {
              const line = lines.find((l) => l.slot === slot);
              const isConnected = line?.state === 'connected';
              const isRinging = line?.state === 'ringing';
              const isCancelled = line?.state === 'cancelled';
              return (
                <div
                  key={slot}
                  className={`rounded-2xl p-4 border transition-all flex flex-col justify-between min-h-[156px] ${
                    isConnected
                      ? 'border-[#00e887] bg-emerald-500/12 shadow-[0_0_24px_-8px_rgba(0,232,135,0.45)]'
                      : isRinging
                        ? 'border-sky-400/50 bg-sky-500/10'
                        : isCancelled
                          ? 'border-white/10 bg-black/40 opacity-55'
                          : 'border-emerald-500/15 bg-[#08100d]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-[#98b4a6]">Line 0{slot}</span>
                    <span
                      className={
                        isConnected
                          ? 'text-[#00e887] font-semibold'
                          : isRinging
                            ? 'text-sky-300'
                            : 'text-[#617d70]'
                      }
                    >
                      {line ? line.state.replace('_', ' ').toUpperCase() : 'STANDBY'}
                    </span>
                  </div>
                  <div className="my-2">
                    <div className="text-sm font-semibold text-[#eefbf4] truncate">
                      {line?.contact.fullName ||
                        (eligibleQueue[(queueIndex + slot - 1) % Math.max(eligibleQueue.length, 1)]?.fullName ?? 'Empty slot')}
                    </div>
                    <div className="text-xs font-mono text-[#79998a] omni-tabular">
                      {line?.contact.displayPhone ||
                        (eligibleQueue[(queueIndex + slot - 1) % Math.max(eligibleQueue.length, 1)]?.displayPhone ?? '—')}
                    </div>
                  </div>
                  <div className="text-[11px] text-[#98b4a6] truncate">
                    {line?.note || 'Awaiting compliance check'}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 3D Waveform Ring + Action Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center border-t border-emerald-500/15 pt-5">
            <div className="sm:col-span-5 h-36 relative">
              <OmniScene3D mode="waveform" active={sessionState === 'connected' || sessionState === 'dialing'} />
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-mono text-lg font-semibold text-[#eefbf4] omni-tabular">
                  {sessionState === 'connected' ? formatTimer(callSeconds) : sessionState === 'dialing' ? 'DIALING' : 'READY'}
                </span>
                <span className="text-[10px] text-[#00e887]">
                  {sessionState === 'connected' && recording ? 'REC ON' : 'SUPERVISED'}
                </span>
              </div>
            </div>

            <div className="sm:col-span-7 flex flex-col gap-3">
              {sessionState === 'idle' && (
                <button
                  type="button"
                  onClick={() => launchSession()}
                  className="omni-btn-primary w-full rounded-xl px-5 py-3.5 text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <PhoneCall className="h-4 w-4" />
                  <span>
                    {dialMode === 'three_line'
                      ? 'Start 3-Line Power Dial'
                      : dialMode === 'single'
                        ? 'Dial Next Eligible Lead'
                        : 'Place Manual Call'}
                  </span>
                </button>
              )}

              {(sessionState === 'dialing' || sessionState === 'connected') && (
                <>
                  <div className="grid grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => setMuted((v) => !v)}
                      className={`omni-btn-secondary rounded-xl py-2.5 flex flex-col items-center gap-1 text-[11px] cursor-pointer ${muted ? 'text-amber-300' : ''}`}
                    >
                      {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                      <span>{muted ? 'Unmute' : 'Mute'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOnHold((v) => !v)}
                      className={`omni-btn-secondary rounded-xl py-2.5 flex flex-col items-center gap-1 text-[11px] cursor-pointer ${onHold ? 'text-amber-300' : ''}`}
                    >
                      {onHold ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                      <span>{onHold ? 'Resume' : 'Hold'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRecording((v) => !v)}
                      className={`omni-btn-secondary rounded-xl py-2.5 flex flex-col items-center gap-1 text-[11px] cursor-pointer ${recording ? 'text-[#00e887]' : ''}`}
                    >
                      <Radio className="h-4 w-4" />
                      <span>{recording ? 'Rec On' : 'Rec Off'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToast('Warm transfer simulated to Senior Closer queue.', 'success')}
                      className="omni-btn-secondary rounded-xl py-2.5 flex flex-col items-center gap-1 text-[11px] cursor-pointer"
                    >
                      <PhoneForwarded className="h-4 w-4" />
                      <span>Transfer</span>
                    </button>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onToast('Compliant voicemail drop queued.', 'success')}
                      className="omni-btn-secondary rounded-xl px-4 py-2.5 text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <Voicemail className="h-4 w-4 text-[#00e887]" />
                      <span>Drop VM</span>
                    </button>
                    <button
                      type="button"
                      onClick={endActiveCall}
                      className="flex-1 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold py-2.5 text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <PhoneOff className="h-4 w-4" />
                      <span>{sessionState === 'dialing' ? 'Cancel Wave' : 'End Call & Log Disposition'}</span>
                    </button>
                  </div>
                </>
              )}

              {sessionState === 'disposition' && (
                <div className="text-xs text-[#00e887] font-medium">
                  Select a one-click disposition on the right to complete this call and trigger bound workflows.
                </div>
              )}

              <div className="flex items-center gap-1.5 text-[11px] text-[#79998a]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#00e887] shrink-0" />
                <span>Pre-dial consent check, DNC suppression, and answer supervision enforced.</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Panel: Connected Customer Profile & Dispositions */}
        <div className="lg:col-span-5 omni-surface rounded-2xl p-6 flex flex-col gap-4">
          {connectedLine ? (
            <>
              <div className="flex items-start justify-between gap-3 border-b border-emerald-500/15 pb-3">
                <div>
                  <div className="text-xs text-[#00e887] font-medium">Connected customer record</div>
                  <h3 className="text-xl font-semibold text-[#eefbf4] mt-0.5">
                    {connectedLine.contact.fullName}
                  </h3>
                  <div className="text-xs text-[#98b4a6] font-mono omni-tabular">
                    {formatDisplayPhone(connectedLine.contact.normalizedPhone)} · {connectedLine.contact.location}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenConversation(connectedLine.contact.id)}
                  className="omni-btn-secondary rounded-xl px-3 py-1.5 text-xs cursor-pointer"
                >
                  Open Timeline
                </button>
              </div>

              {activeScript && (
                <div className="rounded-xl bg-emerald-500/8 border border-emerald-500/25 p-3 text-xs text-[#d1fae5] leading-relaxed">
                  <div className="font-semibold text-[#00e887] mb-1">
                    Script: {activeScript.name} ({activeScript.category})
                  </div>
                  <p className="whitespace-pre-wrap">
                    {interpolateTemplate(activeScript.body, connectedLine.contact, tenant.name, userName)}
                  </p>
                </div>
              )}

              <div className="rounded-xl bg-black/40 border border-emerald-500/15 p-3 text-xs text-[#b5d6c5] leading-relaxed">
                <div className="font-semibold text-[#00e887] mb-1">Live call transcript</div>
                {connectedLine.transcript}
              </div>

              <textarea
                rows={2}
                value={dispositionNote}
                onChange={(e) => setDispositionNote(e.target.value)}
                placeholder="Optional call notes attached to customer timeline..."
                className="omni-input w-full rounded-xl px-3 py-2 text-xs resize-none"
              />

              <div>
                <div className="text-xs font-semibold text-[#eefbf4] mb-2">One-click dispositions</div>
                <div className="grid grid-cols-2 gap-2">
                  {ALL_DISPOSITIONS.map((disp) => (
                    <button
                      key={disp}
                      type="button"
                      disabled={busyDisposition}
                      onClick={() => submitDisposition(disp)}
                      className={`rounded-xl px-3 py-2 text-xs font-medium text-left border transition-colors cursor-pointer disabled:opacity-50 ${
                        disp === 'Do not call'
                          ? 'border-red-500/35 bg-red-500/10 text-red-200 hover:bg-red-500/20'
                          : disp === 'Appointment scheduled' || disp === 'Interested'
                            ? 'border-emerald-500/40 bg-emerald-500/12 text-[#d1fae5] hover:bg-emerald-500/22'
                            : 'border-emerald-500/18 bg-[#0b1511] text-[#cbd5e1] hover:border-emerald-500/40'
                      }`}
                    >
                      {disp}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col justify-between">
              <div>
                <h3 className="text-base font-semibold text-[#eefbf4]">Next leads in queue</h3>
                <p className="text-xs text-[#79998a] mt-0.5">
                  Automatically excludes DNC and opted-out contacts.
                </p>
                <div className="mt-4 divide-y divide-emerald-500/10">
                  {eligibleQueue.length === 0 ? (
                    <div className="py-8 text-center text-xs text-[#79998a]">
                      No eligible leads in queue. Add contacts or load sample data on the Dashboard.
                    </div>
                  ) : (
                    eligibleQueue.slice(0, 6).map((c, idx) => (
                      <div key={c.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                        <div className="min-w-0">
                          <div className="text-[#eefbf4] font-medium truncate">
                            {idx + 1}. {c.fullName}
                          </div>
                          <div className="text-xs font-mono text-[#79998a] omni-tabular">
                            {c.displayPhone} · {c.location}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => launchSession([c])}
                          className="rounded-lg p-2 text-[#00e887] hover:bg-emerald-500/15 cursor-pointer"
                          title={`Dial ${c.fullName}`}
                        >
                          <Phone className="h-4 w-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
