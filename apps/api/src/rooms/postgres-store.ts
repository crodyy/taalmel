import type { Pool } from 'pg';
import {
  DuplicateMemberError,
  DuplicateRoomCodeError,
  type AcceptPendingMessageInput,
  type AuthenticatedMember,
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
  type Role,
  type VoicePreset,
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
} from './types.js';

interface RoomRow {
  id: string;
  code: string;
  name: string;
  created_at: Date | string;
  created_by_member_id: string | null;
  floor_member_id: string | null;
  floor_turn_token: string | number;
  floor_expires_at: Date | string | null;
  revision: string | number;
}

interface MemberRow {
  room_id: string;
  member_id: string;
  name: string;
  language: string;
  role: string;
  session_token_hash: string;
  joined_at: Date | string;
  updated_at: Date | string;
  left_at: Date | string | null;
  guest_id: string | null;
  listening_language: string | null;
  history_after_seq: string | number;
  voice_preset: string | null;
}

interface JoinedMemberRow extends MemberRow {
  room_code: string;
  room_name: string;
  room_created_at: Date | string;
  created_by_member_id: string | null;
  floor_member_id: string | null;
  floor_turn_token: string | number;
  floor_expires_at: Date | string | null;
  revision: string | number;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

function toIso(value: Date | string): string {
  return typeof value === 'string' ? value : value.toISOString();
}

function mapRoom(row: RoomRow): RoomRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    createdAt: toIso(row.created_at),
    createdByMemberId: row.created_by_member_id ?? null,
    floorMemberId: row.floor_member_id ?? null,
    floorTurnToken: Number(row.floor_turn_token ?? 0),
    floorExpiresAt:
      row.floor_expires_at === null || row.floor_expires_at === undefined
        ? null
        : toIso(row.floor_expires_at),
    revision: Number(row.revision ?? 0),
  };
}

interface TaskRow {
  id: string;
  room_id: string;
  source_message_id: string | null;
  created_by: string;
  action: string;
  location: string;
  headcount: number;
  status: string;
  source_language: string;
  created_at: Date | string;
}

function mapTask(row: TaskRow): StoredTask {
  return {
    id: row.id,
    roomId: row.room_id,
    sourceMessageId: row.source_message_id,
    createdBy: row.created_by,
    action: row.action,
    location: row.location,
    headcount: row.headcount,
    status: row.status,
    sourceLanguage: (row.source_language ?? 'en') as Language,
    createdAt: toIso(row.created_at),
  };
}

const TASK_COLUMNS =
  'id, room_id, source_message_id, created_by, action, location, headcount, status, source_language, created_at';

interface MessageRow {
  id: string;
  room_id: string;
  client_id: string;
  sender_id: string;
  source_language: string;
  source_text: string;
  status: string;
  audio: Buffer | null;
  audio_content_type: string | null;
  duration_sec: number | null;
  room_seq: string | number;
  attempts: string | number;
  voice_preset: string | null;
  created_at: Date | string;
}

function mapMessage(row: MessageRow): StoredMessage {
  return {
    id: row.id,
    roomId: row.room_id,
    clientId: row.client_id,
    senderId: row.sender_id,
    sourceLanguage: row.source_language as Language,
    sourceText: row.source_text,
    status: row.status,
    audio: row.audio,
    audioContentType: row.audio_content_type,
    durationSeconds: row.duration_sec,
    roomSeq: Number(row.room_seq ?? 0),
    attempts: Number(row.attempts ?? 0),
    voicePreset: (row.voice_preset ?? null) as VoicePreset | null,
    createdAt: toIso(row.created_at),
  };
}

