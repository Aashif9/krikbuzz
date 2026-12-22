import { Prisma } from '@prisma/client';
import type { BallCommentaryDto, BallDto, CommentarySource } from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import { createDefaultAiProvider, type AiProvider } from './aiProvider.service';
import type { BallEventPublisher } from './eventPublisher.service';

export function buildDeterministicCommentary(ball: BallDto): string {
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
  if (ball.runs === 6) {
    return `${prefix} SIX! Clean strike sent sailing over the boundary.`;
  }
  if (ball.runs === 4) {
    return `${prefix} FOUR! Driven crisply to the fence.`;
  }
  if (ball.runs === 0) {
    return `${prefix} Dot ball, tight line from the bowler.`;
  }
  return `${prefix} ${ball.runs} run(s) taken cleanly.`;
}

function buildBallCommentaryPrompt(ball: BallDto): string {
  const ballInput = {
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    runs: ball.runs,
    extras: ball.extras,
    extraType: ball.extraType,
    wicket: ball.wicket,
  };

  return [
    'Write one concise, energetic cricket commentary sentence (max 20 words) for this single delivery.',
    'Do not invent player names, teams, or match totals not present in the JSON.',
    `Ball: ${JSON.stringify(ballInput)}`,
  ].join('\n');
}

export class CommentaryService {
  private readonly aiProvider: AiProvider;
  private readonly publisher?: BallEventPublisher;

  constructor(options: { aiProvider?: AiProvider; publisher?: BallEventPublisher } = {}) {
    this.aiProvider = options.aiProvider ?? createDefaultAiProvider();
    this.publisher = options.publisher;
  }

  async generateAndPublishForBall(
    matchId: string,
    ball: BallDto,
  ): Promise<BallCommentaryDto | null> {
    let text: string;
    let source: CommentarySource;

    try {
      const generated = await this.aiProvider.generateText({
        prompt: buildBallCommentaryPrompt(ball),
        temperature: 0.4,
        responseMimeType: 'text/plain',
        timeoutMs: 4000,
      });
      text = generated.replace(/\s+/g, ' ').slice(0, 240);
      source = 'GEMINI';
    } catch {
      text = buildDeterministicCommentary(ball);
      source = 'FALLBACK';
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
  }
}
