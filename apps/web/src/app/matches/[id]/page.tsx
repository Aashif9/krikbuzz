'use client';

import { useEffect, useState } from 'react';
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
import { useMatchCentre } from '@/hooks/useMatchCentre';

function isMatchTab(value: string | null): value is MatchTabId {
  return (
    value === 'live' ||
    value === 'scorecard' ||
    value === 'predictions' ||
    value === 'leaderboard' ||
    value === 'chat' ||
    value === 'ask'
  );
}

export default function MatchCentrePage({
  params,
}: {
  params: { id: string };
}) {
  const matchId = decodeURIComponent(params.id);
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');

  const {
    match,
    balls,
    commentariesBySeq,
    chatMessages,
    leaderboard,
    loading,
    error,
    hasSequenceGap,
    appendChatMessage,
    refreshLeaderboard,
  } = useMatchCentre(matchId);

  const [activeTab, setActiveTab] = useState<MatchTabId>(
    isMatchTab(tabParam) ? tabParam : 'live',
  );

  useEffect(() => {
    setActiveTab(isMatchTab(tabParam) ? tabParam : 'live');
  }, [tabParam]);

  if (loading) {
    return (
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        <div className="h-48 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
        <div className="h-80 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
      </main>
    );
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

  return (
    <div>
      <BroadcastScoreboard
        match={match}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        hasSequenceGap={hasSequenceGap}
      />

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        {hasSequenceGap && (
          <p className="rounded bg-light-warning-container px-3 py-2 text-xs font-semibold text-light-on-warning-container">
            Detected missed deliveries; syncing from server...
          </p>
        )}

        {activeTab === 'live' && (
          <div className="space-y-6">
            <OverBallStrip match={match} balls={balls} />

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
              <div className="lg:col-span-8">
                <BallFeed balls={balls} commentariesBySeq={commentariesBySeq} />
              </div>

              <aside className="space-y-5 lg:col-span-4">
                <div className="rounded-md border border-light-outline border-l-4 border-l-light-secondary bg-light-surface-card p-4 shadow-sm">
                  <div className="mb-1.5 flex items-center gap-1.5 text-label-md text-light-secondary">
                    <StitchIcon name="auto_awesome" className="h-4 w-4" />
                    <span>AI Match Commentary</span>
                  </div>
                  <p className="text-body-sm leading-relaxed text-light-on-surface">
                    {latestCommentary
                      ? latestCommentary.text
                      : 'Live AI commentary for the latest delivery will appear here.'}
                  </p>
                </div>

                <PredictionsPanel match={match} balls={balls} />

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
            onBackToLive={() => setActiveTab('live')}
          />
        )}

        {activeTab === 'predictions' && (
          <PredictionsPanel match={match} balls={balls} />
        )}

        {activeTab === 'leaderboard' && (
          <LeaderboardPanel
            entries={leaderboard}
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
