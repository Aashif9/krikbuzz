import { env } from '../config/env';
import { AppError } from '../utils/errors';

export interface ModerationDecision {
  allowed: boolean;
  reason?: string;
}

export interface ChatModerationOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

const MODERATION_TIMEOUT_MS = 5000;

export async function moderateChatMessage(
  text: string,
  options: ChatModerationOptions = {},
): Promise<ModerationDecision> {
  const apiKey = options.apiKey ?? env.geminiApiKey;
  if (!apiKey) {
    // Fail closed: never silently approve messages if moderation is unconfigured.
    throw new AppError(503, 'Chat moderation service is temporarily unavailable');
  }

  const model = options.model ?? env.geminiModel;
  const timeoutMs = options.timeoutMs ?? MODERATION_TIMEOUT_MS;
  const fetchFn = options.fetchFn ?? fetch;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  let response: Response;
  try {
    response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: [
                  'You are a strict content moderator for a live cricket fan chat.',
                  'Classify whether the following message is safe to display.',
                  'Block hate speech, slurs, harassment, threats, explicit sexual content, or severe profanity/abuse.',
                  'Allow normal cricket banter and excitement.',
                  'Respond with JSON only: {"allowed": boolean, "reason": string}.',
                  `Message: ${JSON.stringify(text)}`,
                ].join('\n'),
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
        },
      }),
    });
  } catch (error) {
    console.error('Chat moderation request failed:', error);
    throw new AppError(503, 'Chat moderation service is temporarily unavailable');
  }

  if (!response.ok) {
    console.error(`Chat moderation provider returned HTTP ${response.status}`);
    throw new AppError(503, 'Chat moderation service is temporarily unavailable');
  }

  let payload: {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    throw new AppError(503, 'Chat moderation service is temporarily unavailable');
  }

  const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new AppError(503, 'Chat moderation service is temporarily unavailable');
  }

  let decision: unknown;
  try {
    decision = JSON.parse(rawText);
  } catch {
    throw new AppError(503, 'Chat moderation service is temporarily unavailable');
  }

  if (
    typeof decision !== 'object' ||
    decision === null ||
    typeof (decision as ModerationDecision).allowed !== 'boolean'
  ) {
    throw new AppError(503, 'Chat moderation service is temporarily unavailable');
  }

  return decision as ModerationDecision;
}
