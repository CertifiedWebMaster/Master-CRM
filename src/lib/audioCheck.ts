/**
 * Client-side Web Audio API diagnostic utilities for testing speakers,
 * North American dual-tone dial tone (350 Hz + 440 Hz), ringback cadence,
 * DTMF keypad tones, microphone permissions, live input levels, and
 * short voice playback checks.
 */

export type AudioToneType = 'dial' | 'ringback' | 'dtmf';

export type MicPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported' | 'unknown';

export interface AudioCheckSnapshot {
  micTested: boolean;
  micPermission: MicPermissionState;
  micSignalOk: boolean;
  micPeakPercent: number;
  micDeviceLabel: string;
  micError: string | null;
  dialToneTested: boolean;
  dialToneOk: boolean;
  dialToneError: string | null;
  checkedAt: string | null;
}

export const INITIAL_AUDIO_CHECK_SNAPSHOT: AudioCheckSnapshot = {
  micTested: false,
  micPermission: 'unknown',
  micSignalOk: false,
  micPeakPercent: 0,
  micDeviceLabel: '',
  micError: null,
  dialToneTested: false,
  dialToneOk: false,
  dialToneError: null,
  checkedAt: null,
};

const DTMF_FREQUENCIES: Record<string, [number, number]> = {
  '1': [697, 1209],
  '2': [697, 1336],
  '3': [697, 1477],
  '4': [770, 1209],
  '5': [770, 1336],
  '6': [770, 1477],
  '7': [852, 1209],
  '8': [852, 1336],
  '9': [852, 1477],
  '*': [941, 1209],
  '0': [941, 1336],
  '#': [941, 1477],
};

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext || win.webkitAudioContext || null;
}

export function isWebAudioSupported(): boolean {
  return getAudioContextConstructor() !== null;
}

export function isMediaDevicesSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

export async function queryMicrophonePermission(): Promise<MicPermissionState> {
  if (!isMediaDevicesSupported()) return 'unsupported';
  try {
    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      const status = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
        return status.state;
      }
    }
  } catch {
    // Some browsers/iframes reject Permissions API query for microphone.
  }
  return 'unknown';
}

export interface AudioDeviceOption {
  deviceId: string;
  label: string;
  kind: 'audioinput' | 'audiooutput';
}

export async function listAudioDevices(): Promise<{
  inputs: AudioDeviceOption[];
  outputs: AudioDeviceOption[];
}> {
  if (!isMediaDevicesSupported() || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
    return { inputs: [], outputs: [] };
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Microphone ${idx + 1}`,
        kind: 'audioinput' as const,
      }));
    const outputs = devices
      .filter((d) => d.kind === 'audiooutput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Speaker / Headset ${idx + 1}`,
        kind: 'audiooutput' as const,
      }));
    return { inputs, outputs };
  } catch {
    return { inputs: [], outputs: [] };
  }
}

export function describeMicError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission denied. Click the browser lock/site settings icon and allow Microphone access.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone detected. Connect a headset or USB microphone and re-run the check.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Microphone is currently in use by another application. Close other calling apps and retry.';
  }
  if (name === 'OverconstrainedError') {
    return 'Selected microphone device is unavailable. Switch to the Default microphone and retry.';
  }
  return msg || 'Unable to access the microphone.';
}

export class TonePlayer {
  private ctx: AudioContext | null = null;
  private oscs: OscillatorNode[] = [];
  private gainNode: GainNode | null = null;
  private stopTimer: number | null = null;
  private cadenceTimer: number | null = null;

