'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BallDto,
  MatchDto,
  WsVoiceCommentaryEvent,
} from '@krikbuzz/types';
import {
  CommentaryAudioSelector,
  DeliveryAudioArbitrator,
  resolveCommentaryClipUrl,
} from '@/lib/commentaryAudioRotation';
import { publicEnv } from '@/lib/env';

interface VoiceCommentaryPlayerProps {
  matchId: string;
  match?: MatchDto | null;
  latestBall?: BallDto | null;
  initialMaxSeq?: number;
  latestEvent: WsVoiceCommentaryEvent | null;
}

type PlaybackStatus =
  | 'Off'
  | 'Listening'
  | 'Loading'
  | 'Speaking'
  | 'Paused'
  | 'Error';

const MAX_QUEUE_SIZE = 2;
const STORAGE_MUTED_KEY = 'krikbuzz_voice_muted';
const STORAGE_VOLUME_KEY = 'krikbuzz_voice_volume';

function resolveAudioSrc(audioUrl: string): string {
  if (
    audioUrl.startsWith('http://') ||
    audioUrl.startsWith('https://') ||
    audioUrl.startsWith('/audio/')
  ) {
    return audioUrl;
  }
  const base = publicEnv.apiUrl.replace(/\/+$/, '');
  return `${base}${audioUrl.startsWith('/') ? '' : '/'}${audioUrl}`;
}

