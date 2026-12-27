'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BallCommentaryDto,
  BallDto,
  ChatMessageDto,
  LeaderboardEntryDto,
  MatchDto,
  MatchScorecardResponse,
  WsBallEvent,
  WsBallUndoneEvent,
  WsChatEvent,
  WsCommentaryEvent,
  WsLeaderboardEvent,
  WsMatchStateEvent,
  WsVoiceCommentaryEvent,
} from '@krikbuzz/types';
import {
  fetchChatMessages,
  fetchLeaderboard,
  fetchMatchBalls,
  fetchMatchById,
  fetchMatchCommentary,
  fetchMatchScorecard,
} from '@/services/matches';
import { mergeMatchCommentary } from '@/lib/commentaryMerge';
import { useMatchWebSocket, type WebSocketStatus } from './useMatchWebSocket';

export interface UseMatchCentreResult {
  match: MatchDto | null;
  balls: BallDto[];
  commentariesBySeq: Record<number, BallCommentaryDto>;
  latestVoiceEvent: WsVoiceCommentaryEvent | null;
  chatMessages: ChatMessageDto[];
  leaderboard: LeaderboardEntryDto[];
  leaderboardLoading: boolean;
  leaderboardError: string | null;
  scorecard: MatchScorecardResponse | null;
  loading: boolean;
  error: string | null;
  wsStatus: WebSocketStatus;
  hasSequenceGap: boolean;
  lastSeq: number;
  appendChatMessage: (message: ChatMessageDto) => void;
  refreshLeaderboard: () => Promise<void>;
  refreshScorecard: () => Promise<void>;
}

