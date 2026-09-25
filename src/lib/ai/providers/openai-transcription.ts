import { AiError } from '../types';
import { providerHttpError, toNetworkError } from './shared';

const OPENAI_TRANSCRIPTION_URL =
  'https://api.openai.com/v1/audio/transcriptions';

export interface OpenAiTranscriptionResult {
  text: string;
  language: string | null;
  durationSeconds: number | null;
  inputTokens: number;
  outputTokens: number;
}

interface TranscriptionResponse {
  text?: unknown;
  language?: unknown;
  duration?: unknown;
  usage?: {
    input_tokens?: unknown;
    output_tokens?: unknown;
  };
}

function nonNegativeNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export async function transcribeOpenAiAudio(args: {
  apiKey: string;
  model: string;
  audio: Blob;
  filename: string;
  timeoutMs: number;
}): Promise<OpenAiTranscriptionResult> {
  const body = new FormData();
  body.append('file', args.audio, args.filename);
  body.append('model', args.model);
  body.append('response_format', 'json');

  let response: Response;
  try {
    response = await fetch(OPENAI_TRANSCRIPTION_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${args.apiKey}` },
      body,
      signal: AbortSignal.timeout(args.timeoutMs),
    });
  } catch (error) {
    throw toNetworkError(error);
  }
  if (!response.ok) throw await providerHttpError('OpenAI', response);

  const payload = (await response
    .json()
    .catch(() => null)) as TranscriptionResponse | null;
  const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
  if (!text) {
    throw new AiError('OpenAI returned an empty transcription.', {
      code: 'empty_transcription',
    });
  }

  return {
    text,
    language:
      typeof payload?.language === 'string'
        ? payload.language.slice(0, 32)
        : null,
    durationSeconds: nonNegativeNumber(payload?.duration),
    inputTokens: Math.floor(
      nonNegativeNumber(payload?.usage?.input_tokens) ?? 0
    ),
    outputTokens: Math.floor(
      nonNegativeNumber(payload?.usage?.output_tokens) ?? 0
    ),
  };
}
