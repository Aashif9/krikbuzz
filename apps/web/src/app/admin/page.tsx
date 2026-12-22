'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { SimulatorStatusResponse } from '@krikbuzz/types';
import { AdminMatchesManager } from '@/components/AdminMatchesManager';
import { useAuth } from '@/hooks/useAuth';
import {
  fetchSimulatorStatus,
  startSimulator,
  stopSimulator,
} from '@/services/admin';
import { ApiError } from '@/services/apiClient';

export default function AdminPage() {
  const { user, loading: authLoading } = useAuth();
  const [status, setStatus] = useState<SimulatorStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) {
      return;
    }
    if (!user || user.role !== 'ADMIN') {
      setLoading(false);
      return;
    }

    let active = true;
    fetchSimulatorStatus()
      .then((res) => {
        if (active) {
          setStatus(res);
        }
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(
            err instanceof ApiError
              ? err.message
              : 'Failed to load simulator status.',
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [authLoading, user]);

  async function handleToggle(action: 'start' | 'stop') {
    setActing(true);
    setErrorMsg(null);
    try {
      const res =
        action === 'start' ? await startSimulator() : await stopSimulator();
      setStatus(res);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Simulator action failed.',
      );
    } finally {
      setActing(false);
    }
  }

  if (authLoading || loading) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-8 lg:px-8">
        <div className="h-44 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
      </main>
    );
  }

  if (!user || user.role !== 'ADMIN') {
    return (
      <main className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="rounded-md border border-light-error bg-light-surface-card p-8 shadow-sm">
          <h1 className="font-display text-xl font-bold text-light-on-surface">
            Admin Access Required
          </h1>
          <p className="mt-2 text-sm text-light-on-surface-muted">
            This operations console is restricted to authenticated ADMIN accounts.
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

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 lg:px-8">
      <div className="rounded-md border border-light-outline bg-light-surface-card p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-light-warning">
              Match Operations Console
            </p>
            <h1 className="mt-1 font-display text-2xl font-bold text-light-on-surface">
              Demo Match Simulator
            </h1>
          </div>

          <span
            className={`rounded px-3 py-1 font-mono text-xs font-bold uppercase ${
              status?.running
                ? 'bg-light-primary-container text-light-on-primary-container'
                : 'bg-light-surface-elevated text-light-on-surface-muted'
            }`}
          >
            {status?.running ? 'ENGINE: RUNNING' : 'ENGINE: STOPPED'}
          </span>
        </div>

        <p className="mt-4 text-sm text-light-on-surface-muted">
          Target Match ID:{' '}
          <code className="rounded bg-light-surface-elevated px-2 py-0.5 font-mono text-xs font-semibold text-light-on-surface">
            {status?.matchId ?? 'demo'}
          </code>
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={acting || status?.running === true}
            onClick={() => void handleToggle('start')}
            className="rounded bg-light-primary px-5 py-2.5 text-sm font-bold text-light-on-primary transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {acting ? 'Working...' : 'Start Simulator'}
          </button>

          <button
            type="button"
            disabled={acting || status?.running === false}
            onClick={() => void handleToggle('stop')}
            className="rounded border border-light-error bg-light-error-container px-5 py-2.5 text-sm font-bold text-light-on-error-container transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {acting ? 'Working...' : 'Stop Simulator'}
          </button>
        </div>

        {errorMsg && (
          <p
            role="alert"
            className="mt-4 rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container"
          >
            {errorMsg}
          </p>
        )}
      </div>

      <AdminMatchesManager />
    </main>
  );
}
