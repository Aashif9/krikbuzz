'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  MatchDto,
  MatchSquadEntryInput,
  PlayerDto,
  TeamDto,
} from '@krikbuzz/types';
import {
  assignMatchTeams,
  fetchMatchSquad,
  fetchTeamPlayers,
  fetchTeams,
  updateMatchSquad,
} from '@/services/admin';
import { ApiError } from '@/services/apiClient';

interface AdminMatchSquadPanelProps {
  match: MatchDto;
  onMatchUpdated: (updated: MatchDto) => void;
  onClose: () => void;
}

export function AdminMatchSquadPanel({
  match,
  onMatchUpdated,
  onClose,
}: AdminMatchSquadPanelProps) {
  const [teams, setTeams] = useState<TeamDto[]>([]);
  const [team1Id, setTeam1Id] = useState(match.team1Id ?? '');
  const [team2Id, setTeam2Id] = useState(match.team2Id ?? '');
  const [team1Roster, setTeam1Roster] = useState<PlayerDto[]>([]);
  const [team2Roster, setTeam2Roster] = useState<PlayerDto[]>([]);
  const [selections, setSelections] = useState<
    Record<string, MatchSquadEntryInput>
  >({});

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isEditable = match.status === 'UPCOMING';

  const loadSquadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [teamsRes, squadRes] = await Promise.all([
        fetchTeams(),
        fetchMatchSquad(match.id),
      ]);
      setTeams(teamsRes.teams);
      setTeam1Id(squadRes.match.team1Id ?? '');
      setTeam2Id(squadRes.match.team2Id ?? '');

      const nextSelections: Record<string, MatchSquadEntryInput> = {};
      for (const mp of [...squadRes.team1Players, ...squadRes.team2Players]) {
        nextSelections[mp.playerId] = {
          playerId: mp.playerId,
          teamId: mp.teamId,
          isPlaying: mp.isPlaying,
          isCaptain: mp.isCaptain,
          isWicketKeeper: mp.isWicketKeeper,
          battingOrder: mp.battingOrder,
        };
      }
      setSelections(nextSelections);

      const [r1, r2] = await Promise.all([
        squadRes.match.team1Id
          ? fetchTeamPlayers(squadRes.match.team1Id)
          : Promise.resolve({ players: [] }),
        squadRes.match.team2Id
          ? fetchTeamPlayers(squadRes.match.team2Id)
          : Promise.resolve({ players: [] }),
      ]);
      setTeam1Roster(r1.players);
      setTeam2Roster(r2.players);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to load squad data.',
      );
    } finally {
      setLoading(false);
    }
  }, [match.id]);

  useEffect(() => {
    void loadSquadData();
  }, [loadSquadData]);

  async function handleAssignTeams() {
    if (!team1Id || !team2Id || team1Id === team2Id) {
      setErrorMsg('Select two different registered teams.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await assignMatchTeams(match.id, { team1Id, team2Id });
      onMatchUpdated(res.match);
      setSuccessMsg('Assigned participating teams.');
      await loadSquadData();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to assign teams.',
      );
    } finally {
      setSaving(false);
    }
  }

  function togglePlayer(player: PlayerDto, checked: boolean) {
    setSelections((prev) => {
      const next = { ...prev };
      if (!checked) {
        delete next[player.id];
      } else {
        next[player.id] = {
          playerId: player.id,
          teamId: player.teamId,
          isPlaying: true,
          isCaptain: false,
          isWicketKeeper: player.role === 'WICKET_KEEPER',
          battingOrder: null,
        };
      }
      return next;
    });
  }

  function updateEntry(
    playerId: string,
    patch: Partial<MatchSquadEntryInput>,
  ) {
    setSelections((prev) => {
      const current = prev[playerId];
      if (!current) return prev;
      return {
        ...prev,
        [playerId]: { ...current, ...patch },
      };
    });
  }

  async function handleSaveSquad() {
    const entries = Object.values(selections);
    const t1Playing = entries.filter(
      (e) => e.teamId === team1Id && e.isPlaying,
    ).length;
    const t2Playing = entries.filter(
      (e) => e.teamId === team2Id && e.isPlaying,
    ).length;

    if (t1Playing > 11 || t2Playing > 11) {
      setErrorMsg('Each team can have at most 11 players in its Playing XI.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await updateMatchSquad(match.id, { players: entries });
      onMatchUpdated(res.match);
      setSuccessMsg(
        `Saved Playing XI (${t1Playing} / ${t2Playing} selected).`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to save squad.',
      );
    } finally {
      setSaving(false);
    }
  }

  const renderTeamRoster = (label: string, roster: PlayerDto[], tId: string) => {
    const playingCount = Object.values(selections).filter(
      (e) => e.teamId === tId && e.isPlaying,
    ).length;

    return (
      <div className="rounded border border-light-outline bg-light-surface-card p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-light-outline pb-2">
          <h4 className="font-display text-sm font-bold text-light-on-surface">
            {label}
          </h4>
          <span className="font-mono text-xs font-semibold text-light-primary">
            Playing XI: {playingCount}/11
          </span>
        </div>

        {roster.length === 0 ? (
          <p className="text-xs text-light-on-surface-muted">
            No players found for this team. Add players in Teams &amp; Players.
          </p>
        ) : (
          <div className="divide-y divide-light-outline max-h-72 overflow-y-auto">
            {roster.map((player) => {
              const entry = selections[player.id];
              return (
                <div
                  key={player.id}
                  className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <label className="flex items-center gap-2 font-medium text-light-on-surface cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isEditable}
                      checked={Boolean(entry)}
                      onChange={(e) => togglePlayer(player, e.target.checked)}
                    />
                    <span>{player.fullName}</span>
                    <span className="text-[11px] text-light-on-surface-muted">
                      ({player.role})
                    </span>
                  </label>

                  {entry && (
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          disabled={!isEditable}
                          checked={entry.isPlaying}
                          onChange={(e) =>
                            updateEntry(player.id, {
                              isPlaying: e.target.checked,
                            })
                          }
                        />
                        <span>XI</span>
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          disabled={!isEditable}
                          checked={Boolean(entry.isCaptain)}
                          onChange={(e) =>
                            updateEntry(player.id, {
                              isCaptain: e.target.checked,
                            })
                          }
                        />
                        <span>C</span>
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          disabled={!isEditable}
                          checked={Boolean(entry.isWicketKeeper)}
                          onChange={(e) =>
                            updateEntry(player.id, {
                              isWicketKeeper: e.target.checked,
                            })
                          }
                        />
                        <span>WK</span>
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={15}
                        disabled={!isEditable}
                        value={entry.battingOrder ?? ''}
                        onChange={(e) =>
                          updateEntry(player.id, {
                            battingOrder: e.target.value
                              ? Number.parseInt(e.target.value, 10)
                              : null,
                          })
                        }
                        placeholder="#"
                        className="w-12 rounded border border-light-outline px-1.5 py-0.5 text-center font-mono"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="rounded-md border border-light-secondary bg-light-surface p-5 space-y-4">
      <div className="flex items-center justify-between border-b border-light-outline pb-2">
        <div>
          <h3 className="font-display text-base font-bold text-light-on-surface">
            Teams &amp; Playing XI: {match.team1} vs {match.team2}
          </h3>
          {!isEditable && (
            <p className="text-xs text-light-on-surface-muted">
              Squad is locked because match status is {match.status}.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs font-semibold text-light-on-surface-muted hover:text-light-on-surface"
        >
          Close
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

      {loading ? (
        <p className="text-xs text-light-on-surface-muted">Loading squad...</p>
      ) : (
        <>
          {isEditable && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                  Team 1
                </label>
                <select
                  value={team1Id}
                  onChange={(e) => setTeam1Id(e.target.value)}
                  className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                >
                  <option value="">Select Team 1</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.shortName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                  Team 2
                </label>
                <select
                  value={team2Id}
                  onChange={(e) => setTeam2Id(e.target.value)}
                  className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm"
                >
                  <option value="">Select Team 2</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.shortName})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleAssignTeams()}
                className="rounded border border-light-outline bg-light-surface-card px-4 py-2 text-xs font-bold text-light-on-surface hover:bg-light-surface-elevated"
              >
                Assign Teams
              </button>
            </div>
          )}

          {match.team1Id && match.team2Id && (
            <>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {renderTeamRoster(match.team1, team1Roster, match.team1Id)}
                {renderTeamRoster(match.team2, team2Roster, match.team2Id)}
              </div>

              {isEditable && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveSquad()}
                    className="rounded bg-light-primary px-5 py-2 text-xs font-bold text-light-on-primary disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save Squad & Playing XI'}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
