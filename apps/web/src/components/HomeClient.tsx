'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type {
  BallCommentaryDto,
  BallDto,
  LeaderboardEntryDto,
  MatchDto,
  WsBallEvent,
  WsBallUndoneEvent,
  WsCommentaryEvent,
  WsLeaderboardEvent,
  WsMatchStateEvent,
} from '@krikbuzz/types';
import { StitchIcon } from '@/components/StitchIcon';
import { TeamFlag } from '@/components/TeamFlag';
import { selectCurrentMatchCycleBalls } from '@/lib/matchCycle';
import { useAuth } from '@/hooks/useAuth';
import { useMatchWebSocket } from '@/hooks/useMatchWebSocket';
import {
  fetchLeaderboard,
  fetchMatchBalls,
  fetchMatchCommentary,
  fetchMatches,
} from '@/services/matches';

type MatchFilter = 'all' | 'live' | 'upcoming' | 'completed';

function getTeamCode(teamName: string): string {
  const parts = teamName.trim().split(/\s+/);
  if (parts.length === 1) {
    return (parts[0] ?? '').slice(0, 3).toUpperCase();
  }
  return parts
    .map((p) => p[0] ?? '')
    .join('')
    .toUpperCase()
    .slice(0, 3);
}

function getBallPill(ball: BallDto): { text: string; classes: string } {
  if (ball.wicket) {
    return {
      text: 'W',
      classes: 'bg-light-error text-light-on-error font-bold',
    };
  }
  if (ball.extraType === 'WIDE') {
    return {
      text: 'Wd',
      classes: 'bg-light-warning text-light-on-warning font-bold',
    };
  }
  if (ball.extraType === 'NO_BALL') {
    return {
      text: 'Nb',
      classes: 'bg-light-warning text-light-on-warning font-bold',
    };
  }
  if (ball.runs === 4) {
    return {
      text: '4',
      classes: 'bg-light-primary text-light-on-primary font-bold',
    };
  }
  if (ball.runs === 6) {
    return {
      text: '6',
      classes: 'bg-light-six-accent text-light-on-six-accent font-bold',
    };
  }
  if (ball.runs === 0) {
    return {
      text: '0',
      classes: 'bg-light-surface-elevated text-light-on-surface-muted',
    };
  }
  return {
    text: String(ball.runs),
    classes: 'bg-light-secondary-container text-light-on-secondary-container',
  };
}

const HOME_MATCHES_CACHE_KEY = 'krikbuzz_home_matches_v1';

