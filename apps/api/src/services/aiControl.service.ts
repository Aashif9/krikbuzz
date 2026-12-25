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
import {
  getProviderCatalog,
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
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export function getTtsProviderCatalog(): TtsProviderCatalogEntry[] {
  const configured = Boolean(env.googleTtsApiKey || env.googleTtsAccessToken);
  return [
    {
      id: 'GOOGLE_TTS',
      name: 'Google Cloud TTS',
      configured,
      voices: [
        { name: 'en-IN-Neural2-B', languageCode: 'en-IN', label: 'India English (Male Neural2-B)' },
        { name: 'en-IN-Neural2-A', languageCode: 'en-IN', label: 'India English (Female Neural2-A)' },
        { name: 'en-IN-Wavenet-B', languageCode: 'en-IN', label: 'India English (Male Wavenet-B)' },
        { name: 'en-GB-Neural2-B', languageCode: 'en-GB', label: 'UK English (Male Neural2-B)' },
        { name: 'en-AU-Neural2-B', languageCode: 'en-AU', label: 'Australian English (Male Neural2-B)' },
        { name: 'en-US-Neural2-D', languageCode: 'en-US', label: 'US English (Male Neural2-D)' },
      ],
    },
  ];
}

export function isTtsConfigured(): boolean {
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
  voiceEnabled: boolean;
  ttsProvider: string;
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
    voiceEnabled: row.voiceEnabled,
    ttsProvider: row.ttsProvider as TtsProviderId,
    ttsVoice: row.ttsVoice,
    ttsLanguage: row.ttsLanguage,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

export class MatchViewerRegistry {
  private readonly viewersByMatch = new Map<string, Set<string>>();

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
    return {
      count: set.size,
      isFirstViewer: wasEmpty && set.size === 1,
    };
  }

  unregisterViewer(matchId: string, connectionId: string): {
    count: number;
    wasLastViewer: boolean;
  } {
    const set = this.viewersByMatch.get(matchId);
    if (!set) {
      return { count: 0, wasLastViewer: false };
    }
    const deleted = set.delete(connectionId);
    const count = set.size;
    if (count === 0) {
      this.viewersByMatch.delete(matchId);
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
          voiceEnabled: false,
          ttsProvider: 'GOOGLE_TTS',
          ttsVoice: env.googleTtsVoice,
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
      patch.ttsProvider !== 'GOOGLE_TTS'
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
        voiceEnabled: patch.voiceEnabled ?? current.voiceEnabled,
        ttsProvider: patch.ttsProvider ?? current.ttsProvider,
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
    const viewers = this.viewerRegistry.getSummary();

    const commentaryEffective =
      settings.masterEnabled && settings.commentaryEnabled;
    const askMatchEffective =
      settings.masterEnabled && settings.askMatchEnabled;
    const moderationEffective =
      settings.masterEnabled && settings.chatModerationEnabled;
    const voiceEffective =
      settings.masterEnabled &&
      settings.commentaryEnabled &&
      settings.voiceEnabled;

    const ttsConfigured = isTtsConfigured();
    let voiceStatus: AiFeatureStatus;
    if (!voiceEffective) {
      voiceStatus = 'DISABLED';
    } else if (!ttsConfigured) {
      voiceStatus = 'NOT_CONFIGURED';
    } else if (
      ttsMetrics.lastErrorAt &&
      (!ttsMetrics.lastSuccessAt ||
        ttsMetrics.lastErrorAt > ttsMetrics.lastSuccessAt) &&
      ttsMetrics.failures > 0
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
          isProviderConfigured(settings.commentaryProvider),
          {
            requiresViewers: true,
            totalActiveViewers: viewers.totalActiveViewers,
          },
        ),
        askMatch: this.resolveFeatureStatus(
          'ASK_MATCH',
          askMatchEffective,
          isProviderConfigured(settings.askMatchProvider),
        ),
        chatModeration: this.resolveFeatureStatus(
          'CHAT_MODERATION',
          moderationEffective,
          isProviderConfigured(settings.moderationProvider),
        ),
        voice: {
          configured: ttsConfigured,
          effectiveEnabled: voiceEffective,
          status: voiceStatus,
          requests: ttsMetrics.requests,
          successes: ttsMetrics.successes,
          failures: ttsMetrics.failures,
          avgLatencyMs: 0,
          queueDepth: 0,
          activeCount: 0,
          lastSuccessAt: ttsMetrics.lastSuccessAt,
          lastError: ttsMetrics.lastError,
          lastErrorAt: ttsMetrics.lastErrorAt,
          audioCount: ttsMetrics.audioCount,
          storageStatus: ttsMetrics.storageStatus,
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

export const sharedAiControlService = new AiControlService();
