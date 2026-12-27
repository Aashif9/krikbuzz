import type { BallDto, MatchDto } from '@krikbuzz/types';

interface OverBallStripProps {
  match: MatchDto;
  balls: BallDto[];
}

function getBallToken(ball: BallDto): { label: string; className: string } {
  if (ball.wicket) {
    return {
      label: 'W',
      className: 'bg-light-error text-light-on-error',
    };
  }
  if (ball.extraType === 'WIDE') {
    return {
      label: ball.extras > 1 ? `${ball.extras}wd` : 'wd',
      className:
        'bg-light-warning-container text-light-on-warning-container border border-light-warning/30',
    };
  }
  if (ball.extraType === 'NO_BALL') {
    return {
      label: ball.runs > 0 ? `${ball.runs}nb` : 'nb',
      className:
        'bg-light-warning-container text-light-on-warning-container border border-light-warning/30',
    };
  }
  if (ball.runs === 6) {
    return {
      label: '6',
      className: 'bg-light-six-accent text-light-on-six-accent',
    };
  }
  if (ball.runs === 4) {
    return {
      label: '4',
      className: 'bg-light-primary text-light-on-primary',
    };
  }
  if (ball.runs === 0) {
    return {
      label: '0',
      className: 'bg-light-surface-elevated text-light-on-surface-muted',
    };
  }
  return {
    label: String(ball.runs),
    className: 'bg-light-secondary-container text-light-on-secondary-container',
  };
}

function sumBallRuns(overBalls: BallDto[]): number {
  return overBalls.reduce((sum, item) => sum + item.runs + item.extras, 0);
}

function selectCurrentCycleBalls(
  rawInningsBalls: BallDto[],
  legalBallsInInnings: number,
  runsInInnings: number,
): BallDto[] {
  if (rawInningsBalls.length === 0) {
    return [];
  }

  // If the innings was reset to 0/0 (0.0) and existing balls already progressed further, hide previous cycle balls.
  if (legalBallsInInnings === 0 && runsInInnings === 0) {
    const hasCompletedLegalBall = rawInningsBalls.some(
      (b) => b.extraType !== 'WIDE' && b.extraType !== 'NO_BALL',
    );
    if (hasCompletedLegalBall) {
      return [];
    }
  }

  const ordered = [...rawInningsBalls].sort((a, b) => a.seq - b.seq);
  let cycleStartIdx = 0;
  for (let i = 1; i < ordered.length; i += 1) {
    if (ordered[i]!.over < ordered[i - 1]!.over) {
      cycleStartIdx = i;
    }
  }

  return ordered.slice(cycleStartIdx);
}

export function OverBallStrip({ match, balls }: OverBallStripProps) {
  const activeInnings = match.innings.find(
    (inn) => inn.inningsNumber === match.currentInnings,
  );
  const legalBalls = activeInnings?.legalBalls ?? 0;
  const inningsBalls = selectCurrentCycleBalls(
    balls.filter((b) => b.innings === match.currentInnings),
    legalBalls,
    activeInnings?.runs ?? 0,
  );

  // 1-based over number currently in progress (capped at 20).
  const currentOverNumber = Math.min(20, Math.floor(legalBalls / 6) + 1);
  const prevOverNumber = currentOverNumber > 1 ? currentOverNumber - 1 : null;

  const currentOverBalls = inningsBalls.filter(
    (b) => b.over === currentOverNumber,
  );
  const prevOverBalls = prevOverNumber
    ? inningsBalls.filter((b) => b.over === prevOverNumber)
    : [];

  const legalBallsInCurrentOver = currentOverBalls.filter(
    (b) => b.extraType !== 'WIDE' && b.extraType !== 'NO_BALL',
  ).length;
  const remainingSlots = Math.max(0, 6 - legalBallsInCurrentOver);

  return (
    <section
      aria-label="Current and Previous Over Summary"
      className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden"
    >
      <div className="px-5 py-3 bg-light-surface-elevated/60 border-b border-light-outline flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-body-sm">
          <span className="font-semibold text-light-on-surface">
            Innings {match.currentInnings}
          </span>
          <span className="text-light-outline hidden sm:inline">|</span>
          <span className="text-light-on-surface-muted">
            Overs:{' '}
            <span className="font-mono font-semibold text-light-on-surface tabular-nums">
              {activeInnings?.overs ?? '0.0'}
            </span>
          </span>
          <span className="text-light-on-surface-muted">
            Wickets:{' '}
            <span className="font-mono font-semibold text-light-on-surface tabular-nums">
              {activeInnings?.wickets ?? 0}/10
            </span>
          </span>
          <span className="text-light-on-surface-muted">
            Run Rate:{' '}
            <span className="font-mono font-semibold text-light-primary tabular-nums">
              {activeInnings ? activeInnings.runRate.toFixed(2) : '0.00'}
            </span>
          </span>
        </div>
        <span className="text-label-sm text-light-on-surface-muted font-mono tabular-nums">
          Total Balls: {inningsBalls.length}
        </span>
      </div>

      <div className="px-5 py-3 flex flex-wrap items-center gap-4">
        {prevOverNumber !== null && prevOverBalls.length > 0 && (
          <>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-label-sm font-mono text-light-on-surface-muted">
                Over {prevOverNumber}:
              </span>
              {prevOverBalls.map((ball) => {
                const token = getBallToken(ball);
                return (
                  <span
                    key={ball.seq}
                    className={`w-7 h-7 rounded-full font-mono text-mono-sm font-semibold flex items-center justify-center tabular-nums ${token.className}`}
                  >
                    {token.label}
                  </span>
                );
              })}
              <span className="text-label-sm font-mono text-light-on-surface-muted tabular-nums">
                = {sumBallRuns(prevOverBalls)}
              </span>
            </div>
            <span className="text-light-outline hidden sm:inline">|</span>
          </>
        )}

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-label-sm font-mono font-semibold text-light-primary">
            Over {currentOverNumber} (Live):
          </span>
          {currentOverBalls.map((ball) => {
            const token = getBallToken(ball);
            return (
              <span
                key={ball.seq}
                className={`w-7 h-7 rounded-full font-mono text-mono-sm font-semibold flex items-center justify-center tabular-nums ${token.className}`}
              >
                {token.label}
              </span>
            );
          })}
          {Array.from({ length: remainingSlots }).map((_, index) => (
            <span
              key={`slot-${index}`}
              className="w-7 h-7 rounded-full border border-dashed border-light-outline flex items-center justify-center text-light-on-surface-muted text-[11px]"
            >
              •
            </span>
          ))}
          <span className="text-label-sm font-mono font-semibold text-light-on-surface tabular-nums">
            = {sumBallRuns(currentOverBalls)}
          </span>
        </div>
      </div>
    </section>
  );
}
