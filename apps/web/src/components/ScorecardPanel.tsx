'use client';

import { useState } from 'react';
import type {
  BallDto,
  MatchDto,
  MatchScorecardResponse,
  ScorecardInningsDto,
} from '@krikbuzz/types';
import { selectCurrentMatchCycleBalls } from '@/lib/matchCycle';

interface ScorecardPanelProps {
  match: MatchDto;
  balls: BallDto[];
  scorecard: MatchScorecardResponse | null;
  onBackToLive: () => void;
}

interface OverRow {
  over: number;
  runs: number;
  wickets: number;
  extras: number;
  deliveries: number;
}

function summarizeOvers(balls: BallDto[], inningsNumber: number): OverRow[] {
  const map = new Map<number, OverRow>();
  for (const ball of balls) {
    if (ball.innings !== inningsNumber) continue;
    const row = map.get(ball.over) ?? {
      over: ball.over,
      runs: 0,
      wickets: 0,
      extras: 0,
      deliveries: 0,
    };
    row.runs += ball.runs + ball.extras;
    row.wickets += ball.wicket ? 1 : 0;
    row.extras += ball.extras;
    row.deliveries += 1;
    map.set(ball.over, row);
  }
  return Array.from(map.values()).sort((a, b) => b.over - a.over);
}

function formatInningsTab(inn: ScorecardInningsDto): string {
  return `${inn.battingTeam} • ${inn.runs}/${inn.wickets} (${inn.overs})`;
}

