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
  assertSpeechLength,
  buildSummaryFingerprint,
  emptyActivityText,
  generateSummaryText,
  localizeSummary,
  selectRecentMessages,
  selectRelevantTasks,
} from '../summaries/service.js';
import type {
  BilingualSummaryResponse,
  RoomSummaryResponse,
  SummaryInvalidInfo,
} from '../summaries/types.js';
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
  type GuestRoomsResult,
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
  type VoicePreset,
} from './types.js';

const MAX_ROOM_CODE_ATTEMPTS = 8;
const GUEST_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SOCKET_CREDENTIAL_TTL_MS = 5 * 60 * 1000;
const FLOOR_LEASE_MS = 20000;
const MAX_WORKER_ATTEMPTS = 3;

function recordingFilename(contentType: string | null): string {
  const subtype = (contentType ?? 'audio/webm').toLowerCase().split('/').pop() ?? 'webm';
  const ext = subtype === 'mpeg' ? 'mp3' : subtype === 'x-wav' ? 'wav' : subtype;
  return `recording.${ext}`;
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return results;
}

function taskContentHash(action: string, location: string): string {
  const text = `${action}\n${location}`;
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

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
  logger?: { warn: (obj: Record<string, unknown>, msg?: string) => void };
}

export interface SendMessageInput {
  clientId: string;
  text?: string;
  audio?: { buffer: Buffer; filename: string; contentType: string };
  durationSeconds?: number;
  turnToken?: number;
}

export type Slice2MessageEvent =
  | { type: 'state'; roomCode: string }
  | {
      type: 'rendition-failed';
      roomCode: string;
      memberId: string;
      messageId: string;
      language: Language;
      errorCode: string;
    };

