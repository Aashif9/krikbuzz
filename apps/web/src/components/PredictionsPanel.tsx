'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type {
  BallDto,
  MatchDto,
  PredictionBucket,
  PredictionStatus,
  PredictionWithStatusDto,
} from '@krikbuzz/types';
import { useAuth } from '@/hooks/useAuth';
import { ApiError } from '@/services/apiClient';
import { fetchMyPredictions, submitPrediction } from '@/services/matches';

interface PredictionsPanelProps {
  match: MatchDto;
  balls: BallDto[];
  showHistory?: boolean;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 runs', hint: 'Quiet over' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady scoring' },
  { value: '11+', label: '11+ runs', hint: 'Big over' },
];

function selectCurrentCycleInningsBalls(
  balls: BallDto[],
  inningsNumber: number,
  legalBallsInInnings: number,
  runsInInnings: number,
): BallDto[] {
  const raw = balls.filter((b) => b.innings === inningsNumber);
  if (raw.length === 0) {
    return [];
  }
  if (legalBallsInInnings === 0 && runsInInnings === 0) {
    const hasCompletedLegalBall = raw.some(
      (b) => b.extraType !== 'WIDE' && b.extraType !== 'NO_BALL',
    );
    if (hasCompletedLegalBall) {
      return [];
    }
  }
  const ordered = [...raw].sort((a, b) => a.seq - b.seq);
  let cycleStartIdx = 0;
  for (let i = 1; i < ordered.length; i += 1) {
    if (ordered[i]!.over < ordered[i - 1]!.over) {
      cycleStartIdx = i;
    }
  }
  return ordered.slice(cycleStartIdx);
}

function computeNextOpenOver(
  match: MatchDto,
  balls: BallDto[],
): { nextOpenOver: number; currentOver: number; currentOverStarted: boolean } {
  const activeInnings =
    match.innings.find((inn) => inn.inningsNumber === match.currentInnings) ??
    match.innings[0];
  const legalBalls = activeInnings?.legalBalls ?? 0;
  const runs = activeInnings?.runs ?? 0;
  const cycleBalls = selectCurrentCycleInningsBalls(
    balls,
    match.currentInnings,
    legalBalls,
    runs,
  );

  if (legalBalls % 6 === 0) {
    const candidateOver = Math.floor(legalBalls / 6) + 1;
    const candidateStarted = cycleBalls.some((b) => b.over === candidateOver);
    return {
      nextOpenOver: candidateStarted ? candidateOver + 1 : candidateOver,
      currentOver: candidateOver,
      currentOverStarted: candidateStarted,
    };
  }

  const currentOver = Math.floor(legalBalls / 6) + 1;
  return {
    nextOpenOver: currentOver + 1,
    currentOver,
    currentOverStarted: true,
  };
}

