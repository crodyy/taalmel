import type { Language } from '../rooms/types.js';

/** One source message as supplied to the summarization model. */
export interface SummaryMessageContext {
  id: string;
  senderId: string;
  senderName: string;
  sourceLanguage: Language;
  text: string;
  timestamp: string;
}

/** Validated structured model output for one room summary. */
export interface StructuredSummary {
  headline: string;
  overview: string;
  keyUpdates: string[];
  decisions: string[];
  actionItems: string[];
  sourceMessageIds: string[];
}

export interface GenerateSummaryResult {
  text: string;
  sourceMessageIds: string[];
  sourceMessageCount: number;
}

/** Validation failure details safe to log: failing field + rule only, never content. */
export interface SummaryInvalidInfo {
  code: string;
  field: string;
  rule: string;
  attempt: number;
}

/** Frontend/API wire shape for a room catch-up summary. */
export interface RoomSummaryResponse {
  summaryId: string;
  language: Language;
  windowMinutes: number;
  text: string;
  sourceMessageCount: number;
  sourceMessageIds: string[];
  generatedAt: string;
  audioReady: boolean;
  cached: boolean;
}
