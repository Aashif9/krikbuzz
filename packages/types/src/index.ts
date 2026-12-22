export interface HealthCheckResponse {
  status: 'ok';
}

export type UserRole = 'FAN' | 'ADMIN';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface SignupRequest {
  name: string;
  email: string;
  password: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export type MatchStatus = 'UPCOMING' | 'LIVE' | 'COMPLETED';

export type MatchFormat = 'T20' | 'ODI' | 'TEST';

export type TossDecision = 'BAT' | 'BOWL';

export type ExtraType = 'WIDE' | 'NO_BALL';

export interface MatchInningsDto {
  id: string;
  matchId: string;
  inningsNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
}

export interface MatchDto {
  id: string;
  team1: string;
  team2: string;
  format: MatchFormat;
  venue: string | null;
  scheduledAt: string | null;
  tournamentName: string | null;
  oversLimit: number;
  status: MatchStatus;
  currentInnings: number;
  tossWinner: string | null;
  tossDecision: TossDecision | null;
  isSimulated: boolean;
  createdAt: string;
  updatedAt: string;
  innings: MatchInningsDto[];
}

export interface CreateAdminMatchRequest {
  team1: string;
  team2: string;
  format: MatchFormat;
  venue: string;
  scheduledAt: string;
  oversLimit?: number;
  tournamentName?: string | null;
  tossWinner?: string | null;
  tossDecision?: TossDecision | null;
}

export interface UpdateAdminMatchRequest {
  team1?: string;
  team2?: string;
  format?: MatchFormat;
  venue?: string;
  scheduledAt?: string;
  oversLimit?: number;
  tournamentName?: string | null;
  tossWinner?: string | null;
  tossDecision?: TossDecision | null;
}

export interface AdminMatchesResponse {
  matches: MatchDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface AdminMatchResponse {
  match: MatchDto;
}

export interface BallDto {
  id: string;
  matchId: string;
  innings: number;
  seq: number;
  over: number;
  ball: number;
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: boolean;
  createdAt: string;
}

export interface MatchesResponse {
  matches: MatchDto[];
}

export interface MatchBallsResponse {
  balls: BallDto[];
}

export interface WsBallEvent {
  type: 'ball';
  seq: number;
  matchId: string;
  ball: BallDto;
  match: MatchDto;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface SubmitPredictionRequest {
  innings: number;
  over: number;
  bucket: PredictionBucket;
}

export interface PredictionDto {
  id: string;
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  submittedAt: string;
}

export interface SubmitPredictionResponse {
  prediction: PredictionDto;
}

export interface LeaderboardEntryDto {
  userId: string;
  name: string;
  totalPoints: number;
  predictionsScored: number;
}

export interface LeaderboardResponse {
  leaderboard: LeaderboardEntryDto[];
}

export interface ChatMessageDto {
  id: string;
  userId: string;
  userName: string;
  matchId: string;
  text: string;
  createdAt: string;
}

export interface SendChatRequest {
  text: string;
}

export interface SendChatResponse {
  message: ChatMessageDto;
}

export interface WsChatEvent {
  type: 'chat';
  matchId: string;
  message: ChatMessageDto;
}

export type WsMatchEvent = WsBallEvent | WsChatEvent | WsCommentaryEvent;

export type CommentarySource = 'GEMINI' | 'FALLBACK';

export interface BallCommentaryDto {
  id: string;
  matchId: string;
  seq: number;
  text: string;
  source: CommentarySource;
  createdAt: string;
}

export interface WsCommentaryEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: BallCommentaryDto;
}

export interface AskMatchRequest {
  question: string;
}

export interface AskMatchResponse {
  answer: string;
}

export interface MatchCommentaryResponse {
  commentaries: BallCommentaryDto[];
}

export interface SimulatorStatusResponse {
  matchId: string;
  running: boolean;
}
