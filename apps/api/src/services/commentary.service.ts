import { Prisma } from '@prisma/client';
import type Redis from 'ioredis';
import { createRedisClient } from '../utils/redis';
import type { BallCommentaryDto, BallDto, CommentarySource } from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import {
  sharedAiControlService,
  type AiControlService,
} from './aiControl.service';
import {
  createDefaultAiProvider,
  isFeatureProviderConfigured,
  type AiProvider,
} from './aiProvider.service';
import {
  AiProviderCallError,
  sharedAiWorkloadManager,
  type AiWorkloadManager,
} from './aiWorkloadManager.service';
import {
  calculateRunRate,
  formatOvers,
  toBallDto,
} from './cricketScoring.service';
import type { BallEventPublisher } from './eventPublisher.service';
import { resolveInningsTeams } from './scorecard.service';
import type { VoiceCommentaryService } from './voiceCommentary.service';

export type CommentaryEventType =
  | 'ORDINARY'
  | 'FOUR'
  | 'SIX'
  | 'WICKET'
  | 'OVER_END'
  | 'INNINGS_COMPLETE'
  | 'MATCH_COMPLETE';

export interface CommentaryEventContext {
  inningsCompleted?: boolean;
  matchCompleted?: boolean;
}

export const COMMENTARY_SYSTEM_PROMPT = [
  'You are a live television cricket broadcaster for Krikbuzz Live.',
  'Generate natural, concise cricket commentary (1 to 2 short sentences, max 28 words) for the current delivery.',
  'Use ONLY the verified match and delivery facts provided in the JSON.',
  'Never invent scores, player names, wickets, boundaries, partnerships, or match situations not present in the facts.',
  'Match the tone to the actual delivery: calm and observant for dot balls or singles, excited for boundaries, wickets, and match-defining moments.',
  'Avoid repeating the exact same phrasing or sentence structure as the previous commentary lines.',
].join(' ');

export function classifyCommentaryEvent(
  ball: BallDto,
  context: CommentaryEventContext = {},
): CommentaryEventType {
  if (context.matchCompleted) {
    return 'MATCH_COMPLETE';
  }
  if (context.inningsCompleted) {
    return 'INNINGS_COMPLETE';
  }
  if (ball.wicket) {
    return 'WICKET';
  }
  if (ball.runs === 6) {
    return 'SIX';
  }
  if (ball.runs === 4) {
    return 'FOUR';
  }
  if (
    ball.ball === 6 &&
    ball.extraType !== 'WIDE' &&
    ball.extraType !== 'NO_BALL'
  ) {
    return 'OVER_END';
  }
  return 'ORDINARY';
}

export function isMeaningfulCommentaryEvent(
  eventType: CommentaryEventType,
): boolean {
  return eventType !== 'ORDINARY';
}

export function buildDeterministicCommentary(
  ball: BallDto,
  eventType: CommentaryEventType = classifyCommentaryEvent(ball),
): string {
  const prefix = `${ball.over}.${ball.ball}`;

  if (ball.wicket) {
    return `${prefix} WICKET! Crucial breakthrough as the batter departs.`;
  }
  if (ball.extraType === 'WIDE') {
    return `${prefix} Wide ball, ${ball.runs + ball.extras} extra run(s) added.`;
  }
  if (ball.extraType === 'NO_BALL') {
    return `${prefix} No-ball! ${ball.runs + ball.extras} run(s) added to the total.`;
  }
  if (ball.extraType === 'BYE') {
    return `${prefix} Bye taken, ${ball.extras} run(s) added.`;
  }
  if (ball.extraType === 'LEG_BYE') {
    return `${prefix} Leg bye, ${ball.extras} run(s) added.`;
  }
  if (ball.runs === 6) {
    return `${prefix} SIX! Clean strike sent sailing over the boundary.`;
  }
  if (ball.runs === 4) {
    return `${prefix} FOUR! Driven crisply to the fence.`;
  }
  if (eventType === 'MATCH_COMPLETE') {
    return `${prefix} That seals the match!`;
  }
  if (eventType === 'INNINGS_COMPLETE') {
    return `${prefix} End of the innings.`;
  }
  if (eventType === 'OVER_END') {
    return `${prefix} End of over ${ball.over}, ${ball.runs} run(s) off the final ball.`;
  }
  if (ball.runs === 0) {
    return `${prefix} Dot ball, tight line from the bowler.`;
  }
  return `${prefix} ${ball.runs} run(s) taken cleanly.`;
}

