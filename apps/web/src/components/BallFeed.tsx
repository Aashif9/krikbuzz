import type { BallCommentaryDto, BallDto } from '@krikbuzz/types';

interface BallFeedProps {
  balls: BallDto[];
  commentariesBySeq: Record<number, BallCommentaryDto>;
}

function getBadge(ball: BallDto): { label: string; className: string } {
  if (ball.wicket) {
    return {
      label: 'W',
      className: 'bg-light-error text-light-on-error',
    };
  }
  if (ball.extraType === 'WIDE') {
    return {
      label: 'WD',
      className: 'bg-light-warning-container text-light-on-warning-container',
    };
  }
  if (ball.extraType === 'NO_BALL') {
    return {
      label: 'NB',
      className: 'bg-light-warning-container text-light-on-warning-container',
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

function describeBall(ball: BallDto): string {
  const totalRuns = ball.runs + ball.extras;
  if (ball.wicket) {
    return 'WICKET!';
  }
  if (ball.extraType === 'WIDE') {
    return `Wide ball (${totalRuns} extra${totalRuns === 1 ? '' : 's'})`;
  }
  if (ball.extraType === 'NO_BALL') {
    return `No-ball (${totalRuns} run${totalRuns === 1 ? '' : 's'})`;
  }
  if (ball.runs === 6) {
    return 'SIX! Maximum.';
  }
  if (ball.runs === 4) {
    return 'FOUR! Boundary.';
  }
  if (ball.runs === 0) {
    return 'Dot ball.';
  }
  return `${ball.runs} run${ball.runs === 1 ? '' : 's'}.`;
}

export function BallFeed({ balls, commentariesBySeq }: BallFeedProps) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  // Precompute total runs per (innings, over) so we can show End of Over banners.
  const overTotals = new Map<string, number>();
  for (const ball of balls) {
    const key = `${ball.innings}-${ball.over}`;
    overTotals.set(key, (overTotals.get(key) ?? 0) + ball.runs + ball.extras);
  }

  return (
    <div className="bg-light-surface-card border border-light-outline rounded-md p-4 shadow-sm">
      <div className="flex items-center justify-between pb-3 border-b border-light-outline mb-1">
        <h3 className="font-display text-headline-sm text-light-on-surface">
          Live Ball-by-Ball
        </h3>
        <span className="text-body-sm text-light-on-surface-muted font-mono tabular-nums">
          {ordered.length} deliveries
        </span>
      </div>

      {ordered.length === 0 ? (
        <div className="py-10 text-center text-body-md text-light-on-surface-muted">
          Waiting for the first delivery from the match feed...
        </div>
      ) : (
        <div className="divide-y divide-light-outline max-h-[540px] overflow-y-auto pr-1">
          {ordered.map((ball, idx) => {
            const badge = getBadge(ball);
            const commentary = commentariesBySeq[ball.seq];
            const overLabel = `${ball.over - 1}.${ball.ball}`;
            const prevDisplayed = ordered[idx - 1];
            const showEndOfOverBanner =
              prevDisplayed !== undefined &&
              (prevDisplayed.over !== ball.over ||
                prevDisplayed.innings !== ball.innings);
            const overTotal =
              overTotals.get(`${ball.innings}-${ball.over}`) ?? 0;

            return (
              <div key={ball.seq}>
                {showEndOfOverBanner && (
                  <div className="py-2 px-3 my-2 rounded bg-light-surface-elevated text-label-sm text-light-on-surface-muted flex justify-between">
                    <span>
                      End of Over {ball.over} (Innings {ball.innings})
                    </span>
                    <span className="font-mono font-semibold text-light-on-surface tabular-nums">
                      {overTotal} runs
                    </span>
                  </div>
                )}

                <div
                  className={`py-3 flex items-start gap-3 ${
                    ball.wicket
                      ? 'bg-light-error-container/25 px-2 -mx-2 rounded'
                      : ball.runs >= 4
                        ? 'bg-light-primary-container/20 px-2 -mx-2 rounded'
                        : ''
                  }`}
                >
                  <span className="font-mono text-mono-sm text-light-on-surface-muted w-9 pt-1 tabular-nums shrink-0">
                    {overLabel}
                  </span>
                  <span
                    className={`w-7 h-7 rounded-full font-mono text-mono-sm font-bold flex items-center justify-center shrink-0 tabular-nums ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-body-md font-medium ${
                          ball.wicket
                            ? 'text-light-error font-semibold'
                            : 'text-light-on-surface'
                        }`}
                      >
                        {describeBall(ball)}
                      </span>
                    </div>
                    {commentary && (
                      <p className="text-body-sm text-light-on-surface-muted mt-1 leading-relaxed">
                        {commentary.text}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
