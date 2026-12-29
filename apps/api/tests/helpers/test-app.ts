import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import type { RoomService } from '../../src/rooms/service.js';
import { loadEnv, type Env } from '../../src/config/env.js';
import {
  DuplicateMemberError,
  DuplicateRoomCodeError,
  type AuthenticatedMember,
  type AcceptPendingMessageInput,
  type FloorState,
  type GuestJoinInput,
  type Language,
  type MemberProfileInput,
  type MemberProfilePatch,
  type MessageView,
  type NewGuestInput,
  type NewMessageInput,
  type NewRenditionInput,
  type NewStoredMemberInput,
  type NewTaskInput,
  type RoomRecord,
  type RoomStore,
  type StoredGuest,
  type StoredGuestMembership,
  type StoredMember,
  type StoredMessage,
  type StoredSocketCredential,
  type StoredSummary,
  type StoredTask,
  type TaskPatch,
  type TaskView,
  type UpsertSummaryInput,
} from '../../src/rooms/types.js';
import type { SarvamClientPort } from '../../src/sarvam/client.js';
import { generateRoomCode, generateSessionToken } from '../../src/rooms/session.js';

export const TEST_DATABASE_URL =
  'postgresql://postgres:postgres@localhost:5432/taalmel_test?sslmode=disable';

export class MemoryRoomStore implements RoomStore {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly members = new Map<string, StoredMember>();
  private readonly tokenOwners = new Map<string, string>();
  private readonly messages = new Map<string, StoredMessage>();
  private readonly renditions = new Map<
    string,
    { language: Language; text: string; audio: Buffer | null; status: string; textLanguage: Language }[]
  >();
  private readonly tasks = new Map<string, StoredTask>();
  private readonly taskResponses = new Map<
    string,
    Map<string, { accepted: boolean; done: boolean }>
  >();
  private readonly summaries = new Map<
    string,
    StoredSummary & { audio: Buffer | null; audioContentType: string | null }
  >();
  private readonly guests = new Map<string, StoredGuest>();
  private readonly guestTokenOwners = new Map<string, string>();
  private readonly socketCredentials = new Map<string, StoredSocketCredential>();
  private readonly roomSeqCounters = new Map<string, number>();

  private memberKey(roomId: string, memberId: string): string {
    return `${roomId}:${memberId}`;
  }

