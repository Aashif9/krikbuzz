'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { PlayerDto, PlayerRole, TeamDto } from '@krikbuzz/types';
import {
  createPlayer,
  createTeam,
  deletePlayer,
  deleteTeam,
  fetchTeamPlayers,
  fetchTeams,
  updatePlayer,
  updateTeam,
} from '@/services/admin';
import { ApiError } from '@/services/apiClient';

const PLAYER_ROLES: Array<{ value: PlayerRole; label: string }> = [
  { value: 'BATTER', label: 'Batter' },
  { value: 'BOWLER', label: 'Bowler' },
  { value: 'ALL_ROUNDER', label: 'All-Rounder' },
  { value: 'WICKET_KEEPER', label: 'Wicketkeeper' },
];

export function AdminTeamsManager() {
  const [teams, setTeams] = useState<TeamDto[]>([]);
  const [selectedTeam, setSelectedTeam] = useState<TeamDto | null>(null);
  const [players, setPlayers] = useState<PlayerDto[]>([]);
  const [loadingTeams, setLoadingTeams] = useState(true);
  const [loadingPlayers, setLoadingPlayers] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Create team form
  const [teamName, setTeamName] = useState('');
  const [shortName, setShortName] = useState('');
  const [country, setCountry] = useState('');

  // Edit team state
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [editTeamName, setEditTeamName] = useState('');
  const [editShortName, setEditShortName] = useState('');
  const [editCountry, setEditCountry] = useState('');

  // Create player form
  const [fullName, setFullName] = useState('');
  const [playerShortName, setPlayerShortName] = useState('');
  const [role, setRole] = useState<PlayerRole>('BATTER');
  const [battingStyle, setBattingStyle] = useState('');
  const [bowlingStyle, setBowlingStyle] = useState('');

  // Edit player state
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<PlayerRole>('BATTER');
  const [editBattingStyle, setEditBattingStyle] = useState('');
  const [editBowlingStyle, setEditBowlingStyle] = useState('');

  const loadTeams = useCallback(async () => {
    setLoadingTeams(true);
    try {
      const res = await fetchTeams();
      setTeams(res.teams);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to load teams.',
      );
    } finally {
      setLoadingTeams(false);
    }
  }, []);

  const loadPlayers = useCallback(async (teamId: string) => {
    setLoadingPlayers(true);
    try {
      const res = await fetchTeamPlayers(teamId);
      setPlayers(res.players);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to load players.',
      );
    } finally {
      setLoadingPlayers(false);
    }
  }, []);

  useEffect(() => {
    void loadTeams();
  }, [loadTeams]);

  useEffect(() => {
    if (selectedTeam) {
      void loadPlayers(selectedTeam.id);
    } else {
      setPlayers([]);
    }
  }, [selectedTeam, loadPlayers]);

  async function handleCreateTeam(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await createTeam({
        name: teamName.trim(),
        shortName: shortName.trim().toUpperCase(),
        country: country.trim(),
      });
      setTeamName('');
      setShortName('');
      setCountry('');
      setSuccessMsg(`Created team "${res.team.name}" (${res.team.shortName}).`);
      setSelectedTeam(res.team);
      await loadTeams();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to create team.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveTeamEdit(event: FormEvent) {
    event.preventDefault();
    if (!editingTeamId) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await updateTeam(editingTeamId, {
        name: editTeamName.trim(),
        shortName: editShortName.trim().toUpperCase(),
        country: editCountry.trim(),
      });
      setEditingTeamId(null);
      if (selectedTeam?.id === res.team.id) {
        setSelectedTeam(res.team);
      }
      setSuccessMsg(`Updated team "${res.team.name}".`);
      await loadTeams();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to update team.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteTeam(team: TeamDto) {
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await deleteTeam(team.id);
      if (selectedTeam?.id === team.id) {
        setSelectedTeam(null);
      }
      setSuccessMsg(`Deleted team "${team.name}".`);
      await loadTeams();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to delete team.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreatePlayer(event: FormEvent) {
    event.preventDefault();
    if (!selectedTeam) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await createPlayer(selectedTeam.id, {
        fullName: fullName.trim(),
        shortName: playerShortName.trim() || null,
        role,
        battingStyle: battingStyle.trim() || null,
        bowlingStyle: bowlingStyle.trim() || null,
      });
      setFullName('');
      setPlayerShortName('');
      setBattingStyle('');
      setBowlingStyle('');
      setSuccessMsg(`Added player "${res.player.fullName}" to ${selectedTeam.shortName}.`);
      await loadPlayers(selectedTeam.id);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to add player.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSavePlayerEdit(event: FormEvent) {
    event.preventDefault();
    if (!editingPlayerId || !selectedTeam) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await updatePlayer(editingPlayerId, {
        fullName: editFullName.trim(),
        role: editRole,
        battingStyle: editBattingStyle.trim() || null,
        bowlingStyle: editBowlingStyle.trim() || null,
      });
      setEditingPlayerId(null);
      setSuccessMsg(`Updated player "${res.player.fullName}".`);
      await loadPlayers(selectedTeam.id);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to update player.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeletePlayer(player: PlayerDto) {
    if (!selectedTeam) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await deletePlayer(player.id);
      setSuccessMsg(`Removed player "${player.fullName}".`);
      await loadPlayers(selectedTeam.id);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to delete player.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-label="Teams and Players Management"
      className="rounded-md border border-light-outline bg-light-surface-card p-6 shadow-sm sm:p-8 space-y-6"
    >
      <div className="border-b border-light-outline pb-4">
        <p className="text-xs font-bold uppercase tracking-wider text-light-primary">
          Roster Administration
        </p>
        <h2 className="mt-1 font-display text-2xl font-bold text-light-on-surface">
          Teams &amp; Players
        </h2>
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Teams */}
        <div className="lg:col-span-5 space-y-4">
          <form
            onSubmit={(e) => void handleCreateTeam(e)}
            className="rounded-md border border-light-outline bg-light-surface p-4 space-y-3"
          >
            <h3 className="font-display text-sm font-bold text-light-on-surface">
              Create Team
            </h3>
            <input
              type="text"
              required
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="Team Name (e.g. India)"
              className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={shortName}
                onChange={(e) => setShortName(e.target.value)}
                placeholder="Code (e.g. IND)"
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface uppercase"
              />
              <input
                type="text"
                required
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Country"
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded bg-light-primary px-4 py-2 text-xs font-bold text-light-on-primary disabled:opacity-50"
            >
              Add Team
            </button>
          </form>

          {editingTeamId && (
            <form
              onSubmit={(e) => void handleSaveTeamEdit(e)}
              className="rounded-md border border-light-secondary bg-light-surface p-4 space-y-3"
            >
              <h3 className="font-display text-sm font-bold text-light-on-surface">
                Edit Team
              </h3>
              <input
                type="text"
                required
                value={editTeamName}
                onChange={(e) => setEditTeamName(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={editShortName}
                  onChange={(e) => setEditShortName(e.target.value)}
                  className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm uppercase"
                />
                <input
                  type="text"
                  required
                  value={editCountry}
                  onChange={(e) => setEditCountry(e.target.value)}
                  className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingTeamId(null)}
                  className="rounded border border-light-outline px-3 py-1 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded bg-light-secondary px-3 py-1 text-xs font-bold text-light-on-secondary"
                >
                  Save
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-light-outline rounded-md border border-light-outline">
            {loadingTeams ? (
              <div className="p-4 text-xs text-light-on-surface-muted">
                Loading teams...
              </div>
            ) : teams.length === 0 ? (
              <div className="p-4 text-xs text-light-on-surface-muted">
                No teams registered yet.
              </div>
            ) : (
              teams.map((team) => {
                const isSelected = selectedTeam?.id === team.id;
                return (
                  <div
                    key={team.id}
                    className={`flex items-center justify-between gap-2 p-3 ${
                      isSelected ? 'bg-light-primary-container/25' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedTeam(team)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-light-primary">
                          {team.shortName}
                        </span>
                        <span className="truncate text-sm font-semibold text-light-on-surface">
                          {team.name}
                        </span>
                      </div>
                      <div className="text-xs text-light-on-surface-muted">
                        {team.country}
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTeamId(team.id);
                          setEditTeamName(team.name);
                          setEditShortName(team.shortName);
                          setEditCountry(team.country);
                        }}
                        className="rounded border border-light-outline px-2 py-1 text-[11px] font-semibold"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteTeam(team)}
                        className="rounded border border-light-error/40 px-2 py-1 text-[11px] font-semibold text-light-error"
                      >
                        Del
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Players for selected team */}
        <div className="lg:col-span-7 space-y-4">
          {!selectedTeam ? (
            <div className="rounded-md border border-light-outline bg-light-surface p-8 text-center text-sm text-light-on-surface-muted">
              Select a team on the left to view and manage its players.
            </div>
          ) : (
            <>
              <form
                onSubmit={(e) => void handleCreatePlayer(e)}
                className="rounded-md border border-light-outline bg-light-surface p-4 space-y-3"
              >
                <h3 className="font-display text-sm font-bold text-light-on-surface">
                  Add Player to {selectedTeam.name} ({selectedTeam.shortName})
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Full Name"
                    className="rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                  />
                  <input
                    type="text"
                    value={playerShortName}
                    onChange={(e) => setPlayerShortName(e.target.value)}
                    placeholder="Short Name (Optional)"
                    className="rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                  />
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as PlayerRole)}
                    className="rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                  >
                    {PLAYER_ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={battingStyle}
                    onChange={(e) => setBattingStyle(e.target.value)}
                    placeholder="Batting Style (e.g. Right-hand)"
                    className="rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                  />
                  <input
                    type="text"
                    value={bowlingStyle}
                    onChange={(e) => setBowlingStyle(e.target.value)}
                    placeholder="Bowling Style (e.g. Right-arm fast)"
                    className="rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded bg-light-primary px-4 py-1.5 text-xs font-bold text-light-on-primary disabled:opacity-50"
                  >
                    Add Player
                  </button>
                </div>
              </form>

              {editingPlayerId && (
                <form
                  onSubmit={(e) => void handleSavePlayerEdit(e)}
                  className="rounded-md border border-light-secondary bg-light-surface p-4 space-y-3"
                >
                  <h3 className="font-display text-sm font-bold text-light-on-surface">
                    Edit Player
                  </h3>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      required
                      value={editFullName}
                      onChange={(e) => setEditFullName(e.target.value)}
                      className="rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                    />
                    <select
                      value={editRole}
                      onChange={(e) => setEditRole(e.target.value as PlayerRole)}
                      className="rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                    >
                      {PLAYER_ROLES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={editBattingStyle}
                      onChange={(e) => setEditBattingStyle(e.target.value)}
                      placeholder="Batting style"
                      className="rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                    />
                    <input
                      type="text"
                      value={editBowlingStyle}
                      onChange={(e) => setEditBowlingStyle(e.target.value)}
                      placeholder="Bowling style"
                      className="rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingPlayerId(null)}
                      className="rounded border border-light-outline px-3 py-1 text-xs font-semibold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="rounded bg-light-secondary px-3 py-1 text-xs font-bold text-light-on-secondary"
                    >
                      Save
                    </button>
                  </div>
                </form>
              )}

              <div className="divide-y divide-light-outline rounded-md border border-light-outline">
                {loadingPlayers ? (
                  <div className="p-4 text-xs text-light-on-surface-muted">
                    Loading players...
                  </div>
                ) : players.length === 0 ? (
                  <div className="p-4 text-xs text-light-on-surface-muted">
                    No players in {selectedTeam.name} yet.
                  </div>
                ) : (
                  players.map((player) => (
                    <div
                      key={player.id}
                      className="flex items-center justify-between gap-3 p-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-light-on-surface truncate">
                          {player.fullName}
                        </div>
                        <div className="text-xs text-light-on-surface-muted">
                          {player.role}
                          {player.battingStyle ? ` • ${player.battingStyle}` : ''}
                          {player.bowlingStyle ? ` • ${player.bowlingStyle}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPlayerId(player.id);
                            setEditFullName(player.fullName);
                            setEditRole(player.role);
                            setEditBattingStyle(player.battingStyle ?? '');
                            setEditBowlingStyle(player.bowlingStyle ?? '');
                          }}
                          className="rounded border border-light-outline px-2 py-1 text-[11px] font-semibold"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePlayer(player)}
                          className="rounded border border-light-error/40 px-2 py-1 text-[11px] font-semibold text-light-error"
                        >
                          Del
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
