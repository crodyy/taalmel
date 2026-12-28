import { AppError } from '../errors/app-error.js';
import type { SarvamClientPort } from '../sarvam/client.js';
import { transcribeAudio } from '../sarvam/services/transcription.js';
import { translateText } from '../sarvam/services/translation.js';
import { synthesizeSpeech } from '../sarvam/services/synthesis.js';
import { extractTaskDraft } from '../sarvam/services/task-extraction.js';
import { sarvamNotConfigured } from '../sarvam/errors.js';
import { ttsSpeakerFor } from '../sarvam/speakers.js';
import {
  SUMMARY_WINDOW_MINUTES,
  buildSummaryFingerprint,
  generateSummaryText,
  selectRecentMessages,
  selectRelevantTasks,
} from '../summaries/service.js';
import type { RoomSummaryResponse } from '../summaries/types.js';
import {
  generateRoomCode,
  generateSessionToken,
  hashSessionToken,
  normalizeRoomCode,
  sessionTokenMatches,
} from './session.js';
import {
  DuplicateRoomCodeError,
  DuplicateMemberError,
  LANGUAGE_VALUES,
  toMember,
  type AuthenticatedMember,
  type Language,
  type Member,
  type MemberProfileInput,
  type MemberProfilePatch,
  type MessageView,
  type RoomPreview,
  type RoomRecord,
  type TaskPatch,
  type TaskView,
  type RoomState,
  type RoomStore,
  type StoredGuest,
  type StoredMember,
  type StoredSummary,
} from './types.js';

const MAX_ROOM_CODE_ATTEMPTS = 8;
const GUEST_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SOCKET_CREDENTIAL_TTL_MS = 5 * 60 * 1000;

function toFrontendLanguage(code: string | null, fallback: Language): Language {
  if (code === null) {
    return fallback;
  }
  const base = code.split('-')[0] ?? '';
  const key = base === 'od' ? 'or' : base;
  return (LANGUAGE_VALUES as readonly string[]).includes(key) ? (key as Language) : fallback;
}

export interface RoomServiceOptions {
  store: RoomStore;
  generateCode?: () => string;
  generateToken?: () => string;
  sarvamClient?: SarvamClientPort | null;
  now?: () => number;
}

export interface SendMessageInput {
  clientId: string;
  text?: string;
  audio?: { buffer: Buffer; filename: string; contentType: string };
  durationSeconds?: number;
}

export interface JoinMemberResult {
  room: RoomRecord;
  member: Member;
  token: string | null;
  state: RoomState;
  joined: boolean;
  switchedFrom?: { code: string; state: RoomState };
}

export interface UpdateMemberResult {
  room: RoomRecord;
  member: Member;
  state: RoomState;
}

export interface LeaveRoomResult {
  room: RoomRecord;
  memberId: string;
  leftAt: string;
  state: RoomState;
}

export interface SocketSession {
  roomId: string;
  roomCode: string;
  memberId: string;
  historyAfterSeq: number;
}

export interface GuestSessionResult {
  token: string;
  guest: StoredGuest;
}

export class RoomService {
  private readonly store: RoomStore;
  private readonly generateCode: () => string;
  private readonly generateToken: () => string;
  private readonly sarvamClient: SarvamClientPort | null;
  private readonly now: () => number;

  constructor(options: RoomServiceOptions) {
    this.store = options.store;
    this.generateCode = options.generateCode ?? generateRoomCode;
    this.generateToken = options.generateToken ?? generateSessionToken;
    this.sarvamClient = options.sarvamClient ?? null;
    this.now = options.now ?? Date.now;
  }

  async close(): Promise<void> {
    await this.store.close();
  }

  async createRoom(name: string): Promise<{ code: string; name: string }> {
    for (let attempt = 0; attempt < MAX_ROOM_CODE_ATTEMPTS; attempt += 1) {
      const code = this.generateCode();

      try {
        const room = await this.store.createRoom({ code, name });
        return { code: room.code, name: room.name };
      } catch (error) {
        if (error instanceof DuplicateRoomCodeError) {
          continue;
        }

        throw error;
      }
    }

    throw new AppError(500, 'ROOM_CODE_GENERATION_FAILED', 'Could not generate a unique room code');
  }