export function ScorecardPanel({
  match,
  balls,
  scorecard,
  onBackToLive,
}: ScorecardPanelProps) {
  const inningsList = scorecard?.innings ?? [];
  const [selectedInningsNum, setSelectedInningsNum] = useState<number>(
    match.currentInnings,
  );

  const activeScorecard =
    inningsList.find((i) => i.inningsNumber === selectedInningsNum) ??
    inningsList[inningsList.length - 1] ??
    null;

  if (!scorecard || inningsList.length === 0 || !activeScorecard) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display font-bold text-headline-sm text-light-on-surface">
              Match Scorecard
            </h2>
            <p className="text-body-sm text-light-on-surface-muted mt-0.5">
              Waiting for innings data from the match engine.
            </p>
          </div>
          <button
            type="button"
            onClick={onBackToLive}
            className="rounded border border-light-outline bg-light-surface-card px-3.5 py-2 text-label-md text-light-on-surface hover:bg-light-surface-elevated"
          >
            ← Back to Live
          </button>
        </div>

        <div className="rounded-md border border-light-outline bg-light-surface-card p-8 text-center shadow-sm">
          <p className="text-body-md text-light-on-surface-muted">
            No scorecard data has been recorded for this match yet.
          </p>
        </div>
      </div>
    );
  }

  const currentCycleBalls = selectCurrentMatchCycleBalls(balls);
  const inningsHasStarted =
    activeScorecard.legalBalls > 0 ||
    activeScorecard.runs > 0 ||
    activeScorecard.wickets > 0;
  const overRows = inningsHasStarted
    ? summarizeOvers(currentCycleBalls, activeScorecard.inningsNumber)
    : [];
  const inningsBalls = inningsHasStarted
    ? currentCycleBalls.filter(
        (b) => b.innings === activeScorecard.inningsNumber,
      )
    : [];
  let sixesCount = 0;
  let foursCount = 0;
  let runningCount = 0;
  let runningRuns = 0;
  let dotCount = 0;
  for (const b of inningsBalls) {
    if (b.extraType === null || b.extraType === 'NO_BALL') {
      if (b.runs === 6) sixesCount += 1;
      else if (b.runs === 4) foursCount += 1;
      else if (b.runs >= 1 && b.runs <= 3) {
        runningCount += 1;
        runningRuns += b.runs;
      } else if (b.runs === 0 && b.extras === 0 && !b.wicket) {
        dotCount += 1;
      }
    }
  }
  const boundaries4 =
    activeScorecard.batting.length > 0
      ? activeScorecard.batting.reduce((s, b) => s + b.fours, 0)
      : foursCount;
  const boundaries6 =
    activeScorecard.batting.length > 0
      ? activeScorecard.batting.reduce((s, b) => s + b.sixes, 0)
      : sixesCount;

  return (
    <div className="space-y-5">
      {/* Page Title + Innings Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display font-bold text-headline-sm text-light-on-surface">
            Match Scorecard
          </h2>
          <p className="text-body-sm text-light-on-surface-muted mt-0.5">
            Live batting, bowling, fall of wickets, and over-by-over breakdown.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            className="inline-flex rounded-md border border-light-outline bg-light-surface-card p-1 gap-1"
            role="tablist"
            aria-label="Innings selector"
          >
            {inningsList.map((inn) => {
              const active = inn.inningsNumber === activeScorecard.inningsNumber;
              return (
                <button
                  key={inn.inningsNumber}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedInningsNum(inn.inningsNumber)}
                  className={`px-3 py-1.5 rounded text-label-md transition-colors ${active
                    ? 'bg-light-primary-container text-light-on-primary-container font-semibold'
                    : 'text-light-on-surface-muted hover:text-light-on-surface'
                    }`}
                >
                  {formatInningsTab(inn)}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onBackToLive}
            className="rounded border border-light-outline bg-light-surface-card px-3.5 py-1.5 text-label-md text-light-on-surface hover:bg-light-surface-elevated"
          >
            ← Back to Live
          </button>
        </div>
      </div>

      {/* 4-Stat Innings Summary Strip */}
      <section
        className="bg-light-surface-card border border-light-outline rounded-md shadow-sm grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-light-outline"
        aria-label={`${activeScorecard.battingTeam} innings summary metrics`}
      >
        <div className="p-3.5 text-center">
          <div className="text-label-sm text-light-on-surface-muted uppercase">
            Run Rate
          </div>
          <div className="font-mono text-mono-lg font-bold text-light-on-surface tabular-nums mt-0.5">
            {activeScorecard.runRate.toFixed(2)}
          </div>
        </div>
        <div className="p-3.5 text-center">
          <div className="text-label-sm text-light-on-surface-muted uppercase">
            Extras
          </div>
          <div className="font-mono text-mono-lg font-bold text-light-on-surface tabular-nums mt-0.5">
            {activeScorecard.extras.total}{' '}
            <span className="text-mono-sm font-normal text-light-on-surface-muted">
              (w {activeScorecard.extras.wides}, nb{' '}
              {activeScorecard.extras.noBalls}, b {activeScorecard.extras.byes},
              lb {activeScorecard.extras.legByes})
            </span>
          </div>
        </div>
        <div className="p-3.5 text-center">
          <div className="text-label-sm text-light-on-surface-muted uppercase">
            Boundaries (4s / 6s)
          </div>
          <div className="font-mono text-mono-lg font-bold text-light-primary tabular-nums mt-0.5">
            {boundaries4} / {boundaries6}
          </div>
        </div>
        <div className="p-3.5 text-center">
          <div className="text-label-sm text-light-on-surface-muted uppercase">
            Overs
          </div>
          <div className="font-mono text-mono-lg font-bold text-light-on-surface tabular-nums mt-0.5">
            {activeScorecard.overs}
          </div>
        </div>
      </section>

      {/* Two-Column Scorecard Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 8 Cols: Batting + Bowling */}
        <div className="lg:col-span-8 space-y-5">
          {/* Batting Card */}
          <section className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-light-outline bg-light-surface-elevated/40 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-display font-bold text-title-md text-light-on-surface">
                  {activeScorecard.battingTeam} Batting
                </span>
                <span className="px-2 py-0.5 rounded bg-light-primary-container text-light-on-primary-container text-label-sm font-semibold">
                  INNINGS {activeScorecard.inningsNumber}
                </span>
              </div>
              <span className="font-mono text-mono-md font-bold text-light-primary tabular-nums">
                {activeScorecard.runs}/{activeScorecard.wickets} (
                {activeScorecard.overs} Ov)
              </span>
            </div>

            {activeScorecard.batting.length === 0 ? (
              inningsBalls.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-body-sm">
                    <thead>
                      <tr className="border-b border-light-outline text-label-sm text-light-on-surface-muted uppercase bg-light-surface">
                        <th className="py-2.5 px-4">Scoring Category</th>
                        <th className="py-2.5 px-3 text-right">Count</th>
                        <th className="py-2.5 px-4 text-right">Runs</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline tabular-nums">
                      <tr>
                        <td className="py-2.5 px-4 font-medium">Sixes (6s)</td>
                        <td className="py-2.5 px-3 text-right font-mono">{sixesCount}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-light-six-accent">{sixesCount * 6}</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4 font-medium">Fours (4s)</td>
                        <td className="py-2.5 px-3 text-right font-mono">{foursCount}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-light-primary">{foursCount * 4}</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4 font-medium">Running (1s, 2s, 3s)</td>
                        <td className="py-2.5 px-3 text-right font-mono">{runningCount}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold">{runningRuns}</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4 font-medium text-light-on-surface-muted">Dot Balls (0s)</td>
                        <td className="py-2.5 px-3 text-right font-mono text-light-on-surface-muted">{dotCount}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-light-on-surface-muted">0</td>
                      </tr>
                      <tr className="bg-light-surface">
                        <td className="py-2.5 px-4 font-medium text-light-on-surface-muted">Extras</td>
                        <td className="py-2.5 px-3 text-right font-mono">-</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold">{activeScorecard.extras.total}</td>
                      </tr>
                      <tr className="bg-light-surface-elevated/50 font-semibold">
                        <td className="py-3 px-4" colSpan={2}>
                          Total ({activeScorecard.wickets} wickets • {activeScorecard.overs} overs)
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-mono-md font-bold">{activeScorecard.runs}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-6 text-body-sm text-light-on-surface-muted">
                  No deliveries recorded for this innings yet.
                </div>
              )
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-body-sm">
                  <thead>
                    <tr className="border-b border-light-outline text-label-sm text-light-on-surface-muted uppercase bg-light-surface">
                      <th className="py-2.5 px-4">Batter</th>
                      <th className="py-2.5 px-2.5 text-right">R</th>
                      <th className="py-2.5 px-2.5 text-right">B</th>
                      <th className="py-2.5 px-2.5 text-right">4s</th>
                      <th className="py-2.5 px-2.5 text-right">6s</th>
                      <th className="py-2.5 px-4 text-right">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline tabular-nums">
                    {activeScorecard.batting.map((batter) => {
                      const atCrease = !batter.isOut && (batter.isStriker || batter.isNonStriker);
                      return (
                        <tr
                          key={batter.playerId}
                          className={
                            atCrease ? 'bg-light-primary-container/20' : ''
                          }
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-semibold text-light-on-surface">
                              {batter.playerName}
                              {batter.isStriker ? '*' : ''}
                            </div>
                            <div
                              className={`text-label-sm mt-0.5 ${batter.isOut
                                ? 'text-light-on-surface-muted'
                                : 'text-light-primary font-medium'
                                }`}
                            >
                              {batter.dismissalText}
                            </div>
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono font-bold text-light-on-surface">
                            {batter.runs}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono">
                            {batter.balls}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono">
                            {batter.fours}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono">
                            {batter.sixes}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-light-primary">
                            {batter.strikeRate.toFixed(1)}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="bg-light-surface">
                      <td className="py-2.5 px-4 font-medium text-light-on-surface-muted">
                        Extras{' '}
                        <span className="text-label-sm font-normal ml-2">
                          (b {activeScorecard.extras.byes}, lb{' '}
                          {activeScorecard.extras.legByes}, w{' '}
                          {activeScorecard.extras.wides}, nb{' '}
                          {activeScorecard.extras.noBalls})
                        </span>
                      </td>
                      <td colSpan={4} />
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-light-on-surface">
                        {activeScorecard.extras.total}
                      </td>
                    </tr>
                    <tr className="bg-light-surface-elevated/50 font-semibold">
                      <td className="py-3 px-4 text-light-on-surface">
                        Total{' '}
                        <span className="text-label-sm text-light-on-surface-muted font-normal ml-2">
                          {activeScorecard.wickets} wickets •{' '}
                          {activeScorecard.overs} overs • RR{' '}
                          {activeScorecard.runRate.toFixed(2)}
                        </span>
                      </td>
                      <td colSpan={4} />
                      <td className="py-3 px-4 text-right font-mono text-mono-md font-bold text-light-on-surface">
                        {activeScorecard.runs}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {activeScorecard.yetToBat.length > 0 && (
              <div className="px-4 py-3 border-t border-light-outline bg-light-surface text-body-sm">
                <span className="text-label-sm font-semibold text-light-on-surface-muted uppercase mr-2">
                  Yet to Bat:
                </span>
                <span className="text-light-on-surface">
                  {activeScorecard.yetToBat.map((p) => p.playerName).join(', ')}
                </span>
              </div>
            )}
          </section>

          {/* Bowling Card */}
          <section className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-light-outline bg-light-surface-elevated/40 flex items-center justify-between">
              <span className="font-display font-bold text-title-md text-light-on-surface">
                {activeScorecard.bowlingTeam} Bowling
              </span>
            </div>

            {activeScorecard.bowling.length === 0 ? (
              <div className="p-6 text-body-sm text-light-on-surface-muted">
                No player-linked bowling statistics recorded for this innings yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-body-sm">
                  <thead>
                    <tr className="border-b border-light-outline text-label-sm text-light-on-surface-muted uppercase bg-light-surface">
                      <th className="py-2.5 px-4">Bowler</th>
                      <th className="py-2.5 px-2 text-right">O</th>
                      <th className="py-2.5 px-2 text-right">M</th>
                      <th className="py-2.5 px-2 text-right">R</th>
                      <th className="py-2.5 px-2 text-right">W</th>
                      <th className="py-2.5 px-4 text-right">Econ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline tabular-nums">
                    {activeScorecard.bowling.map((bowler) => (
                      <tr
                        key={bowler.playerId}
                        className={
                          bowler.isCurrentBowler
                            ? 'bg-light-primary-container/20'
                            : ''
                        }
                      >
                        <td className="py-2.5 px-4 font-semibold text-light-on-surface whitespace-nowrap">
                          {bowler.playerName}
                          {bowler.isCurrentBowler && (
                            <span className="text-label-sm text-light-primary font-normal ml-1.5">
                              Bowling
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">
                          {bowler.overs}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">
                          {bowler.maidens}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">
                          {bowler.runsConceded}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono font-bold text-light-primary">
                          {bowler.wickets}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold">
                          {bowler.economy.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right 4 Cols: Fall of Wickets + Over-by-Over */}
        <aside className="lg:col-span-4 space-y-5">
          <section className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-light-outline bg-light-surface-elevated/40 flex items-center justify-between">
              <h3 className="font-display font-bold text-title-md text-light-on-surface">
                Fall of Wickets
              </h3>
              <span className="text-label-sm text-light-on-surface-muted uppercase">
                {activeScorecard.fallOfWickets.length} Wickets
              </span>
            </div>
            {activeScorecard.fallOfWickets.length === 0 ? (
              <div className="p-4 text-body-sm text-light-on-surface-muted">
                No wickets fallen yet.
              </div>
            ) : (
              <div className="divide-y divide-light-outline text-body-sm tabular-nums">
                {activeScorecard.fallOfWickets.map((fow) => (
                  <div
                    key={fow.wicketNumber}
                    className="px-4 py-2.5 flex items-center justify-between"
                  >
                    <div>
                      <span className="font-mono font-bold text-light-error mr-1.5">
                        {fow.wicketNumber}-{fow.score}
                      </span>
                      <span className="font-medium text-light-on-surface">
                        {fow.playerName}
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-light-on-surface-muted">
                      {fow.over} ov
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-light-outline bg-light-surface-elevated/40 flex items-center justify-between">
              <h3 className="font-display font-bold text-title-md text-light-on-surface">
                Over-by-Over
              </h3>
              <span className="text-label-sm text-light-on-surface-muted uppercase">
                {overRows.length} Overs
              </span>
            </div>
            {overRows.length === 0 ? (
              <div className="p-4 text-body-sm text-light-on-surface-muted">
                No overs recorded yet.
              </div>
            ) : (
              <div className="max-h-[360px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-body-sm">
                  <thead className="sticky top-0 bg-light-surface border-b border-light-outline">
                    <tr className="text-label-sm text-light-on-surface-muted uppercase">
                      <th className="py-2 px-4">Over</th>
                      <th className="py-2 px-2 text-right">Runs</th>
                      <th className="py-2 px-2 text-right">Wkts</th>
                      <th className="py-2 px-2 text-right">Ext</th>
                      <th className="py-2 px-4 text-right">Balls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline tabular-nums">
                    {overRows.map((row) => (
                      <tr key={row.over}>
                        <td className="py-2.5 px-4 font-mono font-semibold text-light-on-surface">
                          Over {row.over}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono font-bold text-light-primary">
                          {row.runs}
                        </td>
                        <td
                          className={`py-2.5 px-2 text-right font-mono ${row.wickets > 0
                            ? 'font-semibold text-light-error'
                            : ''
                            }`}
                        >
                          {row.wickets}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-light-on-surface-muted">
                          {row.extras}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-light-on-surface-muted">
                          {row.deliveries}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
