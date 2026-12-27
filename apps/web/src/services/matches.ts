import type {
  AskMatchResponse,
  ChatMessageDto,
  LeaderboardResponse,
  MatchBallsResponse,
  MatchCommentaryResponse,
  MatchDto,
  MatchPredictionsResponse,
  MatchScorecardResponse,
  MatchesResponse,
  PredictionOverStatusResponse,
  SubmitPredictionRequest,
  SubmitPredictionResponse,
} from '@krikbuzz/types';
import { apiRequest } from './apiClient';

export async function fetchMatches(): Promise<MatchesResponse> {
  return apiRequest<MatchesResponse>('/api/matches');
}

export async function fetchMatchById(
  matchId: string,
): Promise<{ match: MatchDto }> {
  return apiRequest<{ match: MatchDto }>(
    `/api/matches/${encodeURIComponent(matchId)}`,
  );
}

export async function fetchMatchScorecard(
  matchId: string,
): Promise<MatchScorecardResponse> {
  return apiRequest<MatchScorecardResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/scorecard`,
  );
}

export async function fetchMatchBalls(
  matchId: string,
  since = 0,
  limit?: number,
): Promise<MatchBallsResponse> {
  const params = new URLSearchParams({ since: String(since) });
  if (limit !== undefined) {
    params.set('limit', String(limit));
  }
  return apiRequest<MatchBallsResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/balls?${params.toString()}`,
  );
}

export async function fetchMatchCommentary(
  matchId: string,
  limit?: number,
): Promise<MatchCommentaryResponse> {
  const query = limit !== undefined ? `?limit=${limit}` : '';
  return apiRequest<MatchCommentaryResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/commentary${query}`,
  );
}

export async function submitPrediction(
  matchId: string,
  input: SubmitPredictionRequest,
): Promise<SubmitPredictionResponse> {
  return apiRequest<SubmitPredictionResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: 'POST',
      body: input,
    },
  );
}

export async function fetchMyPredictions(
  matchId: string,
  filters?: { innings?: number; over?: number },
): Promise<MatchPredictionsResponse> {
  const params = new URLSearchParams();
  if (filters?.innings !== undefined) {
    params.set('innings', String(filters.innings));
  }
  if (filters?.over !== undefined) {
    params.set('over', String(filters.over));
  }
  const qs = params.toString();
  return apiRequest<MatchPredictionsResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions${qs ? `?${qs}` : ''}`,
  );
}

export async function fetchPredictionOverStatus(
  matchId: string,
  innings: number,
  over: number,
): Promise<PredictionOverStatusResponse> {
  return apiRequest<PredictionOverStatusResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions/status?innings=${innings}&over=${over}`,
  );
}

export async function fetchLeaderboard(
  matchId: string,
): Promise<LeaderboardResponse> {
  return apiRequest<LeaderboardResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
  );
}

export async function fetchChatMessages(
  matchId: string,
): Promise<{ messages: ChatMessageDto[] }> {
  return apiRequest<{ messages: ChatMessageDto[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
  );
}

export async function sendChatMessage(
  matchId: string,
  text: string,
): Promise<{ message: ChatMessageDto }> {
  return apiRequest<{ message: ChatMessageDto }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    {
      method: 'POST',
      body: { text },
    },
  );
}

export async function askMatch(
  matchId: string,
  question: string,
): Promise<AskMatchResponse> {
  return apiRequest<AskMatchResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: 'POST',
      body: { question },
    },
  );
}