  async createRoom(input: {
    code: string;
    name: string;
    createdByMemberId?: string | null;
  }): Promise<RoomRecord> {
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
      createdByMemberId: input.createdByMemberId ?? null,
      floorMemberId: null,
      floorTurnToken: 0,
      floorExpiresAt: null,
      revision: 0,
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

  async findRoomById(roomId: string): Promise<RoomRecord | null> {
    await Promise.resolve();
    const room = this.rooms.get(roomId);
    return room === undefined ? null : { ...room };
  }

  async listRoomsByCreator(creatorId: string): Promise<RoomRecord[]> {
    await Promise.resolve();
    return [...this.rooms.values()]
      .filter((room) => room.createdByMemberId === creatorId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((room) => ({ ...room }));
  }

  async listMembershipsByGuest(guestId: string): Promise<StoredGuestMembership[]> {
    await Promise.resolve();
    const out: StoredGuestMembership[] = [];
    for (const member of this.members.values()) {
      if (member.guestId !== guestId) continue;
      const room = this.rooms.get(member.roomId);
      if (room === undefined) continue;
      out.push({ ...member, roomCode: room.code, roomName: room.name });
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async deleteRoom(roomId: string): Promise<boolean> {
    await Promise.resolve();
    if (!this.rooms.delete(roomId)) return false;
    // Mirror ON DELETE CASCADE for every room-scoped collection.
    // Guest sessions (this.guests / guestTokenOwners) are untouched.
    for (const [key, member] of [...this.members]) {
      if (member.roomId === roomId) {
        this.members.delete(key);
        this.tokenOwners.delete(member.sessionTokenHash);
      }
    }
    for (const [key, cred] of [...this.socketCredentials]) {
      if (cred.roomId === roomId) this.socketCredentials.delete(key);
    }
    for (const [key, m] of [...this.messages]) {
      if (m.roomId === roomId) {
        this.messages.delete(key);
        this.renditions.delete(key);
      }
    }
    for (const [key, t] of [...this.tasks]) {
      if (t.roomId === roomId) {
        this.tasks.delete(key);
        this.taskResponses.delete(key);
      }
    }
    for (const [key, s] of [...this.summaries]) {
      if (s.roomId === roomId) this.summaries.delete(key);
    }
    this.roomSeqCounters.delete(roomId);
    return true;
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
      voicePreset: input.voicePreset ?? null,
      sessionTokenHash: input.sessionTokenHash,
      joinedAt: now,
      updatedAt: now,
      leftAt: null,
      guestId: null,
      listeningLanguage: input.language,
      historyAfterSeq: 0,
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
      listeningLanguage: input.language ?? existing.listeningLanguage,
      role: input.role ?? existing.role,
      voicePreset: input.voicePreset !== undefined ? input.voicePreset : existing.voicePreset,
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

  async insertGuest(input: NewGuestInput): Promise<StoredGuest> {
    await Promise.resolve();
    const now = new Date().toISOString();
    const guest: StoredGuest = {
      id: randomUUID(),
      name: input.name,
      role: input.role,
      sessionTokenHash: input.sessionTokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.guests.set(guest.id, guest);
    this.guestTokenOwners.set(guest.sessionTokenHash, guest.id);
    return { ...guest };
  }

  async findGuestByTokenHash(tokenHash: string): Promise<StoredGuest | null> {
    await Promise.resolve();
    const id = this.guestTokenOwners.get(tokenHash);
    const guest = id === undefined ? undefined : this.guests.get(id);
    return guest === undefined ? null : { ...guest };
  }

  async revokeGuest(guestId: string): Promise<void> {
    await Promise.resolve();
    const guest = this.guests.get(guestId);
    if (guest !== undefined) {
      this.guests.set(guestId, { ...guest, revokedAt: new Date().toISOString() });
    }
  }

  async findMemberByGuest(guestId: string, roomId: string): Promise<StoredMember | null> {
    await Promise.resolve();
    const member = this.members.get(this.memberKey(roomId, guestId));
    return member === undefined ? null : { ...member };
  }

  async findActiveMemberByGuest(guestId: string): Promise<StoredMember | null> {
    await Promise.resolve();
    for (const member of this.members.values()) {
      if (member.guestId === guestId && member.leftAt === null) {
        return { ...member };
      }
    }
    return null;
  }

  async joinGuestRoom(input: GuestJoinInput): Promise<StoredMember> {
    await Promise.resolve();
    const now = new Date().toISOString();
    for (const [key, member] of this.members) {
      if (member.guestId === input.guestId && member.roomId !== input.roomId && member.leftAt === null) {
        this.members.set(key, { ...member, leftAt: now, updatedAt: now });
      }
    }
    const carriedPreset =
      input.voicePreset ??
      [...this.members.values()]
        .filter((m) => m.guestId === input.guestId && m.voicePreset !== null)
        .sort((a, b) => b.joinedAt.localeCompare(a.joinedAt))[0]?.voicePreset ??
      null;
    const key = this.memberKey(input.roomId, input.guestId);
    const existing = this.members.get(key);
    if (existing !== undefined) {
      const updated: StoredMember = {
        ...existing,
        name: input.name,
        role: input.role,
        voicePreset: carriedPreset,
        language: input.language,
        listeningLanguage: input.language,
        historyAfterSeq: input.historyAfterSeq,
        sessionTokenHash: input.sessionTokenHash,
        guestId: input.guestId,
        leftAt: null,
        updatedAt: now,
      };
      this.members.set(key, updated);
      this.tokenOwners.set(input.sessionTokenHash, key);
      return { ...updated };
    }
    const member: StoredMember = {
      roomId: input.roomId,
      memberId: input.guestId,
      name: input.name,
      language: input.language,
      role: input.role,
      voicePreset: carriedPreset,
      sessionTokenHash: input.sessionTokenHash,
      joinedAt: now,
      updatedAt: now,
      leftAt: null,
      guestId: input.guestId,
      listeningLanguage: input.language,
      historyAfterSeq: input.historyAfterSeq,
    };
    this.members.set(key, member);
    this.tokenOwners.set(input.sessionTokenHash, key);
    return { ...member };
  }

  async maxMessageSeq(roomId: string): Promise<number> {
    await Promise.resolve();
    return this.roomSeqCounters.get(roomId) ?? 0;
  }

  async insertSocketCredential(input: StoredSocketCredential): Promise<void> {
    await Promise.resolve();
    this.socketCredentials.set(input.tokenHash, { ...input });
  }

  async findSocketCredential(tokenHash: string): Promise<StoredSocketCredential | null> {
    await Promise.resolve();
    const found = this.socketCredentials.get(tokenHash);
    return found === undefined ? null : { ...found };
  }

  async acquireFloor(
    roomId: string,
    memberId: string,
    expiresAtIso: string,
    nowIso: string,
  ): Promise<{ turnToken: number } | null> {
    await Promise.resolve();
    const room = this.rooms.get(roomId);
    if (room === undefined) return null;
    const heldByOther =
      room.floorMemberId !== null &&
      room.floorMemberId !== memberId &&
      room.floorExpiresAt !== null &&
      room.floorExpiresAt >= nowIso;
    if (heldByOther) return null;
    if (
      room.floorMemberId === memberId &&
      room.floorExpiresAt !== null &&
      room.floorExpiresAt >= nowIso
    ) {
      return { turnToken: room.floorTurnToken };
    }
    room.floorMemberId = memberId;
    room.floorExpiresAt = expiresAtIso;
    room.floorTurnToken += 1;
    return { turnToken: room.floorTurnToken };
  }

  async releaseFloor(roomId: string, memberId: string, turnToken: number): Promise<boolean> {
    await Promise.resolve();
    const room = this.rooms.get(roomId);
    if (room === undefined) return false;
    if (room.floorMemberId !== memberId || room.floorTurnToken !== turnToken) return false;
    room.floorMemberId = null;
    room.floorExpiresAt = null;
    return true;
  }

  async getFloor(roomId: string): Promise<FloorState | null> {
    await Promise.resolve();
    const room = this.rooms.get(roomId);
    if (room === undefined || room.floorMemberId === null || room.floorExpiresAt === null) {
      return null;
    }
    return {
      memberId: room.floorMemberId,
      turnToken: room.floorTurnToken,
      expiresAt: room.floorExpiresAt,
    };
  }

  async bumpRevision(roomId: string): Promise<number> {
    await Promise.resolve();
    const room = this.rooms.get(roomId);
    if (room === undefined) return 0;
    room.revision += 1;
    return room.revision;
  }

  async acceptPendingMessage(input: AcceptPendingMessageInput): Promise<StoredMessage | null> {
    await Promise.resolve();
    const room = this.rooms.get(input.floor.roomId);
    if (room === undefined) return null;
    if (room.floorMemberId !== input.floor.memberId || room.floorTurnToken !== input.floor.turnToken) {
      return null;
    }
    const existing = await this.findMessageByClientId(input.message.roomId, input.message.clientId);
    if (existing !== null) return existing;
    room.floorMemberId = null;
    room.floorExpiresAt = null;
    room.revision += 1;
    const roomSeq = (this.roomSeqCounters.get(input.message.roomId) ?? 0) + 1;
    this.roomSeqCounters.set(input.message.roomId, roomSeq);
    const message: StoredMessage = {
      id: randomUUID(),
      roomId: input.message.roomId,
      clientId: input.message.clientId,
      senderId: input.message.senderId,
      sourceLanguage: input.message.sourceLanguage,
      sourceText: input.message.sourceText,
      status: 'pending',
      roomSeq,
      attempts: 0,
      voicePreset: input.message.voicePreset ?? null,
      audio: input.message.audio,
      audioContentType: input.message.audioContentType,
      durationSeconds: input.message.durationSeconds,
      createdAt: new Date().toISOString(),
    };
    this.messages.set(message.id, message);
    const rows = input.languages.map((language) => ({
      language,
      text: '',
      audio: null,
      status: 'pending',
      textLanguage: language,
    }));
    this.renditions.set(message.id, rows);
    return { ...message };
  }

  async claimPendingMessages(limit: number): Promise<StoredMessage[]> {
    await Promise.resolve();
    const staleBefore = Date.now() - 60000;
    const claimed: StoredMessage[] = [];
    const sorted = [...this.messages.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const m of sorted) {
      if (claimed.length >= limit) break;
      const createdMs = new Date(m.createdAt).getTime();
      const renditionRows = this.renditions.get(m.id) ?? [];
      const hasUnfinished = renditionRows.some(
        (r) => r.status === 'pending' || r.status === 'translating' || r.status === 'synthesizing',
      );
      const resumeReady = m.status === 'ready' && hasUnfinished;
      const transcriptionPath =
        (m.status === 'pending' || (m.status === 'transcribing' && createdMs < staleBefore)) &&
        m.attempts < 3;
      if (!resumeReady && !transcriptionPath) continue;
      const updated: StoredMessage = resumeReady
        ? { ...m }
        : { ...m, status: 'transcribing', attempts: m.attempts + 1 };
      this.messages.set(m.id, updated);
      claimed.push({ ...updated });
    }
    return claimed;
  }

  async updateMessageTranscription(
    messageId: string,
    sourceLanguage: Language,
    sourceText: string,
    status: string,
  ): Promise<void> {
    await Promise.resolve();
    const m = this.messages.get(messageId);
    if (m !== undefined) {
      this.messages.set(messageId, { ...m, sourceLanguage, sourceText, status });
    }
  }

  async listRenditionStatuses(
    messageId: string,
  ): Promise<{ language: Language; status: string }[]> {
    await Promise.resolve();
    return (this.renditions.get(messageId) ?? []).map((r) => ({
      language: r.language,
      status: r.status,
    }));
  }

  async insertMessage(input: NewMessageInput): Promise<StoredMessage> {
    await Promise.resolve();
    const existing = await this.findMessageByClientId(input.roomId, input.clientId);
    if (existing !== null) {
      return existing;
    }
    const roomSeq = (this.roomSeqCounters.get(input.roomId) ?? 0) + 1;
    this.roomSeqCounters.set(input.roomId, roomSeq);
    const message: StoredMessage = {
      id: randomUUID(),
      roomId: input.roomId,
      clientId: input.clientId,
      senderId: input.senderId,
      sourceLanguage: input.sourceLanguage,
      sourceText: input.sourceText,
      status: input.status ?? 'sent',
      roomSeq,
      attempts: input.attempts ?? 0,
      voicePreset: input.voicePreset ?? null,
      audio: input.audio,
      audioContentType: input.audioContentType,
      durationSeconds: input.durationSeconds,
      createdAt: input.createdAt ?? new Date().toISOString(),
    };
    this.messages.set(message.id, message);
    return { ...message };
  }

  async findMessageByClientId(roomId: string, clientId: string): Promise<StoredMessage | null> {
    await Promise.resolve();
    for (const m of this.messages.values()) {
      if (m.roomId === roomId && m.clientId === clientId) {
        return { ...m };
      }
    }
    return null;
  }

  async insertRendition(input: NewRenditionInput): Promise<void> {
    await this.upsertRendition(input);
  }

  async upsertRendition(input: NewRenditionInput): Promise<void> {
    await Promise.resolve();
    const list = this.renditions.get(input.messageId) ?? [];
    const entry = {
      language: input.language,
      text: input.text,
      audio: input.audio,
      status: input.status ?? 'ready',
      textLanguage: input.textLanguage ?? input.language,
    };
    const idx = list.findIndex((r) => r.language === input.language);
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
    this.renditions.set(input.messageId, list);
  }

  async listMessages(roomId: string, afterSeq = 0): Promise<MessageView[]> {
    await Promise.resolve();
    return [...this.messages.values()]
      .filter((m) => m.roomId === roomId && m.roomSeq > afterSeq)
      .sort((a, b) => a.roomSeq - b.roomSeq)
      .map((m) => ({
        id: m.id,
        senderId: m.senderId,
        sourceLanguage: m.sourceLanguage,
        sourceText: m.sourceText,
        status: m.status,
        roomSeq: m.roomSeq,
        createdAt: new Date(m.createdAt).getTime(),
        ...(m.durationSeconds !== null ? { duration: m.durationSeconds } : {}),
        hasAudio: m.audio !== null,
        renditions: (this.renditions.get(m.id) ?? []).map((r) => ({
          language: r.language,
          text: r.text,
          audioReady: r.audio !== null,
          status: r.status ?? 'ready',
          textLanguage: r.textLanguage ?? r.language,
        })),
      }));
  }

  async getMessageAudio(
    messageId: string,
  ): Promise<{ roomId: string; roomSeq: number; audio: Buffer; contentType: string } | null> {
    await Promise.resolve();
    const m = this.messages.get(messageId);
    if (m === undefined || m.audio === null) {
      return null;
    }
    return {
      roomId: m.roomId,
      roomSeq: m.roomSeq,
      audio: m.audio,
      contentType: m.audioContentType ?? 'application/octet-stream',
    };
  }

  async getRenditionAudio(
    messageId: string,
    language: Language,
  ): Promise<{ roomId: string; roomSeq: number; audio: Buffer } | null> {
    await Promise.resolve();
    const m = this.messages.get(messageId);
    const r = (this.renditions.get(messageId) ?? []).find((x) => x.language === language);
    if (m === undefined || r === undefined || r.audio === null) {
      return null;
    }
    return { roomId: m.roomId, roomSeq: m.roomSeq, audio: r.audio };
  }

  async insertTask(input: NewTaskInput): Promise<StoredTask> {
    await Promise.resolve();
    const task: StoredTask = {
      id: randomUUID(),
      roomId: input.roomId,
      sourceMessageId: input.sourceMessageId,
      createdBy: input.createdBy,
      action: input.action,
      location: input.location,
      headcount: input.headcount,
      sourceLanguage: input.sourceLanguage,
      status: 'draft',
      createdAt: new Date().toISOString(),
    };
    this.tasks.set(task.id, task);
    return { ...task };
  }

  async findTask(taskId: string): Promise<StoredTask | null> {
    await Promise.resolve();
    const task = this.tasks.get(taskId);
    return task === undefined ? null : { ...task };
  }

  async updateTask(taskId: string, patch: TaskPatch): Promise<StoredTask> {
    await Promise.resolve();
    const existing = this.tasks.get(taskId);
    if (existing === undefined) {
      throw new Error('Task not found');
    }
    const updated: StoredTask = {
      ...existing,
      ...(patch.action !== undefined ? { action: patch.action } : {}),
      ...(patch.location !== undefined ? { location: patch.location } : {}),
      ...(patch.headcount !== undefined ? { headcount: patch.headcount } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
    };
    this.tasks.set(taskId, updated);
    return { ...updated };
  }

  async listTasks(roomId: string, viewerMemberId: string | null): Promise<TaskView[]> {
    void viewerMemberId;
    await Promise.resolve();
    return [...this.tasks.values()]
      .filter((t) => t.roomId === roomId && t.status !== 'cancelled')
      .map((t) => ({
        id: t.id,
        sourceMessageId: t.sourceMessageId ?? '',
        createdBy: t.createdBy,
        action: t.action,
        location: t.location,
        headcount: t.headcount,
        status: t.status,
        sourceLanguage: t.sourceLanguage,
        textLanguage: t.sourceLanguage,
        localized: false,
        responses: [...(this.taskResponses.get(t.id)?.entries() ?? [])].map(
          ([memberId, r]) => ({ memberId, accepted: r.accepted, done: r.done }),
        ),
      }));
  }

  async respondToTask(
    taskId: string,
    memberId: string,
    action: 'accept' | 'undo' | 'done',
  ): Promise<StoredTask | null> {
    await Promise.resolve();
    const task = this.tasks.get(taskId);
    if (task === undefined || task.status !== 'published') {
      return task === undefined ? null : { ...task };
    }
    const responses = this.taskResponses.get(taskId) ?? new Map();
    const existing = responses.get(memberId);
    if (action === 'accept') {
      if (existing?.accepted !== true) {
        const count = [...responses.values()].filter((r) => r.accepted).length;
        if (count >= task.headcount) {
          return { ...task };
        }
      }
      responses.set(memberId, { accepted: true, done: existing?.done ?? false });
    } else if (action === 'undo') {
      if (existing !== undefined) {
        responses.set(memberId, { accepted: false, done: false });
      }
    } else if (existing?.accepted === true) {
      responses.set(memberId, { accepted: true, done: !existing.done });
    }
    this.taskResponses.set(taskId, responses);
    return { ...task };
  }

  private publicSummary(
    entry: StoredSummary & { audio: Buffer | null; audioContentType: string | null },
  ): StoredSummary {
    const { audio, audioContentType: _audioContentType, ...rest } = entry;
    void _audioContentType;
    return { ...rest, sourceMessageIds: [...rest.sourceMessageIds], audioReady: audio !== null };
  }

  async findSummary(
    roomId: string,
    language: Language,
    windowMinutes: number,
  ): Promise<StoredSummary | null> {
    await Promise.resolve();
    for (const entry of this.summaries.values()) {
      if (
        entry.roomId === roomId &&
        entry.language === language &&
        entry.windowMinutes === windowMinutes
      ) {
        return this.publicSummary(entry);
      }
    }
    return null;
  }

  async findSummaryById(summaryId: string): Promise<StoredSummary | null> {
    await Promise.resolve();
    const entry = this.summaries.get(summaryId);
    return entry === undefined ? null : this.publicSummary(entry);
  }

  async upsertSummary(input: UpsertSummaryInput): Promise<StoredSummary> {
    await Promise.resolve();
    const now = new Date().toISOString();
    let existing: (StoredSummary & { audio: Buffer | null; audioContentType: string | null }) | undefined;
    for (const entry of this.summaries.values()) {
      if (
        entry.roomId === input.roomId &&
        entry.language === input.language &&
        entry.windowMinutes === input.windowMinutes
      ) {
        existing = entry;
        break;
      }
    }

    const entry = {
      id: existing?.id ?? randomUUID(),
      roomId: input.roomId,
      language: input.language,
      windowMinutes: input.windowMinutes,
      fingerprint: input.fingerprint,
      summaryText: input.summaryText,
      sourceMessageIds: [...input.sourceMessageIds],
      sourceMessageCount: input.sourceMessageCount,
      audioReady: false,
      audio: null,
      audioContentType: null,
      createdAt: now,
      updatedAt: now,
    };
    this.summaries.set(entry.id, entry);
    return this.publicSummary(entry);
  }

  async updateSummaryAudio(
    summaryId: string,
    audio: Buffer,
    contentType: string,
  ): Promise<void> {
    await Promise.resolve();
    const entry = this.summaries.get(summaryId);
    if (entry === undefined) {
      return;
    }
    entry.audio = audio;
    entry.audioContentType = contentType;
    entry.audioReady = true;
    entry.updatedAt = new Date().toISOString();
  }

  async getSummaryAudio(
    summaryId: string,
  ): Promise<{ audio: Buffer; contentType: string } | null> {
    await Promise.resolve();
    const entry = this.summaries.get(summaryId);
    if (entry === undefined || entry.audio === null) {
      return null;
    }
    return {
      audio: entry.audio,
      contentType: entry.audioContentType ?? 'audio/wav',
    };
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
  sarvamClient?: SarvamClientPort | null;
  now?: () => number;
}

export interface TestContext {
  app: FastifyInstance;
  store: RoomStore;
  service: RoomService;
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
    ...(options.sarvamClient !== undefined ? { sarvamClient: options.sarvamClient } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });

  return { app, store, service: app.roomService };
}

export function createTestApp(overrides: NodeJS.ProcessEnv = {}): FastifyInstance {
  return createTestContext(overrides).app;
}
