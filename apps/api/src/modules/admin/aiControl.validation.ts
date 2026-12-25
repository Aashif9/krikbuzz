import { z } from 'zod';

const aiProviderEnum = z.enum(['GEMINI', 'GROQ', 'OPENROUTER', 'BEDROCK']);
const ttsProviderEnum = z.enum(['GOOGLE_TTS']);

export const updateAiSettingsSchema = z
  .object({
    masterEnabled: z.boolean().optional(),
    commentaryEnabled: z.boolean().optional(),
    commentaryProvider: aiProviderEnum.optional(),
    commentaryModel: z.string().trim().min(1).max(120).optional(),
    askMatchEnabled: z.boolean().optional(),
    askMatchProvider: aiProviderEnum.optional(),
    askMatchModel: z.string().trim().min(1).max(120).optional(),
    chatModerationEnabled: z.boolean().optional(),
    allowUnmoderatedChat: z.boolean().optional(),
    moderationProvider: aiProviderEnum.optional(),
    moderationModel: z.string().trim().min(1).max(120).optional(),
    voiceEnabled: z.boolean().optional(),
    ttsProvider: ttsProviderEnum.optional(),
    ttsVoice: z.string().trim().min(1).max(120).optional(),
    ttsLanguage: z.string().trim().min(2).max(20).optional(),
  })
  .strict();
