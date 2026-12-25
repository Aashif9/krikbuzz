'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { WsVoiceCommentaryEvent } from '@krikbuzz/types';
import { publicEnv } from '@/lib/env';

interface VoiceCommentaryPlayerProps {
  matchId: string;
  latestEvent: WsVoiceCommentaryEvent | null;
}

type PlaybackStatus =
  | 'Off'
  | 'Listening'
  | 'Loading'
  | 'Speaking'
  | 'Paused'
  | 'Error';

const MAX_QUEUE_SIZE = 5;

function resolveAudioSrc(audioUrl: string): string {
  if (audioUrl.startsWith('http://') || audioUrl.startsWith('https://')) {
    return audioUrl;
  }
  const base = publicEnv.apiUrl.replace(/\/+$/, '');
  return `${base}${audioUrl.startsWith('/') ? '' : '/'}${audioUrl}`;
}

export function VoiceCommentaryPlayer({
  matchId,
  latestEvent,
}: VoiceCommentaryPlayerProps) {
  const [enabled, setEnabled] = useState(false);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [status, setStatus] = useState<PlaybackStatus>('Off');
  const [currentText, setCurrentText] = useState<string | null>(null);
  const [queueCount, setQueueCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const queueRef = useRef<WsVoiceCommentaryEvent[]>([]);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const isPlayingRef = useRef(false);
  const enabledAtMsRef = useRef<number>(0);

  const stopAndClear = useCallback((nextStatus: PlaybackStatus) => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    queueRef.current = [];
    isPlayingRef.current = false;
    setQueueCount(0);
    setCurrentText(null);
    setStatus(nextStatus);
  }, []);

  // Clear queue and stop audio when switching matches.
  useEffect(() => {
    seenKeysRef.current.clear();
    setErrorMsg(null);
    setPaused(false);
    setEnabled(false);
    stopAndClear('Off');
  }, [matchId, stopAndClear]);

  // Cleanup audio element on unmount.
  useEffect(() => {
    return () => {
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
      }
    };
  }, []);

  const playNext = useCallback(() => {
    if (!enabled || paused || isPlayingRef.current) {
      return;
    }

    const next = queueRef.current.shift();
    setQueueCount(queueRef.current.length);

    if (!next) {
      setStatus('Listening');
      return;
    }

    let audio = audioRef.current;
    if (!audio) {
      audio = new Audio();
      audioRef.current = audio;
    }

    audio.muted = muted;
    audio.volume = volume;
    audio.src = resolveAudioSrc(next.audioUrl);

    isPlayingRef.current = true;
    setCurrentText(next.text);
    setStatus('Loading');
    setErrorMsg(null);

    audio.onplaying = () => {
      setStatus('Speaking');
    };

    audio.onended = () => {
      isPlayingRef.current = false;
      setCurrentText(null);
      playNext();
    };

    audio.onerror = () => {
      isPlayingRef.current = false;
      setErrorMsg('Unable to load voice commentary clip.');
      setStatus('Error');
      setCurrentText(null);
      playNext();
    };

    void audio.play().catch(() => {
      isPlayingRef.current = false;
      setStatus('Paused');
      setPaused(true);
      setErrorMsg('Browser blocked autoplay. Press Play to resume.');
    });
  }, [enabled, muted, paused, volume]);

  // Sync mute & volume to active audio element.
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.muted = muted;
      audio.volume = volume;
    }
  }, [muted, volume]);

  // Enqueue incoming live voice events chronologically.
  useEffect(() => {
    if (!enabled || !latestEvent || latestEvent.matchId !== matchId) {
      return;
    }

    const eventTimeMs = Date.parse(latestEvent.createdAt);
    if (Number.isFinite(eventTimeMs) && eventTimeMs < enabledAtMsRef.current - 5000) {
      // Ignore historical/replayed clips from before voice was enabled.
      return;
    }

    const key = `${latestEvent.matchId}:${latestEvent.innings}:${latestEvent.seq}`;
    if (seenKeysRef.current.has(key)) {
      return;
    }
    seenKeysRef.current.add(key);

    const nextQueue = [...queueRef.current, latestEvent].sort((a, b) => {
      if (a.innings !== b.innings) {
        return a.innings - b.innings;
      }
      return a.seq - b.seq;
    });

    while (nextQueue.length > MAX_QUEUE_SIZE) {
      // Discard oldest stale clip when playback falls too far behind live play.
      nextQueue.shift();
    }

    queueRef.current = nextQueue;
    setQueueCount(nextQueue.length);

    if (!paused && !isPlayingRef.current) {
      playNext();
    }
  }, [enabled, latestEvent, matchId, paused, playNext]);

  function handleToggleEnable() {
    if (enabled) {
      setEnabled(false);
      setPaused(false);
      setErrorMsg(null);
      stopAndClear('Off');
      return;
    }

    // User click satisfies browser autoplay policy.
    if (!audioRef.current) {
      audioRef.current = new Audio();
    }
    enabledAtMsRef.current = Date.now();
    setEnabled(true);
    setPaused(false);
    setErrorMsg(null);
    setStatus('Listening');
  }

  function handleTogglePause() {
    if (!enabled) {
      return;
    }
    const audio = audioRef.current;
    if (paused) {
      setPaused(false);
      setErrorMsg(null);
      if (audio && audio.src && isPlayingRef.current) {
        void audio.play().catch(() => {
          setPaused(true);
          setStatus('Paused');
        });
      } else {
        playNext();
      }
    } else {
      setPaused(true);
      audio?.pause();
      setStatus('Paused');
    }
  }

  return (
    <section
      aria-label="Live voice commentary"
      className="rounded-md border border-light-outline bg-light-surface-card px-4 py-3 shadow-sm dark:border-outline dark:bg-surface-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={handleToggleEnable}
            aria-pressed={enabled}
            className={`rounded px-3 py-1.5 text-xs font-bold transition ${
              enabled
                ? 'bg-light-primary text-light-on-primary dark:bg-primary dark:text-on-primary'
                : 'border border-light-outline bg-light-surface text-light-on-surface hover:border-light-primary dark:border-outline dark:bg-surface dark:text-on-surface dark:hover:border-primary'
            }`}
          >
            {enabled ? 'Disable Voice Commentary' : 'Enable Voice Commentary'}
          </button>

          <div className="flex items-center gap-2 text-xs">
            <span
              className={`h-2 w-2 rounded-full ${
                status === 'Speaking'
                  ? 'animate-pulse bg-light-primary motion-reduce:animate-none dark:bg-primary'
                  : status === 'Error'
                    ? 'bg-light-error dark:bg-error'
                    : enabled
                      ? 'bg-light-secondary dark:bg-secondary'
                      : 'bg-light-outline dark:bg-outline'
              }`}
            />
            <span className="font-mono font-semibold text-light-on-surface dark:text-on-surface">
              {status}
            </span>
            {enabled && queueCount > 0 && (
              <span className="font-mono text-[11px] text-light-on-surface-muted dark:text-on-surface-muted">
                ({queueCount} queued)
              </span>
            )}
          </div>
        </div>

        {enabled && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleTogglePause}
              className="rounded border border-light-outline px-2.5 py-1 text-xs font-semibold text-light-on-surface hover:bg-light-surface-elevated dark:border-outline dark:text-on-surface dark:hover:bg-surface-elevated"
            >
              {paused ? 'Play' : 'Pause'}
            </button>

            <button
              type="button"
              onClick={() => setMuted((prev) => !prev)}
              aria-pressed={muted}
              className="rounded border border-light-outline px-2.5 py-1 text-xs font-semibold text-light-on-surface hover:bg-light-surface-elevated dark:border-outline dark:text-on-surface dark:hover:bg-surface-elevated"
            >
              {muted ? 'Unmute' : 'Mute'}
            </button>

            <label className="flex items-center gap-1.5 text-xs text-light-on-surface-muted dark:text-on-surface-muted">
              <span>Vol</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const nextVol = Number(e.target.value);
                  setVolume(nextVol);
                  if (muted && nextVol > 0) {
                    setMuted(false);
                  }
                }}
                aria-label="Voice commentary volume"
                className="h-1.5 w-20 accent-light-primary dark:accent-primary"
              />
            </label>
          </div>
        )}
      </div>

      {enabled && currentText && (
        <p className="mt-2 border-t border-light-outline pt-2 text-xs text-light-on-surface dark:border-outline dark:text-on-surface">
          <span className="font-semibold text-light-primary dark:text-primary">
            Speaking:{' '}
          </span>
          {currentText}
        </p>
      )}

      {errorMsg && (
        <p
          role="alert"
          className="mt-2 rounded bg-light-error-container px-2.5 py-1.5 text-xs font-semibold text-light-on-error-container dark:bg-error-container dark:text-on-error-container"
        >
          {errorMsg}
        </p>
      )}
    </section>
  );
}
