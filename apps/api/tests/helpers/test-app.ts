import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { loadEnv, type Env } from '../../src/config/env.js';
import {
  DuplicateMemberError,
  DuplicateRoomCodeError,
  type AuthenticatedMember,
  type MemberProfileInput,
  type MemberProfilePatch,
  type NewStoredMemberInput,
  type RoomRecord,
  type RoomStore,
  type StoredMember,
} from '../../src/rooms/types.js';
import { generateRoomCode, generateSessionToken } from '../../src/rooms/session.js';

export const TEST_DATABASE_URL =
  'postgresql://postgres:postgres@localhost:5432/taalmel_test?sslmode=disable';

export class MemoryRoomStore implements RoomStore {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly members = new Map<string, StoredMember>();
  private readonly tokenOwners = new Map<string, string>();

  private memberKey(roomId: string, memberId: string): string {
    return `${roomId}:${memberId}`;
  }

  async createRoom(input: { code: string; name: string }): Promise<RoomRecord> {
    await Promise.resolve();
    for (const room of this.rooms.values()) {
      if (room.code === input.code) {
        throw new DuplicateRoomCodeError(input.code);
      }
    }

    const room: RoomRecord = {
      id: randomUUID(),
      code: input.code,
      name: input.name,
      createdAt: new Date().toISOString(),
    };
    this.rooms.set(room.id, room);
    return { ...room };
  }

  async findRoomByCode(code: string): Promise<RoomRecord | null> {
    await Promise.resolve();
    for (const room of this.rooms.values()) {
      if (room.code === code) {
        return { ...room };
      }
    }
    return null;
  }

  async findMember(roomId: string, memberId: string): Promise<StoredMember | null> {
    await Promise.resolve();
    const member = this.members.get(this.memberKey(roomId, memberId));
    return member === undefined ? null : { ...member };
  }

  async insertMember(input: NewStoredMemberInput): Promise<StoredMember> {
    await Promise.resolve();
    const key = this.memberKey(input.roomId, input.memberId);
    if (this.members.has(key) || this.tokenOwners.has(input.sessionTokenHash)) {
      throw new DuplicateMemberError(input.roomId, input.memberId);
    }

    const now = new Date().toISOString();
    const member: StoredMember = {
      roomId: input.roomId,
      memberId: input.memberId,
      name: input.name,
      language: input.language,
      role: input.role,
      sessionTokenHash: input.sessionTokenHash,
      joinedAt: now,
      updatedAt: now,
      leftAt: null,
    };
    this.members.set(key, member);
    this.tokenOwners.set(input.sessionTokenHash, key);
    return { ...member };
  }

  async findActiveMemberByTokenHash(tokenHash: string): Promise<AuthenticatedMember | null> {
    await Promise.resolve();
    const ownerKey = this.tokenOwners.get(tokenHash);
    if (ownerKey === undefined) {
      return null;
    }

    const member = this.members.get(ownerKey);
    if (member === undefined || member.leftAt !== null) {
      return null;
    }

    const room = this.rooms.get(member.roomId);
    if (room === undefined) {
      return null;
    }

    return { room: { ...room }, member: { ...member } };
  }

  async listActiveMembers(roomId: string): Promise<StoredMember[]> {
    await Promise.resolve();
    const active: StoredMember[] = [];
    for (const member of this.members.values()) {
      if (member.roomId === roomId && member.leftAt === null) {
        active.push({ ...member });
      }
    }
    return active;
  }

  async countActiveMembers(roomId: string): Promise<number> {
    return (await this.listActiveMembers(roomId)).length;
  }

  async reactivateMember(
    input: MemberProfileInput & { roomId: string; memberId: string },
  ): Promise<StoredMember> {
    await Promise.resolve();
    const key = this.memberKey(input.roomId, input.memberId);
    const existing = this.members.get(key);
    if (existing === undefined) {
      throw new Error('Member not found');
    }

    const updated: StoredMember = {
      ...existing,
      name: input.name,
      language: input.language,
      role: input.role,
      leftAt: null,
      updatedAt: new Date().toISOString(),
    };
    this.members.set(key, updated);
    return { ...updated };
  }

  async updateMember(
    input: MemberProfilePatch & { roomId: string; memberId: string },
  ): Promise<StoredMember> {
    await Promise.resolve();
    const key = this.memberKey(input.roomId, input.memberId);
    const existing = this.members.get(key);
    if (existing === undefined || existing.leftAt !== null) {
      throw new Error('Active member not found');
    }

    const updated: StoredMember = {
      ...existing,
      name: input.name ?? existing.name,
      language: input.language ?? existing.language,
      role: input.role ?? existing.role,
      updatedAt: new Date().toISOString(),
    };
    this.members.set(key, updated);
    return { ...updated };
  }

  async markMemberLeft(roomId: string, memberId: string): Promise<StoredMember> {
    await Promise.resolve();
    const key = this.memberKey(roomId, memberId);
    const existing = this.members.get(key);
    if (existing === undefined || existing.leftAt !== null) {
      throw new Error('Active member not found');
    }

    const now = new Date().toISOString();
    const updated: StoredMember = {
      ...existing,
      leftAt: now,
      updatedAt: now,
    };
    this.members.set(key, updated);
    return { ...updated };
  }

  async close(): Promise<void> {
    // No external resources to close.
  }
}

export function createTestEnv(overrides: NodeJS.ProcessEnv = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: TEST_DATABASE_URL,
    ...overrides,
  });
}

export interface TestContextOptions {
  store?: RoomStore;
  generateRoomCode?: () => string;
  generateSessionToken?: () => string;
}

export interface TestContext {
  app: FastifyInstance;
  store: RoomStore;
}

export function createTestContext(
  overrides: NodeJS.ProcessEnv = {},
  options: TestContextOptions = {},
): TestContext {
  const store = options.store ?? new MemoryRoomStore();
  const app = buildApp(createTestEnv(overrides), {
    roomStore: store,
    generateRoomCode: options.generateRoomCode ?? generateRoomCode,
    generateSessionToken: options.generateSessionToken ?? generateSessionToken,
  });

  return { app, store };
}

export function createTestApp(overrides: NodeJS.ProcessEnv = {}): FastifyInstance {
  return createTestContext(overrides).app;
}
