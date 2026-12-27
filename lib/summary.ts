/**
 * Pure UI state and presentation helpers for the room catch-up card.
 *
 * Kept free of React/DOM imports so the request, rendering and audio states can
 * be tested with the repository's existing Vitest setup.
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

export interface SummaryUiState {
  summary: SummaryData | null;
  loading: boolean;
  error: string;
  audioLoading: boolean;
  audioError: string;
  audioUrl: string | null;
}

export const initialSummaryUiState: SummaryUiState = {
  summary: null,
  loading: false,
  error: '',
  audioLoading: false,
  audioError: '',
  audioUrl: null,
};

export type SummaryUiAction =
  | { type: 'request-start' }
  | { type: 'request-success'; summary: SummaryData }
  | { type: 'request-error'; message: string }
  | { type: 'audio-start' }
  | { type: 'audio-success'; audioUrl: string }
  | { type: 'audio-error'; message: string }
  | { type: 'reset' };

export function summaryUiReducer(
  state: SummaryUiState,
  action: SummaryUiAction,
): SummaryUiState {
  switch (action.type) {
    case 'request-start':
      return { ...state, loading: true, error: '' };
    case 'request-success': {
      const sameSummary = state.summary?.summaryId === action.summary.summaryId;
      return {
        summary: action.summary,
        loading: false,
        error: '',
        audioLoading: false,
        audioError: '',
        audioUrl: sameSummary ? state.audioUrl : null,
      };
    }
    case 'request-error':
      return { ...state, loading: false, error: action.message };
    case 'audio-start':
      return { ...state, audioLoading: true, audioError: '' };
    case 'audio-success':
      return {
        ...state,
        audioLoading: false,
        audioError: '',
        audioUrl: action.audioUrl,
      };
    case 'audio-error':
      return { ...state, audioLoading: false, audioError: action.message };
    case 'reset':
      return initialSummaryUiState;
  }
}

export function canRequestSummary(state: SummaryUiState): boolean {
  return !state.loading;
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
  if (state.audioLoading) {
    return 'Generating audio…';
  }
  if (state.audioError) {
    return 'Retry audio';
  }
  if (state.audioUrl) {
    return 'Play Summary';
  }
  return 'Play Summary';
}

export function summaryHasRetry(state: SummaryUiState): boolean {
  return state.audioError.length > 0 && state.summary !== null;
}

export function summaryLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line, index, lines) => line.length > 0 || (index > 0 && index < lines.length - 1));
}
