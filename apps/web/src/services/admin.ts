import type {
  AdminDashboardResponse,
  AdminMatchResponse,
  AdminMatchesResponse,
  AiControlStatusResponse,
  AiMetricsResponse,
  AiSettingsDto,
  AssignMatchTeamsRequest,
  CompleteMatchRequest,
  CorrectLastBallRequest,
  CorrectLastBallResponse,
  CreateAdminMatchRequest,
  CreatePlayerRequest,
  CreateTeamRequest,
  MatchAuditLogDto,
  MatchSquadResponse,
  PlayerResponse,
  PlayersResponse,
  RecordManualBallRequest,
  RecordManualBallResponse,
  SetActivePlayersRequest,
  SimulatorStatusResponse,
  TeamResponse,
  TeamsResponse,
  UndoLastBallResponse,
  UpdateAdminMatchRequest,
  UpdateAiSettingsRequest,
  UpdateMatchSquadRequest,
  UpdateMatchTossRequest,
  UpdatePlayerRequest,
  UpdateTeamRequest,
} from '@krikbuzz/types';
import { apiRequest } from './apiClient';

export async function fetchSimulatorStatus(): Promise<SimulatorStatusResponse> {
  return apiRequest<SimulatorStatusResponse>('/api/admin/simulator');
}

export async function fetchAiControlStatus(): Promise<AiControlStatusResponse> {
  return apiRequest<AiControlStatusResponse>('/api/admin/ai/status');
}

export async function updateAiSettings(
  payload: UpdateAiSettingsRequest,
): Promise<{ settings: AiSettingsDto }> {
  return apiRequest<{ settings: AiSettingsDto }>('/api/admin/ai/settings', {
    method: 'PATCH',
    body: payload,
  });
}

export async function fetchAiMetrics(): Promise<AiMetricsResponse> {
  return apiRequest<AiMetricsResponse>('/api/admin/ai/metrics');
}

export async function startSimulator(): Promise<SimulatorStatusResponse> {
  return apiRequest<SimulatorStatusResponse>('/api/admin/simulator/start', {
    method: 'POST',
  });
}

export async function stopSimulator(): Promise<SimulatorStatusResponse> {
  return apiRequest<SimulatorStatusResponse>('/api/admin/simulator/stop', {
    method: 'POST',
  });
}

export async function fetchAdminMatches(
  page = 1,
  limit = 20,
): Promise<AdminMatchesResponse> {
  return apiRequest<AdminMatchesResponse>(
    `/api/admin/matches?page=${page}&limit=${limit}`,
  );
}

export async function fetchAdminMatch(
  matchId: string,
): Promise<AdminMatchResponse> {
  return apiRequest<AdminMatchResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}`,
  );
}

export async function createAdminMatch(
  payload: CreateAdminMatchRequest,
): Promise<AdminMatchResponse> {
  return apiRequest<AdminMatchResponse>('/api/admin/matches', {
    method: 'POST',
    body: payload,
  });
}

export async function updateAdminMatch(
  matchId: string,
  payload: UpdateAdminMatchRequest,
): Promise<AdminMatchResponse> {
  return apiRequest<AdminMatchResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
}

export async function startAdminMatch(
  matchId: string,
): Promise<AdminMatchResponse> {
  return apiRequest<AdminMatchResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/start`,
    {
      method: 'POST',
    },
  );
}

export async function fetchAdminDashboard(): Promise<AdminDashboardResponse> {
  return apiRequest<AdminDashboardResponse>('/api/admin/dashboard');
}

export async function completeAdminMatch(
  matchId: string,
  options: CompleteMatchRequest | boolean = false,
): Promise<AdminMatchResponse> {
  const body: CompleteMatchRequest =
    typeof options === 'boolean' ? { force: options } : options;
  return apiRequest<AdminMatchResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/complete`,
    {
      method: 'POST',
      body,
    },
  );
}

export async function updateMatchToss(
  matchId: string,
  payload: UpdateMatchTossRequest,
): Promise<AdminMatchResponse> {
  return apiRequest<AdminMatchResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/toss`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
}

