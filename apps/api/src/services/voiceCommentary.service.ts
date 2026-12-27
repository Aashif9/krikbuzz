import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import type Redis from 'ioredis';
import { createRedisClient } from '../utils/redis';
import type {
  TtsProviderId,
  VoiceCommentaryAudioFormat,
  VoiceCommentaryDto,
} from '@krikbuzz/types';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { logger } from '../utils/logger';
import type { TtsMetricsSnapshot } from './aiControl.service';
import {
  createDefaultAudioStorage,
  type AudioStorage,
} from './audioStorage.service';
import type { CommentaryEventType } from './commentary.service';
import type { BallEventPublisher } from './eventPublisher.service';
import {
  createDefaultTtsProvider,
  getExtensionForAudioFormat,
  getMimeTypeForAudioFormat,
  validateAudioBuffer,
  type TtsProvider,
} from './ttsProvider.service';

export const FALLBACK_VOICE_SCRIPT =
  'The match continues, and the excitement is building. Stay with us as we follow every delivery, every run and every important moment.';

export interface VoiceCommentaryInput {
  matchId: string;
  innings: number;
  seq: number;
  text: string;
  eventType: CommentaryEventType;
  isAiGenerated?: boolean;
  providerId?: TtsProviderId;
  model?: string;
  voiceName?: string;
  languageCode?: string;
}

export type VoiceRedisClient = Pick<Redis, 'set' | 'quit'>;

export interface VoiceCommentaryServiceOptions {
  ttsProvider?: TtsProvider;
  storage?: AudioStorage;
  publisher?: BallEventPublisher;
  redisUrl?: string;
  redisClient?: VoiceRedisClient | null;
  includeOrdinary?: boolean;
  maxConcurrency?: number;
  maxQueueSize?: number;
  providerRecoveryMs?: number;
  fallbackThrottleMs?: number;
  fallbackAudioPath?: string;
}

interface QueuedVoiceJob {
  input: VoiceCommentaryInput;
  resolve: (value: VoiceCommentaryDto | null) => void;
}

const DEFAULT_MAX_CONCURRENCY = 1;
const DEFAULT_MAX_QUEUE_SIZE = 4;
const DEFAULT_PROVIDER_RECOVERY_MS = 30_000;
const DEFAULT_FALLBACK_THROTTLE_MS = 45_000;

function resolveDefaultFallbackAudioPath(): string {
  return path.resolve(__dirname, '../../assets/fallback-commentary.wav');
}

export class VoiceCommentaryService {
  private readonly ttsProvider: TtsProvider;
  private readonly customProviderInjected: boolean;
  private readonly storage: AudioStorage;
  private readonly publisher?: BallEventPublisher;
  private readonly redis: VoiceRedisClient | null;
  private readonly ownsRedisClient: boolean;
  private readonly includeOrdinary: boolean;
  private readonly maxConcurrency: number;
  private readonly maxQueueSize: number;
  private readonly providerRecoveryMs: number;
  private readonly fallbackThrottleMs: number;
  private readonly fallbackAudioPath: string;

  private activeCount = 0;
  private readonly queue: QueuedVoiceJob[] = [];
  private readonly inFlightKeys = new Set<string>();
  private readonly lastFallbackAtByMatch = new Map<string, number>();
  private ttsRequests = 0;
  private ttsSuccesses = 0;
  private ttsFailures = 0;
  private lastSuccessAt: string | null = null;
  private lastError: string | null = null;
  private lastErrorAt: string | null = null;
  private providerUnavailableUntilMs = 0;
  private cachedFallbackAudio: Buffer | null = null;