export function VoiceCommentaryPlayer({
  matchId,
  match = null,
  latestBall = null,
  initialMaxSeq = 0,
  latestEvent,
}: VoiceCommentaryPlayerProps) {
  const [enabled, setEnabled] = useState(true);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [status, setStatus] = useState<PlaybackStatus>('Listening');
  const [currentText, setCurrentText] = useState<string | null>(null);
  const [currentSourceKind, setCurrentSourceKind] = useState<
    'AI' | 'PRERECORDED' | null
  >(null);
  const [ttsUnavailable, setTtsUnavailable] = useState(false);
  const [queueCount, setQueueCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const selectorRef = useRef<CommentaryAudioSelector | null>(null);
  const arbitratorRef = useRef<DeliveryAudioArbitrator | null>(null);
  const isPlayingRef = useRef(false);
  const enabledAtMsRef = useRef<number>(Date.now());
  const baselineSeqRef = useRef<number>(initialMaxSeq);

  if (!selectorRef.current) {
    selectorRef.current = new CommentaryAudioSelector();
  }
  if (!arbitratorRef.current) {
    arbitratorRef.current = new DeliveryAudioArbitrator(MAX_QUEUE_SIZE);
  }

  // Restore persisted user mute/volume preferences safely on client mount.
  useEffect(() => {
    try {
      const savedMuted = window.localStorage.getItem(STORAGE_MUTED_KEY);
      if (savedMuted === 'true' || savedMuted === 'false') {
        setMuted(savedMuted === 'true');
      }
      const savedVol = window.localStorage.getItem(STORAGE_VOLUME_KEY);
      if (savedVol !== null) {
        const parsed = Number.parseFloat(savedVol);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
          setVolume(parsed);
        }
      }
    } catch {
      // Ignore storage access restrictions.
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_MUTED_KEY, String(muted));
    } catch {
      // Ignore storage access restrictions.
    }
  }, [muted]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_VOLUME_KEY, String(volume));
    } catch {
      // Ignore storage access restrictions.
    }
  }, [volume]);

  useEffect(() => {
    if (initialMaxSeq > baselineSeqRef.current) {
      baselineSeqRef.current = initialMaxSeq;
    }
  }, [initialMaxSeq]);

  const stopAndClear = useCallback((nextStatus: PlaybackStatus) => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    arbitratorRef.current?.clearQueue();
    isPlayingRef.current = false;
    setQueueCount(0);
    setCurrentText(null);
    setCurrentSourceKind(null);
    setStatus(nextStatus);
  }, []);

  // Clear queue, delivery tracking, and stop audio when switching matches.
  useEffect(() => {
    arbitratorRef.current?.reset();
    baselineSeqRef.current = initialMaxSeq;
    setErrorMsg(null);
    setPaused(false);
    setEnabled(false);
    setTtsUnavailable(false);
    stopAndClear('Off');
  }, [matchId, initialMaxSeq, stopAndClear]);

  // Avoid replaying queued stale clips accumulated while the tab was hidden.
  useEffect(() => {
    function handleVisibilityChange() {
      if (!document.hidden && enabled) {
        enabledAtMsRef.current = Date.now();
        if (latestBall && latestBall.seq > baselineSeqRef.current) {
          baselineSeqRef.current = latestBall.seq;
        }
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, latestBall]);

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
    const arbitrator = arbitratorRef.current;
    if (!enabled || paused || isPlayingRef.current || !arbitrator) {
      return;
    }

    const next = arbitrator.shiftNext(true);
    setQueueCount(arbitrator.getQueueLength());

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
    setCurrentSourceKind(next.sourceKind);
    setStatus('Loading');
    setErrorMsg(null);

    audio.onplaying = () => {
      setStatus('Speaking');
    };

    audio.onended = () => {
      isPlayingRef.current = false;
      setCurrentText(null);
      setCurrentSourceKind(null);
      playNext();
    };

    audio.onerror = () => {
      isPlayingRef.current = false;

      // Retry with another clip from the same category (or general) if a prerecorded asset fails.
      if (
        next.sourceKind === 'PRERECORDED' &&
        next.clipId &&
        next.category &&
        (next.retryCount ?? 0) < 2 &&
        selectorRef.current
      ) {
        selectorRef.current.markClipFailed(next.clipId);
        const replacementClipId = selectorRef.current.selectNextClip(
          next.category,
          { allowGeneralFallback: true },
        );
        if (replacementClipId) {
          arbitrator.unshiftRetry({
            ...next,
            clipId: replacementClipId,
            audioUrl: resolveCommentaryClipUrl(replacementClipId),
            retryCount: (next.retryCount ?? 0) + 1,
          });
          setQueueCount(arbitrator.getQueueLength());
          playNext();
          return;
        }
      }

      setErrorMsg('Unable to load voice commentary clip.');
      setStatus('Error');
      setCurrentText(null);
      setCurrentSourceKind(null);
      playNext();
    };

    void audio.play().catch(() => {
      isPlayingRef.current = false;
      setStatus('Listening');
      const unlock = () => {
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
        if (enabled && !isPlayingRef.current) {
          playNext();
        }
      };
      window.addEventListener('pointerdown', unlock, { once: true });
      window.addEventListener('keydown', unlock, { once: true });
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

  // Handle incoming live AI-generated voice commentary events.
  useEffect(() => {
    if (!enabled || !latestEvent || latestEvent.matchId !== matchId) {
      return;
    }

    const providerState =
      latestEvent.providerState ?? latestEvent.voiceCommentary?.providerState;
    setTtsUnavailable(
      providerState === 'UNAVAILABLE' || providerState === 'UNCONFIGURED',
    );

    if (typeof document !== 'undefined' && document.hidden) {
      return;
    }

    const isFallbackClip = Boolean(
      latestEvent.isFallback || latestEvent.voiceCommentary?.isFallback,
    );
    if (isFallbackClip && match) {
      // Prerecorded delivery rotation handles non-TTS deliveries with rich variety.
      return;
    }

    const eventTimeMs = Date.parse(latestEvent.createdAt);
    if (
      Number.isFinite(eventTimeMs) &&
      eventTimeMs < enabledAtMsRef.current - 5000
    ) {
      return;
    }

    const arbitrator = arbitratorRef.current;
    if (!arbitrator) {
      return;
    }

    const added = arbitrator.enqueueAiEvent(latestEvent, isPlayingRef.current);
    setQueueCount(arbitrator.getQueueLength());
    if (added && !paused && !isPlayingRef.current) {
      playNext();
    }
  }, [enabled, latestEvent, match, matchId, paused, playNext]);

  // Handle live cricket deliveries with non-repeating prerecorded commentary rotation.
  useEffect(() => {
    if (!enabled || !match || !latestBall || latestBall.matchId !== matchId) {
      return;
    }

    if (typeof document !== 'undefined' && document.hidden) {
      baselineSeqRef.current = Math.max(baselineSeqRef.current, latestBall.seq);
      return;
    }

    if (latestBall.seq <= baselineSeqRef.current) {
      return;
    }

    baselineSeqRef.current = latestBall.seq;

    const selector = selectorRef.current;
    const arbitrator = arbitratorRef.current;
    if (!selector || !arbitrator) {
      return;
    }

    const added = arbitrator.enqueuePrerecordedDelivery(
      latestBall,
      match,
      selector,
      isPlayingRef.current,
    );
    setQueueCount(arbitrator.getQueueLength());
    if (added > 0 && !paused && !isPlayingRef.current) {
      playNext();
    }
  }, [enabled, latestBall, match, matchId, paused, playNext]);

  function handleToggleEnable() {
    if (enabled) {
      setEnabled(false);
      setPaused(false);
      setErrorMsg(null);
      setTtsUnavailable(false);
      stopAndClear('Off');
      return;
    }

    // User click satisfies browser autoplay policy; skip historical deliveries.
    if (!audioRef.current) {
      audioRef.current = new Audio();
    }
    enabledAtMsRef.current = Date.now();
    if (latestBall && latestBall.seq > baselineSeqRef.current) {
      baselineSeqRef.current = latestBall.seq;
    }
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
      className="rounded-md border border-light-outline bg-light-surface-card px-4 py-2.5 shadow-sm dark:border-outline dark:bg-surface-card"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={handleToggleEnable}
            aria-pressed={enabled}
            aria-label={
              enabled ? 'Disable voice commentary' : 'Enable voice commentary'
            }
            title={
              enabled ? 'Disable voice commentary' : 'Enable voice commentary'
            }
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border transition ${
              enabled
                ? 'border-light-primary bg-light-primary text-light-on-primary dark:border-primary dark:bg-primary dark:text-on-primary'
                : 'border-light-outline bg-light-surface text-light-on-surface-muted hover:border-light-primary dark:border-outline dark:bg-surface dark:text-on-surface-muted dark:hover:border-primary'
            }`}
          >
            {enabled ? (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            )}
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
              {enabled ? status : 'Off'}
            </span>
            {enabled && queueCount > 0 && (
              <span className="font-mono text-[11px] text-light-on-surface-muted dark:text-on-surface-muted">
                ({queueCount} queued)
              </span>
            )}
          </div>
        </div>

        {enabled && (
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
        )}
      </div>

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
