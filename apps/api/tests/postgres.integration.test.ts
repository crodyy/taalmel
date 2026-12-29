import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresRoomStore } from '../src/rooms/postgres-store.js';
import { RoomService } from '../src/rooms/service.js';
import { DuplicateRoomCodeError } from '../src/rooms/types.js';
import { createMockSarvamClient } from './helpers/sarvam-mock.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const migrations = [
  '20261226000001_create_rooms.sql',
  '20261227000001_create_messages.sql',
  '20261227000002_create_tasks.sql',
  '20261228000001_create_room_summaries.sql',
  '20261228000002_guest_sessions.sql',
  '20261228000003_slice2_floor_delivery.sql',
  '20261229000004_slice3_roles_voice.sql',
  '20261229000005_task_source_language.sql',
].map((name) =>
  readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8'),
);

const guestMigrationSql = migrations[4] ?? '';

describeWithDatabase('PostgreSQL room store integration', () => {
  let adminPool: Pool;
  let pool: Pool;
  let store: PostgresRoomStore;
  let schema: string;

  beforeAll(async () => {
    if (testDatabaseUrl === undefined || testDatabaseUrl === '') {
      throw new Error('TEST_DATABASE_URL is required for PostgreSQL integration tests');
    }
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Refusing to run integration tests with NODE_ENV=production');
    }

    adminPool = new pg.Pool({ connectionString: testDatabaseUrl });
    schema = `taalmel_test_${randomBytes(6).toString('hex')}`;
    await adminPool.query(`create schema "${schema}"`);

    pool = new pg.Pool({
      connectionString: testDatabaseUrl,
      options: `-c search_path=${schema}`,
    });
    for (const migration of migrations) {
      await pool.query(migration);
    }
    store = new PostgresRoomStore(pool);
  });

  beforeEach(async () => {
    await pool.query(
      'truncate table socket_credentials, room_members, guest_sessions, rooms cascade',
    );
  });

  afterAll(async () => {
    if (store !== undefined) {
      await store.close();
    }
    if (adminPool !== undefined && schema !== undefined) {
      await adminPool.query(`drop schema if exists "${schema}" cascade`);
    }
    if (adminPool !== undefined) {
      await adminPool.end();
    }
  });

  it('creates rooms and enforces unique codes', async () => {
    const room = await store.createRoom({ code: 'K7P2QX', name: 'Main Gate' });
    expect(room.code).toBe('K7P2QX');
    expect(room.name).toBe('Main Gate');
    expect(await store.findRoomByCode('K7P2QX')).toMatchObject({ id: room.id });
    expect(await store.findRoomByCode('ZZZZZZ')).toBeNull();

    await expect(store.createRoom({ code: 'K7P2QX', name: 'Duplicate' })).rejects.toBeInstanceOf(
      DuplicateRoomCodeError,
    );
  });

  it('persists member lifecycle, active lookups and profile updates', async () => {
    const room = await store.createRoom({ code: 'ABCDEF', name: 'Room' });
    const member = await store.insertMember({
      roomId: room.id,
      memberId: randomUUID(),
      name: 'Riya',
      language: 'hi',
      role: 'organizer',
      sessionTokenHash: 'a'.repeat(64),
    });

    expect(await store.countActiveMembers(room.id)).toBe(1);
    expect(await store.findActiveMemberByTokenHash('a'.repeat(64))).not.toBeNull();

    const updated = await store.updateMember({
      roomId: room.id,
      memberId: member.memberId,
      language: 'te',
    });
    expect(updated.language).toBe('te');

    const left = await store.markMemberLeft(room.id, member.memberId);
    expect(left.leftAt).not.toBeNull();
    expect(await store.countActiveMembers(room.id)).toBe(0);
    expect(await store.findActiveMemberByTokenHash('a'.repeat(64))).toBeNull();

    const reactivated = await store.reactivateMember({
      roomId: room.id,
      memberId: member.memberId,
      name: 'Riya Again',
      language: 'en',
      role: 'volunteer',
    });
    expect(reactivated.leftAt).toBeNull();
    expect(reactivated.name).toBe('Riya Again');
    expect(await store.findActiveMemberByTokenHash('a'.repeat(64))).not.toBeNull();
  });

  it('stores and reads room summaries including audio bytes', async () => {
    const room = await store.createRoom({ code: 'SUMRY1', name: 'Summary room' });
    const input = {
      roomId: room.id,
      language: 'hi' as const,
      windowMinutes: 30,
      fingerprint: 'a'.repeat(64),
      summaryText: 'Summary text',
      sourceMessageIds: ['m1'],
      sourceMessageCount: 1,
    };
    const stored = await store.upsertSummary(input);
    expect(await store.findSummary(room.id, 'hi', 30)).toMatchObject({
      id: stored.id,
      summaryText: 'Summary text',
    });

    const updated = await store.upsertSummary({ ...input, summaryText: 'Updated' });
    expect(updated.summaryText).toBe('Updated');
    expect(await store.findSummary(room.id, 'hi', 30)).toMatchObject({
      id: updated.id,
      summaryText: 'Updated',
    });
    expect(await store.findSummary(room.id, 'en', 30)).toBeNull();

    const audioBuffer = Buffer.from('RIFF-test-wav');
    await store.updateSummaryAudio(stored.id, audioBuffer, 'audio/wav');
    const found = await store.findSummaryById(stored.id);
    expect(found?.audioReady).toBe(true);
    const audio = await store.getSummaryAudio(stored.id);
    expect(audio?.audio.equals(audioBuffer)).toBe(true);
    expect(audio?.contentType).toBe('audio/wav');
  });

  it('supports the room service flow against PostgreSQL', async () => {
    const service = new RoomService({ store });

    const created = await service.createRoom('Integration room');
    const joinResult = await service.joinRoom(
      created.code,
      {
        id: randomUUID(),
        name: 'Riya',
        language: 'hi',
        role: 'organizer',
      },
      null,
    );
    expect(joinResult.token).not.toBeNull();

    const token = joinResult.token ?? '';
    const state = await service.getRoomState(created.code, token);
    expect(state.members).toHaveLength(1);
    expect(state.members[0]?.id).toBe(joinResult.member.id);

    const updated = await service.updateMember(
      created.code,
      joinResult.member.id,
      { language: 'en' },
      token,
    );
    expect(updated.member.language).toBe('en');

    await service.leaveRoom(created.code, joinResult.member.id, token);
    expect((await service.getPreview(created.code)).memberCount).toBe(0);

    const rejoined = await service.joinRoom(
      created.code,
      {
        id: joinResult.member.id,
        name: 'Riya',
        language: 'en',
        role: 'organizer',
      },
      token,
    );
    expect(rejoined.token).toBeNull();
    expect(rejoined.joined).toBe(true);
    expect((await service.getPreview(created.code)).memberCount).toBe(1);
  });

  it('applies the guest-session migration safely over existing legacy rows', async () => {
    const legacySchema = `taalmel_legacy_${randomBytes(6).toString('hex')}`;
    await adminPool.query(`create schema "${legacySchema}"`);
    const legacyPool = new pg.Pool({
      connectionString: testDatabaseUrl,
      options: `-c search_path=${legacySchema}`,
    });
    try {
      // Existing (pre-guest) schema + data.
      for (const migration of migrations.slice(0, 4)) {
        await legacyPool.query(migration);
      }
      const room = await legacyPool.query<{ id: string }>(
        `insert into rooms (code, name) values ('LEGACY', 'Legacy Room') returning id`,
      );
      const roomId = room.rows[0]!.id;
      await legacyPool.query(
        `insert into room_members (room_id, member_id, name, language, role, session_token_hash)
         values ($1, 'legacy-1', 'Legacy Member', 'te', 'volunteer', $2)`,
        [roomId, 'b'.repeat(64)],
      );
      await legacyPool.query(
        `insert into messages (room_id, client_id, sender_id, source_language, source_text, created_at)
         values ($1, 'c1', 'legacy-1', 'en', 'first', '2026-12-28T10:00:00Z'),
                ($1, 'c2', 'legacy-1', 'en', 'second', '2026-12-28T10:01:00Z')`,
        [roomId],
      );

      await legacyPool.query(guestMigrationSql);
      // Idempotent: a second application is a no-op, not an error.
      await legacyPool.query(guestMigrationSql);

      const member = await legacyPool.query<{
        guest_id: string | null;
        listening_language: string;
        history_after_seq: string;
      }>(
        `select guest_id, listening_language, history_after_seq from room_members where member_id = 'legacy-1'`,
      );
      expect(member.rows[0]?.guest_id).toBeNull();
      expect(member.rows[0]?.listening_language).toBe('te');
      expect(Number(member.rows[0]?.history_after_seq)).toBe(0);

      const seqs = await legacyPool.query<{ source_text: string; room_seq: string }>(
        `select source_text, room_seq from messages where room_id = $1 order by room_seq asc`,
        [roomId],
      );
      expect(seqs.rows.map((r) => r.source_text)).toEqual(['first', 'second']);
      expect(Number(seqs.rows[0]?.room_seq)).toBeGreaterThan(0);
      expect(Number(seqs.rows[1]?.room_seq)).toBeGreaterThan(Number(seqs.rows[0]?.room_seq));

      // New inserts after migration continue past the backfilled sequence.
      const inserted = await legacyPool.query<{ room_seq: string }>(
        `insert into messages (room_id, client_id, sender_id, source_language, source_text)
         values ($1, 'c3', 'legacy-1', 'en', 'third') returning room_seq`,
        [roomId],
      );
      expect(Number(inserted.rows[0]?.room_seq)).toBeGreaterThan(Number(seqs.rows[1]?.room_seq));
    } finally {
      await legacyPool.end();
      await adminPool.query(`drop schema if exists "${legacySchema}" cascade`);
    }
  });

  it('leaves exactly one active membership after concurrent guest joins to two rooms', async () => {
    const service = new RoomService({ store });
    const roomA = await service.createRoom('Concurrent A');
    const roomB = await service.createRoom('Concurrent B');
    const { guest } = await service.createGuestSession({
      name: 'Concurrent Guest',
      role: 'volunteer',
    });

    const results = await Promise.allSettled([
      service.joinRoomAsGuest(roomA.code, guest, 'hi'),
      service.joinRoomAsGuest(roomB.code, guest, 'hi'),
    ]);
    const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
    expect(failures).toEqual([]);

    const active = await store.findActiveMemberByGuest(guest.id);
    expect(active).not.toBeNull();
    expect([roomA.code, roomB.code]).toContain(
      active?.roomId === (await store.findRoomByCode(roomA.code))?.id ? roomA.code : roomB.code,
    );

    const count = await pool.query<{ count: string }>(
      `select count(*)::text as count from room_members where guest_id = $1 and left_at is null`,
      [guest.id],
    );
    expect(count.rows[0]?.count).toBe('1');
    const total =
      (await store.countActiveMembers((await store.findRoomByCode(roomA.code))!.id)) +
      (await store.countActiveMembers((await store.findRoomByCode(roomB.code))!.id));
    expect(total).toBe(1);
  });

  it('preserves the guest history boundary across reconnect, resets it on leave + rejoin', async () => {
    const service = new RoomService({ store });
    const created = await service.createRoom('Boundary room');
    const legacy = await service.joinRoom(
      created.code,
      { id: randomUUID(), name: 'Lead', language: 'en', role: 'organizer' },
      null,
    );
    const legacyToken = legacy.token ?? '';

    await service.sendMessage(created.code, legacyToken, {
      clientId: randomUUID(),
      text: 'before guest joins',
    });
    const beforeState = await service.getRoomState(created.code, legacyToken);
    const beforeId = beforeState.messages.at(-1)!.id;

    const { guest } = await service.createGuestSession({
      name: 'Bounded Guest',
      role: 'volunteer',
    });
    const joined = await service.joinRoomAsGuest(created.code, guest, 'hi');
    expect(joined.state.messages.map((m) => m.id)).not.toContain(beforeId);
    const roomRow = (await store.findRoomByCode(created.code))!;
    const boundary1 = (await store.findMemberByGuest(guest.id, roomRow.id))!.historyAfterSeq;
    expect(boundary1).toBeGreaterThan(0);

    // Reconnect (same active membership): boundary unchanged, still filtered.
    const reconnected = await service.joinRoomAsGuest(created.code, guest, 'hi');
    const boundary2 = (await store.findMemberByGuest(guest.id, roomRow.id))!.historyAfterSeq;
    expect(boundary2).toBe(boundary1);
    expect(
      (await service.getRoomState(created.code, reconnected.token ?? '')).messages.map((m) => m.id),
    ).not.toContain(beforeId);

    await service.sendMessage(created.code, legacyToken, {
      clientId: randomUUID(),
      text: 'after guest joins',
    });
    const afterState = await service.getRoomState(created.code, reconnected.token ?? '');
    const afterId = afterState.messages.at(-1)!.id;
    expect(afterId).not.toBe(beforeId);
    expect(afterState.messages.map((m) => m.id)).toContain(afterId);
    expect(afterState.messages.map((m) => m.id)).not.toContain(beforeId);

    // Leave + rejoin is a new epoch: boundary moves past both messages.
    await service.leaveRoom(created.code, guest.id, reconnected.token ?? '');
    const rejoined = await service.joinRoomAsGuest(created.code, guest, 'hi');
    const boundary3 = (await store.findMemberByGuest(guest.id, roomRow.id))!.historyAfterSeq;
    expect(boundary3).toBeGreaterThan(boundary1);
    expect(rejoined.state.messages.map((m) => m.id)).not.toContain(afterId);
    expect(rejoined.state.messages.map((m) => m.id)).not.toContain(beforeId);
  });

  it('resumes unfinished renditions after a worker restart without repeating completed work', async () => {
    const mock = createMockSarvamClient();
    const service = new RoomService({ store, sarvamClient: mock.client });
    const created = await service.createRoom('Restart room');
    const sender = await service.joinRoom(
      created.code,
      { id: randomUUID(), name: 'Sender', language: 'en', role: 'organizer' },
      null,
    );
    const hindi = await service.joinRoom(
      created.code,
      { id: randomUUID(), name: 'Hindi', language: 'hi', role: 'volunteer' },
      null,
    );
    await service.joinRoom(
      created.code,
      { id: randomUUID(), name: 'Telugu', language: 'te', role: 'volunteer' },
      null,
    );
    const roomRow = (await store.findRoomByCode(created.code))!;

    // Worker already transcribed and finished 'hi', then "restarted" before 'te'.
    const seeded = await store.insertMessage({
      roomId: roomRow.id,
      clientId: randomUUID(),
      senderId: sender.member.id,
      sourceLanguage: 'en',
      sourceText: 'hello gate',
      audio: Buffer.from('fake-wav-bytes'),
      audioContentType: 'audio/wav',
      durationSeconds: null,
      status: 'ready',
      attempts: 1,
    });
    await store.upsertRendition({
      messageId: seeded.id,
      language: 'hi',
      text: 'hi-done-text',
      textLanguage: 'hi',
      status: 'ready',
      audio: Buffer.from('hi-done-audio'),
    });
    await store.upsertRendition({
      messageId: seeded.id,
      language: 'te',
      text: '',
      textLanguage: 'te',
      status: 'pending',
      audio: null,
    });
    mock.transcribe.mockClear();
    mock.translate.mockClear();
    mock.convert.mockClear();

    const { processed } = await service.processPendingMessages();
    expect(processed).toBeGreaterThanOrEqual(1);
    expect(mock.transcribe).not.toHaveBeenCalled();
    expect(mock.translate).toHaveBeenCalledTimes(1);
    expect(mock.convert).toHaveBeenCalledTimes(1);

    const messages = await store.listMessages(roomRow.id, 0);
    const message = messages.find((m) => m.id === seeded.id)!;
    expect(message.status).toBe('ready');
    const storedMessage = await store.findMessageByClientId(roomRow.id, seeded.clientId);
    expect(storedMessage?.attempts).toBe(1);
    const byLanguage = Object.fromEntries(message.renditions.map((r) => [r.language, r]));
    expect(byLanguage.hi?.text).toBe('hi-done-text');
    expect(byLanguage.hi?.status).toBe('ready');
    expect(byLanguage.te?.status).toBe('ready');
    expect(byLanguage.te?.audioReady).toBe(true);

    const hindiState = await service.getRoomState(created.code, hindi.token ?? '');
    const hindiMessage = hindiState.messages.find((m) => m.id === seeded.id)!;
    expect(hindiMessage.renditions.map((r) => r.language)).toEqual(['hi']);
    expect(hindiMessage.renditions[0]!.text).toBe('hi-done-text');
  });
});
