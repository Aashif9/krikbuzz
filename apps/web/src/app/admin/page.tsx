'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type {
  AdminDashboardResponse,
  SimulatorStatusResponse,
} from '@krikbuzz/types';
import { AdminAiControlCentre } from '@/components/AdminAiControlCentre';
import { AdminMatchesManager } from '@/components/AdminMatchesManager';
import { AdminTeamsManager } from '@/components/AdminTeamsManager';
import { useAuth } from '@/hooks/useAuth';
import {
  fetchAdminDashboard,
  fetchSimulatorStatus,
  startSimulator,
  stopSimulator,
} from '@/services/admin';
import { ApiError } from '@/services/apiClient';

type AdminSection = 'overview' | 'ai' | 'matches' | 'teams' | 'simulator';

export default function AdminPage() {
  const { user, loading: authLoading } = useAuth();
  const [activeSection, setActiveSection] = useState<AdminSection>('overview');
  const [dashboard, setDashboard] = useState<AdminDashboardResponse | null>(
    null,
  );
  const [status, setStatus] = useState<SimulatorStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAdminOverview = useCallback(async () => {
    const [simRes, dashRes] = await Promise.all([
      fetchSimulatorStatus(),
      fetchAdminDashboard(),
    ]);
    setStatus(simRes);
    setDashboard(dashRes);
  }, []);

  useEffect(() => {
    if (authLoading) {
      return;
    }
    if (!user || user.role !== 'ADMIN') {
      setLoading(false);
      return;
    }

    let active = true;
    loadAdminOverview()
      .catch((err) => {
        if (active) {
          setErrorMsg(
            err instanceof ApiError
              ? err.message
              : 'Failed to load admin control room.',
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
  }, [authLoading, user, loadAdminOverview]);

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
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-4">
        <div className="h-32 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
        <div className="h-64 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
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

  const counts = dashboard?.counts;

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      {/* Control Room Header & Section Tabs */}
      <section className="rounded-md border border-light-outline bg-surface text-on-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-outline">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-secondary">
              Krikbuzz Live • Control Room
            </p>
            <h1 className="mt-1 font-display text-2xl font-extrabold">
              Admin Operations
            </h1>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'overview', label: 'Overview' },
                { id: 'ai', label: 'AI Control Centre' },
                { id: 'matches', label: 'Matches & Scoring' },
                { id: 'teams', label: 'Teams & Players' },
                { id: 'simulator', label: 'Match Simulator' },
              ] as Array<{ id: AdminSection; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id)}
                className={`rounded px-3.5 py-2 text-xs font-bold transition ${
                  activeSection === tab.id
                    ? 'bg-primary text-on-primary'
                    : 'border border-outline text-on-surface-muted hover:text-on-surface'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* KPI Overview Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-4">
          {[
            { label: 'Total Matches', value: counts?.totalMatches ?? 0 },
            { label: 'Upcoming', value: counts?.upcomingMatches ?? 0 },
            { label: 'Live', value: counts?.liveMatches ?? 0 },
            { label: 'Completed', value: counts?.completedMatches ?? 0 },
            { label: 'Teams', value: counts?.totalTeams ?? 0 },
            { label: 'Players', value: counts?.totalPlayers ?? 0 },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded border border-outline bg-surface-secondary px-3.5 py-2.5"
            >
              <div className="text-[11px] font-semibold uppercase text-on-surface-muted">
                {stat.label}
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-on-surface tabular-nums">
                {stat.value}
              </div>
            </div>
          ))}
        </div>
      </section>

      {errorMsg && (
        <p
          role="alert"
          className="rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container"
        >
          {errorMsg}
        </p>
      )}

      {activeSection === 'overview' && (
        <div className="space-y-6">
          <section className="rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-light-outline pb-3">
              <h2 className="font-display text-lg font-bold text-light-on-surface">
                Recently Updated Matches
              </h2>
              <button
                type="button"
                onClick={() => setActiveSection('matches')}
                className="text-xs font-semibold text-light-secondary hover:underline"
              >
                Manage All Matches →
              </button>
            </div>

            {!dashboard || dashboard.recentMatches.length === 0 ? (
              <p className="text-sm text-light-on-surface-muted">
                No matches found yet.
              </p>
            ) : (
              <div className="divide-y divide-light-outline">
                {dashboard.recentMatches.map((m) => {
                  const inn = m.innings.find(
                    (i) => i.inningsNumber === m.currentInnings,
                  );
                  return (
                    <div
                      key={m.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                    >
                      <div>
                        <span className="font-display font-bold text-light-on-surface">
                          {m.team1} vs {m.team2}
                        </span>
                        <span className="ml-2 rounded border border-light-outline px-1.5 py-0.5 font-mono text-[11px] text-light-on-surface-muted">
                          {m.format} • {m.status}
                        </span>
                        <div className="text-xs text-light-on-surface-muted mt-0.5">
                          {m.venue ?? 'Venue TBD'}
                          {m.tournamentName ? ` • ${m.tournamentName}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        {inn && (
                          <span className="font-mono text-xs font-bold text-light-primary tabular-nums">
                            {inn.runs}/{inn.wickets} ({inn.overs})
                          </span>
                        )}
                        <Link
                          href={`/matches/${encodeURIComponent(m.id)}`}
                          className="text-xs font-semibold text-light-secondary hover:underline"
                        >
                          Match Centre
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <AdminMatchesManager onDataChanged={() => void loadAdminOverview()} />
        </div>
      )}

      {activeSection === 'ai' && <AdminAiControlCentre />}

      {activeSection === 'matches' && (
        <AdminMatchesManager onDataChanged={() => void loadAdminOverview()} />
      )}

      {activeSection === 'teams' && <AdminTeamsManager />}

      {activeSection === 'simulator' && (
        <div className="rounded-md border border-light-outline bg-light-surface-card p-6 shadow-sm sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline pb-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-light-warning">
                Automated Match Engine
              </p>
              <h2 className="mt-1 font-display text-2xl font-bold text-light-on-surface">
                Live Match Simulator
              </h2>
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
        </div>
      )}
    </main>
  );
}
