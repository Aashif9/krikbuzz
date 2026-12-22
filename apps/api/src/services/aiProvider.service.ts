import { env } from '../config/env';
import { AppError } from '../utils/errors';

export interface AiGenerateRequest {
  prompt: string;
  temperature?: number;
  responseMimeType?: 'text/plain' | 'application/json';
  timeoutMs?: number;
}

export interface AiProvider {
  generateText(request: AiGenerateRequest): Promise<string>;
}

export interface GeminiProviderOptions {
  apiKey?: string;
  model?: string;
  fetchFn?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 5000;

export class GeminiAiProvider implements AiProvider {
  private readonly apiKey?: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: GeminiProviderOptions = {}) {
    this.apiKey = options.apiKey ?? env.geminiApiKey;
    this.model = options.model ?? env.geminiModel;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async generateText(request: AiGenerateRequest): Promise<string> {
    if (!this.apiKey) {
      throw new AppError(503, 'AI provider is not configured');
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    let response: Response;
    try {
      response = await this.fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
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
      console.error('Gemini AI request failed:', error);
      throw new AppError(503, 'AI provider request failed');
    }

    if (!response.ok) {
      console.error(`Gemini AI provider returned HTTP ${response.status}`);
      throw new AppError(503, 'AI provider returned an error');
    }

    let payload: {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    try {
      payload = (await response.json()) as typeof payload;
    } catch {
      throw new AppError(503, 'AI provider returned invalid JSON');
    }

    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) {
      throw new AppError(503, 'AI provider returned an empty response');
    }

    return text;
  }
}

export function createDefaultAiProvider(): AiProvider {
  return new GeminiAiProvider();
}