  private ensureContext(): AudioContext {
    const Ctor = getAudioContextConstructor();
    if (!Ctor) {
      throw new Error('Web Audio API is not supported in this browser.');
    }
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new Ctor();
    }
    return this.ctx;
  }

  async playDialTone(volume = 0.22, durationMs = 3500, sinkId?: string, onDone?: () => void): Promise<void> {
    this.stop();
    const ctx = this.ensureContext();
    await this.applySinkId(ctx, sinkId);
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    // North American precise dial tone: 350 Hz + 440 Hz sine wave
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.01, Math.min(0.6, volume)), ctx.currentTime + 0.04);
    gain.connect(ctx.destination);

    const oscA = ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.setValueAtTime(350, ctx.currentTime);
    oscA.connect(gain);

    const oscB = ctx.createOscillator();
    oscB.type = 'sine';
    oscB.frequency.setValueAtTime(440, ctx.currentTime);
    oscB.connect(gain);

    oscA.start();
    oscB.start();

    this.gainNode = gain;
    this.oscs = [oscA, oscB];

    this.stopTimer = window.setTimeout(() => {
      this.stop();
      onDone?.();
    }, durationMs);
  }

  async playRingbackTone(volume = 0.22, cycles = 2, sinkId?: string, onDone?: () => void): Promise<void> {
    this.stop();
    const ctx = this.ensureContext();
    await this.applySinkId(ctx, sinkId);
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    // North American ringback tone: 440 Hz + 480 Hz (2s on / 4s off -> compressed 1.2s on / 1.0s off for check)
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.connect(ctx.destination);

    const oscA = ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.setValueAtTime(440, ctx.currentTime);
    oscA.connect(gain);

    const oscB = ctx.createOscillator();
    oscB.type = 'sine';
    oscB.frequency.setValueAtTime(480, ctx.currentTime);
    oscB.connect(gain);

    oscA.start();
    oscB.start();
    this.gainNode = gain;
    this.oscs = [oscA, oscB];

    const targetVol = Math.max(0.01, Math.min(0.6, volume));
    let elapsed = 0;
    for (let i = 0; i < cycles; i++) {
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + elapsed);
      gain.gain.linearRampToValueAtTime(targetVol, ctx.currentTime + elapsed + 0.04);
      gain.gain.setValueAtTime(targetVol, ctx.currentTime + elapsed + 1.15);
      gain.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + elapsed + 1.2);
      elapsed += 2.0;
    }

    this.stopTimer = window.setTimeout(() => {
      this.stop();
      onDone?.();
    }, elapsed * 1000);
  }

  async playDtmf(digit: string, volume = 0.25, sinkId?: string): Promise<void> {
    const freqs = DTMF_FREQUENCIES[digit];
    if (!freqs) return;
    this.stop();
    const ctx = this.ensureContext();
    await this.applySinkId(ctx, sinkId);
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.01, Math.min(0.6, volume)), ctx.currentTime);
    gain.gain.setValueAtTime(Math.max(0.01, Math.min(0.6, volume)), ctx.currentTime + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    gain.connect(ctx.destination);

    const oscA = ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.setValueAtTime(freqs[0], ctx.currentTime);
    oscA.connect(gain);

    const oscB = ctx.createOscillator();
    oscB.type = 'sine';
    oscB.frequency.setValueAtTime(freqs[1], ctx.currentTime);
    oscB.connect(gain);

    oscA.start();
    oscB.start();
    oscA.stop(ctx.currentTime + 0.19);
    oscB.stop(ctx.currentTime + 0.19);
    this.gainNode = gain;
    this.oscs = [oscA, oscB];

    this.stopTimer = window.setTimeout(() => {
      this.stop();
    }, 240);
  }

  private async applySinkId(ctx: AudioContext, sinkId?: string) {
    if (!sinkId) return;
    const maybe = ctx as unknown as { setSinkId?: (id: string) => Promise<void> };
    if (typeof maybe.setSinkId === 'function') {
      try {
        await maybe.setSinkId(sinkId);
      } catch {
        // Ignore if browser rejects sink switching.
      }
    }
  }

  setVolume(volume: number) {
    if (this.gainNode && this.ctx && this.ctx.state === 'running') {
      this.gainNode.gain.setTargetAtTime(
        Math.max(0.01, Math.min(0.6, volume)),
        this.ctx.currentTime,
        0.04,
      );
    }
  }

  stop() {
    if (this.stopTimer !== null) {
      window.clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    if (this.cadenceTimer !== null) {
      window.clearInterval(this.cadenceTimer);
      this.cadenceTimer = null;
    }
    this.oscs.forEach((osc) => {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // Already stopped
      }
    });
    this.oscs = [];
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // Ignore
      }
      this.gainNode = null;
    }
  }

  dispose() {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export interface MicMonitorHandle {
  stream: MediaStream;
  deviceLabel: string;
  stop: () => void;
}

export async function startMicrophoneMonitor(
  deviceId: string | undefined,
  onLevel: (levelPercent: number, dbApprox: number) => void,
): Promise<MicMonitorHandle> {
  if (!isMediaDevicesSupported()) {
    throw new Error('This browser does not support microphone capture (getUserMedia).');
  }
  const constraints: MediaStreamConstraints = {
    audio: deviceId
      ? {
          deviceId: { exact: deviceId },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        }
      : {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
    video: false,
  };

  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  const track = stream.getAudioTracks()[0];
  const deviceLabel = track?.label || 'Default Microphone';

  const Ctor = getAudioContextConstructor();
  if (!Ctor) {
    return {
      stream,
      deviceLabel,
      stop: () => stream.getTracks().forEach((t) => t.stop()),
    };
  }

  const ctx = new Ctor();
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {});
  }
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.72;
  source.connect(analyser);

  const data = new Uint8Array(analyser.fftSize);
  let active = true;
  let rafId = 0;

  const tick = () => {
    if (!active) return;
    analyser.getByteTimeDomainData(data);
    let sumSq = 0;
    for (let i = 0; i < data.length; i++) {
      const normalized = (data[i] - 128) / 128;
      sumSq += normalized * normalized;
    }
    const rms = Math.sqrt(sumSq / data.length);
    const levelPercent = Math.min(100, Math.round(rms * 280));
    const dbApprox = rms > 0.0001 ? Math.max(-60, Math.round(20 * Math.log10(rms))) : -60;
    onLevel(levelPercent, dbApprox);
    rafId = window.requestAnimationFrame(tick);
  };
  tick();

  return {
    stream,
    deviceLabel,
    stop: () => {
      active = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      try {
        source.disconnect();
        analyser.disconnect();
      } catch {
        // Ignore
      }
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
    },
  };
}
