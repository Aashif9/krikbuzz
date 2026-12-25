'use client';

import { useState } from 'react';
import type { LeaderboardEntryDto } from '@krikbuzz/types';

interface LeaderboardPanelProps {
  entries: LeaderboardEntryDto[];
  loading?: boolean;
  error?: string | null;
  onRefresh: () => Promise<void>;
}

export function LeaderboardPanel({
  entries,
  loading = false,
  error = null,
  onRefresh,
}: LeaderboardPanelProps) {
  const [refreshing, setRefreshing] = useState(false);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section
      aria-label="Prediction leaderboard"
      className="rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm dark:border-outline dark:bg-surface-card sm:p-6"
    >
      <div className="flex items-center justify-between gap-3 border-b border-light-outline pb-4 dark:border-outline">
        <div>
          <h2 className="font-display text-lg font-bold text-light-on-surface dark:text-on-surface">
            Fan Leaderboard
          </h2>
          <p className="mt-0.5 text-xs text-light-on-surface-muted dark:text-on-surface-muted">
            Updated live after every scored over
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing || loading}
          className="rounded border border-light-outline px-3 py-1.5 text-xs font-semibold text-light-on-surface-muted transition hover:bg-light-surface-elevated disabled:opacity-50 dark:border-outline dark:text-on-surface-muted dark:hover:bg-surface-elevated"
        >
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className="mt-4 rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container dark:bg-error-container dark:text-on-error-container"
        >
          {error}
        </p>
      )}

      {loading && entries.length === 0 ? (
        <div className="mt-4 space-y-2.5">
          <div className="h-10 animate-pulse rounded bg-light-surface-elevated dark:bg-surface-elevated" />
          <div className="h-10 animate-pulse rounded bg-light-surface-elevated dark:bg-surface-elevated" />
          <div className="h-10 animate-pulse rounded bg-light-surface-elevated dark:bg-surface-elevated" />
        </div>
      ) : entries.length === 0 ? (
        <div className="mt-5 rounded border border-light-outline bg-light-surface p-6 text-center dark:border-outline dark:bg-surface">
          <p className="text-sm font-semibold text-light-on-surface dark:text-on-surface">
            No scored predictions yet.
          </p>
          <p className="mt-1 text-xs text-light-on-surface-muted dark:text-on-surface-muted">
            Submit an over prediction before an over begins to rank on the leaderboard.
          </p>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-light-outline text-xs uppercase text-light-on-surface-muted dark:border-outline dark:text-on-surface-muted">
                <th className="py-2.5 pr-3">Rank</th>
                <th className="py-2.5 pr-3">Fan</th>
                <th className="py-2.5 pr-3 text-right">Predictions</th>
                <th className="py-2.5 pr-3 text-right">Correct</th>
                <th className="py-2.5 text-right">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline dark:divide-outline">
              {entries.map((entry, index) => (
                <tr key={entry.userId}>
                  <td className="py-3 pr-3 font-mono font-bold text-light-warning tabular-nums dark:text-warning">
                    #{entry.rank ?? index + 1}
                  </td>
                  <td className="py-3 pr-3 font-semibold text-light-on-surface dark:text-on-surface">
                    {entry.name}
                  </td>
                  <td className="py-3 pr-3 text-right font-mono text-light-on-surface-muted tabular-nums dark:text-on-surface-muted">
                    {entry.totalPredictions}
                  </td>
                  <td className="py-3 pr-3 text-right font-mono text-light-on-surface-muted tabular-nums dark:text-on-surface-muted">
                    {entry.correctPredictions}
                  </td>
                  <td className="py-3 text-right font-mono font-bold text-light-primary tabular-nums dark:text-primary">
                    {entry.totalPoints}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