  async getPreview(code: string): Promise<RoomPreview> {
    const room = await this.requireRoom(code);
    const memberCount = await this.store.countActiveMembers(room.id);

    return { code: room.code, name: room.name, memberCount };
  }

  async getRoomState(code: string, token: string | null): Promise<RoomState> {
    const room = await this.requireRoom(code);
    const member = await this.requireSession(room, token);

    return this.buildState(room, member.memberId);
  }

  async createGuestSession(input: {
    name: string;
    role: Member['role'];
  }): Promise<GuestSessionResult> {
    const token = this.generateToken();
    const expiresAt = new Date(this.now() + GUEST_SESSION_TTL_MS).toISOString();
    const guest = await this.store.insertGuest({
      name: input.name,
      role: input.role,
      sessionTokenHash: hashSessionToken(token),
      expiresAt,
    });
    return { token, guest };
  }

  async resolveGuestSession(token: string | null): Promise<StoredGuest> {
    if (token === null || token.trim() === '') {
      throw new AppError(401, 'GUEST_SESSION_REQUIRED', 'A valid guest session is required');
    }
    const guest = await this.store.findGuestByTokenHash(hashSessionToken(token));
    if (
      guest === null ||
      guest.revokedAt !== null ||
      new Date(guest.expiresAt).getTime() <= this.now()
    ) {
      throw new AppError(401, 'GUEST_SESSION_REQUIRED', 'A valid guest session is required');
    }
    return guest;
  }

  async getGuestSession(
    token: string | null,
  ): Promise<{ guest: StoredGuest; activeMembership: StoredMember | null }> {
    const guest = await this.resolveGuestSession(token);
    const activeMembership = await this.store.findActiveMemberByGuest(guest.id);
    return { guest, activeMembership };
  }

  async revokeGuestSession(token: string | null): Promise<void> {
    const guest = await this.resolveGuestSession(token);
    const active = await this.store.findActiveMemberByGuest(guest.id);
    if (active !== null) {
      await this.store.markMemberLeft(active.roomId, active.memberId);
    }
    await this.store.revokeGuest(guest.id);
  }

  async joinRoomAsGuest(
    code: string,
    guest: StoredGuest,
    language: Language,
  ): Promise<JoinMemberResult> {
    const room = await this.requireRoom(code);
    const existing = await this.store.findMemberByGuest(guest.id, room.id);

    if (existing !== null && existing.leftAt === null) {
      if (existing.listeningLanguage !== language) {
        throw new AppError(409, 'LANGUAGE_LOCKED', 'Listening language is locked for this meeting');
      }
      // Idempotent reconnect: rotate the room bearer token, keep boundary/language.
      const rotatedToken = this.generateToken();
      const member = await this.store.joinGuestRoom({
        guestId: guest.id,
        roomId: room.id,
        name: guest.name,
        role: guest.role,
        language,
        historyAfterSeq: existing.historyAfterSeq,
        sessionTokenHash: hashSessionToken(rotatedToken),
      });
      return {
        room,
        member: toMember(member),
        token: rotatedToken,
        state: await this.buildState(room, member.memberId),
        joined: false,
      };
    }

    const previous = await this.store.findActiveMemberByGuest(guest.id);
    const switchedFrom =
      previous !== null && previous.roomId !== room.id
        ? await (async () => {
            const oldRoom = await this.store.findRoomById(previous.roomId);
            return oldRoom === null
              ? undefined
              : { code: oldRoom.code, state: await this.buildState(oldRoom, previous.memberId) };
          })()
        : undefined;

    const rawToken = this.generateToken();
    const member = await this.store.joinGuestRoom({
      guestId: guest.id,
      roomId: room.id,
      name: guest.name,
      role: guest.role,
      language,
      historyAfterSeq: await this.store.maxMessageSeq(room.id),
      sessionTokenHash: hashSessionToken(rawToken),
    });

    return {
      room,
      member: toMember(member),
      token: rawToken,
      state: await this.buildState(room, member.memberId),
      joined: true,
      ...(switchedFrom !== undefined ? { switchedFrom } : {}),
    };
  }

