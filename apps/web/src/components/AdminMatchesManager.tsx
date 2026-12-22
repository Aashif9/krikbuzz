'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import type {
  MatchDto,
  MatchFormat,
  TossDecision,
} from '@krikbuzz/types';
import {
  completeAdminMatch,
  createAdminMatch,
  fetchAdminMatch,
  fetchAdminMatches,
  startAdminMatch,
  updateAdminMatch,
} from '@/services/admin';
import { ApiError } from '@/services/apiClient';

const DEFAULT_OVERS: Record<MatchFormat, number> = {
  T20: 20,
  ODI: 50,
  TEST: 90,
};

function toDateTimeLocalInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function formatDisplayDate(iso: string | null): string {
  if (!iso) return 'Not scheduled';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not scheduled';
  return date.toLocaleString();
}

function statusBadgeClass(status: MatchDto['status']): string {
  if (status === 'LIVE') {
    return 'bg-light-primary-container text-light-on-primary-container';
  }
  if (status === 'UPCOMING') {
    return 'bg-light-secondary-container text-light-on-secondary-container';
  }
  return 'bg-light-surface-elevated text-light-on-surface-muted';
}

export function AdminMatchesManager() {
  const [matches, setMatches] = useState<MatchDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [actionMatchId, setActionMatchId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [selectedMatch, setSelectedMatch] = useState<MatchDto | null>(null);
  const [editingMatch, setEditingMatch] = useState<MatchDto | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create form state
  const [team1, setTeam1] = useState('');
  const [team2, setTeam2] = useState('');
  const [format, setFormat] = useState<MatchFormat>('T20');
  const [oversLimit, setOversLimit] = useState<string>('20');
  const [venue, setVenue] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [tournamentName, setTournamentName] = useState('');

  // Edit form state
  const [editTeam1, setEditTeam1] = useState('');
  const [editTeam2, setEditTeam2] = useState('');
  const [editFormat, setEditFormat] = useState<MatchFormat>('T20');
  const [editOversLimit, setEditOversLimit] = useState<string>('20');
  const [editVenue, setEditVenue] = useState('');
  const [editScheduledAt, setEditScheduledAt] = useState('');
  const [editTournamentName, setEditTournamentName] = useState('');
  const [editTossWinner, setEditTossWinner] = useState('');
  const [editTossDecision, setEditTossDecision] = useState<'' | TossDecision>('');

  const loadMatches = useCallback(async (targetPage = page) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchAdminMatches(targetPage, 10);
      setMatches(res.matches);
      setPage(res.pagination.page);
      setTotalPages(res.pagination.totalPages);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to load matches.',
      );
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void loadMatches(1);
  }, [loadMatches]);

  function handleFormatChange(nextFormat: MatchFormat) {
    setFormat(nextFormat);
    setOversLimit(String(DEFAULT_OVERS[nextFormat]));
  }

  function openEdit(match: MatchDto) {
    setEditingMatch(match);
    setEditTeam1(match.team1);
    setEditTeam2(match.team2);
    setEditFormat(match.format);
    setEditOversLimit(String(match.oversLimit));
    setEditVenue(match.venue ?? '');
    setEditScheduledAt(toDateTimeLocalInput(match.scheduledAt));
    setEditTournamentName(match.tournamentName ?? '');
    setEditTossWinner(match.tossWinner ?? '');
    setEditTossDecision(match.tossDecision ?? '');
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  async function handleInspectMatch(matchId: string) {
    setErrorMsg(null);
    try {
      const res = await fetchAdminMatch(matchId);
      setSelectedMatch(res.match);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to load match details.',
      );
    }
  }

  async function handleCreateSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const parsedOvers = Number.parseInt(oversLimit, 10);
      const isoDate = new Date(scheduledAt).toISOString();
      const res = await createAdminMatch({
        team1: team1.trim(),
        team2: team2.trim(),
        format,
        oversLimit: Number.isNaN(parsedOvers) ? DEFAULT_OVERS[format] : parsedOvers,
        venue: venue.trim(),
        scheduledAt: isoDate,
        tournamentName: tournamentName.trim() || null,
      });

      setSuccessMsg(
        `Created match "${res.match.team1} vs ${res.match.team2}" (${res.match.status}).`,
      );
      setTeam1('');
      setTeam2('');
      setVenue('');
      setScheduledAt('');
      setTournamentName('');
      setShowCreateForm(false);
      setSelectedMatch(res.match);
      await loadMatches(1);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to create match.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEditSubmit(event: FormEvent) {
    event.preventDefault();
    if (!editingMatch) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const payload: Parameters<typeof updateAdminMatch>[1] = {
        venue: editVenue.trim(),
        tournamentName: editTournamentName.trim() || null,
        tossWinner: editTossWinner.trim() || null,
        tossDecision: editTossWinner.trim()
          ? editTossDecision || null
          : null,
      };

      if (editingMatch.status === 'UPCOMING') {
        const parsedOvers = Number.parseInt(editOversLimit, 10);
        payload.team1 = editTeam1.trim();
        payload.team2 = editTeam2.trim();
        payload.format = editFormat;
        if (!Number.isNaN(parsedOvers)) {
          payload.oversLimit = parsedOvers;
        }
        if (editScheduledAt) {
          payload.scheduledAt = new Date(editScheduledAt).toISOString();
        }
      }

      const res = await updateAdminMatch(editingMatch.id, payload);
      setSuccessMsg(
        `Updated match "${res.match.team1} vs ${res.match.team2}".`,
      );
      setEditingMatch(null);
      setSelectedMatch(res.match);
      await loadMatches(page);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to update match.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStateTransition(
    matchId: string,
    action: 'start' | 'complete',
  ) {
    setActionMatchId(matchId);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res =
        action === 'start'
          ? await startAdminMatch(matchId)
          : await completeAdminMatch(matchId);
      setSuccessMsg(
        `Match "${res.match.team1} vs ${res.match.team2}" is now ${res.match.status}.`,
      );
      if (selectedMatch?.id === matchId) {
        setSelectedMatch(res.match);
      }
      await loadMatches(page);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : `Failed to ${action} match.`,
      );
    } finally {
      setActionMatchId(null);
    }
  }

  return (
    <section
      aria-label="Match Management"
      className="rounded-md border border-light-outline bg-light-surface-card p-6 shadow-sm sm:p-8 space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-light-secondary">
            Fixture Administration
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold text-light-on-surface">
            Matches
          </h2>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowCreateForm((prev) => !prev);
            setErrorMsg(null);
            setSuccessMsg(null);
          }}
          className="rounded bg-light-primary px-4 py-2 text-sm font-bold text-light-on-primary transition hover:opacity-95"
        >
          {showCreateForm ? 'Close Form' : '+ Create Match'}
        </button>
      </div>

      {errorMsg && (
        <p
          role="alert"
          className="rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container"
        >
          {errorMsg}
        </p>
      )}

      {successMsg && (
        <p
          role="status"
          className="rounded bg-light-primary-container px-3 py-2 text-xs font-semibold text-light-on-primary-container"
        >
          {successMsg}
        </p>
      )}

      {showCreateForm && (
        <form
          onSubmit={(e) => void handleCreateSubmit(e)}
          className="rounded-md border border-light-outline bg-light-surface p-5 space-y-4"
        >
          <h3 className="font-display text-base font-bold text-light-on-surface">
            Create New Match
          </h3>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="create-team1"
                className="block text-xs font-semibold text-light-on-surface-muted mb-1"
              >
                Team 1
              </label>
              <input
                id="create-team1"
                type="text"
                required
                value={team1}
                onChange={(e) => setTeam1(e.target.value)}
                placeholder="e.g. India"
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
              />
            </div>

            <div>
              <label
                htmlFor="create-team2"
                className="block text-xs font-semibold text-light-on-surface-muted mb-1"
              >
                Team 2
              </label>
              <input
                id="create-team2"
                type="text"
                required
                value={team2}
                onChange={(e) => setTeam2(e.target.value)}
                placeholder="e.g. England"
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
              />
            </div>

            <div>
              <label
                htmlFor="create-format"
                className="block text-xs font-semibold text-light-on-surface-muted mb-1"
              >
                Format
              </label>
              <select
                id="create-format"
                value={format}
                onChange={(e) => handleFormatChange(e.target.value as MatchFormat)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
              >
                <option value="T20">T20</option>
                <option value="ODI">ODI</option>
                <option value="TEST">TEST</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="create-overs"
                className="block text-xs font-semibold text-light-on-surface-muted mb-1"
              >
                Overs Limit
              </label>
              <input
                id="create-overs"
                type="number"
                min={1}
                max={450}
                required
                value={oversLimit}
                onChange={(e) => setOversLimit(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
              />
            </div>

            <div>
              <label
                htmlFor="create-venue"
                className="block text-xs font-semibold text-light-on-surface-muted mb-1"
              >
                Venue
              </label>
              <input
                id="create-venue"
                type="text"
                required
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="e.g. Eden Gardens, Kolkata"
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
              />
            </div>

            <div>
              <label
                htmlFor="create-scheduled"
                className="block text-xs font-semibold text-light-on-surface-muted mb-1"
              >
                Scheduled Date &amp; Time
              </label>
              <input
                id="create-scheduled"
                type="datetime-local"
                required
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="create-tournament"
                className="block text-xs font-semibold text-light-on-surface-muted mb-1"
              >
                Tournament Name (Optional)
              </label>
              <input
                id="create-tournament"
                type="text"
                value={tournamentName}
                onChange={(e) => setTournamentName(e.target.value)}
                placeholder="e.g. Bilateral T20I Series 2026"
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="rounded border border-light-outline px-4 py-2 text-xs font-semibold text-light-on-surface-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded bg-light-primary px-5 py-2 text-xs font-bold text-light-on-primary disabled:opacity-50"
            >
              {submitting ? 'Creating...' : 'Create Match'}
            </button>
          </div>
        </form>
      )}

      {editingMatch && (
        <form
          onSubmit={(e) => void handleEditSubmit(e)}
          className="rounded-md border border-light-secondary bg-light-surface p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-light-on-surface">
              Edit Match: {editingMatch.team1} vs {editingMatch.team2}
            </h3>
            <span className="text-xs font-mono text-light-on-surface-muted">
              {editingMatch.status}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Team 1
              </label>
              <input
                type="text"
                disabled={editingMatch.status !== 'UPCOMING'}
                value={editTeam1}
                onChange={(e) => setEditTeam1(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Team 2
              </label>
              <input
                type="text"
                disabled={editingMatch.status !== 'UPCOMING'}
                value={editTeam2}
                onChange={(e) => setEditTeam2(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Format
              </label>
              <select
                disabled={editingMatch.status !== 'UPCOMING'}
                value={editFormat}
                onChange={(e) => setEditFormat(e.target.value as MatchFormat)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface disabled:opacity-60"
              >
                <option value="T20">T20</option>
                <option value="ODI">ODI</option>
                <option value="TEST">TEST</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Overs Limit
              </label>
              <input
                type="number"
                min={1}
                max={450}
                disabled={editingMatch.status !== 'UPCOMING'}
                value={editOversLimit}
                onChange={(e) => setEditOversLimit(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Venue
              </label>
              <input
                type="text"
                required
                value={editVenue}
                onChange={(e) => setEditVenue(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Scheduled Date &amp; Time
              </label>
              <input
                type="datetime-local"
                disabled={editingMatch.status !== 'UPCOMING'}
                value={editScheduledAt}
                onChange={(e) => setEditScheduledAt(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Tournament Name
              </label>
              <input
                type="text"
                value={editTournamentName}
                onChange={(e) => setEditTournamentName(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                  Toss Winner
                </label>
                <select
                  value={editTossWinner}
                  onChange={(e) => setEditTossWinner(e.target.value)}
                  className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
                >
                  <option value="">Not decided</option>
                  <option value={editTeam1}>{editTeam1}</option>
                  <option value={editTeam2}>{editTeam2}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                  Decision
                </label>
                <select
                  disabled={!editTossWinner}
                  value={editTossDecision}
                  onChange={(e) =>
                    setEditTossDecision(e.target.value as '' | TossDecision)
                  }
                  className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface disabled:opacity-60"
                >
                  <option value="">None</option>
                  <option value="BAT">BAT</option>
                  <option value="BOWL">BOWL</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingMatch(null)}
              className="rounded border border-light-outline px-4 py-2 text-xs font-semibold text-light-on-surface-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded bg-light-secondary px-5 py-2 text-xs font-bold text-light-on-secondary disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="space-y-3">
          <div className="h-16 animate-pulse rounded border border-light-outline bg-light-surface" />
          <div className="h-16 animate-pulse rounded border border-light-outline bg-light-surface" />
        </div>
      ) : matches.length === 0 ? (
        <div className="rounded border border-light-outline bg-light-surface p-6 text-center text-sm text-light-on-surface-muted">
          No matches found. Create your first match above.
        </div>
      ) : (
        <div className="divide-y divide-light-outline rounded-md border border-light-outline">
          {matches.map((match) => (
            <div
              key={match.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-base font-bold text-light-on-surface">
                    {match.team1} vs {match.team2}
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-bold uppercase ${statusBadgeClass(match.status)}`}
                  >
                    {match.status}
                  </span>
                  <span className="rounded border border-light-outline px-2 py-0.5 font-mono text-[11px] text-light-on-surface-muted">
                    {match.format} • {match.oversLimit} ov
                  </span>
                </div>
                <p className="text-xs text-light-on-surface-muted">
                  {match.venue ?? 'Venue TBD'} • {formatDisplayDate(match.scheduledAt)}
                  {match.tournamentName ? ` • ${match.tournamentName}` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleInspectMatch(match.id)}
                  className="rounded border border-light-outline px-3 py-1.5 text-xs font-semibold text-light-on-surface hover:bg-light-surface-elevated"
                >
                  Details
                </button>

                {match.status !== 'COMPLETED' && (
                  <button
                    type="button"
                    onClick={() => openEdit(match)}
                    className="rounded border border-light-outline px-3 py-1.5 text-xs font-semibold text-light-on-surface hover:bg-light-surface-elevated"
                  >
                    Edit
                  </button>
                )}

                {match.status === 'UPCOMING' && (
                  <button
                    type="button"
                    disabled={actionMatchId === match.id}
                    onClick={() => void handleStateTransition(match.id, 'start')}
                    className="rounded bg-light-primary px-3 py-1.5 text-xs font-bold text-light-on-primary disabled:opacity-50"
                  >
                    {actionMatchId === match.id ? 'Starting...' : 'Start Match'}
                  </button>
                )}

                {match.status === 'LIVE' && (
                  <button
                    type="button"
                    disabled={actionMatchId === match.id}
                    onClick={() =>
                      void handleStateTransition(match.id, 'complete')
                    }
                    className="rounded border border-light-error bg-light-error-container px-3 py-1.5 text-xs font-bold text-light-on-error-container disabled:opacity-50"
                  >
                    {actionMatchId === match.id
                      ? 'Completing...'
                      : 'Complete Match'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-light-on-surface-muted">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => void loadMatches(page - 1)}
              className="rounded border border-light-outline px-3 py-1 font-semibold disabled:opacity-50"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => void loadMatches(page + 1)}
              className="rounded border border-light-outline px-3 py-1 font-semibold disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {selectedMatch && (
        <div className="rounded-md border border-light-outline bg-light-surface p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-light-outline pb-2">
            <h3 className="font-display text-base font-bold text-light-on-surface">
              Match Details: {selectedMatch.team1} vs {selectedMatch.team2}
            </h3>
            <button
              type="button"
              onClick={() => setSelectedMatch(null)}
              className="text-xs font-semibold text-light-on-surface-muted hover:text-light-on-surface"
            >
              Close
            </button>
          </div>

          <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
            <div>
              <dt className="text-light-on-surface-muted">Match ID</dt>
              <dd className="font-mono font-semibold text-light-on-surface">
                {selectedMatch.id}
              </dd>
            </div>
            <div>
              <dt className="text-light-on-surface-muted">Format &amp; Overs</dt>
              <dd className="font-semibold text-light-on-surface">
                {selectedMatch.format} ({selectedMatch.oversLimit} overs)
              </dd>
            </div>
            <div>
              <dt className="text-light-on-surface-muted">Status</dt>
              <dd className="font-semibold text-light-on-surface">
                {selectedMatch.status} (Innings {selectedMatch.currentInnings})
              </dd>
            </div>
            <div>
              <dt className="text-light-on-surface-muted">Venue</dt>
              <dd className="font-semibold text-light-on-surface">
                {selectedMatch.venue ?? 'Not set'}
              </dd>
            </div>
            <div>
              <dt className="text-light-on-surface-muted">Scheduled</dt>
              <dd className="font-semibold text-light-on-surface">
                {formatDisplayDate(selectedMatch.scheduledAt)}
              </dd>
            </div>
            <div>
              <dt className="text-light-on-surface-muted">Toss</dt>
              <dd className="font-semibold text-light-on-surface">
                {selectedMatch.tossWinner
                  ? `${selectedMatch.tossWinner} (${selectedMatch.tossDecision ?? 'TBD'})`
                  : 'Not recorded'}
              </dd>
            </div>
          </dl>

          <div className="pt-2">
            <Link
              href={`/matches/${encodeURIComponent(selectedMatch.id)}`}
              className="text-xs font-semibold text-light-secondary hover:underline"
            >
              Open Fan Match Centre →
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}
