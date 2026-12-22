import type {
  AuthResponse,
  AuthUser,
  LoginRequest,
  SignupRequest,
} from '@krikbuzz/types';
import { apiRequest } from './apiClient';

export async function signupUser(input: SignupRequest): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    body: input,
    token: null,
  });
}

export async function loginUser(input: LoginRequest): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: input,
    token: null,
  });
}

export async function fetchCurrentUser(token: string): Promise<{ user: AuthUser }> {
  return apiRequest<{ user: AuthUser }>('/api/auth/me', {
    method: 'GET',
    token,
  });
}
