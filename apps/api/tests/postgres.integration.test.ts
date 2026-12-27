import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresRoomStore } from '../src/rooms/postgres-store.js';
import { RoomService } from '../src/rooms/service.js';
import { DuplicateRoomCodeError } from '../src/rooms/types.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const migrations = [
  '20261226000001_create_rooms.sql',
  '20261227000001_create_messages.sql',
  '20261227000002_create_tasks.sql',
  '20261228000001_create_room_summaries.sql',
].map((name) => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8'));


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
    await pool.query('truncate table room_members, rooms cascade');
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
});
