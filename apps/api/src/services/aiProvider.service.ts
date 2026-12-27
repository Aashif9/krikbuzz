import type { AiProviderCatalogEntry, AiProviderId } from '@krikbuzz/types';
import { env } from '../config/env';
import { AppError } from '../utils/errors';
import {
  AiProviderCallError,
  isTransientHttpStatus,
  sharedAiWorkloadManager,
  type AiFeature,
  type AiWorkloadManager,
} from './aiWorkloadManager.service';

export interface AiGenerateRequest {
  prompt: string;
  systemPrompt?: string;
  temperature?: number;
  responseMimeType?: 'text/plain' | 'application/json';
  timeoutMs?: number;
  feature?: AiFeature;
  provider?: AiProviderId;
  model?: string;
  matchId?: string;
}

export interface AiProvider {
  generateText(request: AiGenerateRequest): Promise<string>;
}

export interface GeminiProviderOptions {
  apiKey?: string;
  model?: string;
  fetchFn?: typeof fetch;
  workloadManager?: AiWorkloadManager;
}

export interface OpenAiCompatibleProviderOptions {
  apiKey?: string;
  model?: string;
  endpoint: string;
  providerName: string;
  extraHeaders?: Record<string, string>;
  fetchFn?: typeof fetch;
  workloadManager?: AiWorkloadManager;
}

export interface BedrockProviderOptions {
  apiKey?: string;
  region?: string;
  model?: string;
  fetchFn?: typeof fetch;
  workloadManager?: AiWorkloadManager;
}

const DEFAULT_TIMEOUT_MS = 10000;

function uniqueModels(models: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const m of models) {
    const trimmed = m?.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

export function getProviderCatalog(): AiProviderCatalogEntry[] {
  return [
    {
      id: 'GEMINI',
      name: 'Google Gemini',
      configured: Boolean(
        env.geminiApiKey ||
          env.geminiCommentaryApiKey ||
          env.geminiChatModerationApiKey ||
          env.geminiAskMatchApiKey,
      ),
      models: uniqueModels([
        env.geminiModel,
        env.geminiCommentaryModel,
        env.geminiAskMatchModel,
        env.geminiChatModerationModel,
        'gemini-3.5-flash-lite',
        'gemini-2.5-flash',
        'gemini-2.5-flash-lite',
        'gemini-2.0-flash',
      ]),
    },
    {
      id: 'GROQ',
      name: 'Groq',
      configured: Boolean(env.groqApiKey),
      models: uniqueModels([
        env.groqModel,
        'llama-3.3-70b-versatile',
        'llama-3.1-8b-instant',
        'mixtral-8x7b-32768',
        'gemma2-9b-it',
      ]),
    },
    {
      id: 'OPENROUTER',
      name: 'OpenRouter',
      configured: Boolean(env.openrouterApiKey),
      models: uniqueModels([
        env.openrouterModel,
        'google/gemini-2.0-flash-001',
        'meta-llama/llama-3.3-70b-instruct',
        'anthropic/claude-3.5-haiku',
        'openai/gpt-4o-mini',
      ]),
    },
    {
      id: 'BEDROCK',
      name: 'AWS Bedrock',
      configured: Boolean(env.bedrockApiKey && env.bedrockRegion),
      models: uniqueModels([
        env.bedrockModel,
        'anthropic.claude-3-5-haiku-20241022-v1:0',
        'amazon.nova-lite-v1:0',
        'meta.llama3-3-70b-instruct-v1:0',
      ]),
    },
  ];
}

export function isProviderConfigured(providerId: AiProviderId): boolean {
  return getProviderCatalog().some((p) => p.id === providerId && p.configured);
}

export function isFeatureProviderConfigured(
  providerId: AiProviderId,
  feature: AiFeature,
): boolean {
  if (providerId !== 'GEMINI') {
    return isProviderConfigured(providerId);
  }
  switch (feature) {
    case 'CHAT_MODERATION':
      return Boolean(env.geminiChatModerationApiKey ?? env.geminiApiKey);
    case 'ASK_MATCH':
      return Boolean(env.geminiAskMatchApiKey ?? env.geminiApiKey);
    case 'COMMENTARY':
    case 'SUMMARY':
      return Boolean(env.geminiCommentaryApiKey ?? env.geminiApiKey);
  }
}

export function isValidProviderModel(
  providerId: AiProviderId,
  model: string,
): boolean {
  const entry = getProviderCatalog().find((p) => p.id === providerId);
  if (!entry) return false;
  return entry.models.includes(model);
}

export class GeminiAiProvider implements AiProvider {
  private readonly apiKey?: string;
  private readonly hasExplicitApiKey: boolean;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;
  private readonly workloadManager: AiWorkloadManager;

  constructor(options: GeminiProviderOptions = {}) {
    this.hasExplicitApiKey = options.apiKey !== undefined;
    this.apiKey = options.apiKey ?? env.geminiApiKey;
    this.model = options.model ?? env.geminiModel;
    this.fetchFn = options.fetchFn ?? fetch;
    this.workloadManager = options.workloadManager ?? sharedAiWorkloadManager;
  }

  private resolveApiKey(feature: AiFeature): string | undefined {
    if (this.hasExplicitApiKey) {
      return this.apiKey;
    }
    switch (feature) {
      case 'CHAT_MODERATION':
        return env.geminiChatModerationApiKey ?? this.apiKey;
      case 'ASK_MATCH':
        return env.geminiAskMatchApiKey ?? this.apiKey;
      case 'COMMENTARY':
      case 'SUMMARY':
        return env.geminiCommentaryApiKey ?? this.apiKey;
    }
  }

  async generateText(request: AiGenerateRequest): Promise<string> {
    const feature: AiFeature = request.feature ?? 'COMMENTARY';
    const apiKey = this.resolveApiKey(feature);
    if (!apiKey) {
      throw new AppError(503, 'AI provider is not configured');
    }

    const model = request.model ?? this.model;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    return this.workloadManager.execute(
      feature,
      model,
      async () => {
        let response: Response;
        try {
          response = await this.fetchFn(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            signal: AbortSignal.timeout(timeoutMs),
            body: JSON.stringify({
              ...(request.systemPrompt
                ? {
                    systemInstruction: {
                      parts: [{ text: request.systemPrompt }],
                    },
                  }
                : {}),
              contents: [
                {
                  role: 'user',
                  parts: [{ text: request.prompt }],
                },
              ],
              generationConfig: {
                temperature: request.temperature ?? 0.2,
                ...(request.responseMimeType
                  ? { responseMimeType: request.responseMimeType }
                  : {}),
              },
            }),
          });
        } catch (error) {
          throw new AiProviderCallError(
            error instanceof Error ? error.message : 'AI provider request failed',
            { retryable: true },
          );
        }

        if (!response.ok) {
          throw new AiProviderCallError(
            `AI provider returned HTTP ${response.status}`,
            {
              httpStatus: response.status,
              retryable: isTransientHttpStatus(response.status),
            },
          );
        }

        let payload: {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        };

        try {
          payload = (await response.json()) as typeof payload;
        } catch {
          throw new AiProviderCallError('AI provider returned invalid JSON', {
            httpStatus: 502,
            retryable: false,
          });
        }

        const text = payload.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (!text) {
          throw new AiProviderCallError('AI provider returned an empty response', {
            httpStatus: 502,
            retryable: false,
          });
        }

        return text;
      },
      { matchId: request.matchId },
    );
  }
}