  constructor(options: VoiceCommentaryServiceOptions = {}) {
    this.customProviderInjected = options.ttsProvider !== undefined;
    this.ttsProvider = options.ttsProvider ?? createDefaultTtsProvider();
    this.storage = options.storage ?? createDefaultAudioStorage();
    this.publisher = options.publisher;
    if (options.redisClient !== undefined) {
      this.redis = options.redisClient;
      this.ownsRedisClient = false;
    } else if (options.redisUrl) {
      this.redis = createRedisClient(options.redisUrl, 'VoiceCommentaryService');
      this.ownsRedisClient = true;
    } else {
      this.redis = null;
      this.ownsRedisClient = false;
    }
    this.includeOrdinary = options.includeOrdinary ?? env.voiceIncludeOrdinary;
    this.maxConcurrency = options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY;
    this.maxQueueSize = options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE;
    this.providerRecoveryMs =
      options.providerRecoveryMs ?? DEFAULT_PROVIDER_RECOVERY_MS;
    this.fallbackThrottleMs =
      options.fallbackThrottleMs ?? DEFAULT_FALLBACK_THROTTLE_MS;
    this.fallbackAudioPath =
      options.fallbackAudioPath ?? resolveDefaultFallbackAudioPath();
  }

  private resolveProvider(providerId?: TtsProviderId): TtsProvider {
    if (this.customProviderInjected || !providerId) {
      return this.ttsProvider;
    }
    if (this.ttsProvider.providerId === providerId) {
      return this.ttsProvider;
    }
    return createDefaultTtsProvider(providerId);
  }

  private isProviderConfigured(provider: TtsProvider): boolean {
    if (typeof provider.isConfigured === 'function') {
      return provider.isConfigured();
    }
    return true;
  }

  getProviderState(
    providerId?: TtsProviderId,
  ): 'AVAILABLE' | 'UNAVAILABLE' | 'UNCONFIGURED' {
    const provider = this.resolveProvider(providerId);
    if (!this.isProviderConfigured(provider)) {
      return 'UNCONFIGURED';
    }
    if (Date.now() < this.providerUnavailableUntilMs) {
      return 'UNAVAILABLE';
    }
    return 'AVAILABLE';
  }

  private async emitPrerecordedFallback(
    input: VoiceCommentaryInput,
    providerState: 'UNAVAILABLE' | 'UNCONFIGURED',
  ): Promise<VoiceCommentaryDto | null> {
    const now = Date.now();
    const lastSent = this.lastFallbackAtByMatch.get(input.matchId) ?? 0;
    if (now - lastSent < this.fallbackThrottleMs) {
      return null;
    }

    const fallback = await this.getFallbackAudio();
    if (!fallback) {
      return null;
    }

    if (this.redis) {
      const lockKey = `krikbuzz:voice:fallback:${input.matchId}`;
      try {
        const acquired = await this.redis.set(
          lockKey,
          '1',
          'PX',
          this.fallbackThrottleMs,
          'NX',
        );
        if (acquired !== 'OK') {
          this.lastFallbackAtByMatch.set(input.matchId, now);
          return null;
        }
      } catch {
        // Redis failure falls back safely to local in-memory throttling.
      }
    }

    this.lastFallbackAtByMatch.set(input.matchId, now);
    const createdAt = new Date(now).toISOString();
    const audioUrl = `/api/matches/${encodeURIComponent(input.matchId)}/voice-commentary/fallback/audio`;

    const dto: VoiceCommentaryDto = {
      id: `fallback-${input.matchId}-${input.innings}-${input.seq}`,
      matchId: input.matchId,
      innings: input.innings,
      seq: input.seq,
      text: FALLBACK_VOICE_SCRIPT,
      audioUrl,
      audioFormat: 'LINEAR16',
      createdAt,
      isFallback: true,
      providerState,
    };

    if (this.publisher) {
      await this.publisher.publish(input.matchId, {
        type: 'voice_commentary',
        matchId: dto.matchId,
        innings: dto.innings,
        seq: dto.seq,
        text: dto.text,
        audioUrl: dto.audioUrl,
        createdAt: dto.createdAt,
        voiceCommentary: dto,
        isFallback: true,
        providerState,
      });
    }

    return dto;
  }