export async function completeCurrentInnings(
  matchId: string,
): Promise<AdminMatchResponse> {
  return apiRequest<AdminMatchResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/innings/complete`,
    {
      method: 'POST',
    },
  );
}

export async function startNextInnings(
  matchId: string,
): Promise<AdminMatchResponse> {
  return apiRequest<AdminMatchResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/innings/start`,
    {
      method: 'POST',
    },
  );
}

export async function correctLastBall(
  matchId: string,
  payload: CorrectLastBallRequest,
): Promise<CorrectLastBallResponse> {
  return apiRequest<CorrectLastBallResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/balls/correct`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export async function fetchMatchAuditLogs(
  matchId: string,
): Promise<{ logs: MatchAuditLogDto[] }> {
  return apiRequest<{ logs: MatchAuditLogDto[] }>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/audit`,
  );
}

export async function setActivePlayers(
  matchId: string,
  payload: SetActivePlayersRequest,
): Promise<AdminMatchResponse> {
  return apiRequest<AdminMatchResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/players`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
}

export async function recordManualBall(
  matchId: string,
  payload: RecordManualBallRequest,
): Promise<RecordManualBallResponse> {
  return apiRequest<RecordManualBallResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/balls`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export async function undoManualBall(
  matchId: string,
): Promise<UndoLastBallResponse> {
  return apiRequest<UndoLastBallResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/balls/last`,
    {
      method: 'DELETE',
    },
  );
}

export async function fetchTeams(): Promise<TeamsResponse> {
  return apiRequest<TeamsResponse>('/api/admin/teams');
}

export async function createTeam(
  payload: CreateTeamRequest,
): Promise<TeamResponse> {
  return apiRequest<TeamResponse>('/api/admin/teams', {
    method: 'POST',
    body: payload,
  });
}

export async function updateTeam(
  teamId: string,
  payload: UpdateTeamRequest,
): Promise<TeamResponse> {
  return apiRequest<TeamResponse>(
    `/api/admin/teams/${encodeURIComponent(teamId)}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
}

export async function deleteTeam(teamId: string): Promise<void> {
  await apiRequest<void>(`/api/admin/teams/${encodeURIComponent(teamId)}`, {
    method: 'DELETE',
  });
}

export async function fetchTeamPlayers(
  teamId: string,
): Promise<PlayersResponse> {
  return apiRequest<PlayersResponse>(
    `/api/admin/teams/${encodeURIComponent(teamId)}/players`,
  );
}

export async function createPlayer(
  teamId: string,
  payload: CreatePlayerRequest,
): Promise<PlayerResponse> {
  return apiRequest<PlayerResponse>(
    `/api/admin/teams/${encodeURIComponent(teamId)}/players`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export async function updatePlayer(
  playerId: string,
  payload: UpdatePlayerRequest,
): Promise<PlayerResponse> {
  return apiRequest<PlayerResponse>(
    `/api/admin/players/${encodeURIComponent(playerId)}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
}

export async function deletePlayer(playerId: string): Promise<void> {
  await apiRequest<void>(`/api/admin/players/${encodeURIComponent(playerId)}`, {
    method: 'DELETE',
  });
}

export async function assignMatchTeams(
  matchId: string,
  payload: AssignMatchTeamsRequest,
): Promise<AdminMatchResponse> {
  return apiRequest<AdminMatchResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/teams`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
}

export async function fetchMatchSquad(
  matchId: string,
): Promise<MatchSquadResponse> {
  return apiRequest<MatchSquadResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/squad`,
  );
}

export async function updateMatchSquad(
  matchId: string,
  payload: UpdateMatchSquadRequest,
): Promise<MatchSquadResponse> {
  return apiRequest<MatchSquadResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/squad`,
    {
      method: 'PUT',
      body: payload,
    },
  );
}
