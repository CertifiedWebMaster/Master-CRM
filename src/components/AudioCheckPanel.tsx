import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Headphones,
  Mic,
  MicOff,
  Play,
  Radio,
  Square,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import {
  type AudioCheckSnapshot,
  type AudioDeviceOption,
  describeMicError,
  isMediaDevicesSupported,
  isWebAudioSupported,
  listAudioDevices,
  type MicMonitorHandle,
  queryMicrophonePermission,
  startMicrophoneMonitor,
  TonePlayer,
} from '../lib/audioCheck';

interface AudioCheckPanelProps {
  snapshot: AudioCheckSnapshot;
  onUpdateSnapshot: (next: Partial<AudioCheckSnapshot>) => void;
  onClose?: () => void;
  onToast?: (msg: string, tone?: 'success' | 'error' | 'warn') => void;
  compact?: boolean;
}

const KEYPAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
const METER_BARS = 24;

export function AudioCheckPanel({
  snapshot,
  onUpdateSnapshot,
  onClose,
  onToast,
  compact = false,
}: AudioCheckPanelProps) {
  const tonePlayerRef = useRef<TonePlayer | null>(null);
  const micHandleRef = useRef<MicMonitorHandle | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordTimerRef = useRef<number | null>(null);

  const [volume, setVolume] = useState(0.22);
  const [activeTone, setActiveTone] = useState<'none' | 'dial' | 'ringback'>('none');
  const [selectedInput, setSelectedInput] = useState('');
  const [selectedOutput, setSelectedOutput] = useState('');
  const [inputs, setInputs] = useState<AudioDeviceOption[]>([]);
  const [outputs, setOutputs] = useState<AudioDeviceOption[]>([]);

  const [micActive, setMicActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micDb, setMicDb] = useState(-60);
  const [micPeak, setMicPeak] = useState(snapshot.micPeakPercent || 0);
  const [micError, setMicError] = useState<string | null>(snapshot.micError);
  const [toneError, setToneError] = useState<string | null>(snapshot.dialToneError);

  const [recordingSample, setRecordingSample] = useState(false);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);

  const peakRef = useRef(snapshot.micPeakPercent || 0);

  const refreshDevices = useCallback(async () => {
    const devs = await listAudioDevices();
    setInputs(devs.inputs);
    setOutputs(devs.outputs);
    if (!selectedInput && devs.inputs[0]?.deviceId) {
      setSelectedInput(devs.inputs[0].deviceId);
    }
    if (!selectedOutput && devs.outputs[0]?.deviceId) {
      setSelectedOutput(devs.outputs[0].deviceId);
    }
  }, [selectedInput, selectedOutput]);

  useEffect(() => {
    tonePlayerRef.current = new TonePlayer();
    refreshDevices();
    queryMicrophonePermission().then((perm) => {
      if (perm !== 'unknown') {
        onUpdateSnapshot({ micPermission: perm });
      }
    });

    return () => {
      if (recordTimerRef.current !== null) window.clearTimeout(recordTimerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      micHandleRef.current?.stop();
      micHandleRef.current = null;
      tonePlayerRef.current?.dispose();
      tonePlayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (recordedUrl) {
        URL.revokeObjectURL(recordedUrl);
      }
    };
  }, [recordedUrl]);

  const stopTones = () => {
    tonePlayerRef.current?.stop();
    setActiveTone('none');
  };

  const handleDialToneTest = async () => {
    if (activeTone === 'dial') {
      stopTones();
      return;
    }
    setToneError(null);
    try {
      setActiveTone('dial');
      await tonePlayerRef.current?.playDialTone(volume, 3200, selectedOutput || undefined, () => {
        setActiveTone('none');
      });
      onUpdateSnapshot({
        dialToneTested: true,
        dialToneOk: true,
        dialToneError: null,
        checkedAt: new Date().toISOString(),
      });
      onToast?.('Playing dial tone (350 Hz + 440 Hz). Confirm you can hear it clearly.', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to play dial tone.';
      setActiveTone('none');
      setToneError(message);
      onUpdateSnapshot({
        dialToneTested: true,
        dialToneOk: false,
        dialToneError: message,
        checkedAt: new Date().toISOString(),
      });
      onToast?.(message, 'error');
    }
  };

  const handleRingbackTest = async () => {
    if (activeTone === 'ringback') {
      stopTones();
      return;
    }
    setToneError(null);
    try {
      setActiveTone('ringback');
      await tonePlayerRef.current?.playRingbackTone(volume, 2, selectedOutput || undefined, () => {
        setActiveTone('none');
      });
      onUpdateSnapshot({
        dialToneTested: true,
        dialToneOk: true,
        dialToneError: null,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to play ringback tone.';
      setActiveTone('none');
      setToneError(message);
      onUpdateSnapshot({
        dialToneTested: true,
        dialToneOk: false,
        dialToneError: message,
        checkedAt: new Date().toISOString(),
      });
    }
  };

  const handleDtmf = async (digit: string) => {
    try {
      setActiveTone('none');
      await tonePlayerRef.current?.playDtmf(digit, volume, selectedOutput || undefined);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to play DTMF tone.';
      setToneError(message);
    }
  };

  const stopMicrophone = () => {
    if (recordTimerRef.current !== null) {
      window.clearTimeout(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    setRecordingSample(false);
    micHandleRef.current?.stop();
    micHandleRef.current = null;
    setMicActive(false);
    setMicLevel(0);
    setMicDb(-60);
  };

  const startMicrophone = async (overrideDeviceId?: string) => {
    stopMicrophone();
    setMicError(null);
    peakRef.current = 0;
    setMicPeak(0);
    try {
      const handle = await startMicrophoneMonitor(
        overrideDeviceId ?? (selectedInput || undefined),
        (level, db) => {
          setMicLevel(level);
          setMicDb(db);
          if (level > peakRef.current) {
            peakRef.current = level;
            setMicPeak(level);
            if (level >= 10) {
              onUpdateSnapshot({
                micTested: true,
                micPermission: 'granted',
                micSignalOk: true,
                micPeakPercent: level,
                micDeviceLabel: handle.deviceLabel,
                micError: null,
                checkedAt: new Date().toISOString(),
              });
            }
          }
        },
      );
      micHandleRef.current = handle;
      setMicActive(true);
      onUpdateSnapshot({
        micTested: true,
        micPermission: 'granted',
        micSignalOk: peakRef.current >= 10,
        micPeakPercent: peakRef.current,
        micDeviceLabel: handle.deviceLabel,
        micError: null,
        checkedAt: new Date().toISOString(),
      });
      await refreshDevices();
      onToast?.('Microphone live check active. Speak normally to verify signal bars.', 'success');
    } catch (err) {
      const message = describeMicError(err);
      setMicError(message);
      const isDenied =
        err instanceof Error && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
      onUpdateSnapshot({
        micTested: true,
        micPermission: isDenied ? 'denied' : 'unknown',
        micSignalOk: false,
        micPeakPercent: 0,
        micError: message,
        checkedAt: new Date().toISOString(),
      });
      onToast?.(message, 'error');
    }
  };

  const handleRecordSample = async () => {
    if (!micHandleRef.current) {
      await startMicrophone();
    }
    const stream = micHandleRef.current?.stream;
    if (!stream) return;
    if (typeof MediaRecorder === 'undefined') {
      onToast?.('Voice clip recording is not supported in this browser.', 'warn');
      return;
    }

    if (recordedUrl) {
      URL.revokeObjectURL(recordedUrl);
      setRecordedUrl(null);
    }

    try {
      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        const url = URL.createObjectURL(blob);
        setRecordedUrl(url);
        setRecordingSample(false);
        onToast?.('Voice test clip ready — click Play to hear your microphone.', 'success');
      };
      setRecordingSample(true);
      recorder.start();
      recordTimerRef.current = window.setTimeout(() => {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      }, 3000);
    } catch (err) {
      setRecordingSample(false);
      onToast?.(err instanceof Error ? err.message : 'Could not record audio sample.', 'error');
    }
  };

  const handleRunFullAudioCheck = async () => {
    await handleDialToneTest();
    await startMicrophone();
  };

  const webAudioOk = isWebAudioSupported();
  const mediaApiOk = isMediaDevicesSupported();

  const statusTone = (level: 'green' | 'yellow' | 'red') =>
    level === 'green'
      ? {
          icon: <CheckCircle2 className="h-4 w-4 text-[#00e887] shrink-0" />,
          text: 'text-[#00e887]',
          border: 'border-emerald-500/30 bg-emerald-500/10',
          label: 'GREEN',
        }
      : level === 'yellow'
        ? {
            icon: <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0" />,
            text: 'text-amber-300',
            border: 'border-amber-500/35 bg-amber-500/10',
            label: 'YELLOW',
          }
        : {
            icon: <XCircle className="h-4 w-4 text-red-400 shrink-0" />,
            text: 'text-red-300',
            border: 'border-red-500/35 bg-red-500/10',
            label: 'RED',
          };

  const dialStatus: { level: 'green' | 'yellow' | 'red'; reason: string } = !webAudioOk
    ? { level: 'red', reason: 'Web Audio API is not supported in this browser.' }
    : toneError
      ? { level: 'red', reason: toneError }
      : snapshot.dialToneTested && snapshot.dialToneOk
        ? { level: 'green', reason: 'Dial tone generator active (350 Hz + 440 Hz verified).' }
        : { level: 'yellow', reason: 'Dial tone check has not been run yet. Click "Test Dial Tone".' };

  const micStatus: { level: 'green' | 'yellow' | 'red'; reason: string } = !mediaApiOk
    ? { level: 'red', reason: 'Browser does not expose navigator.mediaDevices.getUserMedia.' }
    : micError || snapshot.micPermission === 'denied'
      ? { level: 'red', reason: micError || 'Microphone access was denied in browser settings.' }
      : micActive && micPeak >= 10
        ? { level: 'green', reason: `Clear input signal detected (peak ${micPeak}%).` }
        : snapshot.micSignalOk
          ? { level: 'green', reason: `Microphone verified (peak ${snapshot.micPeakPercent}%).` }
          : micActive
            ? { level: 'yellow', reason: 'Microphone is open — speak into it to confirm signal bars move.' }
            : { level: 'yellow', reason: 'Click "Test Microphone" to check permission and input level.' };

  return (
    <div className={`omni-surface-3d rounded-2xl ${compact ? 'p-4' : 'p-6'} space-y-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-emerald-500/15 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-[#00e887]">
            <Headphones className="h-3.5 w-3.5" />
            <span>Pre-Call Audio Diagnostics</span>
          </div>
          <h3 className="text-lg font-semibold text-[#eefbf4] mt-0.5">
            Dial Tone, Speaker & Microphone Check
          </h3>
          <p className="text-xs text-[#98b4a6] mt-1">
            Verify dial tone playback, ringback cadence, DTMF keypad tones, microphone permissions, and live voice clarity before launching calls.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRunFullAudioCheck}
            className="omni-btn-primary rounded-xl px-4 py-2 text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Radio className="h-3.5 w-3.5" />
            <span>Run Full Audio Check</span>
          </button>
          {onClose && (
            <button
              type="button"
              onClick={() => {
                stopTones();
                stopMicrophone();
                onClose();
              }}
              className="omni-btn-secondary rounded-xl p-2 text-[#98b4a6] hover:text-[#eefbf4] cursor-pointer"
              aria-label="Close audio check"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Diagnostic Readout Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {[
          { title: 'Dial Tone & Audio Output', status: dialStatus },
          { title: 'Microphone & Input Signal', status: micStatus },
        ].map((item) => {
          const st = statusTone(item.status.level);
          return (
            <div key={item.title} className={`rounded-xl border p-3.5 flex items-start gap-2.5 ${st.border}`}>
              {st.icon}
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#eefbf4]">
                  <span>{item.title}</span>
                  <span className={`font-mono text-[10px] ${st.text}`}>{st.label}</span>
                </div>
                <p className="text-xs text-[#b5d6c5] mt-0.5 leading-relaxed">{item.status.reason}</p>
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Speaker & Dial Tone Check */}
        <div className="rounded-2xl bg-black/45 border border-emerald-500/15 p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#eefbf4]">
              <Volume2 className="h-4 w-4 text-[#00e887]" />
              <span>Dial Tone & Output Test</span>
            </div>
            <span className="font-mono text-[11px] text-[#79998a] omni-tabular">
              Vol {Math.round((volume / 0.6) * 100)}%
            </span>
          </div>

          {outputs.length > 0 && (
            <div>
              <label className="block text-[11px] text-[#98b4a6] mb-1">Output speaker / headset</label>
              <select
                value={selectedOutput}
                onChange={(e) => setSelectedOutput(e.target.value)}
                className="omni-input w-full rounded-xl px-3 py-1.5 text-xs"
              >
                {outputs.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <input
              type="range"
              min={0.04}
              max={0.55}
              step={0.02}
              value={volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                tonePlayerRef.current?.setVolume(v);
              }}
              className="w-full accent-[#00e887] cursor-pointer"
              aria-label="Test tone volume"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleDialToneTest}
              className={`rounded-xl px-3 py-2.5 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer border transition-colors ${
                activeTone === 'dial'
                  ? 'bg-emerald-500/25 border-[#00e887] text-[#eefbf4]'
                  : 'omni-btn-secondary'
              }`}
            >
              {activeTone === 'dial' ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 text-[#00e887]" />}
              <span>{activeTone === 'dial' ? 'Stop Dial Tone' : 'Test Dial Tone'}</span>
            </button>

            <button
              type="button"
              onClick={handleRingbackTest}
              className={`rounded-xl px-3 py-2.5 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer border transition-colors ${
                activeTone === 'ringback'
                  ? 'bg-emerald-500/25 border-[#00e887] text-[#eefbf4]'
                  : 'omni-btn-secondary'
              }`}
            >
              {activeTone === 'ringback' ? <Square className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5 text-[#00e887]" />}
              <span>{activeTone === 'ringback' ? 'Stop Ringback' : 'Test Ring Tone'}</span>
            </button>
          </div>

          <div>
            <div className="text-[11px] text-[#79998a] mb-2">DTMF keypad tone test</div>
            <div className="grid grid-cols-6 gap-1.5">
              {KEYPAD.map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => handleDtmf(digit)}
                  className="rounded-lg border border-emerald-500/20 bg-[#0b1511] hover:border-[#00e887]/60 hover:text-[#00e887] py-1.5 font-mono text-xs text-[#eefbf4] transition-colors cursor-pointer"
                >
                  {digit}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Microphone Live Test */}
        <div className="rounded-2xl bg-black/45 border border-emerald-500/15 p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#eefbf4]">
              {micActive ? <Mic className="h-4 w-4 text-[#00e887]" /> : <MicOff className="h-4 w-4 text-[#79998a]" />}
              <span>Microphone Check</span>
            </div>
            <span className="font-mono text-[11px] text-[#00e887] omni-tabular">
              {micActive ? `${micDb} dB · Peak ${micPeak}%` : snapshot.micPermission.toUpperCase()}
            </span>
          </div>

          {inputs.length > 0 && (
            <div>
              <label className="block text-[11px] text-[#98b4a6] mb-1">Input microphone</label>
              <select
                value={selectedInput}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedInput(next);
                  if (micActive) startMicrophone(next);
                }}
                className="omni-input w-full rounded-xl px-3 py-1.5 text-xs"
              >
                {inputs.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Live 24-Bar Emerald VU Meter */}
          <div className="rounded-xl bg-[#040907] border border-emerald-500/15 p-3">
            <div className="flex items-end justify-between gap-1 h-12">
              {Array.from({ length: METER_BARS }).map((_, idx) => {
                const threshold = ((idx + 1) / METER_BARS) * 100;
                const lit = micLevel >= threshold - 2;
                const isHot = idx >= 20;
                const isMid = idx >= 14 && idx < 20;
                const heightPct = 28 + Math.round((idx / METER_BARS) * 72);
                return (
                  <div
                    key={idx}
                    style={{ height: `${heightPct}%` }}
                    className={`flex-1 rounded-sm transition-all duration-75 ${
                      lit
                        ? isHot
                          ? 'bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.65)]'
                          : isMid
                            ? 'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.55)]'
                            : 'bg-[#00e887] shadow-[0_0_8px_rgba(0,232,135,0.65)]'
                        : 'bg-emerald-500/10'
                    }`}
                  />
                );
              })}
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-[#79998a]">
              <span>{micActive ? 'Speak now to verify signal movement' : 'Idle — click Test Microphone'}</span>
              <span className="font-mono omni-tabular">{micLevel}%</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => (micActive ? stopMicrophone() : startMicrophone())}
              className={`rounded-xl px-3 py-2.5 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer border transition-colors ${
                micActive
                  ? 'bg-red-500/15 border-red-500/40 text-red-200 hover:bg-red-500/25'
                  : 'omni-btn-secondary'
              }`}
            >
              {micActive ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5 text-[#00e887]" />}
              <span>{micActive ? 'Stop Mic Check' : 'Test Microphone'}</span>
            </button>

            <button
              type="button"
              onClick={handleRecordSample}
              disabled={recordingSample}
              className="omni-btn-secondary rounded-xl px-3 py-2.5 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Radio className={`h-3.5 w-3.5 ${recordingSample ? 'text-red-400 animate-pulse' : 'text-[#00e887]'}`} />
              <span>{recordingSample ? 'Recording 3s...' : 'Record 3s Playback'}</span>
            </button>
          </div>

          {recordedUrl && (
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-2.5 space-y-1.5">
              <div className="text-[11px] font-medium text-[#00e887]">Recorded voice check playback</div>
              <audio controls src={recordedUrl} className="w-full h-8" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
