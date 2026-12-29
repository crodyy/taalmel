/** All 11 PDF "voice" languages. Messaging pipeline is a later milestone; coverage must be backend-tested per language (see frontend.md). */
export type Language =
  | "hi" | "bn" | "ta" | "te" | "mr" | "gu"
  | "kn" | "ml" | "pa" | "or" | "en";
export type Role = "organizer" | "volunteer";

export interface Member {
  id: string;
  name: string;
  language: Language;
  role: Role;
  voicePreset?: 'male' | 'female' | null;
  /** ISO membership start, when the server includes it on the self entry. */
  joinedAt?: string;
}

/** Local device profile (Account page). No login/auth yet. */
export interface Profile {
  id: string;
  name: string;
  language: Language;
  role: Role;
}

export type MessageStatus = "pending" | "transcribing" | "sent" | "ready" | "failed";

export type RenditionStatus =
  | "pending"
  | "translating"
  | "synthesizing"
  | "ready"
  | "text_ready"
  | "failed";

export interface Rendition {
  language: Language;
  text: string;
  /** speech audio ready (TTS asset exists; placeholder until the messaging milestone). */
  audioReady: boolean;
  status?: RenditionStatus;
  /** True language of `text` (source language when translation failed → `text_ready`). */
  textLanguage?: Language;
}

export interface RenditionStatusEntry {
  language: Language;
  status: string;
}

export interface Message {
  id: string;
  senderId: string;
  sourceLanguage: Language;
  sourceText: string;
  status: MessageStatus;
  createdAt: number;
  /** original recording stored server-side and playable */
  hasAudio?: boolean;
  /** seconds, when sent via microphone */
  duration?: number;
  renditions: Rendition[];
  /** Sender-only per-language rendition statuses (no other-language text/audio). */
  renditionStatuses?: RenditionStatusEntry[];
  taskId?: string;
}

export type TaskStatus = "draft" | "published" | "closed" | "cancelled";

export interface TaskResponse {
  memberId: string;
  accepted: boolean;
  done: boolean;
}

export interface Task {
  id: string;
  sourceMessageId: string;
  createdBy: string;
  action: string;
  location: string;
  headcount: number;
  status: TaskStatus;
  responses: TaskResponse[];
  /** Original language the task was written in. */
  sourceLanguage: Language;
  /** Language of the displayed `action`/`location` text for this viewer. */
  textLanguage: Language;
  /** True only when the task was translated for this viewer. */
  localized: boolean;
}

export interface RoomState {
  code: string;
  name: string;
  members: Member[];
  messages: Message[];
  tasks: Task[];
  /** Monotonic per-room counter; clients discard states older than the last seen. */
  revision?: number;
  floor?: { memberId: string; expiresAt: string } | null;
  /** Viewer-scoped: true when the room had activity before this member joined. */
  hasPriorActivity?: boolean;
}

export interface RoomSummary {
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

export const LANGUAGES: { value: Language; label: string }[] = [
  { value: "hi", label: "हिन्दी · Hindi" },
  { value: "bn", label: "বাংলা · Bengali" },
  { value: "ta", label: "தமிழ் · Tamil" },
  { value: "te", label: "తెలుగు · Telugu" },
  { value: "mr", label: "मराठी · Marathi" },
  { value: "gu", label: "ગુજરાતી · Gujarati" },
  { value: "kn", label: "ಕನ್ನಡ · Kannada" },
  { value: "ml", label: "മലയാളം · Malayalam" },
  { value: "pa", label: "ਪੰਜਾਬੀ · Punjabi" },
  { value: "or", label: "ଓଡ଼ିଆ · Odia" },
  { value: "en", label: "English" },
];

/** Bilingual catch-up response: canonical English + native translation (or null). */
export interface BilingualSummary {
  english: RoomSummary;
  native: RoomSummary | null;
}

/** Native-script label for each language (e.g. Gujarati → ગુજરાતી). */
export const LANGUAGE_NATIVE_NAMES: Record<Language, string> = {
  hi: "हिन्दी",
  bn: "বাংলা",
  ta: "தமிழ்",
  te: "తెలుగు",
  mr: "मराठी",
  gu: "ગુજરાતી",
  kn: "ಕನ್ನಡ",
  ml: "മലയാളം",
  pa: "ਪੰਜਾਬੀ",
  or: "ଓଡ଼ିଆ",
  en: "English",
};

export const LANGUAGE_NAMES: Record<Language, string> = {
  hi: "Hindi",
  bn: "Bengali",
  ta: "Tamil",
  te: "Telugu",
  mr: "Marathi",
  gu: "Gujarati",
  kn: "Kannada",
  ml: "Malayalam",
  pa: "Punjabi",
  or: "Odia",
  en: "English",
};