  async issueSocketCredential(
    code: string,
    guestToken: string | null,
    bearerToken: string | null,
  ): Promise<{ token: string; expiresAt: string }> {
    const room = await this.requireRoom(code);
    let member: StoredMember;
    if (guestToken !== null && guestToken.trim() !== '') {
      const guest = await this.resolveGuestSession(guestToken);
      const found = await this.store.findMemberByGuest(guest.id, room.id);
      if (found === null || found.leftAt !== null) {
        throw new AppError(403, 'FORBIDDEN', 'Guest is not an active member of this room');
      }
      member = found;
    } else {
      member = await this.requireSession(room, bearerToken);
    }

    const token = this.generateToken();
    const expiresAt = new Date(this.now() + SOCKET_CREDENTIAL_TTL_MS).toISOString();
    await this.store.insertSocketCredential({
      tokenHash: hashSessionToken(token),
      roomId: room.id,
      memberId: member.memberId,
      expiresAt,
    });
    return { token, expiresAt };
  }

  async joinRoom(
    code: string,
    input: Member & MemberProfileInput,
    token: string | null,
  ): Promise<JoinMemberResult> {
    const room = await this.requireRoom(code);
    const existing = await this.store.findMember(room.id, input.id);

    if (existing !== null) {
      if (token === null || !sessionTokenMatches(token, existing.sessionTokenHash)) {
        throw new AppError(
          401,
          'UNAUTHENTICATED',
          'A valid session token is required to rejoin this member',
        );
      }

      if (existing.leftAt !== null) {
        const reactivated = await this.store.reactivateMember({
          roomId: room.id,
          memberId: input.id,
          name: input.name,
          language: input.language,
          role: input.role,
        });

        return {
          room,
          member: toMember(reactivated),
          token: null,
          state: await this.buildState(room),
          joined: true,
        };
      }

      return {
        room,
        member: toMember(existing),
        token: null,
        state: await this.buildState(room),
        joined: false,
      };
    }

    const rawToken = this.generateToken();
    const sessionTokenHash = hashSessionToken(rawToken);

    try {
      const created = await this.store.insertMember({
        roomId: room.id,
        memberId: input.id,
        name: input.name,
        language: input.language,
        role: input.role,
        sessionTokenHash,
      });

      return {
        room,
        member: toMember(created),
        token: rawToken,
        state: await this.buildState(room),
        joined: true,
      };
    } catch (error) {
      if (error instanceof DuplicateMemberError) {
        throw new AppError(409, 'MEMBER_EXISTS', 'Member already exists in this room');
      }

      throw error;
    }
  }

  async updateMember(
    code: string,
    memberId: string,
    patch: MemberProfilePatch,
    token: string | null,
  ): Promise<UpdateMemberResult> {
    const room = await this.requireRoom(code);
    const session = await this.requireSession(room, token);

    if (session.memberId !== memberId) {
      throw new AppError(403, 'FORBIDDEN', 'You can only update your own membership');
    }

    if (
      session.guestId !== null &&
      patch.language !== undefined &&
      patch.language !== session.listeningLanguage
    ) {
      throw new AppError(409, 'LANGUAGE_LOCKED', 'Listening language is locked for this meeting');
    }

    const input: MemberProfilePatch & { roomId: string; memberId: string } = {
      roomId: room.id,
      memberId,
    };

    if (patch.name !== undefined) {
      input.name = patch.name;
    }
    if (patch.language !== undefined) {
      input.language = patch.language;
    }
    if (patch.role !== undefined) {
      input.role = patch.role;
    }

    const updated = await this.store.updateMember(input);

    return {
      room,
      member: toMember(updated),
      state: await this.buildState(room),
    };
  }

  async leaveRoom(code: string, memberId: string, token: string | null): Promise<LeaveRoomResult> {
    const room = await this.requireRoom(code);
    const session = await this.requireSession(room, token);

    if (session.memberId !== memberId) {
      throw new AppError(403, 'FORBIDDEN', 'You can only leave on behalf of yourself');
    }

    const left = await this.store.markMemberLeft(room.id, memberId);

    if (left.leftAt === null) {
      throw new AppError(500, 'LEAVE_FAILED', 'Member leave was not persisted');
    }

    return {
      room,
      memberId,
      leftAt: left.leftAt,
      state: await this.buildState(room),
    };
  }

