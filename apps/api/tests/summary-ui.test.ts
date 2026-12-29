import { describe, expect, it } from 'vitest';
import {
  canRequestSummary,
  initialSummaryUiState,
  selectedSummary,
  summaryAudioButtonLabel,
  summaryAudioUrl,
  summaryHasRetry,
  summaryLines,
  summaryMeta,
  summaryUiReducer,
  type SummaryData,
} from '../../../lib/summary.js';

function summary(overrides: Partial<SummaryData> = {}): SummaryData {
  return {
    summaryId: 'summary-en',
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

const hindiSummary = () =>
  summary({ summaryId: 'summary-hi', language: 'hi', text: 'पिछले 30 मिनट का सारांश' });

describe('bilingual summary UI state', () => {
  it('starts idle with no summary or audio', () => {
    expect(initialSummaryUiState).toEqual({
      english: null,
      native: null,
      selected: 'native',
      loading: false,
      error: '',
      audioUrls: {},
      audioLoadingId: null,
      audioErrors: {},
    });
    expect(canRequestSummary(initialSummaryUiState)).toBe(true);
    expect(selectedSummary(initialSummaryUiState)).toBeNull();
  });

  it('ignores repeated clicks while a request is in flight', () => {
    const loading = summaryUiReducer(initialSummaryUiState, { type: 'request-start' });
    expect(canRequestSummary(loading)).toBe(false);
    const failed = summaryUiReducer(loading, {
      type: 'request-error',
      message: 'Could not create a summary.',
    });
    expect(failed.loading).toBe(false);
    expect(failed.error).toBe('Could not create a summary.');
    expect(canRequestSummary(failed)).toBe(true);
  });

  it('selects the native variant by default and switches locally without refetching', () => {
    const withBoth = summaryUiReducer(initialSummaryUiState, {
      type: 'request-success',
      english: summary(),
      native: hindiSummary(),
    });
    expect(withBoth.selected).toBe('native');
    expect(selectedSummary(withBoth)?.language).toBe('hi');

    const english = summaryUiReducer(withBoth, { type: 'select-language', selection: 'en' });
    expect(selectedSummary(english)?.language).toBe('en');
    const back = summaryUiReducer(english, { type: 'select-language', selection: 'native' });
    expect(selectedSummary(back)?.language).toBe('hi');
    // Both variants are retained across switches (no new request needed).
    expect(back.english?.summaryId).toBe('summary-en');
    expect(back.native?.summaryId).toBe('summary-hi');
  });

  it('falls back to English when there is no native variant (English listeners / failed translation)', () => {
    const englishOnly = summaryUiReducer(initialSummaryUiState, {
      type: 'request-success',
      english: summary(),
      native: null,
    });
    expect(englishOnly.selected).toBe('en');
    expect(selectedSummary(englishOnly)?.language).toBe('en');
  });

  it('tracks audio per variant so switching never plays stale audio', () => {
    let state = summaryUiReducer(initialSummaryUiState, {
      type: 'request-success',
      english: summary(),
      native: hindiSummary(),
    });
    state = summaryUiReducer(state, { type: 'audio-success', summaryId: 'summary-hi', audioUrl: 'blob:hi' });
    expect(summaryAudioUrl(state, state.native)).toBe('blob:hi');
    expect(summaryAudioUrl(state, state.english)).toBeNull();
    expect(summaryAudioButtonLabel(state)).toBe('Play Summary');

    state = summaryUiReducer(state, { type: 'select-language', selection: 'en' });
    expect(summaryAudioUrl(state, selectedSummary(state))).toBeNull();
    state = summaryUiReducer(state, { type: 'audio-success', summaryId: 'summary-en', audioUrl: 'blob:en' });
    expect(summaryAudioUrl(state, state.english)).toBe('blob:en');
    expect(summaryAudioUrl(state, state.native)).toBe('blob:hi');

    // A fresh pair of summaries drops stale audio URLs.
    const refreshed = summaryUiReducer(state, {
      type: 'request-success',
      english: summary({ summaryId: 'summary-en-2' }),
      native: hindiSummary(),
    });
    expect(refreshed.audioUrls).toEqual({ 'summary-hi': 'blob:hi' });
  });

  it('keeps the summary text when audio loading fails and allows retry per variant', () => {
    let state = summaryUiReducer(initialSummaryUiState, {
      type: 'request-success',
      english: summary(),
      native: hindiSummary(),
    });
    state = summaryUiReducer(state, { type: 'audio-start', summaryId: 'summary-hi' });
    expect(state.audioLoadingId).toBe('summary-hi');
    expect(summaryAudioButtonLabel(state)).toBe('Generating audio…');

    state = summaryUiReducer(state, {
      type: 'audio-error',
      summaryId: 'summary-hi',
      message: 'Sarvam unavailable.',
    });
    expect(summaryHasRetry(state)).toBe(true);
    expect(summaryAudioButtonLabel(state)).toBe('Retry audio');
    expect(selectedSummary(state)?.text).toContain('सारांश');

    // The English variant is unaffected by the Hindi audio failure.
    const english = summaryUiReducer(state, { type: 'select-language', selection: 'en' });
    expect(summaryHasRetry(english)).toBe(false);
    expect(summaryAudioButtonLabel(english)).toBe('Play Summary');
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
  });

  it('splits localized summary text into display lines', () => {
    expect(summaryLines('Line one\n\nLine two\n')).toEqual(['Line one', '', 'Line two']);
    expect(summaryLines('Single line')).toEqual(['Single line']);
  });
});
