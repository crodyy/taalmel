import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { RoomService, type SocketSession } from '../src/rooms/service.js';
import type { Language, RoomStore } from '../src/rooms/types.js';
import { createTestContext } from './helpers/test-app.js';
import { createMockSarvamClient } from './helpers/sarvam-mock.js';

// Slice 2 floor-control tests against the FROZEN RoomService signatures.
// These are expected to be RED until the lead's backend lands:
//   acquireFloor(session, clientRequestId?)
//   releaseFloor(session, turnToken, reason?)
//   getFloor(code)
//   SocketSession gains `listeningLanguage`.

const START_MS = Date.parse('2026-01-01T00:00:00.000Z');

type GrantedFloor = { granted: true; turnToken: number; expiresAt: string; revision: number };
type HeldFloor = {
  granted: false;
  code: 'FLOOR_HELD';
  holderMemberId: string;
  expiresAt: string;
  retryAfterMs: number;
};

interface JoinedMember {
  memberId: string;
  token: string;
  language: Language;
  session: SocketSession;
}

interface Setup {
  service: RoomService;
  store: RoomStore;
  code: string;
  roomId: string;
  setNow: (ms: number) => void;
  join: (name: string, language: Language) => Promise<JoinedMember>;
}

async function setup(): Promise<Setup> {
  let currentMs = START_MS;
  const now = (): number => currentMs;
  const mock = createMockSarvamClient({
    transcribe: vi.fn(async () => ({
      transcript: 'hello gate',
      language_code: 'en-IN',
      language_probability: 0.9,
      request_id: 'req_transcribe',
    })),
  });
  const { store } = createTestContext({}, { sarvamClient: mock.client, now });
  const service = new RoomService({ store, sarvamClient: mock.client, now });
  const { code } = await service.createRoom('Floor Room');
  const room = await store.findRoomByCode(code);
  expect(room).not.toBeNull();
  const roomId = room!.id;

  const join = async (name: string, language: Language): Promise<JoinedMember> => {
    const joined = await service.joinRoom(
      code,
      { id: randomUUID(), name, language, role: 'volunteer' },
      null,
    );
    expect(joined.token).toBeTruthy();
    const stored = await store.findMember(roomId, joined.member.id);
    expect(stored).not.toBeNull();
    const session: SocketSession = {
      roomId,
      roomCode: code,
      memberId: joined.member.id,
      historyAfterSeq: stored!.historyAfterSeq,
      listeningLanguage: stored!.listeningLanguage,
    };
    return { memberId: joined.member.id, token: joined.token ?? '', language, session };
  };

  return {
    service,
    store,
    code,
    roomId,
    setNow: (ms: number) => {
      currentMs = ms;
    },
    join,
  };
}

