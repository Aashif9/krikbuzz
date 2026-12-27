import 'dotenv/config';
import path from 'node:path';
import type { VoiceCommentaryAudioFormat } from '@krikbuzz/types';

function parsePort(rawPort: string | undefined): number {
  if (!rawPort) {
    return 4000;
  }
  const parsed = Number.parseInt(rawPort, 10);
  if (Number.isNaN(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid PORT value: ${rawPort}`);
  }
  return parsed;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function requireJwtSecret(nodeEnv: string): string {
  const secret = requireEnv('JWT_SECRET');
  if (nodeEnv === 'production' && secret.trim().length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }
  return secret;
}

function parseCorsOrigins(rawOrigin: string | undefined, nodeEnv: string): string[] {
  const origins = (rawOrigin ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  if (origins.length === 0) {
    if (nodeEnv === 'production') {
      throw new Error('CORS_ORIGIN must be set to at least one origin in production');
    }
    return ['http://localhost:3000'];
  }

  return origins;
}

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  name: string,
): number {
  if (!raw || raw.trim().length === 0) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${name} value: ${raw}`);
  }
  return parsed;
}

function parseAudioStorageProvider(
  raw: string | undefined,
  s3Bucket: string | undefined,
): 'local' | 's3' {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === 's3') {
    return 's3';
  }
  if (normalized === 'local') {
    return 'local';
  }
  return s3Bucket ? 's3' : 'local';
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const corsOrigins = parseCorsOrigins(process.env.CORS_ORIGIN, nodeEnv);
const s3Bucket = process.env.S3_BUCKET?.trim() || undefined;

const defaultGeminiModel = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash-lite';

function parseTtsAudioFormat(raw: string | undefined): VoiceCommentaryAudioFormat {
  const normalized = raw?.trim().toUpperCase();
  if (normalized === 'OGG_OPUS' || normalized === 'LINEAR16') {
    return normalized;
  }
  return 'MP3';
}

function parseTtsProvider(raw: string | undefined): 'GOOGLE_TTS' | 'OPENAI_COMPATIBLE' | 'CUSTOM_HTTP' {
  const normalized = raw?.trim().toUpperCase();
  if (normalized === 'OPENAI_COMPATIBLE' || normalized === 'CUSTOM_HTTP') {
    return normalized;
  }
  return 'GOOGLE_TTS';
}

export const env = {
  port: parsePort(process.env.PORT),
  corsOrigin: corsOrigins.join(','),
  corsOrigins,
  nodeEnv,
  databaseUrl: requireEnv('DATABASE_URL'),
  directDatabaseUrl: process.env.DIRECT_DATABASE_URL?.trim() || undefined,
  jwtSecret: requireJwtSecret(nodeEnv),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  redisUrl: process.env.REDIS_URL?.trim() || undefined,
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || undefined,
  geminiChatModerationApiKey:
    process.env.GEMINI_CHAT_MODERATION_API_KEY?.trim() ||
    process.env.GEMINI_MODERATION_API_KEY?.trim() ||
    undefined,
  geminiCommentaryApiKey:
    process.env.GEMINI_COMMENTARY_API_KEY?.trim() || undefined,
  geminiAskMatchApiKey:
    process.env.GEMINI_ASK_MATCH_API_KEY?.trim() ||
    process.env.GEMINI_ASK_API_KEY?.trim() ||
    undefined,
  geminiModel: defaultGeminiModel,
  geminiChatModerationModel:
    process.env.GEMINI_CHAT_MODERATION_MODEL?.trim() || defaultGeminiModel,
  geminiCommentaryModel:
    process.env.GEMINI_COMMENTARY_MODEL?.trim() || defaultGeminiModel,
  geminiAskMatchModel:
    process.env.GEMINI_ASK_MATCH_MODEL?.trim() || defaultGeminiModel,
  groqApiKey: process.env.GROQ_API_KEY?.trim() || undefined,
  groqModel: process.env.GROQ_MODEL?.trim() || 'llama-3.3-70b-versatile',
  openrouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || undefined,
  openrouterModel:
    process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.0-flash-001',
  bedrockApiKey: process.env.AWS_BEDROCK_API_KEY?.trim() || undefined,
  bedrockRegion: process.env.AWS_REGION?.trim() || undefined,
  bedrockModel:
    process.env.AWS_BEDROCK_MODEL?.trim() ||
    'anthropic.claude-3-5-haiku-20241022-v1:0',
  ttsEnabled: process.env.TTS_ENABLED === 'true',
  ttsProvider: parseTtsProvider(process.env.TTS_PROVIDER),
  ttsModel: process.env.TTS_MODEL?.trim() || 'neural2',
  ttsApiKey:
    process.env.TTS_API_KEY?.trim() ||
    process.env.GOOGLE_TTS_API_KEY?.trim() ||
    undefined,
  ttsApiUrl: process.env.TTS_API_URL?.trim() || undefined,
  ttsTimeoutMs: parsePositiveInt(
    process.env.TTS_TIMEOUT_MS,
    8000,
    'TTS_TIMEOUT_MS',
  ),
  ttsVoice:
    process.env.TTS_VOICE?.trim() ||
    process.env.GOOGLE_TTS_VOICE?.trim() ||
    'en-IN-Neural2-B',
  googleTtsApiKey:
    process.env.GOOGLE_TTS_API_KEY?.trim() ||
    process.env.TTS_API_KEY?.trim() ||
    undefined,
  googleTtsAccessToken: process.env.GOOGLE_TTS_ACCESS_TOKEN?.trim() || undefined,
  googleTtsVoice:
    process.env.GOOGLE_TTS_VOICE?.trim() ||
    process.env.TTS_VOICE?.trim() ||
    'en-IN-Neural2-B',
  googleTtsLanguage: process.env.GOOGLE_TTS_LANGUAGE?.trim() || 'en-IN',
  googleTtsAudioFormat: parseTtsAudioFormat(process.env.GOOGLE_TTS_AUDIO_FORMAT),
  audioStorageProvider: parseAudioStorageProvider(
    process.env.AUDIO_STORAGE_PROVIDER,
    s3Bucket,
  ),
  audioStorageDir:
    process.env.AUDIO_STORAGE_DIR?.trim() ||
    path.resolve(process.cwd(), 'storage', 'voice-audio'),
  s3Endpoint: process.env.S3_ENDPOINT?.trim() || undefined,
  s3Region: process.env.S3_REGION?.trim() || 'auto',
  s3Bucket,
  s3AccessKeyId: process.env.S3_ACCESS_KEY_ID?.trim() || undefined,
  s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY?.trim() || undefined,
  s3ForcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
  outboxPollIntervalMs: parsePositiveInt(
    process.env.OUTBOX_POLL_INTERVAL_MS,
    1000,
    'OUTBOX_POLL_INTERVAL_MS',
  ),
  outboxMaxIdlePollIntervalMs: parsePositiveInt(
    process.env.OUTBOX_MAX_IDLE_POLL_INTERVAL_MS,
    5000,
    'OUTBOX_MAX_IDLE_POLL_INTERVAL_MS',
  ),
  voiceIncludeOrdinary: process.env.VOICE_INCLUDE_ORDINARY === 'true',
} as const;
