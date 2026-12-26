import { AppError } from '../../errors/app-error.js';
import type { SarvamClientPort } from '../client.js';
import type { TranscriptionResult } from '../types.js';
import { mapProviderError } from '../errors.js';
import { SARVAM_MODELS } from '../config.js';

export interface TranscriptionInput {
  /** Raw audio bytes. */
  audio: Buffer;
  /** Original filename (for content-type inference). */
  filename: string;
  /** MIME type of the audio, e.g. `audio/wav`, `audio/mpeg`, `audio/webm`. */
  contentType: string;
  /** Optional keyterms for names, locations, event terminology (max 50). */
  keyterms?: string[];
}

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB conservative upload cap

const ACCEPTED_AUDIO_CONTENT_TYPES = new Set([
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/aac',
  'audio/aiff',
  'audio/x-aiff',
  'audio/ogg',
  'audio/opus',
  'audio/flac',
  'audio/mp4',
  'audio/m4a',
  'audio/amr',
  'audio/webm',
]);

/**
 * Accepted audio file extensions. WebM is accepted only because the SDK docs
 * list WebM as a supported input format; Taalmel does not assume browser
 * WebM recordings work until confirmed by a real API smoke test.
 */
const ACCEPTED_EXTENSIONS = new Set([
  '.wav', '.wave', '.mp3', '.m4a', '.aac', '.aiff', '.ogg', '.opus', '.flac',
  '.mp4', '.amr', '.wma', '.pcm', '.webm',
]);

function validateAudio(input: TranscriptionInput): void {
  if (input.audio.length === 0) {
    throw new AppError(400, 'INVALID_AUDIO', 'Audio file is empty');
  }

  if (input.audio.length > MAX_AUDIO_BYTES) {
    throw new AppError(
      413,
      'AUDIO_TOO_LARGE',
      `Audio exceeds ${Math.round(MAX_AUDIO_BYTES / (1024 * 1024))} MB`,
    );
  }

  const extension = input.filename
    .toLowerCase()
    .slice(input.filename.lastIndexOf('.'));

  if (!ACCEPTED_EXTENSIONS.has(extension)) {
    throw new AppError(400, 'UNSUPPORTED_AUDIO_FORMAT', 'Unsupported audio file extension');
  }

  if (!ACCEPTED_AUDIO_CONTENT_TYPES.has(input.contentType.toLowerCase())) {
    throw new AppError(
      400,
      'UNSUPPORTED_AUDIO_CONTENT_TYPE',
      'Unsupported audio content type',
    );
  }
}

/**
 * Transcribe audio using Saaras v4 in `transcribe` mode.
 *
 * `language_code` is intentionally left unset so Saaras auto-detects the spoken
 * language. The caller's preferred listening language is never used as the
 * source-language code.
 */
export async function transcribeAudio(
  clientPort: SarvamClientPort,
  input: TranscriptionInput,
): Promise<TranscriptionResult> {
  validateAudio(input);

  const request: Parameters<SarvamClientPort['speechToText']['transcribe']>[0] = {
    file: {
      data: input.audio,
      filename: input.filename,
      contentType: input.contentType,
    },
    model: SARVAM_MODELS.transcription,
    mode: 'transcribe',
    // language_code intentionally omitted: Saaras auto-detects the spoken language.
    ...(input.keyterms !== undefined ? { keyterms: input.keyterms } : {}),
  };

  try {
    const response = await clientPort.speechToText.transcribe(request);

    return {
      transcript: response.transcript ?? '',
      languageCode: response.language_code ?? null,
      languageProbability: response.language_probability ?? null,
      providerRequestId: response.request_id ?? null,
    };
  } catch (error) {
    throw mapProviderError(error);
  }
}
