'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import type {
  MatchDto,
  MatchFormat,
  MatchResultType,
  TossDecision,
} from '@krikbuzz/types';
import { AdminManualScorer } from '@/components/AdminManualScorer';
import { AdminMatchSquadPanel } from '@/components/AdminMatchSquadPanel';
import {
  completeAdminMatch,
  completeCurrentInnings,
  createAdminMatch,
  fetchAdminMatch,
  fetchAdminMatches,
  startAdminMatch,
  startNextInnings,
  updateAdminMatch,
  updateMatchToss,
} from '@/services/admin';
import { ApiError } from '@/services/apiClient';

const DEFAULT_OVERS: Record<MatchFormat, number> = {
  T20: 20,
  ODI: 50,
  TEST: 90,
};

type MatchFilter = 'ALL' | 'UPCOMING' | 'LIVE' | 'COMPLETED';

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

interface AdminMatchesManagerProps {
  onDataChanged?: () => void;
}

export function AdminMatchesManager({ onDataChanged }: AdminMatchesManagerProps) {
  const [matches, setMatches] = useState<MatchDto[]>([]);
  const [filter, setFilter] = useState<MatchFilter>('ALL');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [actionMatchId, setActionMatchId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [selectedMatch, setSelectedMatch] = useState<MatchDto | null>(null);
  const [scoringMatch, setScoringMatch] = useState<MatchDto | null>(null);
  const [squadMatch, setSquadMatch] = useState<MatchDto | null>(null);
  const [editingMatch, setEditingMatch] = useState<MatchDto | null>(null);
  const [tossMatch, setTossMatch] = useState<MatchDto | null>(null);
  const [completingMatch, setCompletingMatch] = useState<MatchDto | null>(null);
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

  // Toss form state
  const [tossWinner, setTossWinner] = useState('');
  const [tossDecision, setTossDecision] = useState<TossDecision>('BAT');

  // Complete match form state
  const [resultType, setResultType] = useState<MatchResultType>('WIN');
  const [winnerTeam, setWinnerTeam] = useState('');
  const [resultText, setResultText] = useState('');
  const [forceComplete, setForceComplete] = useState(false);

  const loadMatches = useCallback(async (targetPage = 1) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchAdminMatches(targetPage, 20);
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
  }, []);

  useEffect(() => {
    void loadMatches(1);
  }, [loadMatches]);

  const filteredMatches = useMemo(() => {
    if (filter === 'ALL') return matches;
    return matches.filter((m) => m.status === filter);
  }, [matches, filter]);

  function syncMatchUpdate(updated: MatchDto) {
    setMatches((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    if (selectedMatch?.id === updated.id) setSelectedMatch(updated);
    if (squadMatch?.id === updated.id) setSquadMatch(updated);
    if (scoringMatch?.id === updated.id) {
      setScoringMatch(updated.status === 'LIVE' ? updated : null);
    }
    onDataChanged?.();
  }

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
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  function openToss(match: MatchDto) {
    setTossMatch(match);
    setTossWinner(match.tossWinner ?? match.team1);
    setTossDecision(match.tossDecision ?? 'BAT');
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  function openComplete(match: MatchDto) {
    setCompletingMatch(match);
    setResultType('WIN');
    setWinnerTeam(match.team1);
    setResultText('');
    setForceComplete(false);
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
      onDataChanged?.();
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
      syncMatchUpdate(res.match);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to update match.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTossSubmit(event: FormEvent) {
    event.preventDefault();
    if (!tossMatch) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await updateMatchToss(tossMatch.id, {
        tossWinner,
        tossDecision,
      });
      setSuccessMsg(
        `Recorded toss: ${res.match.tossWinner} elected to ${res.match.tossDecision}.`,
      );
      setTossMatch(null);
      syncMatchUpdate(res.match);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to save toss.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCompleteSubmit(event: FormEvent) {
    event.preventDefault();
    if (!completingMatch) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await completeAdminMatch(completingMatch.id, {
        force: forceComplete,
        resultType,
        winnerTeam: resultType === 'WIN' ? winnerTeam : null,
        resultText: resultText.trim() || null,
      });
      setSuccessMsg(
        `Match completed: ${res.match.resultText ?? res.match.status}.`,
      );
      setCompletingMatch(null);
      syncMatchUpdate(res.match);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to complete match.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStartMatch(matchId: string) {
    setActionMatchId(matchId);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await startAdminMatch(matchId);
      setSuccessMsg(
        `Match "${res.match.team1} vs ${res.match.team2}" is now LIVE.`,
      );
      syncMatchUpdate(res.match);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to start match.',
      );
    } finally {
      setActionMatchId(null);
    }
  }

  async function handleInningsAction(
    matchId: string,
    action: 'complete' | 'start-next',
  ) {
    setActionMatchId(matchId);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res =
        action === 'complete'
          ? await completeCurrentInnings(matchId)
          : await startNextInnings(matchId);
      setSuccessMsg(
        action === 'complete'
          ? `Completed innings ${res.match.currentInnings}.`
          : `Started innings ${res.match.currentInnings}.`,
      );
      syncMatchUpdate(res.match);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : 'Failed to update innings state.',
      );
    } finally {
      setActionMatchId(null);
    }
  }

  return (
    <section
      aria-label="Match Management"
      className="rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm sm:p-6 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-light-secondary">
            Fixture Administration
          </p>
          <h2 className="mt-1 font-display text-xl font-bold text-light-on-surface">
            Matches &amp; Live Operations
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

      {/* Status Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {(['ALL', 'UPCOMING', 'LIVE', 'COMPLETED'] as MatchFilter[]).map(
          (item) => (
            <button
              key={item}
              type="button"
              onClick={() => setFilter(item)}
              className={`rounded px-3 py-1.5 text-xs font-bold uppercase transition ${
                filter === item
                  ? 'bg-light-primary-container text-light-on-primary-container'
                  : 'border border-light-outline text-light-on-surface-muted hover:text-light-on-surface'
              }`}
            >
              {item}
            </button>
          ),
        )}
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
            <div className="sm:col-span-2">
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

      {tossMatch && (
        <form
          onSubmit={(e) => void handleTossSubmit(e)}
          className="rounded-md border border-light-warning bg-light-surface p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-light-on-surface">
              Toss: {tossMatch.team1} vs {tossMatch.team2}
            </h3>
            <button
              type="button"
              onClick={() => setTossMatch(null)}
              className="text-xs font-semibold text-light-on-surface-muted"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-end">
            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Toss Winner
              </label>
              <select
                value={tossWinner}
                onChange={(e) => setTossWinner(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm"
              >
                <option value={tossMatch.team1}>{tossMatch.team1}</option>
                <option value={tossMatch.team2}>{tossMatch.team2}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Elected To
              </label>
              <select
                value={tossDecision}
                onChange={(e) => setTossDecision(e.target.value as TossDecision)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm"
              >
                <option value="BAT">BAT</option>
                <option value="BOWL">BOWL</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="rounded bg-light-primary px-4 py-2 text-xs font-bold text-light-on-primary disabled:opacity-50"
            >
              Save Toss
            </button>
          </div>
        </form>
      )}

      {completingMatch && (
        <form
          onSubmit={(e) => void handleCompleteSubmit(e)}
          className="rounded-md border border-light-error bg-light-surface p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-light-on-surface">
              Complete Match: {completingMatch.team1} vs {completingMatch.team2}
            </h3>
            <button
              type="button"
              onClick={() => setCompletingMatch(null)}
              className="text-xs font-semibold text-light-on-surface-muted"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Result Type
              </label>
              <select
                value={resultType}
                onChange={(e) => setResultType(e.target.value as MatchResultType)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm"
              >
                <option value="WIN">Win</option>
                <option value="TIE">Tie</option>
                <option value="NO_RESULT">No Result</option>
              </select>
            </div>
            {resultType === 'WIN' && (
              <div>
                <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                  Winner
                </label>
                <select
                  value={winnerTeam}
                  onChange={(e) => setWinnerTeam(e.target.value)}
                  className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm"
                >
                  <option value={completingMatch.team1}>
                    {completingMatch.team1}
                  </option>
                  <option value={completingMatch.team2}>
                    {completingMatch.team2}
                  </option>
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Result Summary (Optional)
              </label>
              <input
                type="text"
                value={resultText}
                onChange={(e) => setResultText(e.target.value)}
                placeholder="Auto-computed if left blank"
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-light-on-surface cursor-pointer">
            <input
              type="checkbox"
              checked={forceComplete}
              onChange={(e) => setForceComplete(e.target.checked)}
            />
            <span>
              Force early completion (e.g. rain / no result / abandoned before
              natural innings end)
            </span>
          </label>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="rounded bg-light-error px-5 py-2 text-xs font-bold text-light-on-error disabled:opacity-50"
            >
              Confirm Match Completion
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="space-y-3">
          <div className="h-16 animate-pulse rounded border border-light-outline bg-light-surface" />
          <div className="h-16 animate-pulse rounded border border-light-outline bg-light-surface" />
        </div>
      ) : filteredMatches.length === 0 ? (
        <div className="rounded border border-light-outline bg-light-surface p-6 text-center text-sm text-light-on-surface-muted">
          No matches found for this filter.
        </div>
      ) : (
        <div className="divide-y divide-light-outline rounded-md border border-light-outline">
          {filteredMatches.map((match) => {
            const activeInn = match.innings.find(
              (inn) => inn.inningsNumber === match.currentInnings,
            );
            const inn1 = match.innings.find((inn) => inn.inningsNumber === 1);
            const canCompleteCurrentInnings =
              match.status === 'LIVE' &&
              !match.isSimulated &&
              activeInn?.status === 'IN_PROGRESS';
            const canStartNextInnings =
              match.status === 'LIVE' &&
              !match.isSimulated &&
              match.currentInnings === 1 &&
              inn1?.status === 'COMPLETED' &&
              match.format !== 'TEST';

            return (
              <div
                key={match.id}
                className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between"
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
                    {activeInn && (
                      <span className="font-mono text-xs font-bold text-light-primary tabular-nums">
                        Inn {activeInn.inningsNumber}: {activeInn.runs}/
                        {activeInn.wickets} ({activeInn.overs})
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-light-on-surface-muted">
                    {match.venue ?? 'Venue TBD'} •{' '}
                    {formatDisplayDate(match.scheduledAt)}
                    {match.tournamentName ? ` • ${match.tournamentName}` : ''}
                    {match.tossWinner
                      ? ` • Toss: ${match.tossWinner} (${match.tossDecision ?? 'TBD'})`
                      : ''}
                  </p>
                  {match.resultText && (
                    <p className="text-xs font-semibold text-light-primary">
                      Result: {match.resultText}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleInspectMatch(match.id)}
                    className="rounded border border-light-outline px-2.5 py-1.5 text-xs font-semibold text-light-on-surface hover:bg-light-surface-elevated"
                  >
                    Details
                  </button>

                  <button
                    type="button"
                    onClick={() => setSquadMatch(match)}
                    className="rounded border border-light-outline px-2.5 py-1.5 text-xs font-semibold text-light-on-surface hover:bg-light-surface-elevated"
                  >
                    Squad
                  </button>

                  {match.status !== 'COMPLETED' && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEdit(match)}
                        className="rounded border border-light-outline px-2.5 py-1.5 text-xs font-semibold text-light-on-surface hover:bg-light-surface-elevated"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => openToss(match)}
                        className="rounded border border-light-outline px-2.5 py-1.5 text-xs font-semibold text-light-on-surface hover:bg-light-surface-elevated"
                      >
                        Toss
                      </button>
                    </>
                  )}

                  {match.status === 'UPCOMING' && (
                    <button
                      type="button"
                      disabled={actionMatchId === match.id}
                      onClick={() => void handleStartMatch(match.id)}
                      className="rounded bg-light-primary px-3 py-1.5 text-xs font-bold text-light-on-primary disabled:opacity-50"
                    >
                      {actionMatchId === match.id ? 'Starting...' : 'Start Match'}
                    </button>
                  )}

                  {match.status === 'LIVE' && !match.isSimulated && (
                    <button
                      type="button"
                      onClick={() => setScoringMatch(match)}
                      className="rounded bg-light-secondary px-3 py-1.5 text-xs font-bold text-light-on-secondary"
                    >
                      Score Live
                    </button>
                  )}

                  {canCompleteCurrentInnings && (
                    <button
                      type="button"
                      disabled={actionMatchId === match.id}
                      onClick={() =>
                        void handleInningsAction(match.id, 'complete')
                      }
                      className="rounded border border-light-warning bg-light-warning-container px-2.5 py-1.5 text-xs font-bold text-light-on-warning-container disabled:opacity-50"
                    >
                      End Inn {match.currentInnings}
                    </button>
                  )}

                  {canStartNextInnings && (
                    <button
                      type="button"
                      disabled={actionMatchId === match.id}
                      onClick={() =>
                        void handleInningsAction(match.id, 'start-next')
                      }
                      className="rounded bg-light-primary px-3 py-1.5 text-xs font-bold text-light-on-primary disabled:opacity-50"
                    >
                      Start Inn 2
                    </button>
                  )}

                  {match.status === 'LIVE' && (
                    <button
                      type="button"
                      onClick={() => openComplete(match)}
                      className="rounded border border-light-error bg-light-error-container px-2.5 py-1.5 text-xs font-bold text-light-on-error-container"
                    >
                      Complete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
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
              disabled={loading || page <= 1}
              onClick={() => void loadMatches(page - 1)}
              className="rounded border border-light-outline px-3 py-1 font-semibold disabled:opacity-50"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={loading || page >= totalPages}
              onClick={() => void loadMatches(page + 1)}
              className="rounded border border-light-outline px-3 py-1 font-semibold disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {squadMatch && (
        <AdminMatchSquadPanel
          match={squadMatch}
          onMatchUpdated={syncMatchUpdate}
          onClose={() => setSquadMatch(null)}
        />
      )}

      {scoringMatch && scoringMatch.status === 'LIVE' && !scoringMatch.isSimulated && (
        <AdminManualScorer
          match={scoringMatch}
          onMatchUpdated={syncMatchUpdate}
          onClose={() => setScoringMatch(null)}
        />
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
