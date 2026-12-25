import type { VoiceCommentaryAudioFormat } from '@krikbuzz/types';
import { env } from '../config/env';
import { AppError } from '../utils/errors';

export interface TtsSynthesizeRequest {
  text: string;
  voiceName?: string;
  languageCode?: string;
  audioFormat?: VoiceCommentaryAudioFormat;
  timeoutMs?: number;
}

export interface TtsSynthesizeResult {
  audio: Buffer;
  mimeType: string;
  audioFormat: VoiceCommentaryAudioFormat;
}

export interface TtsProvider {
  synthesize(request: TtsSynthesizeRequest): Promise<TtsSynthesizeResult>;
}

export interface GoogleCloudTtsProviderOptions {
  apiKey?: string;
  accessToken?: string;
  voiceName?: string;
  languageCode?: string;
  audioFormat?: VoiceCommentaryAudioFormat;
  fetchFn?: typeof fetch;
}

const DEFAULT_TTS_TIMEOUT_MS = 8000;
const GOOGLE_TTS_ENDPOINT = 'https://texttospeech.googleapis.com/v1/text:synthesize';

export function getMimeTypeForAudioFormat(
  format: VoiceCommentaryAudioFormat,
): string {
  switch (format) {
    case 'OGG_OPUS':
      return 'audio/ogg';
    case 'LINEAR16':
      return 'audio/wav';
    case 'MP3':
    default:
      return 'audio/mpeg';
  }
}

export function getExtensionForAudioFormat(
  format: VoiceCommentaryAudioFormat,
): string {
  switch (format) {
    case 'OGG_OPUS':
      return 'ogg';
    case 'LINEAR16':
      return 'wav';
    case 'MP3':
    default:
      return 'mp3';
  }
}

export class GoogleCloudTtsProvider implements TtsProvider {
  private readonly apiKey?: string;
  private readonly accessToken?: string;
  private readonly voiceName: string;
  private readonly languageCode: string;
  private readonly audioFormat: VoiceCommentaryAudioFormat;
  private readonly fetchFn: typeof fetch;

  constructor(options: GoogleCloudTtsProviderOptions = {}) {
    this.apiKey = options.apiKey ?? env.googleTtsApiKey;
    this.accessToken = options.accessToken ?? env.googleTtsAccessToken;
    this.voiceName = options.voiceName ?? env.googleTtsVoice;
    this.languageCode = options.languageCode ?? env.googleTtsLanguage;
    this.audioFormat = options.audioFormat ?? env.googleTtsAudioFormat;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async synthesize(request: TtsSynthesizeRequest): Promise<TtsSynthesizeResult> {
    if (!this.apiKey && !this.accessToken) {
      throw new AppError(503, 'Text-to-Speech provider is not configured');
    }

    const audioFormat = request.audioFormat ?? this.audioFormat;
    const voiceName = request.voiceName ?? this.voiceName;
    const languageCode = request.languageCode ?? this.languageCode;
    const timeoutMs = request.timeoutMs ?? DEFAULT_TTS_TIMEOUT_MS;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    } else if (this.apiKey) {
      headers['x-goog-api-key'] = this.apiKey;
    }

    let response: Response;
    try {
      response = await this.fetchFn(GOOGLE_TTS_ENDPOINT, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          input: { text: request.text },
          voice: {
            languageCode,
            name: voiceName,
          },
          audioConfig: {
            audioEncoding: audioFormat,
          },
        }),
      });
    } catch (error) {
      throw new AppError(
        503,
        error instanceof Error ? error.message : 'TTS request failed',
      );
    }

    if (!response.ok) {
      throw new AppError(503, `TTS provider returned HTTP ${response.status}`);
    }

    let payload: { audioContent?: string };
    try {
      payload = (await response.json()) as { audioContent?: string };
    } catch {
      throw new AppError(503, 'TTS provider returned invalid JSON');
    }

    if (!payload.audioContent) {
      throw new AppError(503, 'TTS provider returned empty audio');
    }

    return {
      audio: Buffer.from(payload.audioContent, 'base64'),
      mimeType: getMimeTypeForAudioFormat(audioFormat),
      audioFormat,
    };
  }
}

export function createDefaultTtsProvider(): TtsProvider {
  return new GoogleCloudTtsProvider();
}