  async handleCommentaryGenerated(
    input: VoiceCommentaryInput,
  ): Promise<VoiceCommentaryDto | null> {
    if (!this.includeOrdinary && input.eventType === 'ORDINARY') {
      return null;
    }

    const providerState = this.getProviderState(input.providerId);
    if (providerState === 'UNCONFIGURED' || providerState === 'UNAVAILABLE') {
      return this.emitPrerecordedFallback(input, providerState);
    }

    const dedupeKey = `${input.matchId}:${input.innings}:${input.seq}`;
    if (this.inFlightKeys.has(dedupeKey)) {
      return null;
    }

    const existing = await prisma.voiceCommentary.findUnique({
      where: {
        matchId_innings_seq: {
          matchId: input.matchId,
          innings: input.innings,
          seq: input.seq,
        },
      },
    });

    if (existing) {
      return this.toDto(existing);
    }

    if (this.queue.length >= this.maxQueueSize) {
      const stale = this.queue.shift();
      if (stale) {
        logger.warn(
          {
            matchId: stale.input.matchId,
            innings: stale.input.innings,
            seq: stale.input.seq,
            queueDepth: this.queue.length,
          },
          'voice_commentary_dropped_stale',
        );
        stale.resolve(null);
      }
    }

    this.inFlightKeys.add(dedupeKey);

    return new Promise<VoiceCommentaryDto | null>((resolve) => {
      this.queue.push({ input, resolve });
      this.drainQueue();
    });
  }

  cancelQueued(matchId?: string): number {
    let cancelled = 0;
    for (let i = this.queue.length - 1; i >= 0; i -= 1) {
      const job = this.queue[i]!;
      if (!matchId || job.input.matchId === matchId) {
        this.queue.splice(i, 1);
        const dedupeKey = `${job.input.matchId}:${job.input.innings}:${job.input.seq}`;
        this.inFlightKeys.delete(dedupeKey);
        job.resolve(null);
        cancelled += 1;
      }
    }
    return cancelled;
  }

  async listForMatch(matchId: string): Promise<VoiceCommentaryDto[]> {
    const rows = await prisma.voiceCommentary.findMany({
      where: { matchId },
      orderBy: [{ innings: 'asc' }, { seq: 'asc' }],
    });
    return rows.map((row) => this.toDto(row));
  }

  async getAudio(
    matchId: string,
    innings: number,
    seq: number,
  ): Promise<{ data: Buffer; mimeType: string } | null> {
    const row = await prisma.voiceCommentary.findUnique({
      where: {
        matchId_innings_seq: { matchId, innings, seq },
      },
    });

    if (!row) {
      return null;
    }

    const data = await this.storage.get(row.audioKey);
    if (!data) {
      return null;
    }

    if (data.length === 0) {
      logger.warn(
        { matchId, innings, seq, audioKey: row.audioKey },
        'voice_commentary_invalid_stored_audio',
      );
      return null;
    }

    const format = row.audioFormat as VoiceCommentaryAudioFormat;
    return {
      data,
      mimeType: getMimeTypeForAudioFormat(format),
    };
  }

  async getFallbackAudio(): Promise<{ data: Buffer; mimeType: string } | null> {
    if (this.cachedFallbackAudio) {
      return {
        data: this.cachedFallbackAudio,
        mimeType: 'audio/wav',
      };
    }

    try {
      const data = await readFile(this.fallbackAudioPath);
      if (!validateAudioBuffer(data, 'LINEAR16')) {
        logger.error(
          { fallbackAudioPath: this.fallbackAudioPath },
          'voice_commentary_invalid_fallback_audio',
        );
        return null;
      }
      this.cachedFallbackAudio = data;
      return { data, mimeType: 'audio/wav' };
    } catch (error) {
      logger.warn(
        {
          fallbackAudioPath: this.fallbackAudioPath,
          error: error instanceof Error ? error.message : String(error),
        },
        'voice_commentary_fallback_audio_missing',
      );
      return null;
    }
  }

  async getMetricsSnapshot(): Promise<TtsMetricsSnapshot> {
    let audioCount = 0;
    let storageStatus: 'OK' | 'UNAVAILABLE' = 'OK';
    try {
      audioCount = await prisma.voiceCommentary.count();
    } catch {
      storageStatus = 'UNAVAILABLE';
    }
    return {
      requests: this.ttsRequests,
      successes: this.ttsSuccesses,
      failures: this.ttsFailures,
      audioCount,
      storageStatus,
      providerState: this.getProviderState(),
      queueDepth: this.queue.length,
      activeCount: this.activeCount,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      lastErrorAt: this.lastErrorAt,
    };
  }

