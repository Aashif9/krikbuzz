'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AskMatchPanel } from '@/components/AskMatchPanel';
import { BallFeed } from '@/components/BallFeed';
import {
  BroadcastScoreboard,
  type MatchTabId,
} from '@/components/BroadcastScoreboard';
import { FanChatPanel } from '@/components/FanChatPanel';
import { LeaderboardPanel } from '@/components/LeaderboardPanel';
import { OverBallStrip } from '@/components/OverBallStrip';
import { PredictionsPanel } from '@/components/PredictionsPanel';
import { ScorecardPanel } from '@/components/ScorecardPanel';
import { StitchIcon } from '@/components/StitchIcon';
import { VoiceCommentaryPlayer } from '@/components/VoiceCommentaryPlayer';
import { useMatchCentre } from '@/hooks/useMatchCentre';

function parseMatchTab(value: string | null): MatchTabId {
  if (value === 'live' || value === 'overview') return 'overview';
  if (
    value === 'scorecard' ||
    value === 'commentary' ||
    value === 'predictions' ||
    value === 'leaderboard' ||
    value === 'chat' ||
    value === 'ask'
  ) {
    return value;
  }
  return 'overview';
}

function MatchCentreSkeleton() {
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <div className="h-48 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
      <div className="h-80 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
    </main>
  );
}

export default function MatchCentrePage({
  params,
}: {
  params: { id: string };
}) {
  const matchId = decodeURIComponent(params.id);
  return (
    <Suspense fallback={<MatchCentreSkeleton />}>
      <MatchCentreContent matchId={matchId} />
    </Suspense>
  );
}

