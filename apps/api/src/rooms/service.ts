import { AppError } from '../errors/app-error.js';
import {
  extractBearerToken,
  generateRoomCode,
  generateSessionToken,
  hashSessionToken,
  normalizeRoomCode,
  sessionTokenMatches,
} from './session.js';
import {
  DuplicateRoomCodeError,
  DuplicateMemberError,
  toMember,
  type AuthenticatedMember,
  type Member,
  type MemberProfileInput,
  type MemberProfilePatch,
  type RoomPreview,
  type RoomRecord,
  type RoomState,
  type RoomStore,
  type StoredMember,
} from './types.js';

const MAX_ROOM_CODE_ATTEMPTS = 8;

export interface RoomServiceOptions {
  store: RoomStore;
  generateCode?: () => string;
  generateToken?: () => string;
}

export interface JoinMemberResult {
  room: RoomRecord;
  member: Member;
  token: string | null;
  state: RoomState;
  joined: boolean;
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
}

export class RoomService {
  private readonly store: RoomStore;
  private readonly generateCode: () => string;
  private readonly generateToken: () => string;

  constructor(options: RoomServiceOptions) {
    this.store = options.store;
    this.generateCode = options.generateCode ?? generateRoomCode;
    this.generateToken = options.generateToken ?? generateSessionToken;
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
    await this.requireSession(room, token);

    return this.buildState(room);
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

    const authenticated = await this.store.findActiveMemberByTokenHash(hashSessionToken(token));

    if (authenticated === null) {
      throw new AppError(401, 'UNAUTHENTICATED', 'A valid member session is required');
    }

    return {
      room: authenticated.room,
      session: {
        roomId: authenticated.room.id,
        roomCode: authenticated.room.code,
        memberId: authenticated.member.memberId,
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
      state: await this.buildState(room),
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
  async authenticateRoomMember(
    code: string,
    token: string | null,
  ): Promise<StoredMember> {
    const room = await this.requireRoom(code);
    return this.requireSession(room, token);
  }

  private async buildState(room: RoomRecord): Promise<RoomState> {
    const members = await this.store.listActiveMembers(room.id);

    return {
      code: room.code,
      name: room.name,
      members: members.map(toMember),
      messages: [],
      tasks: [],
    };
  }
}

export function bearerTokenFromHeader(authorization: string | undefined): string | null {
  return extractBearerToken(authorization);
}