  async authenticateSocketToken(token: string | null): Promise<{
    room: RoomRecord;
    session: SocketSession;
  }> {
    if (token === null || token.trim() === '') {
      throw new AppError(401, 'UNAUTHENTICATED', 'A valid member session is required');
    }

    const tokenHash = hashSessionToken(token);

    // Short-lived room-scoped credential issued after guest validation.
    const credential = await this.store.findSocketCredential(tokenHash);
    if (credential !== null && new Date(credential.expiresAt).getTime() > this.now()) {
      const member = await this.store.findMember(credential.roomId, credential.memberId);
      if (member !== null && member.leftAt === null) {
        const socketRoom = await this.store.findRoomById(credential.roomId);
        if (socketRoom !== null) {
          return {
            room: socketRoom,
            session: {
              roomId: socketRoom.id,
              roomCode: socketRoom.code,
              memberId: member.memberId,
              historyAfterSeq: member.historyAfterSeq,
            },
          };
        }
      }
    }

    const authenticated = await this.store.findActiveMemberByTokenHash(tokenHash);

    if (authenticated === null) {
      throw new AppError(401, 'UNAUTHENTICATED', 'A valid member session is required');
    }

    return {
      room: authenticated.room,
      session: {
        roomId: authenticated.room.id,
        roomCode: authenticated.room.code,
        memberId: authenticated.member.memberId,
        historyAfterSeq: authenticated.member.historyAfterSeq,
      },
    };
  }

  async joinSocketRoom(
    code: string,
    session: SocketSession,
  ): Promise<{ room: RoomRecord; member: StoredMember; state: RoomState }> {
    const room = await this.requireRoom(code);

    if (room.id !== session.roomId || room.code !== session.roomCode) {
      throw new AppError(403, 'FORBIDDEN', 'Session does not belong to this room');
    }

    const member = await this.store.findMember(room.id, session.memberId);

    if (member === null || member.leftAt !== null) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Member session is no longer active');
    }

