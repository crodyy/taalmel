import { describe, expect, it } from 'vitest';
import {
  canRequestSummary,
  initialSummaryUiState,
  summaryAudioButtonLabel,
  summaryHasRetry,
  summaryLines,
  summaryMeta,
  summaryUiReducer,
  type SummaryData,
  type SummaryUiState,
} from '../../../lib/summary.js';

function summary(overrides: Partial<SummaryData> = {}): SummaryData {
  return {
    summaryId: 'summary-1',
    language: 'en',
    windowMinutes: 30,
    text: 'Summary of the last 30 minutes\n\nCrew updates\n\nWork is underway.',
    sourceMessageCount: 2,
    sourceMessageIds: ['m1', 'm2'],
    generatedAt: '2026-12-28T10:00:00.000Z',
    audioReady: false,
    cached: false,
    ...overrides,
  };
}

describe('summary UI state', () => {
  it('starts idle with no summary or audio', () => {
    expect(initialSummaryUiState).toEqual({
      summary: null,
      loading: false,
      error: '',
      audioLoading: false,
      audioError: '',
      audioUrl: null,
    });
    expect(canRequestSummary(initialSummaryUiState)).toBe(true);
  });

  it('shows loading and ignores repeated clicks while a request is in flight', () => {
    const loading = summaryUiReducer(initialSummaryUiState, { type: 'request-start' });
    expect(loading.loading).toBe(true);
    expect(loading.error).toBe('');
    expect(canRequestSummary(loading)).toBe(false);

    const failed = summaryUiReducer(loading, {
      type: 'request-error',
      message: 'Could not create a summary.',
    });
    expect(failed.loading).toBe(false);
    expect(failed.error).toBe('Could not create a summary.');
    expect(failed.summary).toBeNull();
    expect(canRequestSummary(failed)).toBe(true);

    const retrying = summaryUiReducer(failed, { type: 'request-start' });
    expect(retrying.loading).toBe(true);
    expect(retrying.error).toBe('');
  });

  it('renders cached and fresh summary metadata including empty source counts', () => {
    expect(summaryMeta(summary({ cached: true }), 'Hindi')).toEqual({
      languageLabel: 'Hindi',
      sourceCountLabel: '2 source messages covered',
      cacheLabel: 'Cached summary',
    });
    expect(summaryMeta(summary({ cached: false, sourceMessageCount: 1 }), 'English')).toEqual({
      languageLabel: 'English',
      sourceCountLabel: '1 source message covered',
      cacheLabel: 'Fresh summary',
    });
    expect(summaryMeta(summary({ sourceMessageCount: 0 }), 'English').sourceCountLabel).toBe(
      '0 source messages covered',
    );
  });

  it('keeps the summary text when audio loading fails and allows retry', () => {
    const withSummary = summaryUiReducer(initialSummaryUiState, {
      type: 'request-success',
      summary: summary(),
    });
    const loadingAudio = summaryUiReducer(withSummary, { type: 'audio-start' });
    expect(loadingAudio.audioLoading).toBe(true);
    expect(summaryAudioButtonLabel(loadingAudio)).toBe('Generating audio…');

    const audioFailed = summaryUiReducer(loadingAudio, {
      type: 'audio-error',
      message: 'Sarvam API is temporarily unavailable.',
    });
    expect(audioFailed.audioLoading).toBe(false);
    expect(audioFailed.audioError).toBe('Sarvam API is temporarily unavailable.');
    expect(audioFailed.summary?.text).toBe(withSummary.summary?.text);
    expect(summaryHasRetry(audioFailed)).toBe(true);
    expect(summaryAudioButtonLabel(audioFailed)).toBe('Retry audio');

    const retried = summaryUiReducer(audioFailed, { type: 'audio-start' });
    expect(retried.audioError).toBe('');
    const ready = summaryUiReducer(retried, {
      type: 'audio-success',
      audioUrl: 'blob:summary-audio',
    });
    expect(ready.audioUrl).toBe('blob:summary-audio');
    expect(summaryHasRetry(ready)).toBe(false);
    expect(summaryAudioButtonLabel(ready)).toBe('Play Summary');
  });

  it('reuses the audio URL for the same summary and clears it for a new summary or language change', () => {
    const withAudio: SummaryUiState = summaryUiReducer(
      summaryUiReducer(initialSummaryUiState, {
        type: 'request-success',
        summary: summary(),
      }),
      { type: 'audio-success', audioUrl: 'blob:old-audio' },
    );

    const sameSummary = summaryUiReducer(withAudio, {
      type: 'request-success',
      summary: summary({ cached: true }),
    });
    expect(sameSummary.audioUrl).toBe('blob:old-audio');
    expect(sameSummary.summary?.cached).toBe(true);

    const newSummary = summaryUiReducer(withAudio, {
      type: 'request-success',
      summary: summary({ summaryId: 'summary-2', language: 'hi' }),
    });
    expect(newSummary.summary?.summaryId).toBe('summary-2');
    expect(newSummary.audioUrl).toBeNull();

    const afterLanguageChange = summaryUiReducer(withAudio, { type: 'reset' });
    expect(afterLanguageChange).toEqual(initialSummaryUiState);
  });

  it('splits localized summary text into display lines', () => {
    expect(summaryLines('Line one\n\nLine two\n')).toEqual(['Line one', '', 'Line two']);
    expect(summaryLines('Single line')).toEqual(['Single line']);
  });
});
