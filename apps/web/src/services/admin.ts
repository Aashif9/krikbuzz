import type { SimulatorStatusResponse } from '@krikbuzz/types';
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
