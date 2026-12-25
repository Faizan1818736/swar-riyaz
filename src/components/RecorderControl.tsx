import React, { useEffect, useRef, useState } from 'react';
import { Circle, Square, Download, Trash2 } from 'lucide-react';
import { audioEngine } from '../audio/audioEngine';
import { useApp } from '../context/AppContext';

interface RecorderControlProps {
  /** Filename stem used when downloading the recorded take */
  filePrefix?: string;
  compact?: boolean;
}

function getSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return undefined;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const RecorderControl: React.FC<RecorderControlProps> = ({
  filePrefix = 'vocalab-take',
  compact = false,
}) => {
  const { startMic } = useApp();

  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [recordingExt, setRecordingExt] = useState('webm');
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const ownStreamRef = useRef<MediaStream | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      if (ownStreamRef.current) {
        ownStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (urlRef.current) {
        URL.revokeObjectURL(urlRef.current);
      }
    };
  }, []);

  const clearTake = () => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setRecordingUrl(null);
    setElapsedSec(0);
    setError(null);
  };

  const startRecording = async () => {
    setError(null);
    if (typeof MediaRecorder === 'undefined') {
      setError('Recording is not supported in this browser.');
      return;
    }

    clearTake();

    // Reuse existing active mic stream from AudioEngine to avoid double permission prompts
    let stream = audioEngine.getMediaStream();
    if (!stream || stream.getAudioTracks().every((t) => t.readyState === 'ended')) {
      const ok = await startMic();
      if (!ok) {
        setError('Enable microphone access to record a take.');
        return;
      }
      stream = audioEngine.getMediaStream();
    }

    if (!stream) {
      setError('Microphone stream unavailable.');
      return;
    }

    try {
      const mimeType = getSupportedMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      const ext = (mimeType ?? recorder.mimeType ?? '').includes('mp4')
        ? 'm4a'
        : (mimeType ?? recorder.mimeType ?? '').includes('ogg')
        ? 'ogg'
        : 'webm';
      setRecordingExt(ext);
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, {
          type: mimeType || recorder.mimeType || 'audio/webm',
        });
        chunksRef.current = [];
        const url = URL.createObjectURL(blob);
        urlRef.current = url;
        setRecordingUrl(url);
        setIsRecording(false);
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
      };

      recorder.start(250);
      recorderRef.current = recorder;
      setIsRecording(true);
      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        setElapsedSec((Date.now() - startedAt) / 1000);
      }, 200);
    } catch {
      setError('Could not start recording.');
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const handleDownload = () => {
    if (!recordingUrl) return;
    const a = document.createElement('a');
    a.href = recordingUrl;
    a.download = `${filePrefix}-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.${recordingExt}`;
    a.click();
  };

  return (
    <div
      className={`studio-card rounded-2xl ${compact ? 'p-3' : 'p-4'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          {isRecording ? (
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-[#F87171]/20 px-3.5 text-xs font-semibold text-red-100 ring-1 ring-[#F87171]/45 transition hover:bg-[#F87171]/30 active:scale-[0.98]"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop ({formatDuration(elapsedSec)})
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void startRecording()}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[#F87171]/35 bg-[#F87171]/10 px-3.5 text-xs font-semibold text-[#F87171] transition hover:bg-[#F87171]/20 active:scale-[0.98]"
            >
              <Circle className="h-3 w-3 fill-[#F87171] text-[#F87171]" />
              {recordingUrl ? 'New Take' : 'Record Take'}
            </button>
          )}

          {isRecording && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#F87171]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#F87171]" />
              Recording mic…
            </span>
          )}
        </div>

        {!isRecording && !recordingUrl && !error && (
          <span className="text-[11px] text-slate-500">
            Capture your take for instant playback
          </span>
        )}
      </div>

      {error && <p className="mt-2 text-xs text-[#F87171]">{error}</p>}

      {recordingUrl && !isRecording && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <audio
            src={recordingUrl}
            controls
            className="h-9 w-full flex-1 rounded-lg opacity-95"
          />
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#1C2B45] bg-[#05080F] px-3 text-xs font-medium text-[#7DD3FC] transition hover:border-[#38BDF8]/50"
              title="Download recording"
            >
              <Download className="h-3.5 w-3.5" />
              Save
            </button>
            <button
              type="button"
              onClick={clearTake}
              className="inline-flex h-[36px] w-[36px] items-center justify-center rounded-xl border border-[#1C2B45] bg-[#05080F] text-slate-400 transition hover:border-[#F87171]/40 hover:text-[#F87171]"
              aria-label="Discard recording"
              title="Discard take"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
