export const LANGUAGE_VALUES = [
  'hi',
  'bn',
  'ta',
  'te',
  'mr',
  'gu',
  'kn',
  'ml',
  'pa',
  'or',
  'en',
] as const;

export type Language = (typeof LANGUAGE_VALUES)[number];

export const ROLE_VALUES = ['organizer', 'volunteer'] as const;

export type Role = (typeof ROLE_VALUES)[number];

export type VoicePreset = 'male' | 'female';

export interface Member {
  id: string;
  name: string;
  language: Language;
  role: Role;
  voicePreset?: VoicePreset | null;
}

export interface RoomState {
  code: string;
  name: string;
  members: Member[];
  messages: MessageView[];
  tasks: TaskView[];
  revision: number;
  floor: { memberId: string; expiresAt: string } | null;
  /**
   * Viewer-scoped: true when messages exist at/below this viewer's
   * historyAfterSeq boundary (history sealed before they joined).
   * False for a null viewer (internal broadcast builds).
   */
  hasPriorActivity?: boolean;
}

export interface GuestRoomRef {
  code: string;
  name: string;
}

export interface GuestRoomsResult {
  created: GuestRoomRef[];
  active: GuestRoomRef | null;
  past: GuestRoomRef[];
}

/** A guest membership (incl. left) joined with its room's code/name. */
export interface StoredGuestMembership extends StoredMember {
  roomCode: string;
  roomName: string;
}

/** Frontend wire shape for a task (see lib/types.ts Task). */
export interface TaskView {
  id: string;
  sourceMessageId: string;
  createdBy: string;
  action: string;
  location: string;
  headcount: number;
  status: string;
  sourceLanguage: Language;
  textLanguage: Language;
  localized: boolean;
  responses: { memberId: string; accepted: boolean; done: boolean }[];
}

export interface StoredTask {
  id: string;
  roomId: string;
  sourceMessageId: string | null;
  createdBy: string;
  action: string;
  location: string;
  headcount: number;
  status: string;
  sourceLanguage: Language;
  createdAt: string;
}

export interface NewTaskInput {
  roomId: string;
  sourceMessageId: string | null;
  createdBy: string;
  action: string;
  location: string;
  headcount: number;
  sourceLanguage: Language;
}

export interface TaskPatch {
  action?: string | undefined;
  location?: string | undefined;
  headcount?: number | undefined;
  status?: string | undefined;
}

/** Frontend wire shape for one message (see lib/types.ts Message). */
export interface MessageView {
  id: string;
  senderId: string;
  sourceLanguage: Language;
  sourceText: string;
  status: string;
  createdAt: number;
  roomSeq?: number;
  duration?: number;
  hasAudio: boolean;
  taskId?: string;
  renditions: {
    language: Language;
    text: string;
    audioReady: boolean;
    status: string;
    textLanguage: Language;
  }[];
  renditionStatuses?: { language: Language; status: string }[];
}

export interface StoredMessage {
  id: string;
  roomId: string;
  clientId: string;
  senderId: string;
  sourceLanguage: Language;
  sourceText: string;
  status: string;
  roomSeq: number;
  attempts: number;
  voicePreset: VoicePreset | null;
  audio: Buffer | null;
  audioContentType: string | null;
  durationSeconds: number | null;
  createdAt: string;
}

export interface NewMessageInput {
  roomId: string;
  clientId: string;
  senderId: string;
  sourceLanguage: Language;
  sourceText: string;
  audio: Buffer | null;
  audioContentType: string | null;
  durationSeconds: number | null;
  status?: string;
  attempts?: number;
  voicePreset?: VoicePreset | null;
  createdAt?: string;
}

export interface FloorState {
  memberId: string;
  turnToken: number;
  expiresAt: string;
}

export interface AcceptPendingMessageInput {
  message: NewMessageInput;
  languages: Language[];
  floor: { roomId: string; memberId: string; turnToken: number };
}

