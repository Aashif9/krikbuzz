import type { ChatMessageDto } from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/errors';
import {
  sharedAiControlService,
  type AiControlService,
} from './aiControl.service';
import {
  moderateChatMessage,
  type ModerationDecision,
} from './chatModeration.service';
import type { BallEventPublisher } from './eventPublisher.service';
import type { SlidingWindowRateLimiter } from './rateLimiter.service';

export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export interface SendChatDependencies {
  rateLimiter: SlidingWindowRateLimiter;
  publisher?: BallEventPublisher;
  moderateFn?: (text: string) => Promise<ModerationDecision>;
  aiControlService?: AiControlService;
}

export async function sendChatMessage(
  userId: string,
  matchId: string,
  text: string,
  deps: SendChatDependencies,
): Promise<ChatMessageDto> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const rateResult = await deps.rateLimiter.consume(
    `chat:${userId}`,
    CHAT_RATE_LIMIT_MAX,
    CHAT_RATE_LIMIT_WINDOW_MS,
  );

  if (!rateResult.allowed) {
    throw new AppError(
      429,
      `Rate limit exceeded. Maximum ${CHAT_RATE_LIMIT_MAX} messages per 10 seconds.`,
    );
  }

  const aiControlService = deps.aiControlService ?? sharedAiControlService;
  const settings = await aiControlService.getSettings();
  const moderationActive =
    settings.masterEnabled && settings.chatModerationEnabled;

  if (!moderationActive) {
    if (!settings.allowUnmoderatedChat) {
      throw new AppError(
        503,
        'Fan chat is currently paused while AI moderation is disabled',
      );
    }
  } else {
    const moderate = deps.moderateFn ?? moderateChatMessage;
    const decision = await moderate(text);

    if (!decision.allowed) {
      throw new AppError(422, 'Message blocked by content moderation');
    }
  }

  const created = await prisma.chatMessage.create({
    data: {
      userId,
      matchId,
      text,
    },
    include: {
      user: {
        select: { name: true },
      },
    },
  });

  const messageDto: ChatMessageDto = {
    id: created.id,
    userId: created.userId,
    userName: created.user.name,
    matchId: created.matchId,
    text: created.text,
    createdAt: created.createdAt.toISOString(),
  };

  if (deps.publisher) {
    await deps.publisher.publish(matchId, {
      type: 'chat',
      matchId,
      message: messageDto,
    });
  }

  return messageDto;
}

export async function listRecentChatMessages(
  matchId: string,
  limit = 50,
): Promise<ChatMessageDto[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const rows = await prisma.chatMessage.findMany({
    where: { matchId },
    include: {
      user: {
        select: { name: true },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  return rows.reverse().map((row) => ({
    id: row.id,
    userId: row.userId,
    userName: row.user.name,
    matchId: row.matchId,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  }));
}
