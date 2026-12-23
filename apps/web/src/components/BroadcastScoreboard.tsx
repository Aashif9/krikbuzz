import type { MatchDto } from '@krikbuzz/types';

export type MatchTabId =
  | 'overview'
  | 'scorecard'
  | 'commentary'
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

function resolveBattingSide(match: MatchDto): {
  battingTeam: string;
  bowlingTeam: string;
  battingLogoUrl: string | null;
} {
  let team1BatsFirst = true;
  if (match.tossWinner && match.tossDecision) {
    const team1WonToss =
      match.tossWinner.toLowerCase() === match.team1.toLowerCase();
    team1BatsFirst =
      (team1WonToss && match.tossDecision === 'BAT') ||
      (!team1WonToss && match.tossDecision === 'BOWL');
  }
  const team1IsBatting =
    match.currentInnings === 1 ? team1BatsFirst : !team1BatsFirst;

  return team1IsBatting
    ? {
        battingTeam: match.team1,
        bowlingTeam: match.team2,
        battingLogoUrl: match.team1LogoUrl,
      }
    : {
        battingTeam: match.team2,
        bowlingTeam: match.team1,
        battingLogoUrl: match.team2LogoUrl,
      };
}

const TABS: Array<{ id: MatchTabId; label: string; liveDot?: boolean }> = [
  { id: 'overview', label: 'Overview', liveDot: true },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'commentary', label: 'Commentary' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask Match' },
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

  const { battingTeam, bowlingTeam, battingLogoUrl } = resolveBattingSide(match);
  const battingCode = getTeamCode(battingTeam);

  const runs = activeInnings?.runs ?? 0;
  const wickets = activeInnings?.wickets ?? 0;
  const overs = activeInnings?.overs ?? '0.0';
  const runRate = activeInnings ? activeInnings.runRate.toFixed(2) : '0.00';
  const maxLegalBalls = match.oversLimit * 6;
  const legalBalls = activeInnings?.legalBalls ?? 0;
  const ballsLeft = Math.max(0, maxLegalBalls - legalBalls);

  const target = innings1 ? innings1.runs + 1 : null;
  const isChaseActive = match.currentInnings === 2 && target !== null;
  const runsNeeded = isChaseActive ? Math.max(0, target - runs) : null;
  const requiredRunRate =
    isChaseActive && runsNeeded !== null && ballsLeft > 0
      ? ((runsNeeded * 6) / ballsLeft).toFixed(2)
      : null;

  return (
    <section
      aria-label="Live Match Scoreboard"
      className="bg-surface text-on-surface border-b border-outline"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4">
        {/* Match Metadata Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-outline/70 text-xs text-on-surface-muted">
          <div className="flex flex-wrap items-center gap-2">
            {match.tournamentName && (
              <>
                <span className="font-semibold text-on-surface">
                  {match.tournamentName}
                </span>
                <span>•</span>
              </>
            )}
            <span className="rounded border border-outline px-1.5 py-0.5 font-mono text-[11px] font-bold text-secondary">
              {match.format}
            </span>
            {match.venue && (
              <>
                <span>•</span>
                <span>{match.venue}</span>
              </>
            )}
          </div>

          {match.tossWinner && (
            <div className="text-xs text-on-surface-muted">
              Toss:{' '}
              <span className="font-semibold text-on-surface">
                {match.tossWinner}
              </span>{' '}
              elected to {match.tossDecision?.toLowerCase() ?? 'bat'}
            </div>
          )}
        </div>

        {/* Main Scoreboard Core */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5 pb-5">
          <div className="flex items-center gap-4">
            {battingLogoUrl ? (
              <img
                src={battingLogoUrl}
                alt={battingTeam}
                className="w-12 h-12 rounded-lg bg-surface-elevated border border-outline object-cover shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-lg bg-surface-elevated border border-outline flex items-center justify-center font-display font-bold text-title-md text-secondary shrink-0">
                {battingCode}
              </div>
            )}
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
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
                  ({overs} / {match.oversLimit} ov)
                </span>
              </div>
              {match.resultText && (
                <p className="mt-1 text-sm font-semibold text-warning">
                  {match.resultText}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 md:gap-8 md:border-l md:border-outline md:pl-8">
            {isChaseActive && innings1 ? (
              <div>
                <div className="text-label-sm text-on-surface-muted uppercase">
                  Target
                </div>
                <div className="font-mono text-mono-lg font-bold text-on-surface tabular-nums mt-0.5">
                  {target}{' '}
                  <span className="text-mono-sm text-on-surface-muted font-normal">
                    (1st: {innings1.runs}/{innings1.wickets})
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

            {isChaseActive && runsNeeded !== null ? (
              <div>
                <div className="text-label-sm text-on-surface-muted uppercase">
                  {requiredRunRate ? `RRR ${requiredRunRate}` : 'Chase'}
                </div>
                <div className="font-mono text-mono-lg font-bold text-warning tabular-nums mt-0.5">
                  {runsNeeded === 0 ? (
                    'Target Reached'
                  ) : (
                    <>
                      Need {runsNeeded}{' '}
                      <span className="text-mono-sm font-medium text-on-surface-muted">
                        in {ballsLeft}b
                      </span>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div>
                <div className="text-label-sm text-on-surface-muted uppercase">
                  Innings {match.currentInnings}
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

        {/* 7-Tab Sub-Navigation */}
        <div
          className="flex items-center gap-5 sm:gap-6 border-t border-outline pt-0.5 overflow-x-auto"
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