function MatchCentreContent({ matchId }: { matchId: string }) {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');

  const {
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
    hasSequenceGap,
    appendChatMessage,
    refreshLeaderboard,
  } = useMatchCentre(matchId);

  const [activeTab, setActiveTab] = useState<MatchTabId>(parseMatchTab(tabParam));
  const initialMaxSeqRef = useRef<number | null>(null);
  const shownResultKeyRef = useRef<string | null>(null);
  const [resultPopup, setResultPopup] = useState<{
    title: string;
    subtitle: string;
  } | null>(null);

  useEffect(() => {
    if (!loading && initialMaxSeqRef.current === null) {
      initialMaxSeqRef.current =
        balls.length > 0 ? balls[balls.length - 1]!.seq : 0;
    }
  }, [loading, balls]);

  useEffect(() => {
    setActiveTab(parseMatchTab(tabParam));
  }, [tabParam]);

  useEffect(() => {
    if (!match || match.status !== 'COMPLETED') {
      return;
    }
    const inn1 = match.innings.find((i) => i.inningsNumber === 1);
    const inn2 = match.innings.find((i) => i.inningsNumber === 2);
    const resultKey = `${match.id}:${inn1?.runs ?? 0}-${inn1?.wickets ?? 0}:${inn2?.runs ?? 0}-${inn2?.wickets ?? 0}:${match.resultText ?? ''}`;
    if (shownResultKeyRef.current === resultKey) {
      return;
    }
    shownResultKeyRef.current = resultKey;

    const title = match.winnerTeam
      ? `${match.winnerTeam} Won!`
      : 'Match Completed';
    const subtitle =
      match.resultText ??
      (match.winnerTeam ? `${match.winnerTeam} won the match.` : 'Full time.');

    setResultPopup({ title, subtitle });
    const timer = setTimeout(() => {
      setResultPopup(null);
    }, 10000);
    return () => clearTimeout(timer);
  }, [match]);

  if (loading) {
    return <MatchCentreSkeleton />;
  }

  if (error || !match) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-16 text-center">
        <div className="rounded-md border border-light-outline bg-light-surface-card p-8 shadow-sm">
          <h1 className="font-display text-xl font-bold text-light-on-surface">
            Match Unavailable
          </h1>
          <p className="mt-2 text-sm text-light-on-surface-muted">
            {error ?? 'The requested match could not be found.'}
          </p>
          <Link
            href="/"
            className="mt-6 inline-block rounded bg-light-primary px-5 py-2.5 text-sm font-bold text-light-on-primary"
          >
            Back to Matches
          </Link>
        </div>
      </main>
    );
  }

  const latestBall = balls.length > 0 ? balls[balls.length - 1]! : null;
  const latestCommentary = latestBall
    ? commentariesBySeq[latestBall.seq]
    : undefined;
  const topFans = leaderboard.slice(0, 3);
  const activeInnings = match.innings.find(
    (inn) => inn.inningsNumber === match.currentInnings,
  );
  const animateAfterSeq = initialMaxSeqRef.current ?? Number.MAX_SAFE_INTEGER;

  return (
    <div className="overflow-x-hidden">
      {resultPopup && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label="Match result"
          className="fixed inset-x-4 bottom-20 z-50 mx-auto max-w-md rounded-lg border-2 border-primary bg-surface p-4 text-on-surface shadow-xl sm:bottom-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-primary">
                Match Result
              </p>
              <h2 className="mt-0.5 font-display text-lg font-bold text-on-surface">
                {resultPopup.title}
              </h2>
              <p className="mt-1 text-xs text-on-surface-muted">
                {resultPopup.subtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setResultPopup(null)}
              aria-label="Dismiss match result"
              className="rounded px-2 py-1 text-xs font-semibold text-on-surface-muted hover:bg-surface-elevated hover:text-on-surface"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <BroadcastScoreboard
        match={match}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        hasSequenceGap={hasSequenceGap}
        rightSlot={
          <VoiceCommentaryPlayer
            matchId={match.id}
            match={match}
            latestBall={latestBall}
            initialMaxSeq={
              initialMaxSeqRef.current ?? (latestBall ? latestBall.seq : 0)
            }
            latestEvent={latestVoiceEvent}
          />
        }
      />

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        {hasSequenceGap && (
          <p className="rounded bg-light-warning-container px-3 py-2 text-xs font-semibold text-light-on-warning-container">
            Detected missed deliveries; syncing from server...
          </p>
        )}

        {activeTab === 'overview' && (
          <div className="space-y-6">
            <OverBallStrip match={match} balls={balls} />

            {(activeInnings?.strikerName ||
              activeInnings?.nonStrikerName ||
              activeInnings?.bowlerName) && (
              <div className="rounded-md border border-light-outline bg-light-surface-card px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  {activeInnings.strikerName && (
                    <span>
                      Striker:{' '}
                      <strong className="text-light-on-surface">
                        {activeInnings.strikerName}*
                      </strong>
                    </span>
                  )}
                  {activeInnings.nonStrikerName && (
                    <span>
                      Non-Striker:{' '}
                      <strong className="text-light-on-surface">
                        {activeInnings.nonStrikerName}
                      </strong>
                    </span>
                  )}
                </div>
                {activeInnings.bowlerName && (
                  <span>
                    Bowler:{' '}
                    <strong className="text-light-primary">
                      {activeInnings.bowlerName}
                    </strong>
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
              <div className="lg:col-span-8">
                <BallFeed
                  balls={balls}
                  commentariesBySeq={commentariesBySeq}
                  animateAfterSeq={animateAfterSeq}
                />
              </div>

              <aside className="space-y-5 lg:col-span-4">
                <PredictionsPanel match={match} balls={balls} showHistory={false} />

                <div className="rounded-md border border-light-outline bg-light-surface-card p-4 shadow-sm">
                  <div className="flex items-center justify-between pb-2.5 border-b border-light-outline">
                    <h3 className="font-display text-title-md text-light-on-surface">
                      Top Predictors
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab('leaderboard')}
                      className="text-label-sm text-light-secondary hover:underline"
                    >
                      Full table
                    </button>
                  </div>
                  {topFans.length === 0 ? (
                    <p className="pt-3 text-body-sm text-light-on-surface-muted">
                      No scored predictions yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-light-outline pt-1">
                      {topFans.map((entry, idx) => (
                        <div
                          key={entry.userId}
                          className="flex items-center justify-between py-2 text-body-sm"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="font-mono text-mono-sm font-bold text-light-on-surface-muted w-5">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="truncate font-medium text-light-on-surface">
                              {entry.name}
                            </span>
                          </div>
                          <span className="font-mono text-mono-sm font-bold text-light-primary tabular-nums">
                            {entry.totalPoints} pts
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </div>
        )}

        {activeTab === 'scorecard' && (
          <ScorecardPanel
            match={match}
            balls={balls}
            scorecard={scorecard}
            onBackToLive={() => setActiveTab('overview')}
          />
        )}

        {activeTab === 'commentary' && (
          <BallFeed
            balls={balls}
            commentariesBySeq={commentariesBySeq}
            animateAfterSeq={animateAfterSeq}
            title="Ball-by-Ball Commentary"
          />
        )}

        {activeTab === 'predictions' && (
          <PredictionsPanel match={match} balls={balls} />
        )}

        {activeTab === 'leaderboard' && (
          <LeaderboardPanel
            entries={leaderboard}
            loading={leaderboardLoading}
            error={leaderboardError}
            onRefresh={refreshLeaderboard}
          />
        )}

        {activeTab === 'chat' && (
          <FanChatPanel
            matchId={match.id}
            messages={chatMessages}
            onMessageSent={appendChatMessage}
          />
        )}

        {activeTab === 'ask' && <AskMatchPanel matchId={match.id} />}
      </main>
    </div>
  );
}
