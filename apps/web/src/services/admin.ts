import type {
  AdminMatchResponse,
  AdminMatchesResponse,
  CreateAdminMatchRequest,
  SimulatorStatusResponse,
  UpdateAdminMatchRequest,
} from '@krikbuzz/types';
import { apiRequest } from './apiClient';

export async function fetchSimulatorStatus(): Promise<SimulatorStatusResponse> {
  return apiRequest<SimulatorStatusResponse>('/api/admin/simulator');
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
    body: JSON.stringify(payload),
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
      body: JSON.stringify(payload),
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

export async function completeAdminMatch(
  matchId: string,
): Promise<AdminMatchResponse> {
  return apiRequest<AdminMatchResponse>(
    `/api/admin/matches/${encodeURIComponent(matchId)}/complete`,
    {
      method: 'POST',
    },
  );
}
