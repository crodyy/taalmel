import type { Pool } from 'pg';
import {
  DuplicateMemberError,
  DuplicateRoomCodeError,
  type AuthenticatedMember,
  type Language,
  type MemberProfileInput,
  type MemberProfilePatch,
  type MessageView,
  type NewMessageInput,
  type NewRenditionInput,
  type NewStoredMemberInput,
  type Role,
  type RoomRecord,
  type RoomStore,
  type StoredMember,
  type StoredMessage,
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

  async insertMessage(input: NewMessageInput): Promise<StoredMessage> {
    const result = await this.pool.query<MessageRow>(
      `insert into messages
         (room_id, client_id, sender_id, source_language, source_text, audio, audio_content_type, duration_sec)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (room_id, client_id) do nothing
       returning id, room_id, client_id, sender_id, source_language, source_text, status,
                 audio, audio_content_type, duration_sec, created_at`,
      [
        input.roomId,
        input.clientId,
        input.senderId,
        input.sourceLanguage,
        input.sourceText,
        input.audio,
        input.audioContentType,
        input.durationSeconds,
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
              audio, audio_content_type, duration_sec, created_at
       from messages
       where room_id = $1 and client_id = $2`,
      [roomId, clientId],
    );
    const row = result.rows[0];
    return row === undefined ? null : mapMessage(row);
  }

  async insertRendition(input: NewRenditionInput): Promise<void> {
    await this.pool.query(
      `insert into message_renditions (message_id, language, text, audio)
       values ($1, $2, $3, $4)
       on conflict (message_id, language) do nothing`,
      [input.messageId, input.language, input.text, input.audio],
    );
  }

  async listMessages(roomId: string): Promise<MessageView[]> {
    interface ListRow {
      id: string;
      sender_id: string;
      source_language: string;
      source_text: string;
      status: string;
      duration_sec: number | null;
      created_at: Date | string;
      has_audio: boolean;
    }
    const result = await this.pool.query<ListRow>(
      `select id, sender_id, source_language, source_text, status, duration_sec, created_at,
              (audio is not null) as has_audio
       from messages
       where room_id = $1
       order by created_at asc, id asc`,
      [roomId],
    );
    const renditions = await this.pool.query<{
      message_id: string;
      language: string;
      text: string;
      has_audio: boolean;
    }>(
      `select r.message_id, r.language, r.text, (r.audio is not null) as has_audio
       from message_renditions r
       join messages m on m.id = r.message_id
       where m.room_id = $1
       order by r.language asc`,
      [roomId],
    );
    const byMessage = new Map<string, MessageView['renditions']>();
    for (const r of renditions.rows) {
      const list = byMessage.get(r.message_id) ?? [];
      list.push({ language: r.language as Language, text: r.text, audioReady: r.has_audio });
      byMessage.set(r.message_id, list);
    }
    return result.rows.map((row) => ({
      id: row.id,
      senderId: row.sender_id,
      sourceLanguage: row.source_language as Language,
      sourceText: row.source_text,
      status: row.status,
      createdAt: new Date(row.created_at).getTime(),
      ...(row.duration_sec !== null ? { duration: row.duration_sec } : {}),
      hasAudio: row.has_audio,
      renditions: byMessage.get(row.id) ?? [],
    }));
  }

  async getMessageAudio(
    messageId: string,
  ): Promise<{ roomId: string; audio: Buffer; contentType: string } | null> {
    const result = await this.pool.query<{
      room_id: string;
      audio: Buffer;
      audio_content_type: string | null;
    }>(
      `select room_id, audio, audio_content_type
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
      audio: row.audio,
      contentType: row.audio_content_type ?? 'application/octet-stream',
    };
  }

  async getRenditionAudio(
    messageId: string,
    language: Language,
  ): Promise<{ roomId: string; audio: Buffer } | null> {
    const result = await this.pool.query<{ room_id: string; audio: Buffer }>(
      `select m.room_id as room_id, r.audio as audio
       from message_renditions r
       join messages m on m.id = r.message_id
       where r.message_id = $1 and r.language = $2 and r.audio is not null`,
      [messageId, language],
    );
    const row = result.rows[0];
    if (row === undefined) {
      return null;
    }
    return { roomId: row.room_id, audio: row.audio };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