export interface NewRenditionInput {
  messageId: string;
  language: Language;
  text: string;
  audio: Buffer | null;
  textLanguage?: Language;
  status?: string;
}

export interface StoredSummary {
  id: string;
  roomId: string;
  language: Language;
  windowMinutes: number;
  fingerprint: string;
  summaryText: string;
  sourceMessageIds: string[];
  sourceMessageCount: number;
  audioReady: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertSummaryInput {
  roomId: string;
  language: Language;
  windowMinutes: number;
  fingerprint: string;
  summaryText: string;
  sourceMessageIds: string[];
  sourceMessageCount: number;
}

export interface RoomPreview {
  code: string;
  name: string;
  memberCount: number;
}

export interface RoomRecord {
  id: string;
  code: string;
  name: string;
  createdAt: string;
  createdByMemberId: string | null;
  floorMemberId: string | null;
  floorTurnToken: number;
  floorExpiresAt: string | null;
  revision: number;
}

export interface StoredMember {
  roomId: string;
  memberId: string;
  name: string;
  language: Language;
  role: Role;
  voicePreset: VoicePreset | null;
  sessionTokenHash: string;
  joinedAt: string;
  updatedAt: string;
  leftAt: string | null;
  guestId: string | null;
  listeningLanguage: Language;
  historyAfterSeq: number;
}

export interface StoredGuest {
  id: string;
  name: string;
  role: Role;
  sessionTokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewGuestInput {
  name: string;
  role: Role;
  sessionTokenHash: string;
  expiresAt: string;
}

export interface GuestJoinInput {
  guestId: string;
  roomId: string;
  name: string;
  role: Role;
  voicePreset?: VoicePreset | null;
  language: Language;
  historyAfterSeq: number;
  sessionTokenHash: string;
}

export interface StoredSocketCredential {
  tokenHash: string;
  roomId: string;
  memberId: string;
  expiresAt: string;
}

export interface MemberProfileInput {
  name: string;
  language: Language;
  role: Role;
}

export interface MemberProfilePatch {
  name?: string | undefined;
  language?: Language | undefined;
  role?: Role | undefined;
  voicePreset?: VoicePreset | null | undefined;
}

export interface NewStoredMemberInput extends MemberProfileInput {
  roomId: string;
  memberId: string;
  sessionTokenHash: string;
  voicePreset?: VoicePreset | null;
}

export interface AuthenticatedMember {
  room: RoomRecord;
  member: StoredMember;
}

export interface RoomStore {
  createRoom(input: {
    code: string;
    name: string;
    createdByMemberId?: string | null;
  }): Promise<RoomRecord>;
  findRoomByCode(code: string): Promise<RoomRecord | null>;
  findRoomById(roomId: string): Promise<RoomRecord | null>;
  /** Rooms created by this member/guest id, newest first. */
  listRoomsByCreator(creatorId: string): Promise<RoomRecord[]>;
  /** All memberships for a guest (incl. left) with room code/name, membership updated_at desc. */
  listMembershipsByGuest(guestId: string): Promise<StoredGuestMembership[]>;
  /** Single DELETE FROM rooms; all room FKs cascade. Returns true if a row was deleted. */
  deleteRoom(roomId: string): Promise<boolean>;
  findMember(roomId: string, memberId: string): Promise<StoredMember | null>;
  insertMember(input: NewStoredMemberInput): Promise<StoredMember>;
  findActiveMemberByTokenHash(tokenHash: string): Promise<AuthenticatedMember | null>;
  listActiveMembers(roomId: string): Promise<StoredMember[]>;
  countActiveMembers(roomId: string): Promise<number>;
  reactivateMember(
    input: MemberProfileInput & { roomId: string; memberId: string },
  ): Promise<StoredMember>;
  updateMember(
    input: MemberProfilePatch & { roomId: string; memberId: string },
  ): Promise<StoredMember>;
  markMemberLeft(roomId: string, memberId: string): Promise<StoredMember>;
  insertGuest(input: NewGuestInput): Promise<StoredGuest>;
  findGuestByTokenHash(tokenHash: string): Promise<StoredGuest | null>;
  revokeGuest(guestId: string): Promise<void>;
  findMemberByGuest(guestId: string, roomId: string): Promise<StoredMember | null>;
  findActiveMemberByGuest(guestId: string): Promise<StoredMember | null>;
  joinGuestRoom(input: GuestJoinInput): Promise<StoredMember>;
  maxMessageSeq(roomId: string): Promise<number>;
  insertSocketCredential(input: StoredSocketCredential): Promise<void>;
  findSocketCredential(tokenHash: string): Promise<StoredSocketCredential | null>;
  acquireFloor(
    roomId: string,
    memberId: string,
    expiresAtIso: string,
    nowIso: string,
  ): Promise<{ turnToken: number } | null>;
  releaseFloor(roomId: string, memberId: string, turnToken: number): Promise<boolean>;
  getFloor(roomId: string): Promise<FloorState | null>;
  bumpRevision(roomId: string): Promise<number>;
  acceptPendingMessage(input: AcceptPendingMessageInput): Promise<StoredMessage | null>;
  claimPendingMessages(limit: number): Promise<StoredMessage[]>;
  updateMessageTranscription(
    messageId: string,
    sourceLanguage: Language,
    sourceText: string,
    status: string,
  ): Promise<void>;
  listRenditionStatuses(
    messageId: string,
  ): Promise<{ language: Language; status: string }[]>;
  insertMessage(input: NewMessageInput): Promise<StoredMessage>;
  findMessageByClientId(roomId: string, clientId: string): Promise<StoredMessage | null>;
  insertRendition(input: NewRenditionInput): Promise<void>;
  upsertRendition(input: NewRenditionInput): Promise<void>;
  listMessages(roomId: string, afterSeq?: number): Promise<MessageView[]>;
  getMessageAudio(
    messageId: string,
  ): Promise<{ roomId: string; roomSeq: number; audio: Buffer; contentType: string } | null>;
  getRenditionAudio(
    messageId: string,
    language: Language,
  ): Promise<{ roomId: string; roomSeq: number; audio: Buffer } | null>;
  insertTask(input: NewTaskInput): Promise<StoredTask>;
  findTask(taskId: string): Promise<StoredTask | null>;
  updateTask(taskId: string, patch: TaskPatch): Promise<StoredTask>;
  listTasks(roomId: string, viewerMemberId: string | null): Promise<TaskView[]>;
  respondToTask(
    taskId: string,
    memberId: string,
    action: 'accept' | 'undo' | 'done',
  ): Promise<StoredTask | null>;
  findSummary(
    roomId: string,
    language: Language,
    windowMinutes: number,
  ): Promise<StoredSummary | null>;
  findSummaryById(summaryId: string): Promise<StoredSummary | null>;
  upsertSummary(input: UpsertSummaryInput): Promise<StoredSummary>;
  updateSummaryAudio(summaryId: string, audio: Buffer, contentType: string): Promise<void>;
  getSummaryAudio(
    summaryId: string,
  ): Promise<{ audio: Buffer; contentType: string } | null>;
  close(): Promise<void>;
}

export class DuplicateRoomCodeError extends Error {
  constructor(code: string) {
    super(`Room code already exists: ${code}`);
    this.name = 'DuplicateRoomCodeError';
  }
}

export class DuplicateMemberError extends Error {
  constructor(roomId: string, memberId: string) {
    super(`Member already exists in room: ${memberId} (${roomId})`);
    this.name = 'DuplicateMemberError';
  }
}

export function toMember(member: StoredMember): Member {
  return {
    id: member.memberId,
    name: member.name,
    language: member.language,
    role: member.role,
    voicePreset: member.voicePreset ?? null,
  };
}