async function buildBallCommentaryPrompt(
  matchId: string,
  ball: BallDto,
  eventType: CommentaryEventType,
): Promise<string> {
  const [match, recentBalls, recentCommentaries] = await Promise.all([
    prisma.match.findUnique({
      where: { id: matchId },
      include: {
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    }),
    prisma.ball.findMany({
      where: { matchId, seq: { lt: ball.seq } },
      orderBy: { seq: 'desc' },
      take: 2,
    }),
    prisma.ballCommentary.findMany({
      where: { matchId, seq: { lt: ball.seq } },
      orderBy: { seq: 'desc' },
      take: 2,
    }),
  ]);

  const currentInnings = match?.innings.find(
    (inn) => inn.inningsNumber === ball.innings,
  );
  const firstInnings = match?.innings.find((inn) => inn.inningsNumber === 1);
  const teams = match
    ? resolveInningsTeams(match, ball.innings)
    : null;

  const target =
    match && ball.innings === 2 && firstInnings ? firstInnings.runs + 1 : null;

  const facts = {
    matchName: match
      ? `${match.team1} vs ${match.team2}${match.tournamentName ? ` (${match.tournamentName})` : ''}`
      : matchId,
    teams: match ? [match.team1, match.team2] : [],
    battingTeam: teams?.battingTeam ?? null,
    bowlingTeam: teams?.bowlingTeam ?? null,
    inningsNumber: ball.innings,
    overNumber: ball.over,
    ballNumber: ball.ball,
    eventType,
    striker: ball.strikerName ?? currentInnings?.strikerName ?? null,
    nonStriker: ball.nonStrikerName ?? currentInnings?.nonStrikerName ?? null,
    bowler: ball.bowlerName ?? currentInnings?.bowlerName ?? null,
    runsScored: ball.runs,
    extras: ball.extras,
    extraType: ball.extraType,
    wicket: ball.wicket,
    dismissalType: ball.dismissalType ?? null,
    currentScore: currentInnings?.runs ?? null,
    wicketsFallen: currentInnings?.wickets ?? null,
    oversCompleted: currentInnings
      ? formatOvers(currentInnings.legalBalls)
      : `${ball.over}.${ball.ball}`,
    currentRunRate: currentInnings
      ? calculateRunRate(currentInnings.runs, currentInnings.legalBalls)
      : null,
    target,
    previousDeliveries: recentBalls.reverse().map((b) => ({
      over: b.over,
      ball: b.ball,
      runs: b.runs,
      extras: b.extras,
      extraType: b.extraType,
      wicket: b.wicket,
    })),
    previousCommentaryLines: recentCommentaries.reverse().map((c) => c.text),
  };

  return `Delivery facts:\n${JSON.stringify(facts)}`;
}

const DEFAULT_QUOTA_COOLDOWN_MS = 60_000;

function isQuotaExceededError(error: unknown): boolean {
  if (error instanceof AiProviderCallError && error.httpStatus === 429) {
    return true;
  }
  if (error instanceof Error) {
    return /\b429\b|quota|rate.?limit|resource.?exhausted/i.test(error.message);
  }
  return false;
}

export class CommentaryService {
  private readonly aiProvider: AiProvider;
  private readonly hasExplicitAiProvider: boolean;
  private readonly publisher?: BallEventPublisher;
  private readonly voiceCommentaryService?: VoiceCommentaryService;
  private readonly aiControlService: AiControlService;
  private readonly workloadManager: AiWorkloadManager;
  private readonly requireActiveViewers: boolean;
  private readonly quotaCooldownMs: number;
  private readonly redis: Redis | null;
  private readonly inFlightKeys = new Set<string>();
  private quotaCooldownUntilMs = 0;

  constructor(
    options: {
      aiProvider?: AiProvider;
      publisher?: BallEventPublisher;
      voiceCommentaryService?: VoiceCommentaryService;
      aiControlService?: AiControlService;
      workloadManager?: AiWorkloadManager;
      requireActiveViewers?: boolean;
      quotaCooldownMs?: number;
      redisUrl?: string;
    } = {},
  ) {
    this.hasExplicitAiProvider = Boolean(options.aiProvider);
    this.aiProvider = options.aiProvider ?? createDefaultAiProvider();
    this.publisher = options.publisher;
    this.voiceCommentaryService = options.voiceCommentaryService;
    this.aiControlService = options.aiControlService ?? sharedAiControlService;
    this.workloadManager = options.workloadManager ?? sharedAiWorkloadManager;
    this.requireActiveViewers = options.requireActiveViewers ?? true;
    this.quotaCooldownMs = options.quotaCooldownMs ?? DEFAULT_QUOTA_COOLDOWN_MS;
    this.redis = options.redisUrl
      ? createRedisClient(options.redisUrl, 'CommentaryService')
      : null;
  }

  isInQuotaCooldown(): boolean {
    return Date.now() < this.quotaCooldownUntilMs;
  }

  async onFirstViewerJoined(matchId: string): Promise<void> {
    if (
      this.requireActiveViewers &&
      !(await this.aiControlService.viewerRegistry.hasActiveViewersShared(matchId))
    ) {
      return;
    }

    const settings = await this.aiControlService.getSettings();
    if (!settings.masterEnabled || !settings.commentaryEnabled) {
      return;
    }

    const recentBalls = await prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'desc' },
      take: 3,
    });

    if (recentBalls.length === 0) {
      return;
    }

    const seqs = recentBalls.map((b) => b.seq);
    const existing = await prisma.ballCommentary.findMany({
      where: { matchId, seq: { in: seqs } },
      select: { seq: true },
    });
    const existingSeqs = new Set(existing.map((e) => e.seq));

    const missingBalls = recentBalls
      .filter((b) => !existingSeqs.has(b.seq))
      .reverse();

    for (const ball of missingBalls) {
      if (
        this.requireActiveViewers &&
        !(await this.aiControlService.viewerRegistry.hasActiveViewersShared(matchId))
      ) {
        break;
      }
      await this.generateAndPublishForBall(matchId, toBallDto(ball));
    }
  }

  onLastViewerLeft(matchId: string): void {
    this.workloadManager.cancelQueuedTasks('COMMENTARY', matchId);
    this.voiceCommentaryService?.cancelQueued(matchId);
  }

  async generateAndPublishForBall(
    matchId: string,
    ball: BallDto,
    context: CommentaryEventContext = {},
  ): Promise<BallCommentaryDto | null> {
    if (
      this.requireActiveViewers &&
      !(await this.aiControlService.viewerRegistry.hasActiveViewersShared(matchId))
    ) {
      return null;
    }

    const settings = await this.aiControlService.getSettings();
    if (!settings.masterEnabled || !settings.commentaryEnabled) {
      return null;
    }

    const eventType = classifyCommentaryEvent(ball, context);
    const dedupeKey = `${matchId}:${ball.innings}:${ball.seq}`;

    if (this.inFlightKeys.has(dedupeKey)) {
      return null;
    }
    this.inFlightKeys.add(dedupeKey);

    try {
      const existing = await prisma.ballCommentary.findUnique({
        where: {
          matchId_seq: { matchId, seq: ball.seq },
        },
      });
      if (existing) {
        return null;
      }

      if (this.redis) {
        const acquired = await this.redis
          .set(`krikbuzz:commentary:dedupe:${dedupeKey}`, '1', 'PX', 60_000, 'NX')
          .catch(() => 'OK');
        if (acquired !== 'OK') {
          return null;
        }
      }

      let text: string;
      let source: CommentarySource;

      const providerConfigured =
        this.hasExplicitAiProvider ||
        isFeatureProviderConfigured(settings.commentaryProvider, 'COMMENTARY');

      if (!providerConfigured || this.isInQuotaCooldown()) {
        text = buildDeterministicCommentary(ball, eventType);
        source = 'DETERMINISTIC_FALLBACK';
      } else {
        try {
          const prompt = await buildBallCommentaryPrompt(matchId, ball, eventType);
          const generated = await this.aiProvider.generateText({
            systemPrompt: COMMENTARY_SYSTEM_PROMPT,
            prompt,
            temperature: 0.5,
            responseMimeType: 'text/plain',
            timeoutMs: 8000,
            feature: 'COMMENTARY',
            provider: settings.commentaryProvider,
            model: settings.commentaryModel,
            matchId,
          });
          const normalized = generated.replace(/\s+/g, ' ').trim().slice(0, 280);
          if (!normalized) {
            text = buildDeterministicCommentary(ball, eventType);
            source = 'DETERMINISTIC_FALLBACK';
          } else {
            this.quotaCooldownUntilMs = 0;
            text = normalized;
            source = 'AI_GENERATED';
          }
        } catch (error) {
          if (isQuotaExceededError(error) && this.quotaCooldownMs > 0) {
            this.quotaCooldownUntilMs = Date.now() + this.quotaCooldownMs;
          }
          text = buildDeterministicCommentary(ball, eventType);
          source = 'DETERMINISTIC_FALLBACK';
        }
      }

      try {
        const saved = await prisma.ballCommentary.create({
          data: {
            matchId,
            seq: ball.seq,
            text,
            source,
          },
        });

        const dto: BallCommentaryDto = {
          id: saved.id,
          matchId: saved.matchId,
          seq: saved.seq,
          text: saved.text,
          source: saved.source as CommentarySource,
          createdAt: saved.createdAt.toISOString(),
        };

        if (this.publisher) {
          await this.publisher.publish(matchId, {
            type: 'commentary',
            matchId,
            seq: ball.seq,
            commentary: dto,
          });
        }

        if (
          this.voiceCommentaryService &&
          settings.masterEnabled &&
          settings.commentaryEnabled &&
          settings.voiceEnabled &&
          (!this.requireActiveViewers ||
            (await this.aiControlService.viewerRegistry.hasActiveViewersShared(
              matchId,
            )))
        ) {
          void this.voiceCommentaryService
            .handleCommentaryGenerated({
              matchId,
              innings: ball.innings,
              seq: ball.seq,
              text: dto.text,
              eventType,
              isAiGenerated: dto.source === 'AI_GENERATED',
              providerId: settings.ttsProvider,
              model: settings.ttsModel,
              voiceName: settings.ttsVoice,
              languageCode: settings.ttsLanguage,
            })
            .catch(() => undefined);
        }

        return dto;
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          // Commentary for this (matchId, seq) already exists; skip duplicate broadcast.
          return null;
        }
        throw error;
      }
    } finally {
      this.inFlightKeys.delete(dedupeKey);
    }
  }

  async close(): Promise<void> {
    if (this.redis) {
      await this.redis.quit().catch(() => undefined);
    }
  }
}
