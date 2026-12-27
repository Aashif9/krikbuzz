import type Redis from 'ioredis';
import type {
  AiConfigAuditLogDto,
  AiControlStatusResponse,
  AiFeatureOperationalStatus,
  AiFeatureStatus,
  AiMetricsResponse,
  AiProviderId,
  AiSettingsDto,
  TtsProviderCatalogEntry,
  TtsProviderId,
  UpdateAiSettingsRequest,
} from '@krikbuzz/types';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/errors';
import { logger } from '../utils/logger';
import { createRedisClient } from '../utils/redis';
import {
  getProviderCatalog,
  isFeatureProviderConfigured,
  isProviderConfigured,
  isValidProviderModel,
} from './aiProvider.service';
import {
  sharedAiWorkloadManager,
  type AiFeature,
  type AiWorkloadManager,
} from './aiWorkloadManager.service';

export interface TtsMetricsSnapshot {
  requests: number;
  successes: number;
  failures: number;
  audioCount: number;
  storageStatus: 'OK' | 'UNAVAILABLE';
  providerState?: 'AVAILABLE' | 'UNAVAILABLE' | 'UNCONFIGURED';
  queueDepth?: number;
  activeCount?: number;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export function getTtsProviderCatalog(): TtsProviderCatalogEntry[] {
  const googleConfigured = Boolean(
    env.googleTtsApiKey || env.googleTtsAccessToken,
  );
  const openAiConfigured = Boolean(
    env.ttsProvider === 'OPENAI_COMPATIBLE' && env.ttsApiKey && env.ttsApiUrl,
  );
  const customConfigured = Boolean(
    env.ttsProvider === 'CUSTOM_HTTP' && env.ttsApiUrl,
  );
  return [
    {
      id: 'GOOGLE_TTS',
      name: 'Google Cloud TTS',
      configured: googleConfigured,
      voices: [
        { name: 'en-IN-Neural2-B', languageCode: 'en-IN', label: 'India English (Male Neural2-B)' },
        { name: 'en-IN-Neural2-A', languageCode: 'en-IN', label: 'India English (Female Neural2-A)' },
        { name: 'en-IN-Wavenet-B', languageCode: 'en-IN', label: 'India English (Male Wavenet-B)' },
        { name: 'en-GB-Neural2-B', languageCode: 'en-GB', label: 'UK English (Male Neural2-B)' },
        { name: 'en-AU-Neural2-B', languageCode: 'en-AU', label: 'Australian English (Male Neural2-B)' },
        { name: 'en-US-Neural2-D', languageCode: 'en-US', label: 'US English (Male Neural2-D)' },
      ],
    },
    {
      id: 'OPENAI_COMPATIBLE',
      name: 'OpenAI-Compatible TTS',
      configured: openAiConfigured,
      voices: [
        { name: 'alloy', languageCode: 'en-US', label: 'Alloy (Neutral)' },
        { name: 'echo', languageCode: 'en-US', label: 'Echo (Broadcast)' },
        { name: 'onyx', languageCode: 'en-US', label: 'Onyx (Deep)' },
      ],
    },
    {
      id: 'CUSTOM_HTTP',
      name: 'Custom HTTP TTS',
      configured: customConfigured,
      voices: [
        { name: env.ttsVoice, languageCode: env.googleTtsLanguage, label: `Configured (${env.ttsVoice})` },
      ],
    },
  ];
}

export function isTtsConfigured(provider: TtsProviderId = env.ttsProvider): boolean {
  if (provider === 'OPENAI_COMPATIBLE') {
    return Boolean(env.ttsApiKey && env.ttsApiUrl);
  }
  if (provider === 'CUSTOM_HTTP') {
    return Boolean(env.ttsApiUrl);
  }
  return Boolean(env.googleTtsApiKey || env.googleTtsAccessToken);
}

const DEFAULT_SETTINGS_ID = 'default';

function toAiSettingsDto(row: {
  masterEnabled: boolean;
  commentaryEnabled: boolean;
  commentaryProvider: string;
  commentaryModel: string;
  askMatchEnabled: boolean;
  askMatchProvider: string;
  askMatchModel: string;
  chatModerationEnabled: boolean;
  allowUnmoderatedChat: boolean;
  moderationProvider: string;
  moderationModel: string;
  summaryEnabled: boolean;
  voiceEnabled: boolean;
  ttsProvider: string;
  ttsModel: string;
  ttsVoice: string;
  ttsLanguage: string;
  updatedAt: Date;
  updatedBy: string | null;
}): AiSettingsDto {
  return {
    masterEnabled: row.masterEnabled,
    commentaryEnabled: row.commentaryEnabled,
    commentaryProvider: row.commentaryProvider as AiProviderId,
    commentaryModel: row.commentaryModel,
    askMatchEnabled: row.askMatchEnabled,
    askMatchProvider: row.askMatchProvider as AiProviderId,
    askMatchModel: row.askMatchModel,
    chatModerationEnabled: row.chatModerationEnabled,
    allowUnmoderatedChat: row.allowUnmoderatedChat,
    moderationProvider: row.moderationProvider as AiProviderId,
    moderationModel: row.moderationModel,
    summaryEnabled: row.summaryEnabled,
    voiceEnabled: row.voiceEnabled,
    ttsProvider: row.ttsProvider as TtsProviderId,
    ttsModel: row.ttsModel,
    ttsVoice: row.ttsVoice,
    ttsLanguage: row.ttsLanguage,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

const VIEWER_KEY_PREFIX = 'krikbuzz:viewers:';
const VIEWER_MATCHES_SET = 'krikbuzz:viewer-matches';
const DEFAULT_VIEWER_TTL_MS = 120_000;

export type ViewerRegistryRedisClient = Pick<
  Redis,
  'multi' | 'smembers' | 'srem' | 'quit'
>;

export interface MatchViewerRegistryOptions {
  redisUrl?: string;
  redisClient?: ViewerRegistryRedisClient | null;
  ttlMs?: number;
  nowFn?: () => number;
}

export class MatchViewerRegistry {
  private readonly viewersByMatch = new Map<string, Set<string>>();
  private readonly redis: ViewerRegistryRedisClient | null;
  private readonly ownsRedisClient: boolean;
  private readonly ttlMs: number;
  private readonly nowFn: () => number;

  constructor(options: MatchViewerRegistryOptions = {}) {
    if (options.redisClient !== undefined) {
      this.redis = options.redisClient;
      this.ownsRedisClient = false;
    } else if (options.redisUrl) {
      this.redis = createRedisClient(options.redisUrl, 'MatchViewerRegistry');
      this.ownsRedisClient = true;
    } else {
      this.redis = null;
      this.ownsRedisClient = false;
    }
    this.ttlMs = options.ttlMs ?? DEFAULT_VIEWER_TTL_MS;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  registerViewer(matchId: string, connectionId: string): {
    count: number;
    isFirstViewer: boolean;
  } {
    let set = this.viewersByMatch.get(matchId);
    const wasEmpty = !set || set.size === 0;
    if (!set) {
      set = new Set();
      this.viewersByMatch.set(matchId, set);
    }
    set.add(connectionId);

    if (this.redis) {
      try {
        const now = this.nowFn();
        const expiresAt = now + this.ttlMs;
        const key = `${VIEWER_KEY_PREFIX}${matchId}`;
        const keyTtlSeconds = Math.max(1, Math.ceil(this.ttlMs / 1000) + 30);
        void this.redis
          .multi()
          .zremrangebyscore(key, '-inf', now)
          .zadd(key, expiresAt, connectionId)
          .expire(key, keyTtlSeconds)
          .sadd(VIEWER_MATCHES_SET, matchId)
          .exec()
          .catch(() => undefined);
      } catch {
        // Ignore synchronous Redis client errors; local tracking remains active.
      }
    }

    return {
      count: set.size,
      isFirstViewer: wasEmpty && set.size === 1,
    };
  }

  refreshViewer(matchId: string, connectionId: string): void {
    if (this.redis) {
      try {
        const now = this.nowFn();
        const expiresAt = now + this.ttlMs;
        const key = `${VIEWER_KEY_PREFIX}${matchId}`;
        const keyTtlSeconds = Math.max(1, Math.ceil(this.ttlMs / 1000) + 30);
        void this.redis
          .multi()
          .zremrangebyscore(key, '-inf', now)
          .zadd(key, expiresAt, connectionId)
          .expire(key, keyTtlSeconds)
          .exec()
          .catch(() => undefined);
      } catch {
        // Ignore synchronous Redis client errors.
      }
    }
  }

  unregisterViewer(matchId: string, connectionId: string): {
    count: number;
    wasLastViewer: boolean;
  } {
    const set = this.viewersByMatch.get(matchId);
    let deleted = false;
    let count = 0;
    if (set) {
      deleted = set.delete(connectionId);
      count = set.size;
      if (count === 0) {
        this.viewersByMatch.delete(matchId);
      }
    }

    if (this.redis) {
      try {
        const now = this.nowFn();
        const key = `${VIEWER_KEY_PREFIX}${matchId}`;
        void this.redis
          .multi()
          .zrem(key, connectionId)
          .zremrangebyscore(key, '-inf', now)
          .exec()
          .catch(() => undefined);
      } catch {
        // Ignore synchronous Redis client errors.
      }
    }

    return {
      count,
      wasLastViewer: deleted && count === 0,
    };
  }

  getViewerCount(matchId: string): number {
    return this.viewersByMatch.get(matchId)?.size ?? 0;
  }

  hasActiveViewers(matchId: string): boolean {
    return this.getViewerCount(matchId) > 0;
  }

  async getSharedViewerCount(matchId: string): Promise<number> {
    const localCount = this.getViewerCount(matchId);
    if (!this.redis) {
      return localCount;
    }
    try {
      const now = this.nowFn();
      const key = `${VIEWER_KEY_PREFIX}${matchId}`;
      const results = await this.redis
        .multi()
        .zremrangebyscore(key, '-inf', now)
        .zcard(key)
        .exec();
      const rawCard = results?.[1]?.[1];
      const redisCount = typeof rawCard === 'number' ? rawCard : Number(rawCard ?? 0);
      if (!Number.isFinite(redisCount)) {
        return localCount;
      }
      return Math.max(redisCount, localCount);
    } catch {
      return localCount;
    }
  }

  async hasActiveViewersShared(matchId: string): Promise<boolean> {
    if (this.hasActiveViewers(matchId)) {
      return true;
    }
    return (await this.getSharedViewerCount(matchId)) > 0;
  }

  async getSharedSummary(): Promise<{
    totalActiveViewers: number;
    byMatch: Record<string, number>;
  }> {
    if (!this.redis) {
      return this.getSummary();
    }
    try {
      const matchIds = await this.redis.smembers(VIEWER_MATCHES_SET);
      const allMatchIds = new Set<string>([
        ...matchIds,
        ...this.viewersByMatch.keys(),
      ]);
      const byMatch: Record<string, number> = {};
      let totalActiveViewers = 0;

      for (const matchId of allMatchIds) {
        const count = await this.getSharedViewerCount(matchId);
        if (count > 0) {
          byMatch[matchId] = count;
          totalActiveViewers += count;
        } else if (matchIds.includes(matchId)) {
          await this.redis.srem(VIEWER_MATCHES_SET, matchId).catch(() => undefined);
        }
      }

      return { totalActiveViewers, byMatch };
    } catch {
      return this.getSummary();
    }
  }

  async close(): Promise<void> {
    if (this.redis && this.ownsRedisClient) {
      await this.redis.quit().catch(() => undefined);
    }
  }

  getSummary(): { totalActiveViewers: number; byMatch: Record<string, number> } {
    const byMatch: Record<string, number> = {};
    let totalActiveViewers = 0;
    for (const [matchId, set] of this.viewersByMatch.entries()) {
      if (set.size > 0) {
        byMatch[matchId] = set.size;
        totalActiveViewers += set.size;
      }
    }
    return { totalActiveViewers, byMatch };
  }

  clear(): void {
    this.viewersByMatch.clear();
  }
}

export class AiControlService {
  private readonly workloadManager: AiWorkloadManager;
  readonly viewerRegistry: MatchViewerRegistry;
  private cachedSettings: AiSettingsDto | null = null;
  private cacheExpiresAt = 0;
  private readonly cacheTtlMs = 2000;

  constructor(options: {
    workloadManager?: AiWorkloadManager;
    viewerRegistry?: MatchViewerRegistry;
  } = {}) {
    this.workloadManager = options.workloadManager ?? sharedAiWorkloadManager;
    this.viewerRegistry = options.viewerRegistry ?? new MatchViewerRegistry();
  }

  invalidateCache(): void {
    this.cachedSettings = null;
    this.cacheExpiresAt = 0;
  }

  async getSettings(options: { bypassCache?: boolean } = {}): Promise<AiSettingsDto> {
    const now = Date.now();
    if (!options.bypassCache && this.cachedSettings && now < this.cacheExpiresAt) {
      return this.cachedSettings;
    }

    let row = await prisma.aiSettings.findUnique({
      where: { id: DEFAULT_SETTINGS_ID },
    });

    if (!row) {
      row = await prisma.aiSettings.upsert({
        where: { id: DEFAULT_SETTINGS_ID },
        update: {},
        create: {
          id: DEFAULT_SETTINGS_ID,
          masterEnabled: true,
          commentaryEnabled: true,
          commentaryProvider: 'GEMINI',
          commentaryModel: env.geminiCommentaryModel,
          askMatchEnabled: true,
          askMatchProvider: 'GEMINI',
          askMatchModel: env.geminiAskMatchModel,
          chatModerationEnabled: true,
          allowUnmoderatedChat: false,
          moderationProvider: 'GEMINI',
          moderationModel: env.geminiChatModerationModel,
          summaryEnabled: true,
          voiceEnabled: env.ttsEnabled,
          ttsProvider: env.ttsProvider,
          ttsModel: env.ttsModel,
          ttsVoice: env.ttsVoice,
          ttsLanguage: env.googleTtsLanguage,
        },
      });
    }

    const dto = toAiSettingsDto(row);
    this.cachedSettings = dto;
    this.cacheExpiresAt = now + this.cacheTtlMs;
    return dto;
  }

  async updateSettings(
    patch: UpdateAiSettingsRequest,
    adminId?: string,
  ): Promise<AiSettingsDto> {
    const current = await this.getSettings({ bypassCache: true });

    const nextCommentaryProvider =
      patch.commentaryProvider ?? current.commentaryProvider;
    const nextCommentaryModel = patch.commentaryModel ?? current.commentaryModel;
    const nextAskProvider = patch.askMatchProvider ?? current.askMatchProvider;
    const nextAskModel = patch.askMatchModel ?? current.askMatchModel;
    const nextModProvider =
      patch.moderationProvider ?? current.moderationProvider;
    const nextModModel = patch.moderationModel ?? current.moderationModel;

    // Validate provider/model combinations when changed
    if (
      patch.commentaryProvider !== undefined &&
      !isProviderConfigured(nextCommentaryProvider)
    ) {
      throw new AppError(
        400,
        `Commentary provider ${nextCommentaryProvider} is not configured on the server`,
      );
    }
    if (
      (patch.commentaryProvider !== undefined ||
        patch.commentaryModel !== undefined) &&
      !isValidProviderModel(nextCommentaryProvider, nextCommentaryModel)
    ) {
      throw new AppError(
        400,
        `Invalid model "${nextCommentaryModel}" for provider ${nextCommentaryProvider}`,
      );
    }

    if (
      patch.askMatchProvider !== undefined &&
      !isProviderConfigured(nextAskProvider)
    ) {
      throw new AppError(
        400,
        `Ask Match provider ${nextAskProvider} is not configured on the server`,
      );
    }
    if (
      (patch.askMatchProvider !== undefined || patch.askMatchModel !== undefined) &&
      !isValidProviderModel(nextAskProvider, nextAskModel)
    ) {
      throw new AppError(
        400,
        `Invalid model "${nextAskModel}" for provider ${nextAskProvider}`,
      );
    }

    if (
      patch.moderationProvider !== undefined &&
      !isProviderConfigured(nextModProvider)
    ) {
      throw new AppError(
        400,
        `Moderation provider ${nextModProvider} is not configured on the server`,
      );
    }
    if (
      (patch.moderationProvider !== undefined ||
        patch.moderationModel !== undefined) &&
      !isValidProviderModel(nextModProvider, nextModModel)
    ) {
      throw new AppError(
        400,
        `Invalid model "${nextModModel}" for provider ${nextModProvider}`,
      );
    }

    if (
      patch.ttsProvider !== undefined &&
      patch.ttsProvider !== 'GOOGLE_TTS' &&
      patch.ttsProvider !== 'OPENAI_COMPATIBLE' &&
      patch.ttsProvider !== 'CUSTOM_HTTP'
    ) {
      throw new AppError(400, `Unsupported TTS provider: ${patch.ttsProvider}`);
    }

    const updated = await prisma.aiSettings.upsert({
      where: { id: DEFAULT_SETTINGS_ID },
      update: {
        ...patch,
        updatedBy: adminId ?? null,
      },
      create: {
        id: DEFAULT_SETTINGS_ID,
        masterEnabled: patch.masterEnabled ?? current.masterEnabled,
        commentaryEnabled: patch.commentaryEnabled ?? current.commentaryEnabled,
        commentaryProvider: nextCommentaryProvider,
        commentaryModel: nextCommentaryModel,
        askMatchEnabled: patch.askMatchEnabled ?? current.askMatchEnabled,
        askMatchProvider: nextAskProvider,
        askMatchModel: nextAskModel,
        chatModerationEnabled:
          patch.chatModerationEnabled ?? current.chatModerationEnabled,
        allowUnmoderatedChat:
          patch.allowUnmoderatedChat ?? current.allowUnmoderatedChat,
        moderationProvider: nextModProvider,
        moderationModel: nextModModel,
        summaryEnabled: patch.summaryEnabled ?? current.summaryEnabled,
        voiceEnabled: patch.voiceEnabled ?? current.voiceEnabled,
        ttsProvider: patch.ttsProvider ?? current.ttsProvider,
        ttsModel: patch.ttsModel ?? current.ttsModel,
        ttsVoice: patch.ttsVoice ?? current.ttsVoice,
        ttsLanguage: patch.ttsLanguage ?? current.ttsLanguage,
        updatedBy: adminId ?? null,
      },
    });

    await prisma.aiConfigAuditLog
      .create({
        data: {
          adminId: adminId ?? null,
          action: 'AI_SETTINGS_UPDATED',
          details: JSON.stringify(patch),
        },
      })
      .catch(() => undefined);

    logger.info(
      { adminId: adminId ?? null, patch },
      'ai_settings_updated',
    );

    const dto = toAiSettingsDto(updated);
    this.cachedSettings = dto;
    this.cacheExpiresAt = Date.now() + this.cacheTtlMs;
    return dto;
  }

  async listAuditLogs(limit = 20): Promise<AiConfigAuditLogDto[]> {
    const rows = await prisma.aiConfigAuditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((r) => ({
      id: r.id,
      adminId: r.adminId,
      action: r.action,
      details: r.details,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private resolveFeatureStatus(
    feature: AiFeature,
    effectiveEnabled: boolean,
    configured: boolean,
    options: { requiresViewers?: boolean; totalActiveViewers?: number } = {},
  ): AiFeatureOperationalStatus {
    const snapshot = this.workloadManager.getMetrics().byFeature[feature];
    let status: AiFeatureStatus;

    if (!effectiveEnabled) {
      status = 'DISABLED';
    } else if (!configured) {
      status = 'NOT_CONFIGURED';
    } else if (
      snapshot.lastErrorAt &&
      (!snapshot.lastSuccessAt || snapshot.lastErrorAt > snapshot.lastSuccessAt) &&
      snapshot.failures > 0
    ) {
      status = 'PROVIDER_ERROR';
    } else if (options.requiresViewers) {
      status =
        (options.totalActiveViewers ?? 0) > 0
          ? 'ACTIVE'
          : 'WAITING_FOR_VIEWERS';
    } else {
      status = 'ACTIVE';
    }

    return {
      configured,
      effectiveEnabled,
      status,
      requests: snapshot.requests,
      successes: snapshot.successes,
      failures: snapshot.failures,
      avgLatencyMs: snapshot.avgLatencyMs,
      queueDepth: snapshot.queueDepth,
      activeCount: snapshot.activeCount,
      lastSuccessAt: snapshot.lastSuccessAt,
      lastError: snapshot.lastError,
      lastErrorAt: snapshot.lastErrorAt,
    };
  }

  async getStatus(ttsMetrics: TtsMetricsSnapshot): Promise<AiControlStatusResponse> {
    const settings = await this.getSettings();
    const providers = getProviderCatalog();
    const ttsProviders = getTtsProviderCatalog();
    const viewers = await this.viewerRegistry.getSharedSummary();

    const commentaryEffective =
      settings.masterEnabled && settings.commentaryEnabled;
    const askMatchEffective =
      settings.masterEnabled && settings.askMatchEnabled;
    const moderationEffective =
      settings.masterEnabled && settings.chatModerationEnabled;
    const summaryEffective =
      settings.masterEnabled && settings.summaryEnabled;
    const voiceEffective =
      settings.masterEnabled &&
      settings.commentaryEnabled &&
      settings.voiceEnabled;

    const ttsConfigured = isTtsConfigured(settings.ttsProvider);
    let voiceStatus: AiFeatureStatus;
    if (!voiceEffective) {
      voiceStatus = 'DISABLED';
    } else if (!ttsConfigured) {
      voiceStatus = 'NOT_CONFIGURED';
    } else if (
      ttsMetrics.providerState === 'UNAVAILABLE' ||
      (ttsMetrics.lastErrorAt &&
        (!ttsMetrics.lastSuccessAt ||
          ttsMetrics.lastErrorAt > ttsMetrics.lastSuccessAt) &&
        ttsMetrics.failures > 0)
    ) {
      voiceStatus = 'PROVIDER_ERROR';
    } else if (viewers.totalActiveViewers === 0) {
      voiceStatus = 'WAITING_FOR_VIEWERS';
    } else {
      voiceStatus = 'ACTIVE';
    }

    return {
      settings,
      providers,
      ttsProviders,
      viewers,
      features: {
        master: {
          effectiveEnabled: settings.masterEnabled,
          status: settings.masterEnabled ? 'ENABLED' : 'DISABLED',
        },
        commentary: this.resolveFeatureStatus(
          'COMMENTARY',
          commentaryEffective,
          isFeatureProviderConfigured(settings.commentaryProvider, 'COMMENTARY'),
          {
            requiresViewers: true,
            totalActiveViewers: viewers.totalActiveViewers,
          },
        ),
        askMatch: this.resolveFeatureStatus(
          'ASK_MATCH',
          askMatchEffective,
          isFeatureProviderConfigured(settings.askMatchProvider, 'ASK_MATCH'),
        ),
        chatModeration: this.resolveFeatureStatus(
          'CHAT_MODERATION',
          moderationEffective,
          isFeatureProviderConfigured(
            settings.moderationProvider,
            'CHAT_MODERATION',
          ),
        ),
        summary: this.resolveFeatureStatus(
          'SUMMARY',
          summaryEffective,
          isFeatureProviderConfigured(settings.commentaryProvider, 'SUMMARY'),
        ),
        voice: {
          configured: ttsConfigured,
          effectiveEnabled: voiceEffective,
          status: voiceStatus,
          requests: ttsMetrics.requests,
          successes: ttsMetrics.successes,
          failures: ttsMetrics.failures,
          avgLatencyMs: 0,
          queueDepth: ttsMetrics.queueDepth ?? 0,
          activeCount: ttsMetrics.activeCount ?? 0,
          lastSuccessAt: ttsMetrics.lastSuccessAt,
          lastError: ttsMetrics.lastError,
          lastErrorAt: ttsMetrics.lastErrorAt,
          audioCount: ttsMetrics.audioCount,
          storageStatus: ttsMetrics.storageStatus,
          providerState:
            ttsMetrics.providerState ??
            (ttsConfigured ? 'AVAILABLE' : 'UNCONFIGURED'),
        },
      },
    };
  }

  getMetrics(ttsMetrics: TtsMetricsSnapshot): AiMetricsResponse {
    const workload = this.workloadManager.getMetrics();
    return {
      viewers: this.viewerRegistry.getSummary(),
      workload: {
        globalActive: workload.globalActive,
        globalQueueDepth: workload.globalQueueDepth,
        byFeature: workload.byFeature,
      },
      tts: ttsMetrics,
    };
  }
}

export const sharedAiControlService = new AiControlService({
  viewerRegistry: new MatchViewerRegistry({ redisUrl: env.redisUrl }),
});