    return {
      room,
      member,
      state: await this.buildState(room, session.memberId),
    };
  }

  private async requireRoom(code: string): Promise<RoomRecord> {
    const room = await this.store.findRoomByCode(normalizeRoomCode(code));

    if (room === null) {
      throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found');
    }

    return room;
  }

  private async requireSession(room: RoomRecord, token: string | null): Promise<StoredMember> {
    if (token === null || token.trim() === '') {
      throw new AppError(401, 'UNAUTHENTICATED', 'A valid member session is required');
    }

    const authenticated: AuthenticatedMember | null = await this.store.findActiveMemberByTokenHash(
      hashSessionToken(token),
    );

    if (authenticated === null) {
      throw new AppError(401, 'UNAUTHENTICATED', 'A valid member session is required');
    }

    if (authenticated.room.id !== room.id) {
      throw new AppError(403, 'FORBIDDEN', 'Session does not belong to this room');
    }

    return authenticated.member;
  }

  /**
   * Authenticate a bearer token for a room and return the active member.
   * Reuses the existing session validation logic without building full room state.
   */
  async authenticateRoomMember(code: string, token: string | null): Promise<StoredMember> {
    const room = await this.requireRoom(code);
    return this.requireSession(room, token);
  }

  /**
   * Persist a message and build one rendition per distinct listener language.
   * Voice input is transcribed first; translation/TTS failures degrade that
   * rendition to the source text (audioReady=false) instead of failing the send.
   * Idempotent on (room, clientId): a retry returns the existing message.
   */
  async sendMessage(
    code: string,
    token: string | null,
    input: SendMessageInput,
  ): Promise<{
    roomCode: string;
    state: RoomState;
    broadcastState: RoomState;
    duplicate: boolean;
  }> {
    const room = await this.requireRoom(code);
    const member = await this.requireSession(room, token);

    const existing = await this.store.findMessageByClientId(room.id, input.clientId);
    if (existing !== null) {
      return {
        roomCode: room.code,
        state: await this.buildState(room, member.memberId),
        broadcastState: await this.buildState(room, null),
        duplicate: true,
      };
    }

    let sourceText = input.text?.trim() ?? '';
    let sourceLanguage: Language = member.language;

    if (input.audio !== undefined) {
      if (this.sarvamClient === null) {
        throw sarvamNotConfigured();
      }
      const transcription = await transcribeAudio(this.sarvamClient, {
        audio: input.audio.buffer,
        filename: input.audio.filename,
        contentType: input.audio.contentType,
      });
      sourceText = transcription.transcript.trim();
      if (sourceText.length === 0) {
        throw new AppError(400, 'EMPTY_TRANSCRIPT', 'No speech detected in the recording');
      }
      sourceLanguage = toFrontendLanguage(transcription.languageCode, member.language);
    }

    const stored = await this.store.insertMessage({
      roomId: room.id,
      clientId: input.clientId,
      senderId: member.memberId,
      sourceLanguage,
      sourceText,
      audio: input.audio?.buffer ?? null,
      audioContentType: input.audio?.contentType ?? null,
      durationSeconds: input.durationSeconds ?? null,
    });

    const active = await this.store.listActiveMembers(room.id);
    const targets = [...new Set(active.map((m) => m.language))];
    for (const language of targets) {
      let text = sourceText;
      if (language !== sourceLanguage && this.sarvamClient !== null) {
        try {
          text = (
            await translateText(this.sarvamClient, {
              text: sourceText,
              sourceLanguageCode: sourceLanguage,
              targetLanguageCode: language,
              style: 'formal',
            })
          ).translatedText;
        } catch {
          // fall back to source text for this rendition
          text = sourceText;
        }
      }
      let audio: Buffer | null = null;
      if (this.sarvamClient !== null && text.length > 0) {
        try {
          audio = (
            await synthesizeSpeech(this.sarvamClient, {
              text,
              languageCode: language,
              speaker: ttsSpeakerFor(language),
            })
          ).audio;
        } catch {
          // text-only rendition; frontend falls back to speechSynthesis
          audio = null;
        }
      }
      await this.store.insertRendition({ messageId: stored.id, language, text, audio });
    }

    // Best-effort task draft extraction; the UI also offers manual creation.
    if (this.sarvamClient !== null && sourceText.length > 0) {
      try {
        const draft = await extractTaskDraft(this.sarvamClient, {
          transcript: sourceText,
          sourceLanguageCode: sourceLanguage,
        });
        if (draft.isActionable) {
          await this.store.insertTask({
            roomId: room.id,
            sourceMessageId: stored.id,
            createdBy: member.memberId,
            action: draft.action ?? '',
            location: draft.location ?? '',
            headcount: Math.min(50, Math.max(1, draft.headcount ?? 1)),
          });
        }
      } catch {
        // manual "+ Create request" remains available in the UI
      }
    }

    return {
      roomCode: room.code,
      state: await this.buildState(room, member.memberId),
      broadcastState: await this.buildState(room, null),
      duplicate: false,
    };
  }

  async getMessageAudio(
    code: string,
    token: string | null,
    messageId: string,
  ): Promise<{ audio: Buffer; contentType: string }> {
    const room = await this.requireRoom(code);
    const member = await this.requireSession(room, token);
    const found = await this.store.getMessageAudio(messageId);
    if (found === null || found.roomId !== room.id || found.roomSeq <= member.historyAfterSeq) {
      throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Message audio not found');
    }
    return { audio: found.audio, contentType: found.contentType };
  }

  async getRenditionAudio(
    code: string,
    token: string | null,
    messageId: string,
    language: Language,
  ): Promise<Buffer> {
    const room = await this.requireRoom(code);
    const member = await this.requireSession(room, token);
    if (language !== member.listeningLanguage) {
      throw new AppError(
        403,
        'LANGUAGE_LOCKED',
        'Rendition language does not match your listening language',
      );
    }
    const found = await this.store.getRenditionAudio(messageId, language);
    if (found === null || found.roomId !== room.id || found.roomSeq <= member.historyAfterSeq) {
      throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Rendition audio not found');
    }
    return found.audio;
  }

  async summarize(code: string, token: string | null): Promise<RoomSummaryResponse> {
    const room = await this.requireRoom(code);
    const member = await this.requireSession(room, token);
    const windowMinutes = SUMMARY_WINDOW_MINUTES;
    const targetLanguage = member.language;
    const nowMs = this.now();

    const [messages, tasks, members] = await Promise.all([
      this.store.listMessages(room.id),
      this.store.listTasks(room.id, member.memberId),
      this.store.listActiveMembers(room.id),
    ]);

    const selectedMessages = selectRecentMessages(messages, nowMs, windowMinutes);
    const relevantTasks = selectRelevantTasks(tasks);
    const fingerprint = buildSummaryFingerprint({
      messages: selectedMessages,
      tasks: relevantTasks,
      members,
      language: targetLanguage,
      windowMinutes,
    });

    const cached = await this.store.findSummary(room.id, targetLanguage, windowMinutes);
    if (cached !== null && cached.fingerprint === fingerprint) {
      return this.filterSummaryForViewer(this.toSummaryResponse(cached, true), member, messages);
    }

    const generated = await generateSummaryText({
      client: this.sarvamClient,
      messages: selectedMessages,
      tasks: relevantTasks,
      members,
      language: targetLanguage,
      windowMinutes,
    });

    const stored = await this.store.upsertSummary({
      roomId: room.id,
      language: targetLanguage,
      windowMinutes,
      fingerprint,
      summaryText: generated.text,
      sourceMessageIds: generated.sourceMessageIds,
      sourceMessageCount: generated.sourceMessageCount,
    });

    return this.filterSummaryForViewer(this.toSummaryResponse(stored, false), member, messages);
  }

  /**
   * Response-only filter: the shared cached summary keeps every source id so
   * other eligible viewers can reuse it; this viewer's copy only references
   * messages after their join-time boundary.
   */
  private filterSummaryForViewer(
    response: RoomSummaryResponse,
    member: StoredMember,
    messages: MessageView[],
  ): RoomSummaryResponse {
    if (member.historyAfterSeq <= 0) {
      return response;
    }
    const seqById = new Map(messages.map((m) => [m.id, m.roomSeq ?? 0]));
    const sourceMessageIds = response.sourceMessageIds.filter(
      (id) => (seqById.get(id) ?? 0) > member.historyAfterSeq,
    );
    return {
      ...response,
      sourceMessageIds,
      sourceMessageCount: sourceMessageIds.length,
    };
  }

  async getSummaryAudio(
    code: string,
    token: string | null,
    summaryId: string,
  ): Promise<{ audio: Buffer; contentType: string }> {
    const room = await this.requireRoom(code);
    const member = await this.requireSession(room, token);
    const summary = await this.store.findSummaryById(summaryId);

    if (summary === null || summary.roomId !== room.id) {
      throw new AppError(404, 'SUMMARY_NOT_FOUND', 'Summary not found');
    }

    if (summary.language !== member.language) {
      throw new AppError(
        403,
        'SUMMARY_LANGUAGE_MISMATCH',
        'Summary language does not match your current listening language',
      );
    }

    const cachedAudio = await this.store.getSummaryAudio(summaryId);
    if (cachedAudio !== null) {
      return cachedAudio;
    }

    if (this.sarvamClient === null) {
      throw sarvamNotConfigured();
    }

    const synthesized = await synthesizeSpeech(this.sarvamClient, {
      text: summary.summaryText,
      languageCode: summary.language,
      speaker: ttsSpeakerFor(summary.language),
    });

    await this.store.updateSummaryAudio(summaryId, synthesized.audio, synthesized.contentType);

    return { audio: synthesized.audio, contentType: synthesized.contentType };
  }

  private toSummaryResponse(summary: StoredSummary, cached: boolean): RoomSummaryResponse {
    return {
      summaryId: summary.id,
      language: summary.language,
      windowMinutes: summary.windowMinutes,
      text: summary.summaryText,
      sourceMessageCount: summary.sourceMessageCount,
      sourceMessageIds: summary.sourceMessageIds,
      generatedAt: summary.createdAt,
      audioReady: summary.audioReady,
      cached,
    };
  }

  private async taskResult(
    room: RoomRecord,
    viewerId: string,
    taskId: string,
  ): Promise<{ task: TaskView | null; state: RoomState; broadcastState: RoomState }> {
    const state = await this.buildState(room, viewerId);
    return {
      task: state.tasks.find((t) => t.id === taskId) ?? null,
      state,
      broadcastState: await this.buildState(room, null),
    };
  }

  async createTask(
    code: string,
    token: string | null,
    input: {
      sourceMessageId?: string | undefined;
      action: string;
      location?: string | undefined;
      headcount?: number | undefined;
    },
  ): Promise<{ task: TaskView | null; state: RoomState; broadcastState: RoomState }> {
    const room = await this.requireRoom(code);
    const member = await this.requireSession(room, token);
    if (input.sourceMessageId !== undefined) {
      const messages = await this.store.listMessages(room.id);
      if (!messages.some((m) => m.id === input.sourceMessageId)) {
        throw new AppError(
          400,
          'SOURCE_MESSAGE_NOT_FOUND',
          'Source message does not belong to this room',
        );
      }
    }
    const task = await this.store.insertTask({
      roomId: room.id,
      sourceMessageId: input.sourceMessageId ?? null,
      createdBy: member.memberId,
      action: input.action,
      location: input.location ?? '',
      headcount: input.headcount ?? 1,
    });
    return this.taskResult(room, member.memberId, task.id);
  }

  async updateTask(
    code: string,
    token: string | null,
    taskId: string,
    patch: TaskPatch,
  ): Promise<{ task: TaskView | null; state: RoomState; broadcastState: RoomState }> {
    const room = await this.requireRoom(code);
    const member = await this.requireSession(room, token);
    const task = await this.store.findTask(taskId);
    if (task === null || task.roomId !== room.id) {
      throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
    }
    if (task.createdBy !== member.memberId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the request creator can edit this task');
    }
    if (task.status === 'closed' || task.status === 'cancelled') {
      throw new AppError(409, 'TASK_FINISHED', 'This task is finished');
    }
    if (patch.status !== undefined) {
      const allowed: Record<string, string[]> = {
        draft: ['draft', 'published', 'cancelled'],
        published: ['closed', 'cancelled'],
      };
      if (!(allowed[task.status] ?? []).includes(patch.status)) {
        throw new AppError(
          409,
          'INVALID_TASK_TRANSITION',
          `Cannot move a ${task.status} task to ${patch.status}`,
        );
      }
    }
    await this.store.updateTask(taskId, patch);
    return this.taskResult(room, member.memberId, taskId);
  }

  async respondToTask(
    code: string,
    token: string | null,
    taskId: string,
    action: 'accept' | 'undo' | 'done',
  ): Promise<{ task: TaskView | null; state: RoomState; broadcastState: RoomState }> {
    const room = await this.requireRoom(code);
    const member = await this.requireSession(room, token);
    const existing = await this.store.findTask(taskId);
    if (existing === null || existing.roomId !== room.id) {
      throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
    }
    const updated = await this.store.respondToTask(taskId, member.memberId, action);
    if (updated === null || updated.status !== 'published') {
      throw new AppError(409, 'TASK_NOT_OPEN', 'This task is not open for responses');
    }
    return this.taskResult(room, member.memberId, taskId);
  }

  private async buildState(
    room: RoomRecord,
    viewerMemberId: string | null = null,
  ): Promise<RoomState> {
    let afterSeq = 0;
    if (viewerMemberId !== null) {
      const viewer = await this.store.findMember(room.id, viewerMemberId);
      afterSeq = viewer?.historyAfterSeq ?? 0;
    }
    const [members, messages, tasks] = await Promise.all([
      this.store.listActiveMembers(room.id),
      this.store.listMessages(room.id, afterSeq),
      this.store.listTasks(room.id, viewerMemberId),
    ]);

    return {
      code: room.code,
      name: room.name,
      members: members.map(toMember),
      messages,
      tasks,
    };
  }
}