export class OpenAiCompatibleAiProvider implements AiProvider {
  private readonly apiKey?: string;
  private readonly model: string;
  private readonly endpoint: string;
  private readonly providerName: string;
  private readonly extraHeaders: Record<string, string>;
  private readonly fetchFn: typeof fetch;
  private readonly workloadManager: AiWorkloadManager;

  constructor(options: OpenAiCompatibleProviderOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? '';
    this.endpoint = options.endpoint;
    this.providerName = options.providerName;
    this.extraHeaders = options.extraHeaders ?? {};
    this.fetchFn = options.fetchFn ?? fetch;
    this.workloadManager = options.workloadManager ?? sharedAiWorkloadManager;
  }

  async generateText(request: AiGenerateRequest): Promise<string> {
    if (!this.apiKey) {
      throw new AppError(503, `${this.providerName} provider is not configured`);
    }

    const feature: AiFeature = request.feature ?? 'COMMENTARY';
    const model = request.model ?? this.model;
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const apiKey = this.apiKey;

    const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
    if (request.systemPrompt) {
      messages.push({ role: 'system', content: request.systemPrompt });
    }
    messages.push({ role: 'user', content: request.prompt });

    return this.workloadManager.execute(
      feature,
      model,
      async () => {
        let response: Response;
        try {
          response = await this.fetchFn(this.endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
              ...this.extraHeaders,
            },
            signal: AbortSignal.timeout(timeoutMs),
            body: JSON.stringify({
              model,
              messages,
              temperature: request.temperature ?? 0.2,
              ...(request.responseMimeType === 'application/json'
                ? { response_format: { type: 'json_object' } }
                : {}),
            }),
          });
        } catch (error) {
          throw new AiProviderCallError(
            error instanceof Error
              ? error.message
              : `${this.providerName} request failed`,
            { retryable: true },
          );
        }

        if (!response.ok) {
          throw new AiProviderCallError(
            `${this.providerName} returned HTTP ${response.status}`,
            {
              httpStatus: response.status,
              retryable: isTransientHttpStatus(response.status),
            },
          );
        }

        let payload: {
          choices?: Array<{
            message?: { content?: string };
          }>;
        };

        try {
          payload = (await response.json()) as typeof payload;
        } catch {
          throw new AiProviderCallError(
            `${this.providerName} returned invalid JSON`,
            { httpStatus: 502, retryable: false },
          );
        }

        const text = payload.choices?.[0]?.message?.content?.trim();
        if (!text) {
          throw new AiProviderCallError(
            `${this.providerName} returned an empty response`,
            { httpStatus: 502, retryable: false },
          );
        }

        return text;
      },
      { matchId: request.matchId },
    );
  }
}

