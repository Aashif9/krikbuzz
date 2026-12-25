'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  WsBallEvent,
  WsBallUndoneEvent,
  WsChatEvent,
  WsCommentaryEvent,
  WsLeaderboardEvent,
  WsMatchEvent,
  WsMatchStateEvent,
  WsVoiceCommentaryEvent,
} from '@krikbuzz/types';
import { publicEnv } from '@/lib/env';

export type WebSocketStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export interface UseMatchWebSocketOptions {
  matchId: string;
  initialSeq?: number;
  enabled?: boolean;
  onBall?: (event: WsBallEvent) => void;
  onBallUndone?: (event: WsBallUndoneEvent) => void;
  onMatchState?: (event: WsMatchStateEvent) => void;
  onChat?: (event: WsChatEvent) => void;
  onCommentary?: (event: WsCommentaryEvent) => void;
  onVoiceCommentary?: (event: WsVoiceCommentaryEvent) => void;
  onLeaderboard?: (event: WsLeaderboardEvent) => void;
  onReconnect?: () => void;
  onSequenceGap?: (expectedSeq: number, receivedSeq: number) => void;
}

export interface UseMatchWebSocketResult {
  status: WebSocketStatus;
  lastSeq: number;
  hasSequenceGap: boolean;
}

const INITIAL_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 10000;

export function useMatchWebSocket({
  matchId,
  initialSeq = 0,
  enabled = true,
  onBall,
  onBallUndone,
  onMatchState,
  onChat,
  onCommentary,
  onVoiceCommentary,
  onLeaderboard,
  onReconnect,
  onSequenceGap,
}: UseMatchWebSocketOptions): UseMatchWebSocketResult {
  const [status, setStatus] = useState<WebSocketStatus>(
    enabled ? 'connecting' : 'disconnected',
  );
  const [lastSeq, setLastSeq] = useState<number>(initialSeq);
  const [hasSequenceGap, setHasSequenceGap] = useState<boolean>(false);

  const lastSeqRef = useRef<number>(initialSeq);
  const onBallRef = useRef(onBall);
  const onBallUndoneRef = useRef(onBallUndone);
  const onMatchStateRef = useRef(onMatchState);
  const onChatRef = useRef(onChat);
  const onCommentaryRef = useRef(onCommentary);
  const onVoiceCommentaryRef = useRef(onVoiceCommentary);
  const onLeaderboardRef = useRef(onLeaderboard);
  const onReconnectRef = useRef(onReconnect);
  const onSequenceGapRef = useRef(onSequenceGap);

  useEffect(() => {
    if (initialSeq > lastSeqRef.current) {
      lastSeqRef.current = initialSeq;
      setLastSeq(initialSeq);
    }
  }, [initialSeq]);

  useEffect(() => {
    onBallRef.current = onBall;
  }, [onBall]);

  useEffect(() => {
    onBallUndoneRef.current = onBallUndone;
  }, [onBallUndone]);

  useEffect(() => {
    onMatchStateRef.current = onMatchState;
  }, [onMatchState]);

  useEffect(() => {
    onChatRef.current = onChat;
  }, [onChat]);

  useEffect(() => {
    onCommentaryRef.current = onCommentary;
  }, [onCommentary]);

  useEffect(() => {
    onVoiceCommentaryRef.current = onVoiceCommentary;
  }, [onVoiceCommentary]);

  useEffect(() => {
    onLeaderboardRef.current = onLeaderboard;
  }, [onLeaderboard]);

  useEffect(() => {
    onReconnectRef.current = onReconnect;
  }, [onReconnect]);

  useEffect(() => {
    onSequenceGapRef.current = onSequenceGap;
  }, [onSequenceGap]);

  useEffect(() => {
    if (!enabled || !matchId) {
      setStatus('disconnected');
      return;
    }

    let isUnmounted = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectDelay = INITIAL_RECONNECT_DELAY_MS;

    const connect = (isReconnect: boolean) => {
      if (isUnmounted) {
        return;
      }

      setStatus(isReconnect ? 'reconnecting' : 'connecting');
      const baseWsUrl =
        typeof window !== 'undefined' &&
        window.location.protocol === 'https:' &&
        publicEnv.wsUrl.startsWith('ws://')
          ? publicEnv.wsUrl.replace(/^ws:\/\//, 'wss://')
          : publicEnv.wsUrl;
      const url = `${baseWsUrl}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (isUnmounted) {
          return;
        }
        reconnectDelay = INITIAL_RECONNECT_DELAY_MS;
        setStatus('connected');
        if (isReconnect) {
          onReconnectRef.current?.();
        }
      };

      ws.onmessage = (message) => {
        if (isUnmounted) {
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(String(message.data));
        } catch {
          return;
        }

        if (typeof parsed !== 'object' || parsed === null) {
          return;
        }

        const event = parsed as WsMatchEvent;

        if (event.type === 'match_state') {
          onMatchStateRef.current?.(event);
          return;
        }

        if (event.type === 'ball_undone') {
          const nextSeq = Math.min(
            lastSeqRef.current,
            Math.max(0, event.undoneSeq - 1),
          );
          lastSeqRef.current = nextSeq;
          setLastSeq(nextSeq);
          onBallUndoneRef.current?.(event);
          return;
        }

        if (event.type === 'chat') {
          onChatRef.current?.(event);
          return;
        }

        if (event.type === 'commentary') {
          onCommentaryRef.current?.(event);
          return;
        }

        if (event.type === 'voice_commentary') {
          onVoiceCommentaryRef.current?.(event);
          return;
        }

        if (event.type === 'leaderboard') {
          onLeaderboardRef.current?.(event);
          return;
        }

        if (event.type !== 'ball' || typeof event.seq !== 'number') {
          return;
        }

        if (event.seq <= lastSeqRef.current) {
          return;
        }

        if (lastSeqRef.current > 0 && event.seq > lastSeqRef.current + 1) {
          setHasSequenceGap(true);
          onSequenceGapRef.current?.(lastSeqRef.current + 1, event.seq);
        } else {
          setHasSequenceGap(false);
        }

        lastSeqRef.current = event.seq;
        setLastSeq(event.seq);
        onBallRef.current?.(event);
      };

      ws.onclose = () => {
        if (isUnmounted) {
          return;
        }
        setStatus('reconnecting');
        const delay = reconnectDelay;
        reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY_MS);
        reconnectTimer = setTimeout(() => {
          connect(true);
        }, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect(false);

    return () => {
      isUnmounted = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      setStatus('disconnected');
    };
  }, [matchId, enabled]);

  return {
    status,
    lastSeq,
    hasSequenceGap,
  };
}
