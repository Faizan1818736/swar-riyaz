import type { MicStatus } from '../types';
import { TanpuraSynth } from './tanpuraSynth';
import { ReferenceSynth } from './referenceSynth';
import { TalaSynth } from './talaSynth';
import { YinPitchDetector, sensitivityToRmsThreshold } from './pitchDetector';

/**
 * Shared singleton Web Audio manager handling mobile-safe AudioContext unlock,
 * microphone permission lifecycle, live AnalyserNode frames, and synths.
 */
class AudioEngine {
  public ctx: AudioContext | null = null;
  public analyser: AnalyserNode | null = null;
  public readonly tanpura = new TanpuraSynth();
  public readonly reference = new ReferenceSynth();
  public readonly tala = new TalaSynth();
  public readonly detector = new YinPitchDetector();

  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private timeDomainBuffer: Float32Array<ArrayBuffer> | null = null;
  private micStatus: MicStatus = 'idle';
  private errorMessage: string | null = null;
  private listeners = new Set<(status: MicStatus, error: string | null) => void>();

  public subscribe(listener: (status: MicStatus, error: string | null) => void): () => void {
    this.listeners.add(listener);
    listener(this.micStatus, this.errorMessage);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(status: MicStatus, error: string | null = null): void {
    this.micStatus = status;
    this.errorMessage = error;
    this.listeners.forEach((l) => l(status, error));
  }

  public getMicStatus(): MicStatus {
    return this.micStatus;
  }

  public getMediaStream(): MediaStream | null {
    return this.mediaStream;
  }

  /**
   * Creates or resumes the AudioContext. Always call in response to a user gesture
   * so iOS Safari and Android Chrome unlock audio playback immediately.
   */
  public async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    return this.ctx;
  }

  public async startMicrophone(): Promise<boolean> {
    if (this.micStatus === 'active' && this.analyser) return true;
    if (this.micStatus === 'requesting') return false;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.emit(
        'error',
        'Microphone API unavailable. On mobile Wi-Fi, open this app via HTTPS (accepted cert) or localhost.'
      );
      return false;
    }

    this.emit('requesting', null);

    try {
      const ctx = await this.ensureContext();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });

      this.mediaStream = stream;
      this.sourceNode = ctx.createMediaStreamSource(stream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      this.analyser.smoothingTimeConstant = 0;

      // Connect mic to analyser ONLY (never to destination, to prevent feedback!)
      this.sourceNode.connect(this.analyser);
      const buffer = new ArrayBuffer(this.analyser.fftSize * 4);
      this.timeDomainBuffer = new Float32Array(buffer);
      this.detector.reset();

      // Handle user revoking permission mid-session
      const track = stream.getAudioTracks()[0];
      if (track) {
        track.onended = () => {
          this.stopMicrophone();
        };
      }

      this.emit('active', null);
      return true;
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.emit(
          'denied',
          'Microphone permission was blocked. Enable it in your browser site settings and tap Retry.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.emit('error', 'No microphone was found on this device.');
      } else {
        this.emit('error', 'Could not start the microphone. Please check audio permissions.');
      }
      return false;
    }
  }

  public stopMicrophone(): void {
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    this.timeDomainBuffer = null;
    this.detector.reset();
    this.emit('idle', null);
  }

  public readPitchFrame(micSensitivity: number, smoothingEnabled: boolean, nowMs: number) {
    if (!this.ctx || !this.analyser || !this.timeDomainBuffer || this.micStatus !== 'active') {
      return null;
    }
    this.analyser.getFloatTimeDomainData(this.timeDomainBuffer);
    const threshold = sensitivityToRmsThreshold(micSensitivity);
    return this.detector.detect(
      this.timeDomainBuffer,
      this.ctx.sampleRate,
      threshold,
      smoothingEnabled,
      nowMs
    );
  }
}

export const audioEngine = new AudioEngine();