  async close(): Promise<void> {
    this.cancelQueued();
    if (this.redis && this.ownsRedisClient) {
      await this.redis.quit().catch(() => undefined);
    }
  }

  private drainQueue(): void {
    while (this.activeCount < this.maxConcurrency && this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job) {
        break;
      }
      this.activeCount += 1;
      void this.processJob(job).finally(() => {
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.drainQueue();
      });
    }
  }

  private async processJob(job: QueuedVoiceJob): Promise<void> {
    const { input } = job;
    const dedupeKey = `${input.matchId}:${input.innings}:${input.seq}`;

    try {
      if (this.redis) {
        const acquired = await this.redis
          .set(`krikbuzz:voice:dedupe:${dedupeKey}`, '1', 'PX', 120_000, 'NX')
          .catch(() => 'OK');
        if (acquired !== 'OK') {
          const cached = await prisma.voiceCommentary.findUnique({
            where: {
              matchId_innings_seq: {
                matchId: input.matchId,
                innings: input.innings,
                seq: input.seq,
              },
            },
          });
          job.resolve(cached ? this.toDto(cached) : null);
          return;
        }
      }

      const provider = this.resolveProvider(input.providerId);
      this.ttsRequests += 1;
      const result = await provider.synthesize({
        text: input.text,
        model: input.model,
        voiceName: input.voiceName,
        languageCode: input.languageCode,
      });

      if (!Buffer.isBuffer(result.audio) || result.audio.length === 0) {
        throw new Error('TTS provider returned empty audio buffer');
      }

      const ext = getExtensionForAudioFormat(result.audioFormat);
      const mimeType = getMimeTypeForAudioFormat(result.audioFormat);
      const audioKey = `${encodeURIComponent(input.matchId)}/inn${input.innings}-seq${input.seq}.${ext}`;

      await this.storage.put(audioKey, result.audio, mimeType);
      this.ttsSuccesses += 1;
      this.lastSuccessAt = new Date().toISOString();
      this.providerUnavailableUntilMs = 0;

      const audioUrl = `/api/matches/${encodeURIComponent(input.matchId)}/voice-commentary/${input.innings}/${input.seq}/audio`;

      const saved = await prisma.voiceCommentary.create({
        data: {
          matchId: input.matchId,
          innings: input.innings,
          seq: input.seq,
          text: input.text,
          audioKey,
          audioUrl,
          audioFormat: result.audioFormat,
        },
      });

      const dto = this.toDto(saved);

      if (this.publisher) {
        await this.publisher.publish(input.matchId, {
          type: 'voice_commentary',
          matchId: dto.matchId,
          innings: dto.innings,
          seq: dto.seq,
          text: dto.text,
          audioUrl: dto.audioUrl,
          createdAt: dto.createdAt,
          voiceCommentary: dto,
          isFallback: false,
          providerState: 'AVAILABLE',
        });
      }

      job.resolve(dto);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        job.resolve(null);
        return;
      }

      this.ttsFailures += 1;
      this.lastError = error instanceof Error ? error.message : String(error);
      this.lastErrorAt = new Date().toISOString();
      this.providerUnavailableUntilMs = Date.now() + this.providerRecoveryMs;

      logger.warn(
        {
          matchId: input.matchId,
          innings: input.innings,
          seq: input.seq,
          error: this.lastError,
        },
        'voice_commentary_failed',
      );

      const fallbackDto = await this.emitPrerecordedFallback(
        input,
        'UNAVAILABLE',
      );
      job.resolve(fallbackDto);
    } finally {
      this.inFlightKeys.delete(dedupeKey);
    }
  }

  private toDto(row: {
    id: string;
    matchId: string;
    innings: number;
    seq: number;
    text: string;
    audioUrl: string;
    audioFormat: string;
    createdAt: Date;
  }): VoiceCommentaryDto {
    return {
      id: row.id,
      matchId: row.matchId,
      innings: row.innings,
      seq: row.seq,
      text: row.text,
      audioUrl: row.audioUrl,
      audioFormat: row.audioFormat as VoiceCommentaryAudioFormat,
      createdAt: row.createdAt.toISOString(),
      isFallback: false,
      providerState: 'AVAILABLE',
    };
  }
}
