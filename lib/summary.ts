/**
 * Pure UI state and presentation helpers for the room catch-up card.
 *
 * Kept free of React/DOM imports so the request, rendering and audio states can
 * be tested with the repository's existing Vitest setup.
 *
 * The catch-up response carries both variants (canonical English + native
 * translation) from a single request. The native variant is selected by
 * default; switching language is a local state change only — it never
 * triggers another summary request. Audio object URLs are tracked per
 * summary id so English/native playback never goes stale.
 */
export interface SummaryData {
  summaryId: string;
  language: string;
  windowMinutes: number;
  text: string;
  sourceMessageCount: number;
  sourceMessageIds: string[];
  generatedAt: string;
  audioReady: boolean;
  cached: boolean;
}

/** Which variant the card shows: the viewer's native translation or English. */
export type SummarySelection = 'native' | 'en';

export interface SummaryUiState {
  english: SummaryData | null;
  native: SummaryData | null;
  selected: SummarySelection;
  loading: boolean;
  error: string;
  /** Object URLs keyed by summaryId (English and native tracked separately). */
  audioUrls: Record<string, string>;
  /** Summary id whose audio is currently being fetched, if any. */
  audioLoadingId: string | null;
  /** Audio fetch errors keyed by summaryId. */
  audioErrors: Record<string, string>;
}

export const initialSummaryUiState: SummaryUiState = {
  english: null,
  native: null,
  selected: 'native',
  loading: false,
  error: '',
  audioUrls: {},
  audioLoadingId: null,
  audioErrors: {},
};

export type SummaryUiAction =
  | { type: 'request-start' }
  | { type: 'request-success'; english: SummaryData; native: SummaryData | null }
  | { type: 'request-error'; message: string }
  | { type: 'select-language'; selection: SummarySelection }
  | { type: 'audio-start'; summaryId: string }
  | { type: 'audio-success'; summaryId: string; audioUrl: string }
  | { type: 'audio-error'; summaryId: string; message: string }
  | { type: 'reset' };

export function summaryUiReducer(
  state: SummaryUiState,
  action: SummaryUiAction,
): SummaryUiState {
  switch (action.type) {
    case 'request-start':
      return { ...state, loading: true, error: '' };
    case 'request-success': {
      // Native is the default selection whenever a translation exists;
      // English-speaking viewers (native === null) simply show English.
      const keepIds = new Set(
        [action.english.summaryId, action.native?.summaryId].filter(
          (id): id is string => typeof id === 'string',
        ),
      );
      const audioUrls = Object.fromEntries(
        Object.entries(state.audioUrls).filter(([id]) => keepIds.has(id)),
      );
      const audioErrors = Object.fromEntries(
        Object.entries(state.audioErrors).filter(([id]) => keepIds.has(id)),
      );
      return {
        english: action.english,
        native: action.native,
        selected: action.native !== null ? 'native' : 'en',
        loading: false,
        error: '',
        audioUrls,
        audioErrors,
        audioLoadingId:
          state.audioLoadingId !== null && keepIds.has(state.audioLoadingId)
            ? state.audioLoadingId
            : null,
      };
    }
    case 'request-error':
      return { ...state, loading: false, error: action.message };
    case 'select-language':
      // Local-only switch: no refetch, audio state is preserved per variant.
      return { ...state, selected: action.selection };
    case 'audio-start': {
      const audioErrors = { ...state.audioErrors };
      delete audioErrors[action.summaryId];
      return { ...state, audioLoadingId: action.summaryId, audioErrors };
    }
    case 'audio-success':
      return {
        ...state,
        audioLoadingId: state.audioLoadingId === action.summaryId ? null : state.audioLoadingId,
        audioUrls: { ...state.audioUrls, [action.summaryId]: action.audioUrl },
      };
    case 'audio-error':
      return {
        ...state,
        audioLoadingId: state.audioLoadingId === action.summaryId ? null : state.audioLoadingId,
        audioErrors: { ...state.audioErrors, [action.summaryId]: action.message },
      };
    case 'reset':
      return initialSummaryUiState;
  }
}

/** Currently displayed variant (native when selected and available, else English). */
export function selectedSummary(state: SummaryUiState): SummaryData | null {
  if (state.selected === 'native' && state.native !== null) return state.native;
  return state.english;
}

export function canRequestSummary(state: SummaryUiState): boolean {
  return !state.loading;
}

/** Object URL for one specific variant, or null when not fetched yet. */
export function summaryAudioUrl(
  state: SummaryUiState,
  summary: SummaryData | null,
): string | null {
  if (summary === null) return null;
  return state.audioUrls[summary.summaryId] ?? null;
}

export function summaryMeta(
  summary: SummaryData,
  languageName: string,
): {
  languageLabel: string;
  sourceCountLabel: string;
  cacheLabel: string;
} {
  const count = summary.sourceMessageCount;
  return {
    languageLabel: languageName,
    sourceCountLabel: `${String(count)} source ${count === 1 ? 'message' : 'messages'} covered`,
    cacheLabel: summary.cached ? 'Cached summary' : 'Fresh summary',
  };
}

export function summaryAudioButtonLabel(state: SummaryUiState): string {
  const summary = selectedSummary(state);
  if (summary !== null && state.audioLoadingId === summary.summaryId) {
    return 'Generating audio…';
  }
  if (summary !== null && state.audioErrors[summary.summaryId]) {
    return 'Retry audio';
  }
  return 'Play Summary';
}

export function summaryAudioError(state: SummaryUiState): string {
  const summary = selectedSummary(state);
  return summary === null ? '' : (state.audioErrors[summary.summaryId] ?? '');
}

export function summaryHasRetry(state: SummaryUiState): boolean {
  return summaryAudioError(state).length > 0 && selectedSummary(state) !== null;
}

export function summaryLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line, index, lines) => line.length > 0 || (index > 0 && index < lines.length - 1));
}
