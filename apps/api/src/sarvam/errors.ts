import { AppError } from '../errors/app-error.js';

export const SARVAM_NOT_CONFIGURED = 'SARVAM_NOT_CONFIGURED';

export class SarvamProviderError extends AppError {
  readonly providerErrorCode: string | null;
  readonly rawStatus: number | null;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    providerErrorCode: string | null = null,
    rawStatus: number | null = null,
  ) {
    super(statusCode, code, message);
    this.name = 'SarvamProviderError';
    this.providerErrorCode = providerErrorCode;
    this.rawStatus = rawStatus;
  }
}

export function sarvamNotConfigured(): SarvamProviderError {
  return new SarvamProviderError(
    503,
    SARVAM_NOT_CONFIGURED,
    'Sarvam AI is not configured. Set SARVAM_API_KEY in the backend environment.',
  );
}

export function mapProviderError(
  error: unknown,
): SarvamProviderError {
  // If it is already one of our controlled errors, re-throw as-is instead of
  // re-mapping it as a provider error (e.g. empty audio from TTS).
  if (error instanceof AppError) {
    return error as SarvamProviderError;
  }

  const sarvamError = error as { statusCode?: number; code?: string; message?: string };

  const statusCode = sarvamError.statusCode ?? 500;
  const providerErrorCode = sarvamError.code ?? null;
  const rawStatus = sarvamError.statusCode ?? null;

  // Authentication / configuration failures are never retried and never safe to
  // expose as anything other than a clear provider error.
  if (statusCode === 401 || statusCode === 403) {
    return new SarvamProviderError(
      statusCode,
      'SARVAM_AUTH_FAILED',
      'Sarvam API authentication failed. Check SARVAM_API_KEY.',
      providerErrorCode,
      rawStatus,
    );
  }

  // Insufficient credits.
  if (statusCode === 402) {
    return new SarvamProviderError(
      402,
      'SARVAM_INSUFFICIENT_CREDITS',
      'Sarvam API credits are insufficient.',
      providerErrorCode,
      rawStatus,
    );
  }

  // Invalid request from the caller.
  if (statusCode === 400) {
    return new SarvamProviderError(
      400,
      'SARVAM_INVALID_REQUEST',
      sarvamError.message ?? 'Sarvam API rejected the request.',
      providerErrorCode,
      rawStatus,
    );
  }

  // Payload too large (e.g. audio over the limit or text over the character limit).
  if (statusCode === 413) {
    return new SarvamProviderError(
      413,
      'SARVAM_PAYLOAD_TOO_LARGE',
      'Sarvam API request payload is too large.',
      providerErrorCode,
      rawStatus,
    );
  }

  // Provider rate limit.
  if (statusCode === 429) {
    return new SarvamProviderError(
      429,
      'SARVAM_RATE_LIMITED',
      'Sarvam API rate limit exceeded.',
      providerErrorCode,
      rawStatus,
    );
  }

  // Provider unavailable / server error.
  if (statusCode >= 500) {
    return new SarvamProviderError(
      502,
      'SARVAM_UNAVAILABLE',
      'Sarvam API is temporarily unavailable.',
      providerErrorCode,
      rawStatus,
    );
  }

  // SDK timeout / network.
  if (error instanceof Error && error.name === 'SarvamAITimeoutError') {
    return new SarvamProviderError(
      504,
      'SARVAM_TIMEOUT',
      'Sarvam API request timed out.',
      providerErrorCode,
      rawStatus,
    );
  }

  return new SarvamProviderError(
    statusCode,
    'SARVAM_ERROR',
    sarvamError.message ?? 'An unexpected Sarvam API error occurred.',
    providerErrorCode,
    rawStatus,
  );
}
