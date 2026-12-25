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

const nodeEnv = process.env.NODE_ENV ?? 'development';

const defaultGeminiModel = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';

function parseTtsAudioFormat(raw: string | undefined): VoiceCommentaryAudioFormat {
  const normalized = raw?.trim().toUpperCase();
  if (normalized === 'OGG_OPUS' || normalized === 'LINEAR16') {
    return normalized;
  }
  return 'MP3';
}

export const env = {
  port: parsePort(process.env.PORT),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
  nodeEnv,
  databaseUrl: requireEnv('DATABASE_URL'),
  jwtSecret: requireJwtSecret(nodeEnv),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  redisUrl: process.env.REDIS_URL?.trim() || undefined,
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || undefined,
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
  googleTtsApiKey: process.env.GOOGLE_TTS_API_KEY?.trim() || undefined,
  googleTtsAccessToken: process.env.GOOGLE_TTS_ACCESS_TOKEN?.trim() || undefined,
  googleTtsVoice: process.env.GOOGLE_TTS_VOICE?.trim() || 'en-IN-Neural2-B',
  googleTtsLanguage: process.env.GOOGLE_TTS_LANGUAGE?.trim() || 'en-IN',
  googleTtsAudioFormat: parseTtsAudioFormat(process.env.GOOGLE_TTS_AUDIO_FORMAT),
  audioStorageDir:
    process.env.AUDIO_STORAGE_DIR?.trim() ||
    path.resolve(process.cwd(), 'storage', 'voice-audio'),
  voiceIncludeOrdinary: process.env.VOICE_INCLUDE_ORDINARY === 'true',
} as const;