function StatusBadge({ status }: { status: PredictionStatus }) {
  if (status === 'SCORED') {
    return (
      <span className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide bg-light-primary-container text-light-on-primary-container dark:bg-primary-container dark:text-on-primary-container">
        Scored
      </span>
    );
  }
  if (status === 'LOCKED') {
    return (
      <span className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide bg-light-warning-container text-light-on-warning-container dark:bg-warning-container dark:text-on-warning-container">
        Locked
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide bg-light-surface-elevated text-light-on-surface-muted dark:bg-surface-elevated dark:text-on-surface-muted">
      Open
    </span>
  );
}

export function PredictionsPanel({
  match,
  balls,
  showHistory = true,
}: PredictionsPanelProps) {
  const { user } = useAuth();
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [predictions, setPredictions] = useState<PredictionWithStatusDto[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadPredictions = useCallback(async () => {
    if (!user || user.role !== 'FAN') {
      setPredictions([]);
      setHistoryError(null);
      return;
    }

    setHistoryLoading(true);
    try {
      const res = await fetchMyPredictions(match.id);
      setPredictions(res.predictions);
      setHistoryError(null);
    } catch (err) {
      setHistoryError(
        err instanceof ApiError
          ? err.message
          : 'Failed to load your predictions.',
      );
    } finally {
      setHistoryLoading(false);
    }
  }, [match.id, user]);

  useEffect(() => {
    void loadPredictions();
  }, [loadPredictions, balls.length, match.status, match.currentInnings]);

  const activeInnings =
    match.innings.find((inn) => inn.inningsNumber === match.currentInnings) ??
    match.innings[0];

  const { nextOpenOver, currentOver, currentOverStarted } = useMemo(
    () => computeNextOpenOver(match, balls),
    [match, balls],
  );
  const legalBalls = activeInnings?.legalBalls ?? 0;
  const ballsLeftInCurrentOver = currentOverStarted
    ? 6 - (legalBalls % 6 || (legalBalls > 0 && currentOver * 6 === legalBalls ? 6 : 0))
    : 0;

  const predictionsByKey = useMemo(() => {
    const map = new Map<string, PredictionWithStatusDto>();
    for (const item of predictions) {
      map.set(`${item.innings}-${item.over}`, item);
    }
    return map;
  }, [predictions]);

  const predictionKey = `${match.currentInnings}-${nextOpenOver}`;
  const existingPrediction = predictionsByKey.get(predictionKey);

  const isWindowClosed =
    match.status === 'COMPLETED' ||
    activeInnings?.status === 'COMPLETED' ||
    nextOpenOver > match.oversLimit;

  const canSubmit =
    user !== null &&
    user.role === 'FAN' &&
    !isWindowClosed &&
    !existingPrediction &&
    !submitting;

  async function handleSubmit() {
    if (!canSubmit) {
      return;
    }
    setSubmitting(true);
    setSuccessMsg(null);
    setErrorMsg(null);

    try {
      await submitPrediction(match.id, {
        innings: match.currentInnings,
        over: nextOpenOver,
        bucket: selectedBucket,
      });
      await loadPredictions();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        void loadPredictions();
      }
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to submit prediction.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <section
        aria-label="Over predictions"
        className="space-y-5 rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-light-outline pb-4">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-light-primary">
              {isWindowClosed
                ? 'LOCKED • Window Closed'
                : existingPrediction
                  ? `SUBMITTED • Innings ${match.currentInnings}, Over ${nextOpenOver}`
                  : `OPEN • Innings ${match.currentInnings}, Over ${nextOpenOver}`}
            </span>
            <h2 className="mt-1 font-display text-lg font-bold text-light-on-surface">
              {isWindowClosed
                ? 'Over Predictions Closed'
                : `Predict Over ${nextOpenOver} Runs`}
            </h2>
          </div>
          {!isWindowClosed && (
            <StatusBadge status={existingPrediction ? existingPrediction.status : 'OPEN'} />
          )}
        </div>

        {!user ? (
          <div className="rounded border border-light-outline bg-light-surface-elevated p-4 text-sm text-light-on-surface-muted dark:border-outline dark:bg-surface-elevated dark:text-on-surface-muted">
            <Link
              href="/login"
              className="font-semibold text-light-primary hover:underline dark:text-primary"
            >
              Log in
            </Link>{' '}
            or{' '}
            <Link
              href="/signup"
              className="font-semibold text-light-primary hover:underline dark:text-primary"
            >
              sign up
            </Link>{' '}
            as a fan to submit over predictions.
          </div>
        ) : user.role !== 'FAN' ? (
          <div className="rounded border border-light-warning bg-light-warning-container p-4 text-xs font-medium text-light-on-warning-container dark:border-warning dark:bg-warning-container dark:text-on-warning-container">
            Only fan accounts can submit over predictions.
          </div>
        ) : existingPrediction ? (
          <div className="rounded border border-light-primary bg-light-primary-container p-4 text-light-on-primary-container dark:border-primary dark:bg-primary-container dark:text-on-primary-container">
            <p className="text-sm font-bold">
              Selected for Innings {existingPrediction.innings}, Over{' '}
              {existingPrediction.over}:{' '}
              <span className="font-mono">{existingPrediction.bucket}</span>
            </p>
          </div>
        ) : isWindowClosed ? (
          <div className="rounded border border-light-outline bg-light-surface p-4 text-xs text-light-on-surface-muted dark:border-outline dark:bg-surface dark:text-on-surface-muted">
            No upcoming overs are open for prediction in the current innings.
          </div>
        ) : (
          <div className="space-y-4">
            <div
              className="grid grid-cols-3 gap-2 sm:gap-3"
              role="radiogroup"
              aria-label="Run bucket"
            >
              {BUCKETS.map((bucket) => {
                const active = selectedBucket === bucket.value;
                return (
                  <button
                    key={bucket.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={isWindowClosed || submitting}
                    onClick={() => setSelectedBucket(bucket.value)}
                    className={`rounded border px-2 py-3 text-center transition sm:p-4 sm:text-left ${
                      active
                        ? 'border-2 border-light-primary bg-light-primary-container/50 text-light-on-primary-container dark:border-primary dark:bg-primary-container/50 dark:text-on-primary-container'
                        : 'border-light-outline bg-light-surface text-light-on-surface hover:border-light-primary dark:border-outline dark:bg-surface dark:text-on-surface dark:hover:border-primary'
                    } disabled:cursor-not-allowed disabled:opacity-50`}
                  >
                    <p className="font-mono text-sm font-bold sm:text-base">{bucket.label}</p>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleSubmit()}
              className="w-full rounded bg-light-primary px-5 py-2.5 text-sm font-bold text-light-on-primary transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-primary dark:text-on-primary sm:w-auto"
            >
              {submitting
                ? 'Submitting...'
                : `Submit Prediction for Over ${nextOpenOver}`}
            </button>
          </div>
        )}

        {successMsg && !existingPrediction && (
          <p
            role="status"
            className="rounded bg-light-primary-container px-3 py-2 text-xs font-semibold text-light-on-primary-container dark:bg-primary-container dark:text-on-primary-container"
          >
            {successMsg}
          </p>
        )}
        {errorMsg && (
          <p
            role="alert"
            className="rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container dark:bg-error-container dark:text-on-error-container"
          >
            {errorMsg}
          </p>
        )}
      </section>

      {showHistory && user?.role === 'FAN' && (
        <section
          aria-label="Prediction history"
          className="rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm dark:border-outline dark:bg-surface-card sm:p-6"
        >
          <div className="flex items-center justify-between gap-3 border-b border-light-outline pb-3 dark:border-outline">
            <h3 className="font-display text-base font-bold text-light-on-surface dark:text-on-surface">
              Your Prediction History
            </h3>
            <button
              type="button"
              onClick={() => void loadPredictions()}
              disabled={historyLoading}
              className="rounded border border-light-outline px-3 py-1.5 text-xs font-semibold text-light-on-surface-muted transition hover:bg-light-surface-elevated disabled:opacity-50 dark:border-outline dark:text-on-surface-muted dark:hover:bg-surface-elevated"
            >
              {historyLoading ? 'Syncing...' : 'Refresh'}
            </button>
          </div>

          {historyError && (
            <p
              role="alert"
              className="mt-4 rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container dark:bg-error-container dark:text-on-error-container"
            >
              {historyError}
            </p>
          )}

          {predictions.length === 0 ? (
            <p className="mt-4 text-xs text-light-on-surface-muted dark:text-on-surface-muted">
              You have not submitted any predictions for this match yet.
            </p>
          ) : (
            <>
              <div className="mt-3 divide-y divide-light-outline sm:hidden dark:divide-outline">
                {predictions.map((item) => (
                  <div key={item.id} className="space-y-1.5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-light-on-surface dark:text-on-surface">
                        Inn {item.innings} • Over {item.over}
                      </span>
                      <StatusBadge status={item.status} />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-light-on-surface-muted dark:text-on-surface-muted">
                        Pick:{' '}
                        <strong className="font-mono text-light-on-surface dark:text-on-surface">
                          {item.bucket}
                        </strong>
                        {item.actualBucket && (
                          <>
                            {' • Actual: '}
                            <strong className="font-mono text-light-on-surface dark:text-on-surface">
                              {item.actualBucket}
                            </strong>
                            {item.actualRuns !== null ? ` (${item.actualRuns})` : ''}
                          </>
                        )}
                      </span>
                      <span className="shrink-0 font-mono font-bold tabular-nums text-light-primary dark:text-primary">
                        {item.points !== null ? `${item.points} pts` : '—'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-4 hidden overflow-x-auto sm:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-light-outline text-xs uppercase text-light-on-surface-muted dark:border-outline dark:text-on-surface-muted">
                      <th className="py-2 pr-3 whitespace-nowrap">Innings / Over</th>
                      <th className="py-2 pr-3 whitespace-nowrap">Predicted</th>
                      <th className="py-2 pr-3 whitespace-nowrap">Actual</th>
                      <th className="py-2 pr-3 whitespace-nowrap">Status</th>
                      <th className="py-2 text-right whitespace-nowrap">Points</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline dark:divide-outline">
                    {predictions.map((item) => (
                      <tr key={item.id}>
                        <td className="py-2.5 pr-3 whitespace-nowrap font-mono text-xs font-semibold text-light-on-surface dark:text-on-surface">
                          Inn {item.innings} • Ov {item.over}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap font-mono font-bold text-light-on-surface dark:text-on-surface">
                          {item.bucket}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap font-mono text-xs text-light-on-surface-muted dark:text-on-surface-muted">
                          {item.actualBucket
                            ? `${item.actualBucket}${item.actualRuns !== null ? ` (${item.actualRuns} runs)` : ''}`
                            : '—'}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <StatusBadge status={item.status} />
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap font-mono font-bold tabular-nums text-light-primary dark:text-primary">
                          {item.points !== null ? `${item.points} pts` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