describe('slice2 floor acquisition', () => {
  it('(1) simultaneous acquire by two members grants exactly one and holds the other with FLOOR_HELD', async () => {
    const { service, code, join } = await setup();
    const a = await join('Asha', 'en');
    const b = await join('Bala', 'hi');

    const results = (await Promise.all([
      service.acquireFloor(a.session),
      service.acquireFloor(b.session),
    ])) as Array<GrantedFloor | HeldFloor>;

    const granted = results.filter((r): r is GrantedFloor => r.granted === true);
    const held = results.filter((r): r is HeldFloor => r.granted === false);
    expect(granted).toHaveLength(1);
    expect(held).toHaveLength(1);

    const winner = results[0]!.granted ? a : b;
    expect(held[0]!.code).toBe('FLOOR_HELD');
    expect(held[0]!.holderMemberId).toBe(winner.memberId);
    expect(held[0]!.expiresAt).toBe(granted[0]!.expiresAt);
    expect(typeof held[0]!.retryAfterMs).toBe('number');
    expect(held[0]!.retryAfterMs).toBeGreaterThan(0);

    const floor = await service.getFloor(code);
    expect(floor?.memberId).toBe(winner.memberId);
    expect(floor?.expiresAt).toBe(granted[0]!.expiresAt);
  });

  it('(2) idempotent re-acquire by the current holder returns the same turnToken', async () => {
    const { service, join } = await setup();
    const a = await join('Asha', 'en');

    const first = (await service.acquireFloor(a.session, 'req-floor-1')) as GrantedFloor;
    expect(first.granted).toBe(true);

    const sameRequest = (await service.acquireFloor(
      a.session,
      'req-floor-1',
    )) as GrantedFloor;
    expect(sameRequest.granted).toBe(true);
    expect(sameRequest.turnToken).toBe(first.turnToken);

    // Holder re-acquiring (even without the client request id) is idempotent.
    const again = (await service.acquireFloor(a.session)) as GrantedFloor;
    expect(again.granted).toBe(true);
    expect(again.turnToken).toBe(first.turnToken);
    expect(again.expiresAt).toBe(first.expiresAt);
  });

  it('(3) stale release leaves floor unchanged; correct release frees it for a higher turnToken', async () => {
    const { service, code, join } = await setup();
    const a = await join('Asha', 'en');
    const b = await join('Bala', 'hi');

    const first = (await service.acquireFloor(a.session)) as GrantedFloor;
    expect(first.granted).toBe(true);

    const stale = await service.releaseFloor(a.session, first.turnToken + 999);
    expect(stale.released).toBe(false);
    expect(typeof stale.revision).toBe('number');
    expect((await service.getFloor(code))?.memberId).toBe(a.memberId);

    // A non-holder must not be able to release with the holder's token either.
    const wrongMember = await service.releaseFloor(b.session, first.turnToken);
    expect(wrongMember.released).toBe(false);
    expect((await service.getFloor(code))?.memberId).toBe(a.memberId);

    const released = await service.releaseFloor(a.session, first.turnToken, 'released');
    expect(released.released).toBe(true);
    expect(await service.getFloor(code)).toBeNull();

    const next = (await service.acquireFloor(b.session)) as GrantedFloor;
    expect(next.granted).toBe(true);
    expect(next.turnToken).toBeGreaterThan(first.turnToken);
  });

  it('(4) expired lease: getFloor returns null after expiry and another member can acquire', async () => {
    const { service, code, join, setNow } = await setup();
    const a = await join('Asha', 'en');
    const b = await join('Bala', 'hi');

    const first = (await service.acquireFloor(a.session)) as GrantedFloor;
    expect(first.granted).toBe(true);
    expect((await service.getFloor(code))?.memberId).toBe(a.memberId);

    // Advance the controllable clock just past the lease expiry.
    setNow(Date.parse(first.expiresAt) + 1_000);
    expect(await service.getFloor(code)).toBeNull();

    const next = (await service.acquireFloor(b.session)) as GrantedFloor;
    expect(next.granted).toBe(true);
    expect(next.turnToken).toBeGreaterThan(first.turnToken);
    expect((await service.getFloor(code))?.memberId).toBe(b.memberId);
  });

  it('(5) leaveRoom by the holder clears the floor; leave by a non-holder does not', async () => {
    const { service, code, join } = await setup();
    const holder = await join('Holder', 'en');
    const bystander = await join('Bystander', 'hi');
    const observer = await join('Observer', 'te');

    const first = (await service.acquireFloor(holder.session)) as GrantedFloor;
    expect(first.granted).toBe(true);

    // Non-holder leaves: floor must survive untouched.
    await service.leaveRoom(code, bystander.memberId, bystander.token);
    expect((await service.getFloor(code))?.memberId).toBe(holder.memberId);
    const reacquired = (await service.acquireFloor(holder.session)) as GrantedFloor;
    expect(reacquired.granted).toBe(true);
    expect(reacquired.turnToken).toBe(first.turnToken);

    // Holder leaves: floor cleared, next member acquires cleanly.
    await service.leaveRoom(code, holder.memberId, holder.token);
    expect(await service.getFloor(code)).toBeNull();

    const next = (await service.acquireFloor(observer.session)) as GrantedFloor;
    expect(next.granted).toBe(true);
    expect(next.turnToken).toBeGreaterThan(first.turnToken);
  });
});
