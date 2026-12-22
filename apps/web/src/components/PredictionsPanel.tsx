'use client';

import { useState } from 'react';
import Link from 'next/link';
import type {
  BallDto,
  MatchDto,
  PredictionBucket,
  PredictionDto,
} from '@krikbuzz/types';
import { useAuth } from '@/hooks/useAuth';
import { ApiError } from '@/services/apiClient';
import { submitPrediction } from '@/services/matches';

interface PredictionsPanelProps {
  match: MatchDto;
  balls: BallDto[];
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 runs', hint: 'Quiet over' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady scoring' },
  { value: '11+', label: '11+ runs', hint: 'Big over' },
];

export function PredictionsPanel({ match, balls }: PredictionsPanelProps) {
  const { user } = useAuth();
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedByKey, setSubmittedByKey] = useState<
    Record<string, PredictionDto>
  >({});

  const activeInnings =
    match.innings.find((inn) => inn.inningsNumber === match.currentInnings) ??
    match.innings[0];
  const legalBalls = activeInnings?.legalBalls ?? 0;

  const hasOver1Started = balls.some(
    (b) => b.innings === match.currentInnings && b.over === 1,
  );

  // Over numbers are 1-based; before any delivery in over 1, fans can predict over 1.
  const nextOpenOver =
    legalBalls === 0 && !hasOver1Started
      ? 1
      : Math.floor(legalBalls / 6) + 2;

  const predictionKey = `${match.currentInnings}-${nextOpenOver}`;
  const existingPrediction = submittedByKey[predictionKey];

  const isWindowClosed =
    match.status === 'COMPLETED' || nextOpenOver > 20;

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
      const res = await submitPrediction(match.id, {
        innings: match.currentInnings,
        over: nextOpenOver,
        bucket: selectedBucket,
      });
      setSubmittedByKey((prev) => ({
        ...prev,
        [predictionKey]: res.prediction,
      }));
      setSuccessMsg(
        `Locked "${res.prediction.bucket}" for Innings ${res.prediction.innings}, Over ${res.prediction.over}.`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to submit prediction.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-label="Over predictions"
      className="space-y-5 rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm dark:border-outline dark:bg-surface-card sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-light-outline pb-4 dark:border-outline">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-light-primary dark:text-primary">
            {isWindowClosed
              ? 'Match Completed'
              : existingPrediction
                ? `Submitted • Over ${nextOpenOver}`
                : `Window Open • Innings ${match.currentInnings}, Over ${nextOpenOver}`}
          </span>
          <h2 className="mt-1 font-display text-lg font-bold text-light-on-surface dark:text-on-surface">
            Predict Over {nextOpenOver} Runs
          </h2>
          <p className="mt-0.5 text-xs text-light-on-surface-muted dark:text-on-surface-muted">
            Exact match: 10 pts • Adjacent bucket: 3 pts • Locked when over begins
          </p>
        </div>
      </div>

      {!user ? (
        <div className="rounded border border-light-outline bg-light-surface-elevated p-4 text-sm text-light-on-surface-muted dark:border-outline dark:bg-surface-elevated dark:text-on-surface-muted">
          <Link href="/login" className="font-semibold text-light-primary hover:underline dark:text-primary">
            Log in
          </Link>{' '}
          or{' '}
          <Link href="/signup" className="font-semibold text-light-primary hover:underline dark:text-primary">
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
            Locked for Innings {existingPrediction.innings}, Over {existingPrediction.over}:{' '}
            <span className="font-mono">{existingPrediction.bucket}</span>
          </p>
          <p className="mt-1 text-xs opacity-90">
            Points will be awarded automatically when Over {existingPrediction.over} completes.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div
            className="grid grid-cols-1 gap-3 sm:grid-cols-3"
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
                  className={`rounded border p-4 text-left transition ${
                    active
                      ? 'border-2 border-light-primary bg-light-primary-container/50 text-light-on-primary-container dark:border-primary dark:bg-primary-container/50 dark:text-on-primary-container'
                      : 'border-light-outline bg-light-surface text-light-on-surface hover:border-light-primary dark:border-outline dark:bg-surface dark:text-on-surface dark:hover:border-primary'
                  } disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  <p className="font-mono text-base font-bold">{bucket.label}</p>
                  <p className="mt-0.5 text-xs opacity-80">{bucket.hint}</p>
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
            {submitting ? 'Submitting...' : `Submit Prediction for Over ${nextOpenOver}`}
          </button>
        </div>
      )}

      {successMsg && (
        <p role="status" className="rounded bg-light-primary-container px-3 py-2 text-xs font-semibold text-light-on-primary-container dark:bg-primary-container dark:text-on-primary-container">
          {successMsg}
        </p>
      )}
      {errorMsg && (
        <p role="alert" className="rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container dark:bg-error-container dark:text-on-error-container">
          {errorMsg}
        </p>
      )}
    </section>
  );
}
