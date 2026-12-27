import type { AiProviderId } from '@krikbuzz/types';
import { AppError } from '../utils/errors';
import { logger } from '../utils/logger';
import {
  sharedAiControlService,
  type AiControlService,
} from './aiControl.service';
import {
  GeminiAiProvider,
  RoutingAiProvider,
  type AiProvider,
} from './aiProvider.service';
import {
  sharedAiWorkloadManager,
  type AiWorkloadManager,
} from './aiWorkloadManager.service';

export interface ModerationDecision {
  allowed: boolean;
  reason?: string;
}

export interface ChatModerationOptions {
  apiKey?: string;
  provider?: AiProviderId;
  model?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  workloadManager?: AiWorkloadManager;
  aiProvider?: AiProvider;
  aiControlService?: AiControlService;
}

const MODERATION_TIMEOUT_MS = 12000;

export async function moderateChatMessage(
  text: string,
  options: ChatModerationOptions = {},
): Promise<ModerationDecision> {
  const aiControlService = options.aiControlService ?? sharedAiControlService;
  const settings = await aiControlService.getSettings();

  if (!options.apiKey && !options.aiProvider) {
    if (!settings.masterEnabled || !settings.chatModerationEnabled) {
      throw new AppError(
        503,
        'Chat moderation is disabled by administrator',
      );
    }
  }

  const providerId: AiProviderId =
    options.provider ?? (options.apiKey ? 'GEMINI' : settings.moderationProvider);
  const model = options.model ?? settings.moderationModel;
  const timeoutMs = options.timeoutMs ?? MODERATION_TIMEOUT_MS;
  const workloadManager = options.workloadManager ?? sharedAiWorkloadManager;

  const aiProvider: AiProvider =
    options.aiProvider ??
    (options.apiKey !== undefined || options.fetchFn !== undefined
      ? new GeminiAiProvider({
          apiKey: options.apiKey,
          model,
          fetchFn: options.fetchFn,
          workloadManager,
        })
      : new RoutingAiProvider({ workloadManager }));

  const prompt = [
    'You are a strict content moderator for a live cricket fan chat.',
    'Classify whether the following message is safe to display.',
    'Block hate speech, slurs, harassment, threats, explicit sexual content, or severe profanity/abuse.',
    'Allow normal cricket banter and excitement.',
    'Respond with JSON only: {"allowed": boolean, "reason": string}.',
    `Message: ${JSON.stringify(text)}`,
  ].join('\n');

  try {
    const rawText = await aiProvider.generateText({
      prompt,
      temperature: 0,
      responseMimeType: 'application/json',
      timeoutMs,
      feature: 'CHAT_MODERATION',
      provider: providerId,
      model,
    });

    let decision: unknown;
    try {
      const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      decision = JSON.parse(cleaned);
    } catch {
      logger.warn({ rawText }, 'Chat moderation returned non-JSON output');
      throw new AppError(503, 'Chat moderation service is temporarily unavailable');
    }

    if (
      typeof decision !== 'object' ||
      decision === null ||
      typeof (decision as ModerationDecision).allowed !== 'boolean'
    ) {
      logger.warn({ decision }, 'Chat moderation returned invalid decision shape');
      throw new AppError(503, 'Chat moderation service is temporarily unavailable');
    }

    return decision as ModerationDecision;
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 422) {
      throw error;
    }
    logger.warn({ err: error }, 'Chat moderation failed');
    throw new AppError(503, 'Chat moderation service is temporarily unavailable');
  }
}
