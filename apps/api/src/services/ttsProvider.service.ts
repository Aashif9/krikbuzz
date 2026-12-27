import type { TtsProviderId, VoiceCommentaryAudioFormat } from '@krikbuzz/types';
import { env } from '../config/env';
import { AppError } from '../utils/errors';

export interface TtsSynthesizeRequest {
  text: string;
  model?: string;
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
  readonly providerId: TtsProviderId;
  isConfigured(): boolean;
  synthesize(request: TtsSynthesizeRequest): Promise<TtsSynthesizeResult>;
}

export interface GoogleCloudTtsProviderOptions {
  apiKey?: string;
  accessToken?: string;
  apiUrl?: string;
  voiceName?: string;
  languageCode?: string;
  audioFormat?: VoiceCommentaryAudioFormat;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface OpenAiCompatibleTtsProviderOptions {
  providerId?: 'OPENAI_COMPATIBLE' | 'CUSTOM_HTTP';
  apiKey?: string;
  apiUrl?: string;
  model?: string;
  voiceName?: string;
  audioFormat?: VoiceCommentaryAudioFormat;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

const GOOGLE_TTS_ENDPOINT = 'https://texttospeech.googleapis.com/v1/text:synthesize';
const MIN_AUDIO_BYTES = 128;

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

export function validateAudioBuffer(
  buffer: Buffer,
  format: VoiceCommentaryAudioFormat,
): boolean {
  if (!Buffer.isBuffer(buffer) || buffer.length < MIN_AUDIO_BYTES) {
    return false;
  }

  if (format === 'LINEAR16') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WAVE'
    );
  }

  if (format === 'OGG_OPUS') {
    return buffer.subarray(0, 4).toString('ascii') === 'OggS';
  }

  // MP3: either ID3 tag or MPEG audio frame sync (11 set bits)
  const hasId3 = buffer.subarray(0, 3).toString('ascii') === 'ID3';
  const hasMpegSync = buffer[0] === 0xff && (buffer[1]! & 0xe0) === 0xe0;
  return hasId3 || hasMpegSync;
}

export class GoogleCloudTtsProvider implements TtsProvider {
  readonly providerId: TtsProviderId = 'GOOGLE_TTS';
  private readonly apiKey?: string;
  private readonly accessToken?: string;
  private readonly apiUrl: string;
  private readonly voiceName: string;
  private readonly languageCode: string;
  private readonly audioFormat: VoiceCommentaryAudioFormat;
  private readonly defaultTimeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: GoogleCloudTtsProviderOptions = {}) {
    this.apiKey = options.apiKey ?? env.googleTtsApiKey;
    this.accessToken = options.accessToken ?? env.googleTtsAccessToken;
    this.apiUrl = options.apiUrl ?? env.ttsApiUrl ?? GOOGLE_TTS_ENDPOINT;
    this.voiceName = options.voiceName ?? env.ttsVoice;
    this.languageCode = options.languageCode ?? env.googleTtsLanguage;
    this.audioFormat = options.audioFormat ?? env.googleTtsAudioFormat;
    this.defaultTimeoutMs = options.timeoutMs ?? env.ttsTimeoutMs;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey || this.accessToken);
  }

  async synthesize(request: TtsSynthesizeRequest): Promise<TtsSynthesizeResult> {
    if (!this.isConfigured()) {
      throw new AppError(503, 'Text-to-Speech provider is not configured');
    }

    const audioFormat = request.audioFormat ?? this.audioFormat;
    const voiceName = request.voiceName ?? this.voiceName;
    const languageCode = request.languageCode ?? this.languageCode;
    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;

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
      response = await this.fetchFn(this.apiUrl, {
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

    const audio = Buffer.from(payload.audioContent, 'base64');
    if (!validateAudioBuffer(audio, audioFormat)) {
      throw new AppError(503, 'TTS provider returned invalid audio payload');
    }

    return {
      audio,
      mimeType: getMimeTypeForAudioFormat(audioFormat),
      audioFormat,
    };
  }
}

export class OpenAiCompatibleTtsProvider implements TtsProvider {
  readonly providerId: TtsProviderId;
  private readonly apiKey?: string;
  private readonly apiUrl?: string;
  private readonly model: string;
  private readonly voiceName: string;
  private readonly audioFormat: VoiceCommentaryAudioFormat;
  private readonly defaultTimeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: OpenAiCompatibleTtsProviderOptions = {}) {
    this.providerId = options.providerId ?? 'OPENAI_COMPATIBLE';
    this.apiKey = options.apiKey ?? env.ttsApiKey;
    this.apiUrl = options.apiUrl ?? env.ttsApiUrl;
    this.model = options.model ?? env.ttsModel;
    this.voiceName = options.voiceName ?? env.ttsVoice;
    this.audioFormat = options.audioFormat ?? env.googleTtsAudioFormat;
    this.defaultTimeoutMs = options.timeoutMs ?? env.ttsTimeoutMs;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  isConfigured(): boolean {
    if (this.providerId === 'CUSTOM_HTTP') {
      return Boolean(this.apiUrl);
    }
    return Boolean(this.apiKey && this.apiUrl);
  }

  async synthesize(request: TtsSynthesizeRequest): Promise<TtsSynthesizeResult> {
    if (!this.isConfigured() || !this.apiUrl) {
      throw new AppError(503, 'Text-to-Speech provider is not configured');
    }

    const audioFormat = request.audioFormat ?? this.audioFormat;
    const responseFormat =
      audioFormat === 'LINEAR16' ? 'wav' : audioFormat === 'OGG_OPUS' ? 'opus' : 'mp3';
    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }

    let response: Response;
    try {
      response = await this.fetchFn(this.apiUrl, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model: request.model ?? this.model,
          input: request.text,
          voice: request.voiceName ?? this.voiceName,
          response_format: responseFormat,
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

    const audio = Buffer.from(await response.arrayBuffer());
    if (!validateAudioBuffer(audio, audioFormat)) {
      throw new AppError(503, 'TTS provider returned invalid audio payload');
    }

    return {
      audio,
      mimeType: getMimeTypeForAudioFormat(audioFormat),
      audioFormat,
    };
  }
}

export function createDefaultTtsProvider(
  providerId: TtsProviderId = env.ttsProvider,
): TtsProvider {
  if (providerId === 'OPENAI_COMPATIBLE' || providerId === 'CUSTOM_HTTP') {
    return new OpenAiCompatibleTtsProvider({ providerId });
  }
  return new GoogleCloudTtsProvider();
}