interface SummaryRow {
  id: string;
  room_id: string;
  language: string;
  window_minutes: number;
  fingerprint: string;
  summary_text: string;
  source_message_ids: unknown;
  source_message_count: number;
  audio_ready: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

const SUMMARY_COLUMNS =
  'id, room_id, language, window_minutes, fingerprint, summary_text, source_message_ids, source_message_count, (audio is not null) as audio_ready, created_at, updated_at';

function parseSourceMessageIds(value: unknown): string[] {
  const parsed = typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed.filter((item): item is string => typeof item === 'string');
}

function mapSummary(row: SummaryRow): StoredSummary {
  return {
    id: row.id,
    roomId: row.room_id,
    language: row.language as Language,
    windowMinutes: row.window_minutes,
    fingerprint: row.fingerprint,
    summaryText: row.summary_text,
    sourceMessageIds: parseSourceMessageIds(row.source_message_ids),
    sourceMessageCount: row.source_message_count,
    audioReady: row.audio_ready,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapMember(row: MemberRow): StoredMember {
  return {
    roomId: row.room_id,
    memberId: row.member_id,
    name: row.name,
    language: row.language as Language,
    role: row.role as Role,
    voicePreset: (row.voice_preset ?? null) as VoicePreset | null,
    sessionTokenHash: row.session_token_hash,
    joinedAt: toIso(row.joined_at),
    updatedAt: toIso(row.updated_at),
    leftAt: row.left_at === null ? null : toIso(row.left_at),
    guestId: row.guest_id ?? null,
    listeningLanguage: (row.listening_language ?? row.language) as Language,
    historyAfterSeq: Number(row.history_after_seq ?? 0),
  };
}

interface GuestRow {
  id: string;
  name: string;
  role: string;
  session_token_hash: string;
  expires_at: Date | string;
  revoked_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapGuest(row: GuestRow): StoredGuest {
  return {
    id: row.id,
    name: row.name,
    role: row.role as Role,
    sessionTokenHash: row.session_token_hash,
    expiresAt: toIso(row.expires_at),
    revokedAt: row.revoked_at === null ? null : toIso(row.revoked_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export class PostgresRoomStore implements RoomStore {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async createRoom(input: {
    code: string;
    name: string;
    createdByMemberId?: string | null;
  }): Promise<RoomRecord> {
    try {
      const result = await this.pool.query<RoomRow>(
        `insert into rooms (code, name, created_by_member_id)
         values ($1, $2, $3)
         returning id, code, name, created_at, created_by_member_id, floor_member_id, floor_turn_token, floor_expires_at, revision`,
        [input.code, input.name, input.createdByMemberId ?? null],
      );
      const row = result.rows[0];

      if (row === undefined) {
        throw new Error('Room insert returned no row');
      }

      return mapRoom(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateRoomCodeError(input.code);
      }

      throw error;
    }
  }

  async findRoomByCode(code: string): Promise<RoomRecord | null> {
    const result = await this.pool.query<RoomRow>(
      `select id, code, name, created_at, created_by_member_id, floor_member_id, floor_turn_token, floor_expires_at, revision
       from rooms
       where code = $1`,
      [code],
    );
    const row = result.rows[0];

    return row === undefined ? null : mapRoom(row);
  }

  async findRoomById(roomId: string): Promise<RoomRecord | null> {
    const result = await this.pool.query<RoomRow>(
      `select id, code, name, created_at, created_by_member_id, floor_member_id, floor_turn_token, floor_expires_at, revision from rooms where id = $1`,
      [roomId],
    );
    const row = result.rows[0];
    return row === undefined ? null : mapRoom(row);
  }

  async listRoomsByCreator(creatorId: string): Promise<RoomRecord[]> {
    const result = await this.pool.query<RoomRow>(
      `select id, code, name, created_at, created_by_member_id, floor_member_id, floor_turn_token, floor_expires_at, revision
       from rooms
       where created_by_member_id = $1
       order by created_at desc`,
      [creatorId],
    );
    return result.rows.map(mapRoom);
  }

  async listMembershipsByGuest(guestId: string): Promise<StoredGuestMembership[]> {
    const result = await this.pool.query<JoinedMemberRow>(
      `select m.room_id, m.member_id, m.name, m.language, m.role, m.session_token_hash,
              m.joined_at, m.updated_at, m.left_at, m.guest_id, m.listening_language, m.history_after_seq, m.voice_preset,
              r.code as room_code, r.name as room_name, r.created_at as room_created_at,
              r.created_by_member_id, r.floor_member_id, r.floor_turn_token, r.floor_expires_at, r.revision
       from room_members m
       join rooms r on r.id = m.room_id
       where m.guest_id = $1
       order by m.updated_at desc`,
      [guestId],
    );
    return result.rows.map((row) => ({
      ...mapMember(row),
      roomCode: row.room_code,
      roomName: row.room_name,
    }));
  }

  async deleteRoom(roomId: string): Promise<boolean> {
    // All room FKs (members, messages, renditions via messages, tasks,
    // responses via tasks, summaries, socket credentials) are ON DELETE
    // CASCADE, so this single delete removes the whole room. Guest
    // sessions are referenced by memberships, not the reverse, and stay.
    const result = await this.pool.query(`delete from rooms where id = $1`, [roomId]);
    return (result.rowCount ?? 0) > 0;
  }

  async findMember(roomId: string, memberId: string): Promise<StoredMember | null> {
    const result = await this.pool.query<MemberRow>(
      `select room_id, member_id, name, language, role, session_token_hash,
              joined_at, updated_at, left_at, guest_id, listening_language, history_after_seq, voice_preset
       from room_members
       where room_id = $1 and member_id = $2`,
      [roomId, memberId],
    );
    const row = result.rows[0];

    return row === undefined ? null : mapMember(row);
  }

  async insertMember(input: NewStoredMemberInput): Promise<StoredMember> {
    try {
      const result = await this.pool.query<MemberRow>(
        `insert into room_members
           (room_id, member_id, name, language, role, session_token_hash, voice_preset)
         values ($1, $2, $3, $4, $5, $6, $7)
         returning room_id, member_id, name, language, role, session_token_hash,
                   joined_at, updated_at, left_at, guest_id, listening_language, history_after_seq, voice_preset`,
        [
          input.roomId,
          input.memberId,
          input.name,
          input.language,
          input.role,
          input.sessionTokenHash,
          input.voicePreset ?? null,
        ],
      );
      const row = result.rows[0];

      if (row === undefined) {
        throw new Error('Member insert returned no row');
      }

      return mapMember(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateMemberError(input.roomId, input.memberId);
      }

      throw error;
    }
  }

  async findActiveMemberByTokenHash(tokenHash: string): Promise<AuthenticatedMember | null> {
    const result = await this.pool.query<JoinedMemberRow>(
      `select m.room_id, m.member_id, m.name, m.language, m.role, m.session_token_hash,
              m.joined_at, m.updated_at, m.left_at, m.guest_id, m.listening_language, m.history_after_seq, m.voice_preset,
              r.code as room_code, r.name as room_name, r.created_at as room_created_at,
              r.created_by_member_id, r.floor_member_id, r.floor_turn_token, r.floor_expires_at, r.revision
       from room_members m
       join rooms r on r.id = m.room_id
       where m.session_token_hash = $1 and m.left_at is null
       limit 1`,
      [tokenHash],
    );
    const row = result.rows[0];

    if (row === undefined) {
      return null;
    }

    return {
      room: {
        id: row.room_id,
        code: row.room_code,
        name: row.room_name,
        createdAt: toIso(row.room_created_at),
        createdByMemberId: row.created_by_member_id ?? null,
        floorMemberId: row.floor_member_id ?? null,
        floorTurnToken: Number(row.floor_turn_token ?? 0),
        floorExpiresAt:
          row.floor_expires_at === null || row.floor_expires_at === undefined
            ? null
            : toIso(row.floor_expires_at),
        revision: Number(row.revision ?? 0),
      },
      member: mapMember(row),
    };
  }

  async listActiveMembers(roomId: string): Promise<StoredMember[]> {
    const result = await this.pool.query<MemberRow>(
      `select room_id, member_id, name, language, role, session_token_hash,
              joined_at, updated_at, left_at, guest_id, listening_language, history_after_seq, voice_preset
       from room_members
       where room_id = $1 and left_at is null
       order by joined_at asc, member_id asc`,
      [roomId],
    );

    return result.rows.map(mapMember);
  }

  async countActiveMembers(roomId: string): Promise<number> {
    const result = await this.pool.query<{ count: number }>(
      `select count(*)::int as count
       from room_members
       where room_id = $1 and left_at is null`,
      [roomId],
    );

    return result.rows[0]?.count ?? 0;
  }

  async reactivateMember(
    input: MemberProfileInput & { roomId: string; memberId: string },
  ): Promise<StoredMember> {
    const result = await this.pool.query<MemberRow>(
      `update room_members
       set name = $3, language = $4, role = $5, left_at = null, updated_at = now()
       where room_id = $1 and member_id = $2
       returning room_id, member_id, name, language, role, session_token_hash,
                 joined_at, updated_at, left_at, guest_id, listening_language, history_after_seq, voice_preset`,
      [input.roomId, input.memberId, input.name, input.language, input.role],
    );
    const row = result.rows[0];

    if (row === undefined) {
      throw new Error('Member reactivation matched no row');
    }

    return mapMember(row);
  }

  async updateMember(
    input: MemberProfilePatch & { roomId: string; memberId: string },
  ): Promise<StoredMember> {
    const assignments = ['updated_at = now()'];
    const values: unknown[] = [input.roomId, input.memberId];

    if (input.name !== undefined) {
      values.push(input.name);
      assignments.push(`name = $${String(values.length)}`);
    }
    if (input.language !== undefined) {
      values.push(input.language);
      assignments.push(`language = $${String(values.length)}`);
      assignments.push(`listening_language = $${String(values.length)}`);
    }
    if (input.role !== undefined) {
      values.push(input.role);
      assignments.push(`role = $${String(values.length)}`);
    }
    if (input.voicePreset !== undefined) {
      values.push(input.voicePreset ?? null);
      assignments.push(`voice_preset = $${String(values.length)}`);
    }

    const result = await this.pool.query<MemberRow>(
      `update room_members
       set ${assignments.join(', ')}
       where room_id = $1 and member_id = $2 and left_at is null
       returning room_id, member_id, name, language, role, session_token_hash,
                 joined_at, updated_at, left_at, guest_id, listening_language, history_after_seq, voice_preset`,
      values,
    );
    const row = result.rows[0];

    if (row === undefined) {
      throw new Error('Member update matched no active row');
    }

    return mapMember(row);
  }

  async markMemberLeft(roomId: string, memberId: string): Promise<StoredMember> {
    const result = await this.pool.query<MemberRow>(
      `update room_members
       set left_at = now(), updated_at = now()
       where room_id = $1 and member_id = $2 and left_at is null
       returning room_id, member_id, name, language, role, session_token_hash,
                 joined_at, updated_at, left_at, guest_id, listening_language, history_after_seq, voice_preset`,
      [roomId, memberId],
    );
    const row = result.rows[0];

    if (row === undefined) {
      throw new Error('Member leave matched no active row');
    }

    return mapMember(row);
  }

  async insertGuest(input: NewGuestInput): Promise<StoredGuest> {
    const result = await this.pool.query<GuestRow>(
      `insert into guest_sessions (name, role, session_token_hash, expires_at)
       values ($1, $2, $3, $4)
       returning id, name, role, session_token_hash, expires_at, revoked_at, created_at, updated_at`,
      [input.name, input.role, input.sessionTokenHash, input.expiresAt],
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw new Error('Guest insert returned no row');
    }
    return mapGuest(row);
  }

  async findGuestByTokenHash(tokenHash: string): Promise<StoredGuest | null> {
    const result = await this.pool.query<GuestRow>(
      `select id, name, role, session_token_hash, expires_at, revoked_at, created_at, updated_at
       from guest_sessions
       where session_token_hash = $1`,
      [tokenHash],
    );
    const row = result.rows[0];
    return row === undefined ? null : mapGuest(row);
  }

  async revokeGuest(guestId: string): Promise<void> {
    await this.pool.query(
      `update guest_sessions set revoked_at = now(), updated_at = now()
       where id = $1 and revoked_at is null`,
      [guestId],
    );
  }

  async findMemberByGuest(guestId: string, roomId: string): Promise<StoredMember | null> {
    const result = await this.pool.query<MemberRow>(
      `select room_id, member_id, name, language, role, session_token_hash,
              joined_at, updated_at, left_at, guest_id, listening_language, history_after_seq, voice_preset
       from room_members
       where guest_id = $1 and room_id = $2`,
      [guestId, roomId],
    );
    const row = result.rows[0];
    return row === undefined ? null : mapMember(row);
  }

  async findActiveMemberByGuest(guestId: string): Promise<StoredMember | null> {
    const result = await this.pool.query<MemberRow>(
      `select room_id, member_id, name, language, role, session_token_hash,
              joined_at, updated_at, left_at, guest_id, listening_language, history_after_seq, voice_preset
       from room_members
       where guest_id = $1 and left_at is null
       limit 1`,
      [guestId],
    );
    const row = result.rows[0];
    return row === undefined ? null : mapMember(row);
  }

  async joinGuestRoom(input: GuestJoinInput): Promise<StoredMember> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query(`select id from guest_sessions where id = $1 for update`, [input.guestId]);
      await client.query(
        `update room_members
         set left_at = now(), updated_at = now()
         where guest_id = $1 and room_id <> $2 and left_at is null`,
        [input.guestId, input.roomId],
      );
      const result = await client.query<MemberRow>(
        `insert into room_members
           (room_id, member_id, name, language, role, session_token_hash, guest_id, listening_language, history_after_seq, voice_preset)
         values ($1, $2, $3, $4, $5, $6, $7, $4, $8, coalesce($9, (select voice_preset from room_members where guest_id = $7 and voice_preset is not null order by joined_at desc limit 1)))
         on conflict (room_id, member_id) do update
           set name = excluded.name,
               language = excluded.language,
               role = excluded.role,
               voice_preset = coalesce(excluded.voice_preset, room_members.voice_preset),
               session_token_hash = excluded.session_token_hash,
               guest_id = excluded.guest_id,
               listening_language = excluded.listening_language,
               history_after_seq = excluded.history_after_seq,
               joined_at = now(),
               updated_at = now(),
               left_at = null
         returning room_id, member_id, name, language, role, session_token_hash,
                   joined_at, updated_at, left_at, guest_id, listening_language, history_after_seq, voice_preset`,
        [
          input.roomId,
          input.guestId,
          input.name,
          input.language,
          input.role,
          input.sessionTokenHash,
          input.guestId,
          input.historyAfterSeq,
          input.voicePreset ?? null,
        ],
      );
      await client.query('commit');
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error('Guest room join returned no row');
      }
      return mapMember(row);
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  async maxMessageSeq(roomId: string): Promise<number> {
    const result = await this.pool.query<{ max_seq: string | number }>(
      `select coalesce(max(room_seq), 0) as max_seq from messages where room_id = $1`,
      [roomId],
    );
    return Number(result.rows[0]?.max_seq ?? 0);
  }

  async insertSocketCredential(input: StoredSocketCredential): Promise<void> {
    await this.pool.query(
      `insert into socket_credentials (token_hash, room_id, member_id, expires_at)
       values ($1, $2, $3, $4)
       on conflict (token_hash) do nothing`,
      [input.tokenHash, input.roomId, input.memberId, input.expiresAt],
    );
  }

  async findSocketCredential(tokenHash: string): Promise<StoredSocketCredential | null> {
    const result = await this.pool.query<{
      token_hash: string;
      room_id: string;
      member_id: string;
      expires_at: Date | string;
    }>(
      `select token_hash, room_id, member_id, expires_at
       from socket_credentials
       where token_hash = $1`,
      [tokenHash],
    );
    const row = result.rows[0];
    if (row === undefined) {
      return null;
    }
    return {
      tokenHash: row.token_hash,
      roomId: row.room_id,
      memberId: row.member_id,
      expiresAt: toIso(row.expires_at),
    };
  }

  async acquireFloor(
    roomId: string,
    memberId: string,
    expiresAtIso: string,
    nowIso: string,
  ): Promise<{ turnToken: number } | null> {
    const result = await this.pool.query<{ floor_turn_token: string | number }>(
      `update rooms
       set floor_member_id = $2,
           floor_turn_token = case
             when floor_member_id = $2 and floor_expires_at >= $4::timestamptz then floor_turn_token
             else floor_turn_token + 1
           end,
           floor_expires_at = case
             when floor_member_id = $2 and floor_expires_at >= $4::timestamptz then floor_expires_at
             else $3::timestamptz
           end
       where id = $1
         and (floor_member_id is null or floor_expires_at < $4::timestamptz or floor_member_id = $2)
       returning floor_turn_token`,
      [roomId, memberId, expiresAtIso, nowIso],
    );
    const row = result.rows[0];
    return row === undefined ? null : { turnToken: Number(row.floor_turn_token) };
  }

  async releaseFloor(roomId: string, memberId: string, turnToken: number): Promise<boolean> {
    const result = await this.pool.query(
      `update rooms
       set floor_member_id = null, floor_expires_at = null
       where id = $1 and floor_member_id = $2 and floor_turn_token = $3`,
      [roomId, memberId, turnToken],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async getFloor(roomId: string): Promise<FloorState | null> {
    const result = await this.pool.query<{
      floor_member_id: string | null;
      floor_turn_token: string | number;
      floor_expires_at: Date | string | null;
    }>(`select floor_member_id, floor_turn_token, floor_expires_at from rooms where id = $1`, [
      roomId,
    ]);
    const row = result.rows[0];
    if (row === undefined || row.floor_member_id === null || row.floor_expires_at === null) {
      return null;
    }
    return {
      memberId: row.floor_member_id,
      turnToken: Number(row.floor_turn_token),
      expiresAt: toIso(row.floor_expires_at),
    };
  }

  async bumpRevision(roomId: string): Promise<number> {
    const result = await this.pool.query<{ revision: string | number }>(
      `update rooms set revision = revision + 1 where id = $1 returning revision`,
      [roomId],
    );
    return Number(result.rows[0]?.revision ?? 0);
  }

  async acceptPendingMessage(input: AcceptPendingMessageInput): Promise<StoredMessage | null> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const floorUpdate = await client.query(
        `update rooms
         set floor_member_id = null, floor_expires_at = null, revision = revision + 1
         where id = $1 and floor_member_id = $2 and floor_turn_token = $3
         returning id`,
        [input.floor.roomId, input.floor.memberId, input.floor.turnToken],
      );
      if ((floorUpdate.rowCount ?? 0) === 0) {
        await client.query('rollback');
        return null;
      }
      const m = input.message;
      const inserted = await client.query<MessageRow>(
        `insert into messages
           (room_id, client_id, sender_id, source_language, source_text, audio, audio_content_type, duration_sec, status, attempts, voice_preset)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', 0, $9)
         on conflict (room_id, client_id) do nothing
         returning id, room_id, client_id, sender_id, source_language, source_text, status,
                   audio, audio_content_type, duration_sec, room_seq, attempts, voice_preset, created_at`,
        [
          m.roomId,
          m.clientId,
          m.senderId,
          m.sourceLanguage,
          m.sourceText,
          m.audio,
          m.audioContentType,
          m.durationSeconds,
          m.voicePreset ?? null,
        ],
      );
      const row = inserted.rows[0];
      if (row === undefined) {
        await client.query('rollback');
        return this.findMessageByClientId(m.roomId, m.clientId);
      }
      for (const language of input.languages) {
        await client.query(
          `insert into message_renditions (message_id, language, text, audio, status, text_language)
           values ($1, $2, '', null, 'pending', $2)
           on conflict (message_id, language) do nothing`,
          [row.id, language],
        );
      }
      await client.query('commit');
      return mapMessage(row);
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  async claimPendingMessages(limit: number): Promise<StoredMessage[]> {
    const result = await this.pool.query<MessageRow>(
      `update messages m
       set status = case when m.status = 'ready' then 'ready' else 'transcribing' end,
           attempts = case when m.status = 'ready' then m.attempts else m.attempts + 1 end
       where m.id in (
         select id from messages
         where ((status = 'pending' or (status = 'transcribing' and created_at < now() - interval '60 seconds'))
                and attempts < 3)
            or (status = 'ready' and exists (
                  select 1 from message_renditions r
                  where r.message_id = messages.id
                    and r.status in ('pending', 'translating', 'synthesizing')))
         order by created_at asc
         limit $1
         for update skip locked
       )
       returning m.id, m.room_id, m.client_id, m.sender_id, m.source_language, m.source_text, m.status,
                 m.audio, m.audio_content_type, m.duration_sec, m.room_seq, m.attempts, m.voice_preset, m.created_at`,
      [limit],
    );
    return result.rows.map(mapMessage);
  }

  async updateMessageTranscription(
    messageId: string,
    sourceLanguage: Language,
    sourceText: string,
    status: string,
  ): Promise<void> {
    await this.pool.query(
      `update messages set source_language = $2, source_text = $3, status = $4 where id = $1`,
      [messageId, sourceLanguage, sourceText, status],
    );
  }

  async listRenditionStatuses(
    messageId: string,
  ): Promise<{ language: Language; status: string }[]> {
    const result = await this.pool.query<{ language: string; status: string }>(
      `select language, status from message_renditions where message_id = $1 order by language asc`,
      [messageId],
    );
    return result.rows.map((r) => ({ language: r.language as Language, status: r.status }));
  }

  async insertMessage(input: NewMessageInput): Promise<StoredMessage> {
    const result = await this.pool.query<MessageRow>(
      `insert into messages
         (room_id, client_id, sender_id, source_language, source_text, audio, audio_content_type, duration_sec, status, attempts, created_at, voice_preset)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       on conflict (room_id, client_id) do nothing
       returning id, room_id, client_id, sender_id, source_language, source_text, status,
                 audio, audio_content_type, duration_sec, room_seq, attempts, voice_preset, created_at`,
      [
        input.roomId,
        input.clientId,
        input.senderId,
        input.sourceLanguage,
        input.sourceText,
        input.audio,
        input.audioContentType,
        input.durationSeconds,
        input.status ?? 'sent',
        input.attempts ?? 0,
        input.createdAt ?? new Date().toISOString(),
        input.voicePreset ?? null,
      ],
    );
    const row = result.rows[0];
    if (row !== undefined) {
      return mapMessage(row);
    }
    const existing = await this.findMessageByClientId(input.roomId, input.clientId);
    if (existing === null) {
      throw new Error('Message insert conflicted but no existing row found');
    }
    return existing;
  }

  async findMessageByClientId(roomId: string, clientId: string): Promise<StoredMessage | null> {
    const result = await this.pool.query<MessageRow>(
      `select id, room_id, client_id, sender_id, source_language, source_text, status,
              audio, audio_content_type, duration_sec, room_seq, attempts, voice_preset, created_at
       from messages
       where room_id = $1 and client_id = $2`,
      [roomId, clientId],
    );
    const row = result.rows[0];
    return row === undefined ? null : mapMessage(row);
  }

  async insertRendition(input: NewRenditionInput): Promise<void> {
    await this.upsertRendition(input);
  }

  async upsertRendition(input: NewRenditionInput): Promise<void> {
    await this.pool.query(
      `insert into message_renditions (message_id, language, text, audio, status, text_language)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (message_id, language) do update
         set text = excluded.text,
             audio = excluded.audio,
             status = excluded.status,
             text_language = excluded.text_language`,
      [
        input.messageId,
        input.language,
        input.text,
        input.audio,
        input.status ?? 'ready',
        input.textLanguage ?? input.language,
      ],
    );
  }

  async listMessages(roomId: string, afterSeq = 0): Promise<MessageView[]> {
    interface ListRow {
      id: string;
      sender_id: string;
      source_language: string;
      source_text: string;
      status: string;
      duration_sec: number | null;
      room_seq: string | number;
      created_at: Date | string;
      has_audio: boolean;
      task_id: string | null;
    }
    const result = await this.pool.query<ListRow>(
      `select m.id, m.sender_id, m.source_language, m.source_text, m.status, m.duration_sec,
              m.room_seq, m.created_at, (m.audio is not null) as has_audio, t.id as task_id
       from messages m
       left join lateral (
         select id from tasks
         where source_message_id = m.id and status <> 'cancelled'
         order by created_at desc
         limit 1
       ) t on true
       where m.room_id = $1 and coalesce(m.room_seq, 0) > $2
       order by m.room_seq asc, m.created_at asc, m.id asc`,
      [roomId, afterSeq],
    );
    const renditions = await this.pool.query<{
      message_id: string;
      language: string;
      text: string;
      has_audio: boolean;
      status: string;
      text_language: string;
    }>(
      `select r.message_id, r.language, r.text, (r.audio is not null) as has_audio, r.status, r.text_language
       from message_renditions r
       join messages m on m.id = r.message_id
       where m.room_id = $1
       order by r.language asc`,
      [roomId],
    );
    const byMessage = new Map<string, MessageView['renditions']>();
    for (const r of renditions.rows) {
      const list = byMessage.get(r.message_id) ?? [];
      list.push({
        language: r.language as Language,
        text: r.text,
        audioReady: r.has_audio,
        status: r.status ?? 'ready',
        textLanguage: (r.text_language ?? r.language) as Language,
      });
      byMessage.set(r.message_id, list);
    }
    return result.rows.map((row) => ({
      id: row.id,
      senderId: row.sender_id,
      sourceLanguage: row.source_language as Language,
      sourceText: row.source_text,
      status: row.status,
      roomSeq: Number(row.room_seq ?? 0),
      createdAt: new Date(row.created_at).getTime(),
      ...(row.duration_sec !== null ? { duration: row.duration_sec } : {}),
      hasAudio: row.has_audio,
      ...(row.task_id !== null ? { taskId: row.task_id } : {}),
      renditions: byMessage.get(row.id) ?? [],
    }));
  }

  async getMessageAudio(
    messageId: string,
  ): Promise<{ roomId: string; roomSeq: number; audio: Buffer; contentType: string } | null> {
    const result = await this.pool.query<{
      room_id: string;
      room_seq: string | number;
      audio: Buffer;
      audio_content_type: string | null;
    }>(
      `select room_id, room_seq, audio, audio_content_type
       from messages
       where id = $1 and audio is not null`,
      [messageId],
    );
    const row = result.rows[0];
    if (row === undefined) {
      return null;
    }
    return {
      roomId: row.room_id,
      roomSeq: Number(row.room_seq ?? 0),
      audio: row.audio,
      contentType: row.audio_content_type ?? 'application/octet-stream',
    };
  }

  async getRenditionAudio(
    messageId: string,
    language: Language,
  ): Promise<{ roomId: string; roomSeq: number; audio: Buffer } | null> {
    const result = await this.pool.query<{
      room_id: string;
      room_seq: string | number;
      audio: Buffer;
    }>(
      `select m.room_id as room_id, m.room_seq as room_seq, r.audio as audio
       from message_renditions r
       join messages m on m.id = r.message_id
       where r.message_id = $1 and r.language = $2 and r.audio is not null`,
      [messageId, language],
    );
    const row = result.rows[0];
    if (row === undefined) {
      return null;
    }
    return { roomId: row.room_id, roomSeq: Number(row.room_seq ?? 0), audio: row.audio };
  }

  async insertTask(input: NewTaskInput): Promise<StoredTask> {
    const result = await this.pool.query<TaskRow>(
      `insert into tasks (room_id, source_message_id, created_by, action, location, headcount, source_language)
       values ($1, $2, $3, $4, $5, $6, $7)
       returning ${TASK_COLUMNS}`,
      [
        input.roomId,
        input.sourceMessageId,
        input.createdBy,
        input.action,
        input.location,
        input.headcount,
        input.sourceLanguage,
      ],
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw new Error('Task insert returned no row');
    }
    return mapTask(row);
  }

  async findTask(taskId: string): Promise<StoredTask | null> {
    const result = await this.pool.query<TaskRow>(
      `select ${TASK_COLUMNS} from tasks where id = $1`,
      [taskId],
    );
    const row = result.rows[0];
    return row === undefined ? null : mapTask(row);
  }

  async updateTask(taskId: string, patch: TaskPatch): Promise<StoredTask> {
    const assignments: string[] = ['updated_at = now()'];
    const values: unknown[] = [taskId];
    const fields: [keyof TaskPatch, string][] = [
      ['action', 'action'],
      ['location', 'location'],
      ['headcount', 'headcount'],
      ['status', 'status'],
    ];
    for (const [key, column] of fields) {
      if (patch[key] !== undefined) {
        values.push(patch[key]);
        assignments.push(`${column} = $${String(values.length)}`);
      }
    }
    const result = await this.pool.query<TaskRow>(
      `update tasks set ${assignments.join(', ')} where id = $1 returning ${TASK_COLUMNS}`,
      values,
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw new Error('Task update matched no row');
    }
    return mapTask(row);
  }

  async listTasks(roomId: string, viewerMemberId: string | null): Promise<TaskView[]> {
    void viewerMemberId;
    // Store layer returns every non-cancelled task; draft visibility is the
    // caller's (buildState / socket filter) responsibility.
    const result = await this.pool.query<TaskRow>(
      `select ${TASK_COLUMNS} from tasks
       where room_id = $1 and status <> 'cancelled'
       order by created_at asc, id asc`,
      [roomId],
    );
    const visible = result.rows;
    if (visible.length === 0) {
      return [];
    }
    const responses = await this.pool.query<{
      task_id: string;
      member_id: string;
      accepted: boolean;
      done: boolean;
    }>(
      `select task_id, member_id, accepted, done from task_responses
       where task_id = any($1::uuid[])`,
      [visible.map((r) => r.id)],
    );
    const byTask = new Map<string, TaskView['responses']>();
    for (const r of responses.rows) {
      const list = byTask.get(r.task_id) ?? [];
      list.push({ memberId: r.member_id, accepted: r.accepted, done: r.done });
      byTask.set(r.task_id, list);
    }
    return visible.map((row): TaskView => {
      const sourceLanguage = (row.source_language ?? 'en') as Language;
      return {
        id: row.id,
        sourceMessageId: row.source_message_id ?? '',
        createdBy: row.created_by,
        action: row.action,
        location: row.location,
        headcount: row.headcount,
        status: row.status,
        sourceLanguage,
        textLanguage: sourceLanguage,
        localized: false,
        responses: byTask.get(row.id) ?? [],
      };
    });
  }

  async respondToTask(
    taskId: string,
    memberId: string,
    action: 'accept' | 'undo' | 'done',
  ): Promise<StoredTask | null> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const found = await client.query<TaskRow & { headcount: number }>(
        `select ${TASK_COLUMNS} from tasks where id = $1 for update`,
        [taskId],
      );
      const row = found.rows[0];
      if (row === undefined || row.status !== 'published') {
        await client.query('rollback');
        return row === undefined ? null : mapTask(row);
      }
      if (action === 'accept') {
        const existing = await client.query<{ accepted: boolean }>(
          'select accepted from task_responses where task_id = $1 and member_id = $2',
          [taskId, memberId],
        );
        if (existing.rows[0]?.accepted !== true) {
          const counted = await client.query<{ count: number }>(
            'select count(*)::int as count from task_responses where task_id = $1 and accepted = true',
            [taskId],
          );
          if ((counted.rows[0]?.count ?? 0) >= row.headcount) {
            await client.query('rollback');
            return mapTask(row);
          }
        }
        await client.query(
          `insert into task_responses (task_id, member_id, accepted, done)
           values ($1, $2, true, false)
           on conflict (task_id, member_id) do update set accepted = true`,
          [taskId, memberId],
        );
      } else if (action === 'undo') {
        await client.query(
          'update task_responses set accepted = false, done = false where task_id = $1 and member_id = $2',
          [taskId, memberId],
        );
      } else {
        await client.query(
          'update task_responses set done = not done where task_id = $1 and member_id = $2 and accepted = true',
          [taskId, memberId],
        );
      }
      await client.query('commit');
      return mapTask(row);
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  async findSummary(
    roomId: string,
    language: Language,
    windowMinutes: number,
  ): Promise<StoredSummary | null> {
    const result = await this.pool.query<SummaryRow>(
      `select ${SUMMARY_COLUMNS}
       from room_summaries
       where room_id = $1 and language = $2 and window_minutes = $3`,
      [roomId, language, windowMinutes],
    );
    const row = result.rows[0];
    return row === undefined ? null : mapSummary(row);
  }

  async findSummaryById(summaryId: string): Promise<StoredSummary | null> {
    const result = await this.pool.query<SummaryRow>(
      `select ${SUMMARY_COLUMNS}
       from room_summaries
       where id = $1`,
      [summaryId],
    );
    const row = result.rows[0];
    return row === undefined ? null : mapSummary(row);
  }

  async upsertSummary(input: UpsertSummaryInput): Promise<StoredSummary> {
    const result = await this.pool.query<SummaryRow>(
      `insert into room_summaries
         (room_id, language, window_minutes, fingerprint, summary_text, source_message_ids, source_message_count)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7)
       on conflict (room_id, language, window_minutes) do update set
         fingerprint = excluded.fingerprint,
         summary_text = excluded.summary_text,
         source_message_ids = excluded.source_message_ids,
         source_message_count = excluded.source_message_count,
         audio = null,
         audio_content_type = null,
         created_at = now(),
         updated_at = now()
       returning ${SUMMARY_COLUMNS}`,
      [
        input.roomId,
        input.language,
        input.windowMinutes,
        input.fingerprint,
        input.summaryText,
        JSON.stringify(input.sourceMessageIds),
        input.sourceMessageCount,
      ],
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw new Error('Summary upsert returned no row');
    }
    return mapSummary(row);
  }

  async updateSummaryAudio(summaryId: string, audio: Buffer, contentType: string): Promise<void> {
    await this.pool.query(
      `update room_summaries
       set audio = $2, audio_content_type = $3, updated_at = now()
       where id = $1`,
      [summaryId, audio, contentType],
    );
  }

  async getSummaryAudio(summaryId: string): Promise<{ audio: Buffer; contentType: string } | null> {
    const result = await this.pool.query<{
      audio: Buffer;
      audio_content_type: string | null;
    }>(
      `select audio, audio_content_type
       from room_summaries
       where id = $1 and audio is not null`,
      [summaryId],
    );
    const row = result.rows[0];
    if (row === undefined) {
      return null;
    }
    return {
      audio: row.audio,
      contentType: row.audio_content_type ?? 'audio/wav',
    };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