export class BedrockAiProvider implements AiProvider {
  private readonly apiKey?: string;
  private readonly region?: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;
  private readonly workloadManager: AiWorkloadManager;

  constructor(options: BedrockProviderOptions = {}) {
    this.apiKey = options.apiKey ?? env.bedrockApiKey;
    this.region = options.region ?? env.bedrockRegion;
    this.model = options.model ?? env.bedrockModel;
    this.fetchFn = options.fetchFn ?? fetch;
    this.workloadManager = options.workloadManager ?? sharedAiWorkloadManager;
  }

  async generateText(request: AiGenerateRequest): Promise<string> {
    if (!this.apiKey || !this.region) {
      throw new AppError(503, 'AWS Bedrock provider is not configured');
    }

    const feature: AiFeature = request.feature ?? 'COMMENTARY';
    const model = request.model ?? this.model;
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const endpoint = `https://bedrock-runtime.${encodeURIComponent(this.region)}.amazonaws.com/model/${encodeURIComponent(model)}/converse`;
    const apiKey = this.apiKey;

    return this.workloadManager.execute(
      feature,
      model,
      async () => {
        let response: Response;
        try {
          response = await this.fetchFn(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            signal: AbortSignal.timeout(timeoutMs),
            body: JSON.stringify({
              ...(request.systemPrompt
                ? { system: [{ text: request.systemPrompt }] }
                : {}),
              messages: [
                {
                  role: 'user',
                  content: [{ text: request.prompt }],
                },
              ],
              inferenceConfig: {
                temperature: request.temperature ?? 0.2,
              },
            }),
          });
        } catch (error) {
          throw new AiProviderCallError(
            error instanceof Error
              ? error.message
              : 'AWS Bedrock request failed',
            { retryable: true },
          );
        }

        if (!response.ok) {
          throw new AiProviderCallError(
            `AWS Bedrock returned HTTP ${response.status}`,
            {
              httpStatus: response.status,
              retryable: isTransientHttpStatus(response.status),
            },
          );
        }

        let payload: {
          output?: {
            message?: {
              content?: Array<{ text?: string }>;
            };
          };
        };

        try {
          payload = (await response.json()) as typeof payload;
        } catch {
          throw new AiProviderCallError('AWS Bedrock returned invalid JSON', {
            httpStatus: 502,
            retryable: false,
          });
        }

        const text = payload.output?.message?.content?.[0]?.text?.trim();
        if (!text) {
          throw new AiProviderCallError(
            'AWS Bedrock returned an empty response',
            { httpStatus: 502, retryable: false },
          );
        }

        return text;
      },
      { matchId: request.matchId },
    );
  }
}

export class RoutingAiProvider implements AiProvider {
  private readonly providers: Record<AiProviderId, AiProvider>;

  constructor(
    options: {
      workloadManager?: AiWorkloadManager;
      fetchFn?: typeof fetch;
    } = {},
  ) {
    const workloadManager = options.workloadManager ?? sharedAiWorkloadManager;
    const fetchFn = options.fetchFn ?? fetch;

    this.providers = {
      GEMINI: new GeminiAiProvider({ workloadManager, fetchFn }),
      GROQ: new OpenAiCompatibleAiProvider({
        apiKey: env.groqApiKey,
        model: env.groqModel,
        endpoint: 'https://api.groq.com/openai/v1/chat/completions',
        providerName: 'Groq',
        workloadManager,
        fetchFn,
      }),
      OPENROUTER: new OpenAiCompatibleAiProvider({
        apiKey: env.openrouterApiKey,
        model: env.openrouterModel,
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        providerName: 'OpenRouter',
        extraHeaders: {
          'HTTP-Referer': env.corsOrigin.split(',')[0]?.trim() || 'http://localhost:3000',
          'X-Title': 'Krikbuzz Live',
        },
        workloadManager,
        fetchFn,
      }),
      BEDROCK: new BedrockAiProvider({ workloadManager, fetchFn }),
    };
  }

  async generateText(request: AiGenerateRequest): Promise<string> {
    const providerId: AiProviderId = request.provider ?? 'GEMINI';
    const provider = this.providers[providerId];
    if (!provider) {
      throw new AppError(400, `Unsupported AI provider: ${providerId}`);
    }
    return provider.generateText(request);
  }
}

export function createDefaultAiProvider(
  workloadManager?: AiWorkloadManager,
): AiProvider {
  return new RoutingAiProvider({ workloadManager });
}