export function HomeClient({
  initialMatches = [],
}: {
  initialMatches?: MatchDto[];
}) {
  const { user } = useAuth();
  const [matches, setMatches] = useState<MatchDto[]>(initialMatches);
  const [recentBalls, setRecentBalls] = useState<BallDto[]>([]);
  const [initialSeq, setInitialSeq] = useState<number>(0);
  const [commentaries, setCommentaries] = useState<BallCommentaryDto[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDto[]>([]);
  const [filter, setFilter] = useState<MatchFilter>('all');
  const [loading, setLoading] = useState(initialMatches.length === 0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    if (initialMatches.length === 0) {
      try {
        const cachedRaw = window.localStorage.getItem(HOME_MATCHES_CACHE_KEY);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw) as MatchDto[];
          if (Array.isArray(cached) && cached.length > 0) {
            setMatches(cached);
            setLoading(false);
          }
        }
      } catch {
        // Ignore storage errors.
      }
    }

    async function loadBroadcastHome() {
      try {
        const matchesRes = await fetchMatches();
        if (!active) {
          return;
        }
        setMatches(matchesRes.matches);
        try {
          window.localStorage.setItem(
            HOME_MATCHES_CACHE_KEY,
            JSON.stringify(matchesRes.matches),
          );
        } catch {
          // Ignore storage errors.
        }
        // Render match list and live scores immediately without waiting for secondary panels.
        setLoading(false);

        const featured =
          matchesRes.matches.find((m) => m.status === 'LIVE') ??
          matchesRes.matches.find((m) => m.id === 'demo') ??
          matchesRes.matches[0];

        if (featured) {
          void Promise.allSettled([
            fetchMatchBalls(featured.id, 0, 5),
            fetchMatchCommentary(featured.id, 3),
            fetchLeaderboard(featured.id),
          ]).then(([ballsOutcome, commOutcome, lbOutcome]) => {
            if (!active) {
              return;
            }
            if (ballsOutcome.status === 'fulfilled') {
              const balls = ballsOutcome.value.balls;
              const maxSeq =
                balls.length > 0 ? balls[balls.length - 1]!.seq : 0;
              setInitialSeq(maxSeq);
              setRecentBalls(balls.slice(-5));
            }
            if (commOutcome.status === 'fulfilled') {
              setCommentaries(
                commOutcome.value.commentaries.slice(-3).reverse(),
              );
            }
            if (lbOutcome.status === 'fulfilled') {
              setLeaderboard(lbOutcome.value.leaderboard);
            }
          });
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Unable to load matches.',
          );
          setLoading(false);
        }
      }
    }

    void loadBroadcastHome();

    return () => {
      active = false;
    };
  }, []);

  const counts = useMemo(() => {
    let live = 0;
    let upcoming = 0;
    let completed = 0;
    for (const m of matches) {
      if (m.status === 'LIVE') live += 1;
      else if (m.status === 'UPCOMING') upcoming += 1;
      else if (m.status === 'COMPLETED') completed += 1;
    }
    return { live, upcoming, completed };
  }, [matches]);

  const filteredMatches = useMemo(() => {
    if (filter === 'all') {
      return matches;
    }
    return matches.filter((m) => m.status.toLowerCase() === filter);
  }, [matches, filter]);

  const featuredMatch =
    matches.find((m) => m.status === 'LIVE') ??
    matches.find((m) => m.id === 'demo') ??
    matches[0] ??
    null;

  const upsertMatch = useCallback((updated: MatchDto) => {
    setMatches((prev) =>
      prev.map((m) => (m.id === updated.id ? updated : m)),
    );
  }, []);

  const handleWsBall = useCallback(
    (event: WsBallEvent) => {
      upsertMatch(event.match);
      setRecentBalls((prev) => {
        if (prev.some((b) => b.seq === event.ball.seq)) {
          return prev;
        }
        return [...prev, event.ball]
          .sort((a, b) => a.seq - b.seq)
          .slice(-5);
      });
    },
    [upsertMatch],
  );

  const handleWsBallUndone = useCallback(
    (event: WsBallUndoneEvent) => {
      upsertMatch(event.match);
      setRecentBalls((prev) =>
        prev.filter((b) => b.seq !== event.undoneSeq),
      );
    },
    [upsertMatch],
  );

  const handleWsMatchState = useCallback(
    (event: WsMatchStateEvent) => {
      upsertMatch(event.match);
    },
    [upsertMatch],
  );

  const handleWsCommentary = useCallback((event: WsCommentaryEvent) => {
    setCommentaries((prev) => {
      if (prev.some((c) => c.seq === event.seq)) {
        return prev;
      }
      return [event.commentary, ...prev].slice(0, 3);
    });
  }, []);

  const handleWsLeaderboard = useCallback((event: WsLeaderboardEvent) => {
    setLeaderboard(event.leaderboard);
  }, []);

  useMatchWebSocket({
    matchId: featuredMatch?.id ?? '',
    initialSeq,
    enabled: !loading && featuredMatch !== null,
    onBall: handleWsBall,
    onBallUndone: handleWsBallUndone,
    onMatchState: handleWsMatchState,
    onCommentary: handleWsCommentary,
    onLeaderboard: handleWsLeaderboard,
  });

  useEffect(() => {
    if (loading) {
      return;
    }
    const timer = setInterval(() => {
      void fetchMatches()
        .then((res) => {
          setMatches(res.matches);
        })
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, [loading]);
  const featuredInnings = featuredMatch
    ? featuredMatch.innings.find(
        (i) => i.inningsNumber === featuredMatch.currentInnings,
      ) ?? featuredMatch.innings[0]
    : null;
  const userRankIndex = user
    ? leaderboard.findIndex((e) => e.userId === user.id)
    : -1;

  const projectedScore =
    featuredInnings && featuredInnings.runRate > 0
      ? Math.round(featuredInnings.runRate * 20)
      : null;

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 space-y-7 px-4 py-7 sm:px-6">
      {/* Hero */}
      <section className="flex flex-col justify-between gap-6 border-b border-light-outline pb-6 lg:flex-row lg:items-end">
        <div className="space-y-1.5">
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-light-on-surface sm:text-4xl">
            The Game Is Always Live.
          </h1>
          <p className="text-sm text-light-on-surface-muted">
            Follow every delivery. Predict every over. Compete with fans.
          </p>
        </div>
      </section>

      {/* CREX-Inspired Clean Matches Strip */}
      <section className="space-y-4" aria-label="Top matches">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div
            className="flex w-full items-center gap-6 overflow-x-auto border-b border-light-outline sm:w-auto"
            role="tablist"
            aria-label="Filter matches"
          >
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              onClick={() => setFilter('all')}
              className={`shrink-0 border-b-2 pb-2.5 text-sm transition-colors ${
                filter === 'all'
                  ? 'border-light-primary font-semibold text-light-on-surface'
                  : 'border-transparent text-light-on-surface-muted hover:text-light-on-surface'
              }`}
            >
              Top Matches
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'live'}
              onClick={() => setFilter('live')}
              className={`flex shrink-0 items-center gap-1.5 border-b-2 pb-2.5 text-sm transition-colors ${
                filter === 'live'
                  ? 'border-light-primary font-semibold text-light-on-surface'
                  : 'border-transparent text-light-on-surface-muted hover:text-light-on-surface'
              }`}
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-light-primary" />
              <span>Live ({counts.live})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'upcoming'}
              onClick={() => setFilter('upcoming')}
              className={`shrink-0 border-b-2 pb-2.5 text-sm transition-colors ${
                filter === 'upcoming'
                  ? 'border-light-primary font-semibold text-light-on-surface'
                  : 'border-transparent text-light-on-surface-muted hover:text-light-on-surface'
              }`}
            >
              Upcoming ({counts.upcoming})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'completed'}
              onClick={() => setFilter('completed')}
              className={`shrink-0 border-b-2 pb-2.5 text-sm transition-colors ${
                filter === 'completed'
                  ? 'border-light-primary font-semibold text-light-on-surface'
                  : 'border-transparent text-light-on-surface-muted hover:text-light-on-surface'
              }`}
            >
              Completed ({counts.completed})
            </button>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="h-44 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-md border border-light-error bg-light-error-container p-5 text-sm font-medium text-light-on-error-container"
          >
            {error}
          </div>
        ) : filteredMatches.length === 0 ? (
          <div className="rounded-md border border-light-outline bg-light-surface-card p-8 text-center">
            <p className="text-sm font-medium text-light-on-surface-muted">
              No {filter === 'all' ? '' : `${filter} `}matches available.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {filteredMatches.map((match) => {
              const inn1 = match.innings.find((i) => i.inningsNumber === 1);
              const inn2 = match.innings.find((i) => i.inningsNumber === 2);
              const activeInnings =
                match.innings.find(
                  (i) => i.inningsNumber === match.currentInnings,
                ) ?? inn1;

              const t1Code = getTeamCode(match.team1);
              const t2Code = getTeamCode(match.team2);
              const isFeatured = featuredMatch?.id === match.id;

              return (
                <Link
                  key={match.id}
                  href={`/matches/${encodeURIComponent(match.id)}`}
                  className="group flex flex-col justify-between gap-4 rounded-md border border-light-outline bg-light-surface-card p-4 shadow-sm transition-colors hover:border-light-primary"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-light-on-surface-muted">
                    <span className="truncate">Innings {match.currentInnings}</span>
                    <span className="shrink-0 font-mono text-[11px]">
                      {match.format ?? 'T20'}
                    </span>
                  </div>

                  <div className="grid grid-cols-[1fr_auto] items-center gap-4">
                    <div className="min-w-0 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <TeamFlag
                            teamName={match.team1}
                            logoUrl={match.team1LogoUrl}
                            className="h-5 w-7 rounded border border-light-outline"
                            fallbackClassName="bg-light-secondary-container text-light-on-secondary-container font-display text-[10px] font-bold"
                          />
                          <span className="truncate font-display text-sm font-bold text-light-on-surface">
                            {match.team1}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-baseline gap-1.5">
                          <span className="font-mono text-base font-bold text-light-primary tabular-nums">
                            {inn1 ? `${inn1.runs}/${inn1.wickets}` : '0/0'}
                          </span>
                          <span className="font-mono text-xs text-light-on-surface-muted tabular-nums">
                            {inn1 ? inn1.overs : '0.0'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <TeamFlag
                            teamName={match.team2}
                            logoUrl={match.team2LogoUrl}
                            className="h-5 w-7 rounded border border-light-outline"
                            fallbackClassName="bg-light-surface-elevated text-light-on-surface-muted font-display text-[10px] font-bold"
                          />
                          <span className="truncate font-display text-sm font-semibold text-light-on-surface-muted">
                            {match.team2}
                          </span>
                        </div>
                        {inn2 ? (
                          <div className="flex shrink-0 items-baseline gap-1.5">
                            <span className="font-mono text-base font-bold text-light-primary tabular-nums">
                              {inn2.runs}/{inn2.wickets}
                            </span>
                            <span className="font-mono text-xs text-light-on-surface-muted tabular-nums">
                              {inn2.overs}
                            </span>
                          </div>
                        ) : (
                          <span className="shrink-0 text-xs text-light-on-surface-muted">
                            Yet to bat
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1 border-l border-light-outline pl-4 text-right">
                      {match.status === 'LIVE' ? (
                        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-light-primary">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-light-primary" />
                          <span>Live</span>
                        </div>
                      ) : (
                        <div className="text-xs font-bold text-light-on-surface-muted">
                          {match.status}
                        </div>
                      )}
                      <div className="font-mono text-xs text-light-on-surface-muted tabular-nums">
                        CRR {activeInnings ? activeInnings.runRate.toFixed(2) : '0.00'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-light-outline pt-2.5 text-xs">
                    {isFeatured && recentBalls.length > 0 ? (
                      <div className="flex items-center gap-1">
                        {recentBalls.map((b) => {
                          const pill = getBallPill(b);
                          return (
                            <span
                              key={b.id}
                              className={`flex h-5 w-5 items-center justify-center rounded-full font-mono text-[10px] ${pill.classes}`}
                            >
                              {pill.text}
                            </span>
                          );
                        })}
                      </div>
                    ) : (
                      <span className="truncate text-light-on-surface-muted">
                        {match.status}
                      </span>
                    )}
                    <span className="shrink-0 font-semibold text-light-primary group-hover:underline">
                      Match Centre →
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* Clean 3-Column Editorial Bottom Split */}
      <section className="grid grid-cols-1 items-start gap-8 border-t border-light-outline pt-5 lg:grid-cols-12">
        {/* Left 5 Cols: Live Match Stats */}
        <div className="space-y-3 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-light-primary" />
              <h2 className="font-display text-lg font-bold text-light-on-surface">
                Live Match Stats
              </h2>
              {featuredMatch && (
                <span className="font-mono text-xs text-light-on-surface-muted">
                  {getTeamCode(featuredMatch.team1)} vs{' '}
                  {getTeamCode(featuredMatch.team2)}
                </span>
              )}
            </div>
            <Link
              href={
                featuredMatch
                  ? `/matches/${encodeURIComponent(featuredMatch.id)}`
                  : '/matches/demo'
              }
              className="text-xs font-semibold text-light-secondary hover:underline"
            >
              Details ›
            </Link>
          </div>

          <div className="divide-y divide-light-outline rounded-md border border-light-outline bg-light-surface-card shadow-sm">
            {featuredMatch ? (
              <>
                <div className="space-y-2 p-3.5">
                  <div className="grid grid-cols-[1fr_auto_auto] gap-3 text-[11px] font-semibold uppercase text-light-on-surface-muted">
                    <span>Innings</span>
                    <span className="min-w-16 text-right">Score</span>
                    <span className="min-w-14 text-right">CRR</span>
                  </div>
                  {featuredMatch.innings.map((inn) => {
                    const teamName =
                      inn.inningsNumber === 1
                        ? featuredMatch.team1
                        : featuredMatch.team2;
                    return (
                      <div
                        key={inn.id}
                        className="grid grid-cols-[1fr_auto_auto] items-center gap-3 text-xs"
                      >
                        <span className="flex items-center gap-2 truncate font-semibold text-light-on-surface">
                          <TeamFlag
                            teamName={teamName}
                            logoUrl={
                              inn.inningsNumber === 1
                                ? featuredMatch.team1LogoUrl
                                : featuredMatch.team2LogoUrl
                            }
                            className="h-4 w-5 rounded-sm border border-light-outline"
                          />
                          <span className="truncate">
                            {teamName} (Inns {inn.inningsNumber})
                          </span>
                        </span>
                        <span className="min-w-16 text-right font-mono font-bold text-light-on-surface tabular-nums">
                          {inn.runs}/{inn.wickets} ({inn.overs})
                        </span>
                        <span className="min-w-14 text-right font-mono text-light-primary tabular-nums">
                          {inn.runRate.toFixed(2)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-3 divide-x divide-light-outline px-3.5 py-3 text-center">
                  <div className="pr-2">
                    <div className="text-[11px] font-semibold uppercase text-light-on-surface-muted">
                      Legal Balls
                    </div>
                    <div className="font-mono text-sm font-bold text-light-on-surface tabular-nums">
                      {featuredInnings ? featuredInnings.legalBalls : 0}
                    </div>
                  </div>
                  <div className="px-2">
                    <div className="text-[11px] font-semibold uppercase text-light-on-surface-muted">
                      Wickets
                    </div>
                    <div className="font-mono text-sm font-bold text-light-on-surface tabular-nums">
                      {featuredInnings ? `${featuredInnings.wickets}/10` : '0/10'}
                    </div>
                  </div>
                  <div className="pl-2">
                    <div className="text-[11px] font-semibold uppercase text-light-on-surface-muted">
                      Proj Score
                    </div>
                    <div className="font-mono text-sm font-bold text-light-primary tabular-nums">
                      {projectedScore ?? '—'}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <p className="p-4 text-xs text-light-on-surface-muted">
                Match stats will appear once a match is available.
              </p>
            )}
          </div>
        </div>

        {/* Middle 4 Cols: Latest AI Commentary */}
        <div className="space-y-3 lg:col-span-4 lg:border-l lg:border-light-outline lg:pl-7">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-light-on-surface">
              Match Commentary
            </h2>
            <Link
              href={
                featuredMatch
                  ? `/matches/${encodeURIComponent(featuredMatch.id)}?tab=ask`
                  : '/matches/demo?tab=ask'
              }
              className="text-xs font-semibold text-light-secondary hover:underline"
            >
              Ask AI ›
            </Link>
          </div>

          <div className="divide-y divide-light-outline rounded-md border border-light-outline bg-light-surface-card shadow-sm">
            {(() => {
              const cycleBalls = selectCurrentMatchCycleBalls(recentBalls);
              const minCycleSeq =
                cycleBalls.length > 0 ? cycleBalls[0]!.seq : null;
              const visibleCommentaries =
                minCycleSeq !== null
                  ? commentaries.filter((c) => c.seq >= minCycleSeq)
                  : commentaries;

              if (visibleCommentaries.length === 0) {
                return (
                  <p className="p-4 text-xs text-light-on-surface-muted">
                    Ball-by-ball commentary will appear here as deliveries are bowled.
                  </p>
                );
              }

              return visibleCommentaries.map((item) => (
                <Link
                  key={item.id}
                  href={
                    featuredMatch
                      ? `/matches/${encodeURIComponent(featuredMatch.id)}`
                      : '/matches/demo'
                  }
                  className="block space-y-1 p-3.5 transition-colors hover:bg-light-surface-elevated/40"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-light-primary">
                      Commentary
                    </span>
                  </div>
                  <p className="text-xs leading-snug text-light-on-surface">
                    {item.text}
                  </p>
                </Link>
              ));
            })()}
          </div>
        </div>

        {/* Right 3 Cols: Top Fans */}
        <div className="space-y-3 lg:col-span-3 lg:border-l lg:border-light-outline lg:pl-7">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-light-on-surface">
              Top Fans
            </h2>
            <Link
              href={
                featuredMatch
                  ? `/matches/${encodeURIComponent(featuredMatch.id)}?tab=leaderboard`
                  : '/matches/demo?tab=leaderboard'
              }
              className="text-xs font-semibold text-light-secondary hover:underline"
            >
              View all
            </Link>
          </div>

          <div className="divide-y divide-light-outline rounded-md border border-light-outline bg-light-surface-card">
            {leaderboard.length === 0 ? (
              <p className="p-4 text-xs text-light-on-surface-muted">
                No scored predictions yet.
              </p>
            ) : (
              leaderboard.slice(0, 4).map((entry, idx) => {
                const isMe = user?.id === entry.userId;
                return (
                  <div
                    key={entry.userId}
                    className={`flex items-center justify-between px-3.5 py-2.5 ${
                      isMe ? 'bg-light-primary-container/25' : ''
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="min-w-8 font-mono text-xs font-bold text-light-primary tabular-nums">
                        #{idx + 1}
                      </span>
                      <span className="truncate text-xs font-semibold text-light-on-surface">
                        {entry.name}
                        {isMe ? ' (You)' : ''}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-xs font-bold text-light-on-surface tabular-nums">
                      {entry.totalPoints}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
