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

export type InningsStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';

export type MatchResultType = 'WIN' | 'TIE' | 'NO_RESULT';

export type MatchFormat = 'T20' | 'ODI' | 'TEST';

export type TossDecision = 'BAT' | 'BOWL';

export type ExtraType = 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';

export type PlayerRole =
  | 'BATTER'
  | 'BOWLER'
  | 'ALL_ROUNDER'
  | 'WICKET_KEEPER';

export interface TeamDto {
  id: string;
  name: string;
  shortName: string;
  country: string;
  logoUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlayerDto {
  id: string;
  teamId: string;
  fullName: string;
  shortName: string | null;
  role: PlayerRole;
  battingStyle: string | null;
  bowlingStyle: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MatchPlayerDto {
  id: string;
  matchId: string;
  playerId: string;
  teamId: string;
  isPlaying: boolean;
  isCaptain: boolean;
  isWicketKeeper: boolean;
  battingOrder: number | null;
  player: PlayerDto;
}

export interface MatchInningsDto {
  id: string;
  matchId: string;
  inningsNumber: number;
  status: InningsStatus;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  strikerName: string | null;
  nonStrikerName: string | null;
  bowlerName: string | null;
}

export interface MatchDto {
  id: string;
  team1: string;
  team2: string;
  team1Id: string | null;
  team2Id: string | null;
  team1LogoUrl: string | null;
  team2LogoUrl: string | null;
  format: MatchFormat;
  venue: string | null;
  scheduledAt: string | null;
  tournamentName: string | null;
  oversLimit: number;
  status: MatchStatus;
  currentInnings: number;
  tossWinner: string | null;
  tossDecision: TossDecision | null;
  resultType: MatchResultType | null;
  winnerTeam: string | null;
  resultText: string | null;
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
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  dismissedPlayerId: string | null;
  fielderId: string | null;
  strikerName: string | null;
  nonStrikerName: string | null;
  bowlerName: string | null;
  dismissalType: string | null;
  createdAt: string;
}

export interface RecordManualBallRequest {
  runs: number;
  extras?: number;
  extraType?: ExtraType | null;
  wicket?: boolean;
  dismissalType?: string | null;
  strikerId?: string | null;
  nonStrikerId?: string | null;
  bowlerId?: string | null;
  dismissedPlayerId?: string | null;
  fielderId?: string | null;
  nextBatterId?: string | null;
  strikerName?: string | null;
  nonStrikerName?: string | null;
  bowlerName?: string | null;
  nextBatterName?: string | null;
  clientRequestId?: string;
}

export interface CorrectLastBallRequest {
  reason: string;
  confirmed: boolean;
  replacement: RecordManualBallRequest;
}

export interface CorrectLastBallResponse {
  undoneSeq: number;
  ball: BallDto;
  match: MatchDto;
  innings: MatchInningsDto;
}

export interface UpdateMatchTossRequest {
  tossWinner: string;
  tossDecision: TossDecision;
}

export interface CompleteMatchRequest {
  force?: boolean;
  resultType?: MatchResultType;
  winnerTeam?: string | null;
  resultText?: string | null;
}

export interface MatchAuditLogDto {
  id: string;
  matchId: string;
  adminId: string | null;
  action: string;
  details: string;
  createdAt: string;
}

export interface AdminDashboardResponse {
  counts: {
    totalMatches: number;
    upcomingMatches: number;
    liveMatches: number;
    completedMatches: number;
    totalTeams: number;
    totalPlayers: number;
  };
  recentMatches: MatchDto[];
}

export interface RecordManualBallResponse {
  ball: BallDto;
  match: MatchDto;
  innings: MatchInningsDto;
}

export interface UndoLastBallResponse {
  undoneSeq: number;
  match: MatchDto;
}

export interface SetActivePlayersRequest {
  strikerId?: string | null;
  nonStrikerId?: string | null;
  bowlerId?: string | null;
  strikerName?: string | null;
  nonStrikerName?: string | null;
  bowlerName?: string | null;
}

export interface CreateTeamRequest {
  name: string;
  shortName: string;
  country: string;
  logoUrl?: string | null;
}

export interface UpdateTeamRequest {
  name?: string;
  shortName?: string;
  country?: string;
  logoUrl?: string | null;
}

export interface TeamResponse {
  team: TeamDto;
}

export interface TeamsResponse {
  teams: TeamDto[];
}

export interface CreatePlayerRequest {
  fullName: string;
  shortName?: string | null;
  role: PlayerRole;
  battingStyle?: string | null;
  bowlingStyle?: string | null;
}

export interface UpdatePlayerRequest {
  fullName?: string;
  shortName?: string | null;
  role?: PlayerRole;
  battingStyle?: string | null;
  bowlingStyle?: string | null;
}

export interface PlayerResponse {
  player: PlayerDto;
}

export interface PlayersResponse {
  players: PlayerDto[];
}

export interface AssignMatchTeamsRequest {
  team1Id: string;
  team2Id: string;
}

export interface MatchSquadEntryInput {
  playerId: string;
  teamId: string;
  isPlaying: boolean;
  isCaptain?: boolean;
  isWicketKeeper?: boolean;
  battingOrder?: number | null;
}

export interface UpdateMatchSquadRequest {
  players: MatchSquadEntryInput[];
}

export interface MatchSquadResponse {
  match: MatchDto;
  team1Players: MatchPlayerDto[];
  team2Players: MatchPlayerDto[];
}

export interface BattingScorecardRowDto {
  playerId: string;
  playerName: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissalText: string;
  isStriker: boolean;
  isNonStriker: boolean;
}

export interface BowlingScorecardRowDto {
  playerId: string;
  playerName: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
  isCurrentBowler: boolean;
}

export interface FallOfWicketDto {
  wicketNumber: number;
  score: number;
  over: string;
  playerId: string | null;
  playerName: string;
}

export interface ScorecardInningsDto {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  batting: BattingScorecardRowDto[];
  bowling: BowlingScorecardRowDto[];
  fallOfWickets: FallOfWicketDto[];
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  yetToBat: Array<{ playerId: string; playerName: string }>;
}

export interface MatchScorecardResponse {
  match: MatchDto;
  team1: TeamDto | null;
  team2: TeamDto | null;
  innings: ScorecardInningsDto[];
}

export interface MatchesResponse {
  matches: MatchDto[];
}

export interface MatchBallsResponse {
  balls: BallDto[];
}

export interface WsBallEvent {
  eventId?: string;
  type: 'ball';
  seq: number;
  matchId: string;
  ball: BallDto;
  match: MatchDto;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export type PredictionStatus = 'OPEN' | 'LOCKED' | 'SCORED';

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

export interface PredictionWithStatusDto extends PredictionDto {
  status: PredictionStatus;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  scoredAt: string | null;
}

export interface SubmitPredictionResponse {
  prediction: PredictionDto;
}

export interface MatchPredictionsResponse {
  predictions: PredictionWithStatusDto[];
}

export interface PredictionOverStatusResponse {
  matchId: string;
  innings: number;
  over: number;
  status: PredictionStatus;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
}

export interface LeaderboardEntryDto {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  totalPredictions: number;
  correctPredictions: number;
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

export interface WsBallUndoneEvent {
  eventId?: string;
  type: 'ball_undone';
  matchId: string;
  undoneSeq: number;
  match: MatchDto;
}

export interface WsMatchStateEvent {
  eventId?: string;
  type: 'match_state';
  matchId: string;
  match: MatchDto;
}

export interface OutboxDiagnosticsResponse {
  pendingCount: number;
  oldestPendingAgeMs: number | null;
  publishedCount: number;
  failedRetriedCount: number;
  exhaustedCount: number;
  worker: {
    running: boolean;
    lastPollAt: string | null;
    lastPublishedAt: string | null;
    lastError: string | null;
  };
}

export interface WsLeaderboardEvent {
  eventId?: string;
  type: 'leaderboard';
  matchId: string;
  leaderboard: LeaderboardEntryDto[];
}

export type WsMatchEvent =
  | WsBallEvent
  | WsBallUndoneEvent
  | WsMatchStateEvent
  | WsChatEvent
  | WsCommentaryEvent
  | WsVoiceCommentaryEvent
  | WsLeaderboardEvent;

export type CommentarySource =
  | 'AI_GENERATED'
  | 'DETERMINISTIC_FALLBACK'
  | 'PRERECORDED_FALLBACK'
  | 'GEMINI'
  | 'GROQ'
  | 'OPENROUTER'
  | 'BEDROCK'
  | 'FALLBACK';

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

export type VoiceCommentaryAudioFormat = 'MP3' | 'OGG_OPUS' | 'LINEAR16';

export interface VoiceCommentaryDto {
  id: string;
  matchId: string;
  innings: number;
  seq: number;
  text: string;
  audioUrl: string;
  audioFormat: VoiceCommentaryAudioFormat;
  createdAt: string;
  isFallback?: boolean;
  providerState?: 'AVAILABLE' | 'UNAVAILABLE' | 'UNCONFIGURED';
}

export interface WsVoiceCommentaryEvent {
  eventId?: string;
  type: 'voice_commentary';
  matchId: string;
  innings: number;
  seq: number;
  text: string;
  audioUrl: string;
  createdAt: string;
  voiceCommentary: VoiceCommentaryDto;
  isFallback?: boolean;
  providerState?: 'AVAILABLE' | 'UNAVAILABLE' | 'UNCONFIGURED';
}

export interface MatchVoiceCommentaryResponse {
  voiceCommentaries: VoiceCommentaryDto[];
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

export type AiProviderId = 'GEMINI' | 'GROQ' | 'OPENROUTER' | 'BEDROCK';

export type TtsProviderId = 'GOOGLE_TTS' | 'OPENAI_COMPATIBLE' | 'CUSTOM_HTTP';

export type AiFeatureStatus =
  | 'ENABLED'
  | 'DISABLED'
  | 'ACTIVE'
  | 'WAITING_FOR_VIEWERS'
  | 'NOT_CONFIGURED'
  | 'PROVIDER_ERROR';

export interface AiSettingsDto {
  masterEnabled: boolean;
  commentaryEnabled: boolean;
  commentaryProvider: AiProviderId;
  commentaryModel: string;
  askMatchEnabled: boolean;
  askMatchProvider: AiProviderId;
  askMatchModel: string;
  chatModerationEnabled: boolean;
  allowUnmoderatedChat: boolean;
  moderationProvider: AiProviderId;
  moderationModel: string;
  summaryEnabled: boolean;
  voiceEnabled: boolean;
  ttsProvider: TtsProviderId;
  ttsModel: string;
  ttsVoice: string;
  ttsLanguage: string;
  updatedAt: string;
  updatedBy: string | null;
}

export type UpdateAiSettingsRequest = Partial<
  Omit<AiSettingsDto, 'updatedAt' | 'updatedBy'>
>;

export interface AiProviderCatalogEntry {
  id: AiProviderId;
  name: string;
  configured: boolean;
  models: string[];
}

export interface TtsVoiceOption {
  name: string;
  languageCode: string;
  label: string;
}

export interface TtsProviderCatalogEntry {
  id: TtsProviderId;
  name: string;
  configured: boolean;
  voices: TtsVoiceOption[];
}

export interface AiFeatureOperationalStatus {
  configured: boolean;
  effectiveEnabled: boolean;
  status: AiFeatureStatus;
  requests: number;
  successes: number;
  failures: number;
  avgLatencyMs: number;
  queueDepth: number;
  activeCount: number;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface VoiceOperationalStatus extends AiFeatureOperationalStatus {
  audioCount: number;
  storageStatus: 'OK' | 'UNAVAILABLE';
  providerState?: 'AVAILABLE' | 'UNAVAILABLE' | 'UNCONFIGURED';
}

export interface AiControlStatusResponse {
  settings: AiSettingsDto;
  providers: AiProviderCatalogEntry[];
  ttsProviders: TtsProviderCatalogEntry[];
  viewers: {
    totalActiveViewers: number;
    byMatch: Record<string, number>;
  };
  features: {
    master: {
      effectiveEnabled: boolean;
      status: AiFeatureStatus;
    };
    commentary: AiFeatureOperationalStatus;
    askMatch: AiFeatureOperationalStatus;
    chatModeration: AiFeatureOperationalStatus;
    summary: AiFeatureOperationalStatus;
    voice: VoiceOperationalStatus;
  };
}

export interface AiMetricsResponse {
  viewers: {
    totalActiveViewers: number;
    byMatch: Record<string, number>;
  };
  workload: {
    globalActive: number;
    globalQueueDepth: number;
    byFeature: Record<
      string,
      {
        requests: number;
        successes: number;
        failures: number;
        retries: number;
        droppedStale: number;
        avgLatencyMs: number;
        activeCount: number;
        queueDepth: number;
        lastSuccessAt: string | null;
        lastError: string | null;
        lastErrorAt: string | null;
      }
    >;
  };
  tts: {
    requests: number;
    successes: number;
    failures: number;
    audioCount: number;
    storageStatus: 'OK' | 'UNAVAILABLE';
    lastSuccessAt: string | null;
    lastError: string | null;
    lastErrorAt: string | null;
  };
}

export interface AiConfigAuditLogDto {
  id: string;
  adminId: string | null;
  action: string;
  details: string;
  createdAt: string;
}
