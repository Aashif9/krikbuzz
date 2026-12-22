import type { MatchDto } from '@krikbuzz/types';

export type MatchTabId =
  | 'live'
  | 'scorecard'
  | 'predictions'
  | 'leaderboard'
  | 'chat'
  | 'ask';

interface BroadcastScoreboardProps {
  match: MatchDto;
  activeTab: MatchTabId;
  onTabChange: (tab: MatchTabId) => void;
  hasSequenceGap: boolean;
}

function getTeamCode(teamName: string): string {
  const words = teamName.trim().split(/\s+/);
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}${words[1]?.[1] ?? ''}`.toUpperCase();
  }
  return teamName.slice(0, 3).toUpperCase();
}

const TABS: Array<{ id: MatchTabId; label: string; liveDot?: boolean }> = [
  { id: 'live', label: 'Live', liveDot: true },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask AI' },
];

export function BroadcastScoreboard({
  match,
  activeTab,
  onTabChange,
  hasSequenceGap,
}: BroadcastScoreboardProps) {
  const innings1 = match.innings.find((inn) => inn.inningsNumber === 1);
  const activeInnings =
    match.innings.find((inn) => inn.inningsNumber === match.currentInnings) ??
    innings1;

  const battingTeam = match.currentInnings === 2 ? match.team2 : match.team1;
  const bowlingTeam = match.currentInnings === 2 ? match.team1 : match.team2;
  const battingCode = getTeamCode(battingTeam);

  const runs = activeInnings?.runs ?? 0;
  const wickets = activeInnings?.wickets ?? 0;
  const overs = activeInnings?.overs ?? '0.0';
  const runRate = activeInnings ? activeInnings.runRate.toFixed(2) : '0.00';
  const legalBalls = activeInnings?.legalBalls ?? 0;
  const ballsLeft = Math.max(0, 120 - legalBalls);

  const target = innings1 ? innings1.runs + 1 : null;
  const runsNeeded =
    match.currentInnings === 2 && target !== null
      ? Math.max(0, target - runs)
      : null;

  return (
    <section
      aria-label="Live Match Scoreboard"
      className="bg-surface text-on-surface border-b border-outline"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5 pb-5">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-lg bg-surface-elevated border border-outline flex items-center justify-center font-display font-bold text-title-md text-secondary shrink-0">
              {battingCode}
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="font-display font-bold text-headline-sm text-on-surface">
                  {battingTeam}
                </h1>
                {match.status === 'LIVE' ? (
                  <span className="inline-flex items-center gap-1.5 text-label-sm font-semibold text-primary uppercase tracking-wide">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                    LIVE
                  </span>
                ) : (
                  <span className="text-label-sm font-semibold text-on-surface-muted uppercase tracking-wide">
                    {match.status}
                  </span>
                )}
                {hasSequenceGap && (
                  <span className="text-label-sm font-semibold text-warning">
                    Syncing...
                  </span>
                )}
              </div>
              <div className="flex items-baseline gap-2.5 mt-0.5">
                <span className="font-display font-extrabold text-display-score-mobile sm:text-display-score text-primary tabular-nums">
                  {runs}/{wickets}
                </span>
                <span className="font-mono text-mono-md font-semibold text-on-surface-muted tabular-nums">
                  ({overs} ov)
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 md:gap-8 md:border-l md:border-outline md:pl-8">
            {match.currentInnings === 2 && innings1 ? (
              <div>
                <div className="text-label-sm text-on-surface-muted uppercase">
                  {match.team1} 1st Inn
                </div>
                <div className="font-mono text-mono-lg font-bold text-on-surface tabular-nums mt-0.5">
                  {innings1.runs}/{innings1.wickets}{' '}
                  <span className="text-mono-sm text-on-surface-muted font-normal">
                    ({innings1.overs})
                  </span>
                </div>
              </div>
            ) : (
              <div>
                <div className="text-label-sm text-on-surface-muted uppercase">
                  Opponent
                </div>
                <div className="font-display text-mono-lg font-bold text-on-surface mt-0.5">
                  {bowlingTeam}
                </div>
              </div>
            )}

            <div>
              <div className="text-label-sm text-on-surface-muted uppercase">
                CRR
              </div>
              <div className="font-mono text-mono-lg font-bold text-on-surface tabular-nums mt-0.5">
                {runRate}
              </div>
            </div>

            {runsNeeded !== null ? (
              <div>
                <div className="text-label-sm text-on-surface-muted uppercase">
                  Need
                </div>
                <div className="font-mono text-mono-lg font-bold text-warning tabular-nums mt-0.5">
                  {runsNeeded}{' '}
                  <span className="text-mono-sm font-medium text-on-surface-muted">
                    in {ballsLeft} balls
                  </span>
                </div>
              </div>
            ) : (
              <div>
                <div className="text-label-sm text-on-surface-muted uppercase">
                  Innings 1
                </div>
                <div className="font-mono text-mono-lg font-bold text-on-surface tabular-nums mt-0.5">
                  {ballsLeft}{' '}
                  <span className="text-mono-sm font-medium text-on-surface-muted">
                    balls left
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sub-Navigation Tabs */}
        <div
          className="flex items-center gap-6 border-t border-outline pt-0.5 overflow-x-auto"
          role="tablist"
          aria-label="Match Centre views"
        >
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onTabChange(tab.id)}
                className={`py-3 border-b-2 text-label-md flex items-center gap-1.5 shrink-0 transition-colors ${
                  isActive
                    ? 'border-primary text-on-surface font-semibold'
                    : 'border-transparent text-on-surface-muted hover:text-on-surface'
                }`}
              >
                {tab.liveDot && match.status === 'LIVE' && (
                  <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                )}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
