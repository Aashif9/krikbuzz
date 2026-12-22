import 'dotenv/config';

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

export const env = {
  port: parsePort(process.env.PORT),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
  nodeEnv,
  databaseUrl: requireEnv('DATABASE_URL'),
  jwtSecret: requireJwtSecret(nodeEnv),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  redisUrl: process.env.REDIS_URL?.trim() || undefined,
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || undefined,
  geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
} as const;