export type FloorAcquireResult =
  | {
      granted: true;
      turnToken: number;
      expiresAt: string;
      revision: number;
      previousExpired?: { memberId: string; turnToken: number };
    }
  | {
      granted: false;
      code: 'FLOOR_HELD';
      holderMemberId: string;
      expiresAt: string;
      retryAfterMs: number;
    };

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
  listeningLanguage: Language;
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
  private readonly logger: RoomServiceOptions['logger'];
  private readonly taskLocalizationCache = new Map<string, { action: string; location: string }>();
  private messageEventHandler: ((event: Slice2MessageEvent) => void | Promise<void>) | null = null;
  private processingPromise: Promise<{ processed: number }> | null = null;

  setMessageEventHandler(handler: (event: Slice2MessageEvent) => void | Promise<void>): void {
    this.messageEventHandler = handler;
  }

  private async emitMessageEvent(event: Slice2MessageEvent): Promise<void> {
    if (this.messageEventHandler !== null) {
      try {
        await this.messageEventHandler(event);
      } catch {
        // Publisher failures must not lose durable worker progress.
      }
    }
  }

  private async touch(roomId: string): Promise<number> {
    return this.store.bumpRevision(roomId);
  }

  constructor(options: RoomServiceOptions) {
    this.store = options.store;
    this.generateCode = options.generateCode ?? generateRoomCode;
    this.generateToken = options.generateToken ?? generateSessionToken;
    this.sarvamClient = options.sarvamClient ?? null;
    this.now = options.now ?? Date.now;
    this.logger = options.logger;
  }

  async close(): Promise<void> {
    await this.store.close();
  }

  async createRoom(
    name: string,
    createdByMemberId?: string | null,
  ): Promise<{ code: string; name: string }> {
    for (let attempt = 0; attempt < MAX_ROOM_CODE_ATTEMPTS; attempt += 1) {
      const code = this.generateCode();

      try {
        const room = await this.store.createRoom({
          code,
          name,
          createdByMemberId: createdByMemberId ?? null,
        });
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
  ): Promise<{
    guest: StoredGuest;
    activeMembership: StoredMember | null;
    activeRoomCode: string | null;
  }> {
    const guest = await this.resolveGuestSession(token);
    const activeMembership = await this.store.findActiveMemberByGuest(guest.id);
    const activeRoom =
      activeMembership === null
        ? null
        : await this.store.findRoomById(activeMembership.roomId);
    return { guest, activeMembership, activeRoomCode: activeRoom?.code ?? null };
  }

  /**
   * Rooms for the guest-sessions home list. Dedup priority
   * Created > Active > Past (each room appears once): created rooms are
   * always in `created`, so an active/past membership in one is not
   * repeated; the current active room (one-active-room semantics) is
   * `active` unless created; every other room with a membership
   * (active or left, room still existing) is `past`.
   */
  async getGuestRooms(guestToken: string | null): Promise<GuestRoomsResult> {
    const guest = await this.resolveGuestSession(guestToken);
    const createdRooms = await this.store.listRoomsByCreator(guest.id);
    const createdIds = new Set(createdRooms.map((room) => room.id));

    const activeMembership = await this.store.findActiveMemberByGuest(guest.id);
    const activeRoom =
      activeMembership === null ? null : await this.store.findRoomById(activeMembership.roomId);
    const active =
      activeRoom !== null && !createdIds.has(activeRoom.id)
        ? { code: activeRoom.code, name: activeRoom.name }
        : null;
    const activeRoomId = active === null ? null : activeRoom!.id;

    // Store returns memberships by updated_at desc; keep that order for past.
    const memberships = await this.store.listMembershipsByGuest(guest.id);
    const seen = new Set<string>([...createdIds, ...(activeRoomId ? [activeRoomId] : [])]);
    const past: GuestRoomsResult['past'] = [];
    for (const membership of memberships) {
      if (seen.has(membership.roomId)) continue;
      seen.add(membership.roomId);
      past.push({ code: membership.roomCode, name: membership.roomName });
    }

    return {
      created: createdRooms.map((room) => ({ code: room.code, name: room.name })),
      active,
      past,
    };
  }

  /**
   * Authorize room deletion without deleting. Ownership is server-side:
   * room.createdByMemberId must equal the guest id (cookie) or the
   * authenticated member id (bearer). Legacy rooms with a null creator
   * cannot be verified and are always 403. Throws 401/403/404.
   */
  async authorizeRoomDeletion(
    code: string,
    guestToken: string | null,
    bearerToken: string | null,
  ): Promise<RoomRecord> {
    const room = await this.requireRoom(code);
    const hasGuest = guestToken !== null && guestToken.trim() !== '';
    const hasBearer = bearerToken !== null && bearerToken.trim() !== '';
    if (!hasGuest && !hasBearer) {
      throw new AppError(401, 'UNAUTHENTICATED', 'A valid member session is required');
    }

    const identities = new Set<string>();
    if (hasGuest) {
      const guest = await this.resolveGuestSession(guestToken);
      identities.add(guest.id);
    }
    if (hasBearer) {
      try {
        const member = await this.requireSession(room, bearerToken);
        identities.add(member.memberId);
      } catch (error) {
        // A valid guest identity already collected wins over a bad bearer;
        // otherwise surface the bearer's 401/403.
        if (identities.size === 0) throw error;
      }
    }

    if (room.createdByMemberId === null) {
      throw new AppError(403, 'FORBIDDEN', 'Only the room creator can delete this room');
    }
    if (!identities.has(room.createdByMemberId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the room creator can delete this room');
    }
    return room;
  }

  /** Delete an already-authorized room (see authorizeRoomDeletion). */
  async deleteAuthorizedRoom(room: RoomRecord): Promise<RoomRecord> {
    const deleted = await this.store.deleteRoom(room.id);
    if (!deleted) {
      throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found');
    }
    return room;
  }

  /** Authorize and delete a room in one call. Returns the deleted room. */
  async deleteRoom(
    code: string,
    guestToken: string | null,
    bearerToken: string | null,
  ): Promise<RoomRecord> {
    const room = await this.authorizeRoomDeletion(code, guestToken, bearerToken);
    return this.deleteAuthorizedRoom(room);
  }

  /** Identity of a room creator for server-side role assignment, if any. */
  async resolveCreatorId(
    guestToken: string | null,
    bearerToken: string | null,
  ): Promise<string | null> {
    if (guestToken !== null && guestToken.trim() !== '') {
      try {
        const guest = await this.resolveGuestSession(guestToken);
        return guest.id;
      } catch {
        return null;
      }
    }
    if (bearerToken !== null && bearerToken.trim() !== '') {
      const authenticated = await this.store.findActiveMemberByTokenHash(
        hashSessionToken(bearerToken),
      );
      return authenticated?.member.memberId ?? null;
    }
    return null;
  }

  /**
   * Server-assigned room role: the room creator is organizer; when no creator
   * was recorded (legacy/test rooms), the first active joiner is organizer.
   * Client-supplied roles never take effect.
   */
  private async resolveJoinRole(room: RoomRecord, memberId: string) {
    if (room.createdByMemberId !== null) {
      return room.createdByMemberId === memberId ? 'organizer' : 'volunteer';
    }
    const active = await this.store.listActiveMembers(room.id);
    return active.length === 0 ? 'organizer' : 'volunteer';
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
        role: existing.role,
        voicePreset: existing.voicePreset,
        language,
        historyAfterSeq: existing.historyAfterSeq,
        sessionTokenHash: hashSessionToken(rotatedToken),
      });
      await this.touch(room.id);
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
      role: existing !== null ? existing.role : await this.resolveJoinRole(room, guest.id),
      voicePreset: existing?.voicePreset ?? null,
      language,
      historyAfterSeq: await this.store.maxMessageSeq(room.id),
      sessionTokenHash: hashSessionToken(rawToken),
    });
    await this.touch(room.id);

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
          role: existing.role,
        });
        await this.touch(room.id);

        return {
          room,
          member: toMember(reactivated),
          token: null,
          state: await this.buildState(room, input.id),
          joined: true,
        };
      }

      return {
        room,
        member: toMember(existing),
        token: null,
        state: await this.buildState(room, input.id),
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
        role: await this.resolveJoinRole(room, input.id),
        voicePreset: input.voicePreset ?? null,
        sessionTokenHash,
      });
      await this.touch(room.id);

      return {
        room,
        member: toMember(created),
        token: rawToken,
        state: await this.buildState(room, input.id),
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
    // Role is server-assigned at join time; profile updates never change it.
    if (patch.voicePreset !== undefined) {
      input.voicePreset = patch.voicePreset;
    }

    const updated = await this.store.updateMember(input);
    await this.touch(room.id);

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

    const floor = await this.store.getFloor(room.id);
    if (floor !== null && floor.memberId === memberId) {
      await this.store.releaseFloor(room.id, memberId, floor.turnToken);
    }

    const left = await this.store.markMemberLeft(room.id, memberId);
    await this.touch(room.id);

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
              listeningLanguage: member.listeningLanguage,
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
        listeningLanguage: authenticated.member.listeningLanguage,
      },
    };
  }

  async acquireFloor(
    session: SocketSession,
    clientRequestId?: string,
  ): Promise<FloorAcquireResult> {
    void clientRequestId;
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + FLOOR_LEASE_MS).toISOString();
    const previous = await this.store.getFloor(session.roomId);
    const acquired = await this.store.acquireFloor(
      session.roomId,
      session.memberId,
      expiresAt,
      nowIso,
    );
    if (acquired === null) {
      const current = await this.store.getFloor(session.roomId);
      const retryAfterMs = current ? Math.max(0, new Date(current.expiresAt).getTime() - nowMs) : 0;
      return {
        granted: false,
        code: 'FLOOR_HELD',
        holderMemberId: current?.memberId ?? '',
        expiresAt: current?.expiresAt ?? expiresAt,
        retryAfterMs,
      };
    }
    const revision = await this.touch(session.roomId);
    const previousExpired =
      previous !== null &&
      previous.memberId !== session.memberId &&
      new Date(previous.expiresAt).getTime() <= nowMs
        ? { memberId: previous.memberId, turnToken: previous.turnToken }
        : undefined;
    return {
      granted: true,
      turnToken: acquired.turnToken,
      expiresAt:
        previous !== null &&
        previous.memberId === session.memberId &&
        previous.turnToken === acquired.turnToken
          ? previous.expiresAt
          : expiresAt,
      revision,
      ...(previousExpired !== undefined ? { previousExpired } : {}),
    };
  }

  async releaseFloor(
    session: SocketSession,
    turnToken: number,
    reason: 'released' | 'cancelled' = 'released',
  ): Promise<{ released: boolean; revision: number; reason: string }> {
    void reason;
    const released = await this.store.releaseFloor(session.roomId, session.memberId, turnToken);
    const revision = released
      ? await this.touch(session.roomId)
      : ((await this.store.findRoomById(session.roomId))?.revision ?? 0);
    return { released, revision, reason };
  }

  async getFloor(code: string): Promise<{ memberId: string; expiresAt: string } | null> {
    const room = await this.requireRoom(code);
    const floor = await this.store.getFloor(room.id);
    if (floor === null || new Date(floor.expiresAt).getTime() <= this.now()) {
      return null;
    }
    return { memberId: floor.memberId, expiresAt: floor.expiresAt };
  }

  async getStateForRoom(code: string): Promise<RoomState> {
    const room = await this.requireRoom(code);
    return this.buildState(room, null);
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
    messageId: string;
    status: string;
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
        messageId: existing.id,
        status: existing.status,
      };
    }

    const active = await this.store.listActiveMembers(room.id);
    const eligibleLanguages = [
      ...new Set(
        active.filter((m) => m.memberId !== member.memberId).map((m) => m.listeningLanguage),
      ),
    ];

    if (input.audio !== undefined) {
      // Authorized-clip acceptance: persist pending work BEFORE transcription,
      // consume the floor lease in the same store transaction, ack, then let
      // the worker transcribe/translate/synthesize (see processPendingMessages).
      if (input.turnToken === undefined) {
        throw new AppError(409, 'STALE_TURN', 'A valid floor turn token is required to send audio');
      }
      const floor = await this.store.getFloor(room.id);
      if (
        floor === null ||
        floor.memberId !== member.memberId ||
        floor.turnToken !== input.turnToken ||
        new Date(floor.expiresAt).getTime() <= this.now()
      ) {
        throw new AppError(409, 'STALE_TURN', 'Your speaking turn is no longer valid');
      }
      const accepted = await this.store.acceptPendingMessage({
        message: {
          roomId: room.id,
          clientId: input.clientId,
          senderId: member.memberId,
          sourceLanguage: member.listeningLanguage,
          sourceText: '',
          audio: input.audio.buffer,
          audioContentType: input.audio.contentType,
          durationSeconds: input.durationSeconds ?? null,
          status: 'pending',
          attempts: 0,
          voicePreset: member.voicePreset ?? null,
        },
        languages: eligibleLanguages,
        floor: { roomId: room.id, memberId: member.memberId, turnToken: input.turnToken },
      });
      if (accepted === null) {
        throw new AppError(409, 'STALE_TURN', 'Your speaking turn is no longer valid');
      }
      const duplicate = accepted.status !== 'pending';
      return {
        roomCode: room.code,
        state: await this.buildState(room, member.memberId),
        broadcastState: await this.buildState(room, null),
        duplicate,
        messageId: accepted.id,
        status: accepted.status,
      };
    }

    const sourceText = input.text?.trim() ?? '';
    if (sourceText.length === 0) {
      throw new AppError(400, 'EMPTY_MESSAGE', 'Provide message text or an audio file');
    }
    const sourceLanguage: Language = member.listeningLanguage;
    const stored = await this.store.insertMessage({
      roomId: room.id,
      clientId: input.clientId,
      senderId: member.memberId,
      sourceLanguage,
      sourceText,
      audio: null,
      audioContentType: null,
      durationSeconds: input.durationSeconds ?? null,
      status: 'ready',
      attempts: 0,
      voicePreset: member.voicePreset ?? null,
    });

    await mapLimit(eligibleLanguages, 3, async (language) => {
      const out = await this.renderLanguage(sourceText, sourceLanguage, language, member.voicePreset);
      await this.store.upsertRendition({
        messageId: stored.id,
        language,
        text: out.text,
        textLanguage: out.textLanguage,
        status: out.status,
        audio: out.audio,
      });
      return out;
    });

    await this.extractDraftIfAny({
      roomId: room.id,
      messageId: stored.id,
      createdBy: member.memberId,
      sourceText,
      sourceLanguage,
    });
    await this.touch(room.id);

    return {
      roomCode: room.code,
      state: await this.buildState(room, member.memberId),
      broadcastState: await this.buildState(room, null),
      duplicate: false,
      messageId: stored.id,
      status: 'ready',
    };
  }

  private async extractDraftIfAny(input: {
    roomId: string;
    messageId: string;
    createdBy: string;
    sourceText: string;
    sourceLanguage: Language;
  }): Promise<void> {
    // Best-effort task draft extraction; the UI also offers manual creation.
    // Kept off the delivery path: callers invoke it after renditions settle.
    if (this.sarvamClient === null || input.sourceText.length === 0) {
      return;
    }
    try {
      const draft = await extractTaskDraft(this.sarvamClient, {
        transcript: input.sourceText,
        sourceLanguageCode: input.sourceLanguage,
      });
      if (draft.isActionable) {
        await this.store.insertTask({
          roomId: input.roomId,
          sourceMessageId: input.messageId,
          createdBy: input.createdBy,
          action: draft.action ?? '',
          location: draft.location ?? '',
          headcount: Math.min(50, Math.max(1, draft.headcount ?? 1)),
          sourceLanguage: input.sourceLanguage,
        });
      }
    } catch {
      // manual "+ Create request" remains available in the UI
    }
  }

  private async renderLanguage(
    sourceText: string,
    sourceLanguage: Language,
    language: Language,
    voicePreset?: VoicePreset | null,
  ): Promise<{
    text: string;
    textLanguage: Language;
    status: string;
    audio: Buffer | null;
    errorCode?: string;
  }> {
    let text = sourceText;
    let textLanguage: Language;
    if (language !== sourceLanguage) {
      if (this.sarvamClient === null) {
        return {
          text: sourceText,
          textLanguage: sourceLanguage,
          status: 'text_ready',
          audio: null,
          errorCode: 'TRANSLATE_FAILED',
        };
      }
      try {
        text = (
          await translateText(this.sarvamClient, {
            text: sourceText,
            sourceLanguageCode: sourceLanguage,
            targetLanguageCode: language,
            style: 'formal',
          })
        ).translatedText;
        textLanguage = language;
      } catch {
        return {
          text: sourceText,
          textLanguage: sourceLanguage,
          status: 'text_ready',
          audio: null,
          errorCode: 'TRANSLATE_FAILED',
        };
      }
    } else {
      textLanguage = language;
    }
    if (this.sarvamClient === null || text.length === 0) {
      return { text, textLanguage, status: 'text_ready', audio: null };
    }
    try {
      const audio = (
        await synthesizeSpeech(this.sarvamClient, {
          text,
          languageCode: language,
          speaker: ttsSpeakerFor(language, voicePreset ?? null),
        })
      ).audio;
      return { text, textLanguage, status: 'ready', audio };
    } catch {
      return {
        text,
        textLanguage,
        status: 'text_ready',
        audio: null,
        errorCode: 'SYNTHESIS_FAILED',
      };
    }
  }

  async processPendingMessages(limit = 5): Promise<{ processed: number }> {
    if (this.processingPromise !== null) {
      return this.processingPromise;
    }
    this.processingPromise = this.runProcessPendingMessages(limit).finally(() => {
      this.processingPromise = null;
    });
    return this.processingPromise;
  }

  private async runProcessPendingMessages(limit = 5): Promise<{ processed: number }> {
    const claimed = await this.store.claimPendingMessages(limit);
    let processed = 0;
    for (const msg of claimed) {
      const room = await this.store.findRoomById(msg.roomId);
      if (room === null) {
        continue;
      }
      let sourceLanguage: Language = msg.sourceLanguage;
      let sourceText = msg.sourceText;
      // Restart resume: a ready message with a saved transcript skips
      // transcription entirely and only finishes unfinished renditions.
      const hasSavedTranscript = sourceText.trim().length > 0;
      let transcribedNow = false;
      if (!hasSavedTranscript) {
        try {
          if (this.sarvamClient === null || msg.audio === null) {
            throw new Error('audio or sarvam unavailable');
          }
          const transcription = await transcribeAudio(this.sarvamClient, {
            audio: msg.audio,
            filename: recordingFilename(msg.audioContentType),
            contentType: msg.audioContentType ?? 'audio/webm',
          });
          sourceText = transcription.transcript.trim();
          if (sourceText.length === 0) {
            throw new Error('empty transcript');
          }
          const sender = await this.store.findMember(msg.roomId, msg.senderId);
          sourceLanguage = toFrontendLanguage(
            transcription.languageCode,
            sender?.listeningLanguage ?? 'en',
          );
        } catch {
          const status = msg.attempts >= MAX_WORKER_ATTEMPTS ? 'failed' : 'pending';
          await this.store.updateMessageTranscription(msg.id, sourceLanguage, sourceText, status);
          await this.touch(room.id);
          await this.emitMessageEvent({ type: 'state', roomCode: room.code });
          continue;
        }
        transcribedNow = true;
        await this.store.updateMessageTranscription(msg.id, sourceLanguage, sourceText, 'ready');
        await this.touch(room.id);
        await this.emitMessageEvent({ type: 'state', roomCode: room.code });
      }

      const pending = (await this.store.listRenditionStatuses(msg.id)).filter(
        (r) => r.status === 'pending' || r.status === 'translating' || r.status === 'synthesizing',
      );
      await mapLimit(pending, 3, async (r) => {
        await this.store.upsertRendition({
          messageId: msg.id,
          language: r.language,
          text: sourceText,
          textLanguage: r.language,
          status: 'translating',
          audio: null,
        });
        const out = await this.renderLanguage(sourceText, sourceLanguage, r.language, msg.voicePreset);
        await this.store.upsertRendition({
          messageId: msg.id,
          language: r.language,
          text: out.text,
          textLanguage: out.textLanguage,
          status: out.status,
          audio: out.audio,
        });
        await this.touch(room.id);
        await this.emitMessageEvent({ type: 'state', roomCode: room.code });
        if (out.errorCode === 'TRANSLATE_FAILED') {
          await this.emitMessageEvent({
            type: 'rendition-failed',
            roomCode: room.code,
            memberId: msg.senderId,
            messageId: msg.id,
            language: r.language,
            errorCode: out.errorCode,
          });
        }
        return out;
      });

      // Extraction runs once per message: after fresh transcription, or after
      // finishing renditions on a resumed run. A resume that finds nothing
      // unfinished already extracted (or never will — manual create remains).
      if (transcribedNow || pending.length > 0) {
        await this.extractDraftIfAny({
          roomId: room.id,
          messageId: msg.id,
          createdBy: msg.senderId,
          sourceText,
          sourceLanguage,
        });
      }
      await this.touch(room.id);
      await this.emitMessageEvent({ type: 'state', roomCode: room.code });
      processed += 1;
    }
    return { processed };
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

  async summarize(
    code: string,
    token: string | null,
    // Accepted for client compatibility; a single request now always
    // returns the canonical English summary plus the viewer's translation.
    recapLanguage?: 'en' | 'self',
  ): Promise<BilingualSummaryResponse> {
    void recapLanguage;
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
    // Language-independent fingerprint: one canonical English recap per input
    // batch; translations are cached per language off the same fingerprint.
    const fingerprint = buildSummaryFingerprint({
      messages: selectedMessages,
      tasks: relevantTasks,
      members,
      windowMinutes,
    });

    const onInvalidSummary = (info: SummaryInvalidInfo): void => {
      // Field + rule only — never log transcripts or recap text.
      this.logger?.warn(
        {
          event: 'summary_invalid_output',
          code: info.code,
          field: info.field,
          rule: info.rule,
          attempt: info.attempt,
        },
        'Summary model output failed validation',
      );
    };

    const bilingual = (
      english: RoomSummaryResponse,
      native: RoomSummaryResponse | null,
    ): BilingualSummaryResponse => ({
      english: this.filterSummaryForViewer(english, member, messages),
      native: native === null ? null : this.filterSummaryForViewer(native, member, messages),
    });

    // Empty room: deterministic localized templates, no provider calls.
    // Both variants are stored off the same fingerprint (the native text is
    // the template translation of the canonical English template).
    if (selectedMessages.length === 0 && relevantTasks.length === 0) {
      const cachedEnglish = await this.store.findSummary(room.id, 'en', windowMinutes);
      let english: RoomSummaryResponse;
      if (cachedEnglish !== null && cachedEnglish.fingerprint === fingerprint) {
        english = this.toSummaryResponse(cachedEnglish, true);
      } else {
        const stored = await this.store.upsertSummary({
          roomId: room.id,
          language: 'en',
          windowMinutes,
          fingerprint,
          summaryText: emptyActivityText('en', windowMinutes),
          sourceMessageIds: [],
          sourceMessageCount: 0,
        });
        english = this.toSummaryResponse(stored, false);
      }
      if (targetLanguage === 'en') {
        return bilingual(english, null);
      }
      const cachedNative = await this.store.findSummary(room.id, targetLanguage, windowMinutes);
      if (
        cachedNative !== null &&
        cachedNative.fingerprint === fingerprint &&
        cachedNative.id !== english.summaryId
      ) {
        return bilingual(english, this.toSummaryResponse(cachedNative, true));
      }
      const storedNative = await this.store.upsertSummary({
        roomId: room.id,
        language: targetLanguage,
        windowMinutes,
        fingerprint,
        summaryText: emptyActivityText(targetLanguage, windowMinutes),
        sourceMessageIds: [],
        sourceMessageCount: 0,
      });
      return bilingual(english, this.toSummaryResponse(storedNative, false));
    }

    // Canonical English recap: generated once per fingerprint, then shared.
    const existingCanonical = await this.store.findSummary(room.id, 'en', windowMinutes);
    let canonical: StoredSummary;
    let canonicalCached: boolean;
    if (existingCanonical !== null && existingCanonical.fingerprint === fingerprint) {
      canonical = existingCanonical;
      canonicalCached = true;
    } else {
      const generated = await generateSummaryText({
        client: this.sarvamClient,
        messages: selectedMessages,
        tasks: relevantTasks,
        members,
        language: 'en',
        windowMinutes,
        onInvalidSummary,
      });
      canonical = await this.store.upsertSummary({
        roomId: room.id,
        language: 'en',
        windowMinutes,
        fingerprint,
        summaryText: generated.text,
        sourceMessageIds: generated.sourceMessageIds,
        sourceMessageCount: generated.sourceMessageCount,
      });
      canonicalCached = false;
    }

    const english = this.toSummaryResponse(canonical, canonicalCached);
    if (targetLanguage === 'en') {
      return bilingual(english, null);
    }

    // Translate the exact canonical English text (never an independent
    // second generation); cached off the same fingerprint afterwards.
    const cachedTranslation = await this.store.findSummary(room.id, targetLanguage, windowMinutes);
    if (
      cachedTranslation !== null &&
      cachedTranslation.fingerprint === fingerprint &&
      cachedTranslation.id !== canonical.id
    ) {
      return bilingual(english, this.toSummaryResponse(cachedTranslation, true));
    }

    try {
      const text = await localizeSummary(this.sarvamClient, canonical.summaryText, targetLanguage);
      assertSpeechLength(text);
      const stored = await this.store.upsertSummary({
        roomId: room.id,
        language: targetLanguage,
        windowMinutes,
        fingerprint,
        summaryText: text,
        sourceMessageIds: canonical.sourceMessageIds,
        sourceMessageCount: canonical.sourceMessageCount,
      });
      return bilingual(english, this.toSummaryResponse(stored, false));
    } catch {
      // Translation unavailable: the English recap stays available and the
      // native variant is retried on the next request (nothing cached).
      return bilingual(english, null);
    }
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

    // The canonical English summary is shared by every room member; a
    // native-language summary is only accessible to members listening in
    // that language. Room membership was already verified above.
    if (summary.language !== 'en' && summary.language !== member.language) {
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
      sourceLanguage: member.language,
    });
    await this.touch(room.id);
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
    const updated = await this.store.updateTask(taskId, patch);
    await this.touch(room.id);
    if (updated.status === 'published') {
      // Best-effort precompute per active listener language so the socket
      // broadcast (cache-only) can localize immediately.
      try {
        const active = await this.store.listActiveMembers(room.id);
        const languages = [
          ...new Set(active.map((m) => m.listeningLanguage)),
        ].filter((l) => l !== updated.sourceLanguage);
        const asView: TaskView = {
          id: updated.id,
          sourceMessageId: updated.sourceMessageId ?? '',
          createdBy: updated.createdBy,
          action: updated.action,
          location: updated.location,
          headcount: updated.headcount,
          status: updated.status,
          sourceLanguage: updated.sourceLanguage,
          textLanguage: updated.sourceLanguage,
          localized: false,
          responses: [],
        };
        await Promise.all(languages.map((l) => this.localizeTask(asView, l)));
      } catch {
        // localization is best-effort; buildState retries on demand
      }
    }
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
    await this.touch(room.id);
    return this.taskResult(room, member.memberId, taskId);
  }

  private taskLocalizationKey(task: TaskView, language: Language): string {
    return `${task.id}:${language}:${taskContentHash(task.action, task.location)}`;
  }

  /**
   * Localize one published task for a listener language. Drafts and
   * same-language tasks are returned untouched (never sent to translate).
   * Failures/no-client fall back to the original text, labeled as such,
   * and are not cached so a later build can retry.
   */
  private async localizeTask(task: TaskView, language: Language): Promise<TaskView> {
    const original: TaskView = { ...task, textLanguage: task.sourceLanguage, localized: false };
    if (task.status !== 'published' || language === task.sourceLanguage) {
      return original;
    }
    const key = this.taskLocalizationKey(task, language);
    const cached = this.taskLocalizationCache.get(key);
    if (cached !== undefined) {
      return { ...task, action: cached.action, location: cached.location, textLanguage: language, localized: true };
    }
    if (this.sarvamClient === null) {
      return original;
    }
    try {
      const translatedAction = (
        await translateText(this.sarvamClient, {
          text: task.action,
          sourceLanguageCode: task.sourceLanguage,
          targetLanguageCode: language,
          style: 'formal',
        })
      ).translatedText;
      let translatedLocation = task.location;
      if (task.location.length > 0) {
        translatedLocation = (
          await translateText(this.sarvamClient, {
            text: task.location,
            sourceLanguageCode: task.sourceLanguage,
            targetLanguageCode: language,
            style: 'formal',
          })
        ).translatedText;
      }
      this.taskLocalizationCache.set(key, { action: translatedAction, location: translatedLocation });
      return { ...task, action: translatedAction, location: translatedLocation, textLanguage: language, localized: true };
    } catch {
      return original;
    }
  }

  /** Sync cache-only localization for socket broadcasts (published only). */
  getCachedTaskLocalization(task: TaskView, language: Language): TaskView {
    if (task.status !== 'published' || language === task.sourceLanguage) {
      return { ...task, textLanguage: task.sourceLanguage, localized: false };
    }
    const cached = this.taskLocalizationCache.get(this.taskLocalizationKey(task, language));
    if (cached === undefined) {
      return task;
    }
    return { ...task, action: cached.action, location: cached.location, textLanguage: language, localized: true };
  }

  private async buildState(
    room: RoomRecord,
    viewerMemberId: string | null = null,
  ): Promise<RoomState> {
    const fresh = (await this.store.findRoomById(room.id)) ?? room;
    let afterSeq = 0;
    let viewer: StoredMember | null = null;
    if (viewerMemberId !== null) {
      viewer = await this.store.findMember(room.id, viewerMemberId);
      afterSeq = viewer?.historyAfterSeq ?? 0;
    }
    const [members, rawMessages, allTasks] = await Promise.all([
      this.store.listActiveMembers(room.id),
      this.store.listMessages(room.id, afterSeq),
      this.store.listTasks(room.id, viewerMemberId),
    ]);
    // Viewer-scoped builds hide other members' drafts. A null viewer is an
    // internal broadcast payload only (getStateForRoom / broadcastState):
    // it intentionally includes drafts so per-socket filtering in
    // filterStateForSocket can deliver each draft to its creator alone.
    // It must never be returned directly over HTTP.
    const visibleTasks =
      viewerMemberId === null
        ? allTasks
        : allTasks.filter((t) => t.status !== 'draft' || t.createdBy === viewerMemberId);
    const tasks =
      viewer === null
        ? visibleTasks.map((t) => ({ ...t, textLanguage: t.sourceLanguage, localized: false }))
        : await Promise.all(visibleTasks.map((t) => this.localizeTask(t, viewer.listeningLanguage)));

    const messages =
      viewer === null
        ? rawMessages
        : rawMessages.map((m) => {
            const isSender = m.senderId === viewer.memberId;
            return {
              ...m,
              renditions: m.renditions.filter((r) => r.language === viewer.listeningLanguage),
              ...(isSender
                ? {
                    renditionStatuses: m.renditions.map((r) => ({
                      language: r.language,
                      status: r.status,
                    })),
                  }
                : {}),
            };
          });

    const floor =
      fresh.floorMemberId !== null &&
      fresh.floorExpiresAt !== null &&
      new Date(fresh.floorExpiresAt).getTime() > this.now()
        ? { memberId: fresh.floorMemberId, expiresAt: fresh.floorExpiresAt }
        : null;

    // Prior activity = messages sealed at/below this viewer's join
    // boundary (seq <= historyAfterSeq), i.e. history that preceded
    // them and is hidden from their view. Null viewer (broadcast
    // builds) has no boundary, so false. Note maxMessageSeq > afterSeq
    // would instead mean *visible* post-boundary messages.
    const hasPriorActivity =
      viewer !== null && afterSeq > 0
        ? (await this.store.maxMessageSeq(room.id)) > 0
        : false;

    return {
      code: fresh.code,
      name: fresh.name,
      members: members.map(toMember),
      messages,
      tasks,
      revision: fresh.revision,
      floor,
      hasPriorActivity,
    };
  }
}