export function useMatchCentre(matchId: string): UseMatchCentreResult {
  const [match, setMatch] = useState<MatchDto | null>(null);
  const [balls, setBalls] = useState<BallDto[]>([]);
  const [commentariesBySeq, setCommentariesBySeq] = useState<
    Record<number, BallCommentaryDto>
  >({});
  const [latestVoiceEvent, setLatestVoiceEvent] =
    useState<WsVoiceCommentaryEvent | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessageDto[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDto[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState<boolean>(false);
  const inFlightScorecardRef = useRef<boolean>(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [scorecard, setScorecard] = useState<MatchScorecardResponse | null>(
    null,
  );
  const [initialSeq, setInitialSeq] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const refreshLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    try {
      const res = await fetchLeaderboard(matchId);
      setLeaderboard(res.leaderboard);
      setLeaderboardError(null);
    } catch (err) {
      setLeaderboardError(
        err instanceof Error ? err.message : 'Failed to load leaderboard.',
      );
    } finally {
      setLeaderboardLoading(false);
    }
  }, [matchId]);

  const refreshScorecard = useCallback(async () => {
    if (inFlightScorecardRef.current) {
      return;
    }
    inFlightScorecardRef.current = true;
    try {
      const res = await fetchMatchScorecard(matchId);
      setScorecard(res);
    } catch {
      // Preserve existing scorecard if background refresh fails.
    } finally {
      inFlightScorecardRef.current = false;
    }
  }, [matchId]);

  const refreshCommentary = useCallback(async () => {
    try {
      const res = await fetchMatchCommentary(matchId);
      setCommentariesBySeq((prev) =>
        mergeMatchCommentary(prev, res.commentaries, matchId),
      );
    } catch {
      // Preserve existing commentary if reconnect fetch fails.
    }
  }, [matchId]);

  useEffect(() => {
    let active = true;
    let hasCachedMatch = false;
    try {
      const cachedRaw = window.sessionStorage.getItem(`krikbuzz_match_${matchId}`);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as MatchDto;
        if (cached && cached.id === matchId) {
          setMatch(cached);
          setLoading(false);
          hasCachedMatch = true;
        }
      }
    } catch {
      // Ignore storage errors.
    }
    if (!hasCachedMatch) {
      setLoading(true);
      setMatch(null);
    }
    setError(null);
    setBalls([]);
    setCommentariesBySeq({});
    setLatestVoiceEvent(null);
    setChatMessages([]);
    setLeaderboard([]);
    setLeaderboardError(null);
    setScorecard(null);
    setInitialSeq(0);

    async function hydrate() {
      // Load secondary panels in parallel without blocking the scoreboard or WebSocket.
      void fetchMatchCommentary(matchId)
        .then((res) => {
          if (!active) return;
          setCommentariesBySeq((prev) =>
            mergeMatchCommentary(prev, res.commentaries, matchId),
          );
        })
        .catch(() => undefined);

      void fetchLeaderboard(matchId)
        .then((res) => {
          if (!active) return;
          setLeaderboard(res.leaderboard);
          setLeaderboardError(null);
        })
        .catch((err) => {
          if (!active) return;
          setLeaderboardError(
            err instanceof Error ? err.message : 'Failed to load leaderboard.',
          );
        });

      void fetchChatMessages(matchId)
        .then((res) => {
          if (!active) return;
          setChatMessages(res.messages);
        })
        .catch(() => undefined);

      void fetchMatchScorecard(matchId)
        .then((res) => {
          if (!active) return;
          setScorecard(res);
        })
        .catch(() => undefined);

      try {
        const [matchRes, ballsRes] = await Promise.all([
          fetchMatchById(matchId),
          fetchMatchBalls(matchId, 0),
        ]);

        if (!active) {
          return;
        }

        const maxSeq =
          ballsRes.balls.length > 0
            ? ballsRes.balls[ballsRes.balls.length - 1]!.seq
            : 0;

        setMatch(matchRes.match);
        try {
          window.sessionStorage.setItem(
            `krikbuzz_match_${matchId}`,
            JSON.stringify(matchRes.match),
          );
        } catch {
          // Ignore storage errors.
        }
        setBalls(ballsRes.balls);
        setInitialSeq(maxSeq);
        setLoading(false);
      } catch (err) {
        if (active) {
          setMatch(null);
          setError(
            err instanceof Error ? err.message : 'Failed to load match data.',
          );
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
      setMatch((prevMatch) => {
        if (
          prevMatch &&
          prevMatch.status === 'COMPLETED' &&
          event.match.status === 'LIVE' &&
          event.match.currentInnings === 1
        ) {
          setChatMessages([]);
          setCommentariesBySeq({});
        }
        return event.match;
      });
      setBalls((prev) => {
        const last = prev.length > 0 ? prev[prev.length - 1] : null;
        if (
          last &&
          (event.ball.innings < last.innings ||
            (event.ball.innings === last.innings &&
              event.ball.over < last.over))
        ) {
          setChatMessages([]);
          setCommentariesBySeq({});
        }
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
      void refreshScorecard();
    },
    [refreshLeaderboard, refreshScorecard],
  );

  const handleBallUndone = useCallback(
    (event: WsBallUndoneEvent) => {
      setMatch(event.match);
      setBalls((prev) => prev.filter((b) => b.seq !== event.undoneSeq));
      setCommentariesBySeq((prev) => {
        if (!(event.undoneSeq in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[event.undoneSeq];
        return next;
      });
      void refreshLeaderboard();
      void refreshScorecard();
    },
    [refreshLeaderboard, refreshScorecard],
  );

  const handleMatchState = useCallback(
    (event: WsMatchStateEvent) => {
      setMatch((prevMatch) => {
        if (
          prevMatch &&
          prevMatch.status === 'COMPLETED' &&
          event.match.status === 'LIVE' &&
          event.match.currentInnings === 1
        ) {
          setChatMessages([]);
          setCommentariesBySeq({});
        }
        return event.match;
      });
      void refreshScorecard();
    },
    [refreshScorecard],
  );

  const handleCommentary = useCallback((event: WsCommentaryEvent) => {
    setCommentariesBySeq((prev) => ({
      ...prev,
      [event.seq]: event.commentary,
    }));
  }, []);

  const handleVoiceCommentary = useCallback((event: WsVoiceCommentaryEvent) => {
    setLatestVoiceEvent(event);
  }, []);

  const handleLeaderboard = useCallback((event: WsLeaderboardEvent) => {
    setLeaderboard(event.leaderboard);
    setLeaderboardError(null);
  }, []);

  const handleWsReconnect = useCallback(() => {
    void refreshLeaderboard();
    void refreshCommentary();
  }, [refreshCommentary, refreshLeaderboard]);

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
    onBallUndone: handleBallUndone,
    onMatchState: handleMatchState,
    onCommentary: handleCommentary,
    onVoiceCommentary: handleVoiceCommentary,
    onLeaderboard: handleLeaderboard,
    onReconnect: handleWsReconnect,
    onChat: handleChat,
    onSequenceGap: handleSequenceGap,
  });

  return {
    match,
    balls,
    commentariesBySeq,
    latestVoiceEvent,
    chatMessages,
    leaderboard,
    leaderboardLoading,
    leaderboardError,
    scorecard,
    loading,
    error,
    wsStatus,
    hasSequenceGap,
    lastSeq,
    appendChatMessage,
    refreshLeaderboard,
    refreshScorecard,
  };
}
