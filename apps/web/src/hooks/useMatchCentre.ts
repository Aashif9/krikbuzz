'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  BallCommentaryDto,
  BallDto,
  ChatMessageDto,
  LeaderboardEntryDto,
  MatchDto,
  WsBallEvent,
  WsChatEvent,
  WsCommentaryEvent,
} from '@krikbuzz/types';
import {
  fetchChatMessages,
  fetchLeaderboard,
  fetchMatchBalls,
  fetchMatchCommentary,
  fetchMatches,
} from '@/services/matches';
import { useMatchWebSocket, type WebSocketStatus } from './useMatchWebSocket';

export interface UseMatchCentreResult {
  match: MatchDto | null;
  balls: BallDto[];
  commentariesBySeq: Record<number, BallCommentaryDto>;
  chatMessages: ChatMessageDto[];
  leaderboard: LeaderboardEntryDto[];
  loading: boolean;
  error: string | null;
  wsStatus: WebSocketStatus;
  hasSequenceGap: boolean;
  lastSeq: number;
  appendChatMessage: (message: ChatMessageDto) => void;
  refreshLeaderboard: () => Promise<void>;
}

export function useMatchCentre(matchId: string): UseMatchCentreResult {
  const [match, setMatch] = useState<MatchDto | null>(null);
  const [balls, setBalls] = useState<BallDto[]>([]);
  const [commentariesBySeq, setCommentariesBySeq] = useState<
    Record<number, BallCommentaryDto>
  >({});
  const [chatMessages, setChatMessages] = useState<ChatMessageDto[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDto[]>([]);
  const [initialSeq, setInitialSeq] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const res = await fetchLeaderboard(matchId);
      setLeaderboard(res.leaderboard);
    } catch {
      // Preserve existing leaderboard if a background refresh fails.
    }
  }, [matchId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    async function hydrate() {
      try {
        const matchesRes = await fetchMatches();
        const found = matchesRes.matches.find((m) => m.id === matchId) ?? null;

        if (!found) {
          if (active) {
            setMatch(null);
            setError('Match not found.');
            setLoading(false);
          }
          return;
        }

        const [ballsRes, commentaryRes, leaderboardRes, chatRes] =
          await Promise.all([
            fetchMatchBalls(matchId, 0),
            fetchMatchCommentary(matchId),
            fetchLeaderboard(matchId),
            fetchChatMessages(matchId),
          ]);

        if (!active) {
          return;
        }

        const commentaryMap: Record<number, BallCommentaryDto> = {};
        for (const item of commentaryRes.commentaries) {
          commentaryMap[item.seq] = item;
        }

        const maxSeq =
          ballsRes.balls.length > 0
            ? ballsRes.balls[ballsRes.balls.length - 1]!.seq
            : 0;

        setMatch(found);
        setBalls(ballsRes.balls);
        setCommentariesBySeq(commentaryMap);
        setLeaderboard(leaderboardRes.leaderboard);
        setChatMessages(chatRes.messages);
        setInitialSeq(maxSeq);
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Failed to load match data.',
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void hydrate();

    return () => {
      active = false;
    };
  }, [matchId]);

  const handleBall = useCallback(
    (event: WsBallEvent) => {
      setMatch(event.match);
      setBalls((prev) => {
        if (prev.some((b) => b.seq === event.ball.seq)) {
          return prev;
        }
        return [...prev, event.ball].sort((a, b) => a.seq - b.seq);
      });

      const isOverComplete =
        event.ball.ball === 6 && event.ball.extraType === null;
      if (isOverComplete || event.match.status === 'COMPLETED') {
        void refreshLeaderboard();
      }
    },
    [refreshLeaderboard],
  );

  const handleCommentary = useCallback((event: WsCommentaryEvent) => {
    setCommentariesBySeq((prev) => ({
      ...prev,
      [event.seq]: event.commentary,
    }));
  }, []);

  const appendChatMessage = useCallback((message: ChatMessageDto) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === message.id)) {
        return prev;
      }
      return [...prev, message];
    });
  }, []);

  const handleChat = useCallback(
    (event: WsChatEvent) => {
      appendChatMessage(event.message);
    },
    [appendChatMessage],
  );

  const handleSequenceGap = useCallback(
    (expectedSeq: number) => {
      void fetchMatchBalls(matchId, Math.max(0, expectedSeq - 1))
        .then((res) => {
          setBalls((prev) => {
            const bySeq = new Map(prev.map((b) => [b.seq, b]));
            for (const ball of res.balls) {
              bySeq.set(ball.seq, ball);
            }
            return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
          });
        })
        .catch(() => undefined);
    },
    [matchId],
  );

  const wsEnabled = useMemo(
    () => !loading && match !== null,
    [loading, match],
  );

  const { status: wsStatus, lastSeq, hasSequenceGap } = useMatchWebSocket({
    matchId,
    initialSeq,
    enabled: wsEnabled,
    onBall: handleBall,
    onCommentary: handleCommentary,
    onChat: handleChat,
    onSequenceGap: handleSequenceGap,
  });

  return {
    match,
    balls,
    commentariesBySeq,
    chatMessages,
    leaderboard,
    loading,
    error,
    wsStatus,
    hasSequenceGap,
    lastSeq,
    appendChatMessage,
    refreshLeaderboard,
  };
}
