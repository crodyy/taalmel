import type { Pool } from 'pg';
import {
  DuplicateMemberError,
  DuplicateRoomCodeError,
  type AuthenticatedMember,
  type Language,
  type MemberProfileInput,
  type MemberProfilePatch,
  type NewStoredMemberInput,
  type Role,
  type RoomRecord,
  type RoomStore,
  type StoredMember,
} from './types.js';

interface RoomRow {
  id: string;
  code: string;
  name: string;
  created_at: Date | string;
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
}

interface JoinedMemberRow extends MemberRow {
  room_code: string;
  room_name: string;
  room_created_at: Date | string;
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
  };
}

function mapMember(row: MemberRow): StoredMember {
  return {
    roomId: row.room_id,
    memberId: row.member_id,
    name: row.name,
    language: row.language as Language,
    role: row.role as Role,
    sessionTokenHash: row.session_token_hash,
    joinedAt: toIso(row.joined_at),
    updatedAt: toIso(row.updated_at),
    leftAt: row.left_at === null ? null : toIso(row.left_at),
  };
}

export class PostgresRoomStore implements RoomStore {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async createRoom(input: { code: string; name: string }): Promise<RoomRecord> {
    try {
      const result = await this.pool.query<RoomRow>(
        `insert into rooms (code, name)
         values ($1, $2)
         returning id, code, name, created_at`,
        [input.code, input.name],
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
      `select id, code, name, created_at
       from rooms
       where code = $1`,
      [code],
    );
    const row = result.rows[0];

    return row === undefined ? null : mapRoom(row);
  }

  async findMember(roomId: string, memberId: string): Promise<StoredMember | null> {
    const result = await this.pool.query<MemberRow>(
      `select room_id, member_id, name, language, role, session_token_hash,
              joined_at, updated_at, left_at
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
           (room_id, member_id, name, language, role, session_token_hash)
         values ($1, $2, $3, $4, $5, $6)
         returning room_id, member_id, name, language, role, session_token_hash,
                   joined_at, updated_at, left_at`,
        [
          input.roomId,
          input.memberId,
          input.name,
          input.language,
          input.role,
          input.sessionTokenHash,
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
              m.joined_at, m.updated_at, m.left_at,
              r.code as room_code, r.name as room_name, r.created_at as room_created_at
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
      },
      member: mapMember(row),
    };
  }

  async listActiveMembers(roomId: string): Promise<StoredMember[]> {
    const result = await this.pool.query<MemberRow>(
      `select room_id, member_id, name, language, role, session_token_hash,
              joined_at, updated_at, left_at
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
                 joined_at, updated_at, left_at`,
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
    }
    if (input.role !== undefined) {
      values.push(input.role);
      assignments.push(`role = $${String(values.length)}`);
    }

    const result = await this.pool.query<MemberRow>(
      `update room_members
       set ${assignments.join(', ')}
       where room_id = $1 and member_id = $2 and left_at is null
       returning room_id, member_id, name, language, role, session_token_hash,
                 joined_at, updated_at, left_at`,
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
                 joined_at, updated_at, left_at`,
      [roomId, memberId],
    );
    const row = result.rows[0];

    if (row === undefined) {
      throw new Error('Member leave matched no active row');
    }

    return mapMember(row);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
