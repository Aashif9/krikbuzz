import { Prisma } from '@prisma/client';
import type Redis from 'ioredis';
import { createRedisClient } from '../utils/redis';
import type {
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
  type TtsProvider,
} from './ttsProvider.service';

export interface VoiceCommentaryInput {
  matchId: string;
  innings: number;
  seq: number;
  text: string;
  eventType: CommentaryEventType;
  voiceName?: string;
  languageCode?: string;
}

export interface VoiceCommentaryServiceOptions {
  ttsProvider?: TtsProvider;
  storage?: AudioStorage;
  publisher?: BallEventPublisher;
  redisUrl?: string;
  includeOrdinary?: boolean;
  maxConcurrency?: number;
  maxQueueSize?: number;
}

interface QueuedVoiceJob {
  input: VoiceCommentaryInput;
  resolve: (value: VoiceCommentaryDto | null) => void;
}

const DEFAULT_MAX_CONCURRENCY = 1;
const DEFAULT_MAX_QUEUE_SIZE = 4;

export class VoiceCommentaryService {
  private readonly ttsProvider: TtsProvider;
  private readonly storage: AudioStorage;
  private readonly publisher?: BallEventPublisher;
  private readonly redis: Redis | null;
  private readonly includeOrdinary: boolean;
  private readonly maxConcurrency: number;
  private readonly maxQueueSize: number;

  private activeCount = 0;
  private readonly queue: QueuedVoiceJob[] = [];
  private readonly inFlightKeys = new Set<string>();
  private ttsRequests = 0;
  private ttsSuccesses = 0;
  private ttsFailures = 0;
  private lastSuccessAt: string | null = null;
  private lastError: string | null = null;
  private lastErrorAt: string | null = null;

  constructor(options: VoiceCommentaryServiceOptions = {}) {
    this.ttsProvider = options.ttsProvider ?? createDefaultTtsProvider();
    this.storage = options.storage ?? createDefaultAudioStorage();
    this.publisher = options.publisher;
    this.redis = options.redisUrl
      ? createRedisClient(options.redisUrl, 'VoiceCommentaryService')
      : null;
    this.includeOrdinary = options.includeOrdinary ?? env.voiceIncludeOrdinary;
    this.maxConcurrency = options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY;
    this.maxQueueSize = options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE;
  }

  async handleCommentaryGenerated(
    input: VoiceCommentaryInput,
  ): Promise<VoiceCommentaryDto | null> {
    if (!this.includeOrdinary && input.eventType === 'ORDINARY') {
      return null;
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

    return {
      data,
      mimeType: getMimeTypeForAudioFormat(
        row.audioFormat as VoiceCommentaryAudioFormat,
      ),
    };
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
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      lastErrorAt: this.lastErrorAt,
    };
  }

  async close(): Promise<void> {
    while (this.queue.length > 0) {
      const job = this.queue.shift();
      job?.resolve(null);
    }
    if (this.redis) {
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

      this.ttsRequests += 1;
      const result = await this.ttsProvider.synthesize({
        text: input.text,
        voiceName: input.voiceName,
        languageCode: input.languageCode,
      });
      const ext = getExtensionForAudioFormat(result.audioFormat);
      const mimeType = getMimeTypeForAudioFormat(result.audioFormat);
      const audioKey = `${encodeURIComponent(input.matchId)}/inn${input.innings}-seq${input.seq}.${ext}`;

      await this.storage.put(audioKey, result.audio, mimeType);
      this.ttsSuccesses += 1;
      this.lastSuccessAt = new Date().toISOString();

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

      logger.warn(
        {
          matchId: input.matchId,
          innings: input.innings,
          seq: input.seq,
          error: this.lastError,
        },
        'voice_commentary_failed',
      );
      job.resolve(null);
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
    };
  }
}
