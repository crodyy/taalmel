import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { RoomService, type SocketSession } from '../src/rooms/service.js';
import type { Language } from '../src/rooms/types.js';
import { createTestContext } from './helpers/test-app.js';
import { createMockSarvamClient, type MockSarvamClient } from './helpers/sarvam-mock.js';

// Slice 2 delivery tests against the FROZEN signatures:
//   sendMessage audio -> pending (no transcription), consumes the floor lease
//   processPendingMessages(limit = 5) -> { processed }
//   RoomState gains revision + floor; MessageView.renditions gain
//   status + textLanguage; sender state gains renditionStatuses.
// Expected RED until the lead's backend lands. State-based assertions only:
// the store rendition-list method name (listPendingRenditions vs
// listRenditionStatuses) was not available to confirm, so it is not guessed.

const START_MS = Date.parse('2026-01-01T00:00:00.000Z');
const SOURCE_TEXT = 'hello gate';

interface RenditionExt {
  language: string;
  text: string;
  audioReady: boolean;
  status?: string;
  textLanguage?: string;
}

interface MessageExt {
  id: string;
  senderId: string;
  status: string;
  sourceText: string;
  renditions: RenditionExt[];
  renditionStatuses?: { language: string; status: string }[];
  attempts?: number;
}

interface RoomStateExt {
  code: string;
  messages: MessageExt[];
  revision?: number;
  floor?: { memberId: string; expiresAt: string } | null;
  renditionStatuses?: { language: string; status: string; messageId?: string }[];
}

type GrantedFloor = { granted: true; turnToken: number; expiresAt: string; revision: number };

interface JoinedMember {
  memberId: string;
  token: string;
  language: Language;
  session: SocketSession;
}

interface Setup {
  service: RoomService;
  mock: MockSarvamClient;
  code: string;
  roomId: string;
  app: ReturnType<typeof createTestContext>['app'];
  store: ReturnType<typeof createTestContext>['store'];
  setNow: (ms: number) => void;
  join: (name: string, language: Language) => Promise<JoinedMember>;
}

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

function audioInput(turnToken: number, clientId = randomUUID()) {
  return {
    clientId,
    turnToken,
    audio: {
      buffer: Buffer.from('fake-wav-bytes'),
      filename: 'message.wav',
      contentType: 'audio/wav',
    },
  };
}

function messageOf(state: RoomStateExt, messageId: string): MessageExt {
  const message = state.messages.find((m) => m.id === messageId);
  expect(message, `message ${messageId} present in state`).toBeTruthy();
  return message!;
}

/**
 * renditionStatuses may live per-message (MessageView) or, less likely, at
 * state level. Accept either location, but require real pending/ready
 * entries when neither is present (falling back to rendition statuses would
 * hide a missing sender-statuses field, so we do not fall back silently:
 * an absent field yields [] and the caller's assertions fail as intended).
 */
function renditionStatusesOf(
  state: RoomStateExt,
  message: MessageExt,
): { language: string; status: string }[] {
  if (Array.isArray(message.renditionStatuses)) {
    return message.renditionStatuses;
  }
  if (Array.isArray(state.renditionStatuses)) {
    return state.renditionStatuses
      .filter((s) => s.messageId === undefined || s.messageId === message.id)
      .map((s) => ({ language: s.language, status: s.status }));
  }
  return [];
}

function statusMap(
  entries: { language: string; status: string }[],
): Record<string, string> {
  return Object.fromEntries(entries.map((e) => [e.language, e.status]));
}

async function setup(
  overrides: Parameters<typeof createMockSarvamClient>[0] = {},
): Promise<Setup> {
  let currentMs = START_MS;
  const now = (): number => currentMs;
  const mock = createMockSarvamClient({
    transcribe: vi.fn(async () => ({
      transcript: SOURCE_TEXT,
      language_code: 'en-IN',
      language_probability: 0.9,
      request_id: 'req_transcribe',
    })),
    ...overrides,
  });
  const { app, store } = createTestContext({}, { sarvamClient: mock.client, now });
  const service = new RoomService({ store, sarvamClient: mock.client, now });
  const { code } = await service.createRoom('Delivery Room');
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
    mock,
    code,
    roomId,
    app,
    store,
    setNow: (ms: number) => {
      currentMs = ms;
    },
    join,
  };
}

async function acquire(session: SocketSession, service: RoomService): Promise<GrantedFloor> {
  const result = (await service.acquireFloor(session)) as GrantedFloor;
  expect(result.granted).toBe(true);
  return result;
}

async function stateFor(service: RoomService, code: string, token: string): Promise<RoomStateExt> {
  return await service.getRoomState(code, token);
}

describe('slice2 audio acceptance and async worker', () => {
  it('(6) audio acceptance is pending: no Sarvam calls yet, pending rendition statuses for eligible languages', async () => {
    const { service, mock, code, join } = await setup();
    const sender = await join('Sender', 'en');
    await join('HindiEar', 'hi');
    await join('TeluguEar', 'te');

    const floor = await acquire(sender.session, service);
    const result = await service.sendMessage(code, sender.token, audioInput(floor.turnToken));

    expect(result.duplicate).toBe(false);
    expect(result.status).toBe('pending');
    expect(result.messageId).toBeTruthy();
    // Acceptance must NOT transcribe/translate/synthesize (or extract tasks).
    expect(mock.transcribe).not.toHaveBeenCalled();
    expect(mock.translate).not.toHaveBeenCalled();
    expect(mock.convert).not.toHaveBeenCalled();
    expect(mock.completionsV2).not.toHaveBeenCalled();

    const state = (result.state ?? (await stateFor(service, code, sender.token))) as RoomStateExt;
    const message = messageOf(state, result.messageId);
    expect(message.status).toBe('pending');
    expect(statusMap(renditionStatusesOf(state, message))).toEqual({
      hi: 'pending',
      te: 'pending',
    });
  });

  it('(7) worker transcribes once and renders each eligible language once; en reuses source text without translate', async () => {
    const { service, mock, code, join } = await setup();
    const sender = await join('Sender', 'en');
    const hi = await join('HindiEar', 'hi');
    const te = await join('TeluguEar', 'te');
    const enListener = await join('EnglishEar', 'en');

    const floor = await acquire(sender.session, service);
    const sent = await service.sendMessage(code, sender.token, audioInput(floor.turnToken));
    expect(sent.status).toBe('pending');

    const { processed } = await service.processPendingMessages();
    expect(processed).toBeGreaterThanOrEqual(1);

    expect(mock.transcribe).toHaveBeenCalledTimes(1);
    // Eligible = hi, te, en. en == source language: no translate call for en-IN,
    // but en still gets a convert (synthesis) call.
    const translateTargets = mock.translate.mock.calls.map(
      (call: unknown[]) => (call[0] as { target_language_code: string }).target_language_code,
    );
    expect([...translateTargets].sort()).toEqual(['hi-IN', 'te-IN']);
    const convertLanguages = mock.convert.mock.calls.map(
      (call: unknown[]) => (call[0] as { language_code: string }).language_code,
    );
    expect([...convertLanguages].sort()).toEqual(['en-IN', 'hi-IN', 'te-IN']);

    const senderState = await stateFor(service, code, sender.token);
    const senderMessage = messageOf(senderState, sent.messageId);
    expect(senderMessage.status).toBe('ready');
    expect(senderMessage.sourceText).toBe(SOURCE_TEXT);
    expect(statusMap(renditionStatusesOf(senderState, senderMessage))).toEqual({
      en: 'ready',
      hi: 'ready',
      te: 'ready',
    });

    for (const [viewer, language] of [
      [hi, 'hi'],
      [te, 'te'],
      [enListener, 'en'],
    ] as const) {
      const viewerState = await stateFor(service, code, viewer.token);
      const viewerMessage = messageOf(viewerState, sent.messageId);
      expect(viewerMessage.status).toBe('ready');
      expect(viewerMessage.renditions).toHaveLength(1);
      expect(viewerMessage.renditions[0]!.language).toBe(language);
      expect(viewerMessage.renditions[0]!.status).toBe('ready');
      expect(viewerMessage.renditions[0]!.audioReady).toBe(true);
    }
  });

  it('(8) sender alone: no eligible listeners -> no renditions, no translate/convert, message still ready after process', async () => {
    const { service, mock, code, join } = await setup();
    const sender = await join('Solo', 'en');

    const floor = await acquire(sender.session, service);
    const sent = await service.sendMessage(code, sender.token, audioInput(floor.turnToken));
    expect(sent.status).toBe('pending');

    await service.processPendingMessages();

    expect(mock.transcribe).toHaveBeenCalledTimes(1);
    expect(mock.translate).not.toHaveBeenCalled();
    expect(mock.convert).not.toHaveBeenCalled();

    const state = await stateFor(service, code, sender.token);
    const message = messageOf(state, sent.messageId);
    expect(message.status).toBe('ready');
    expect(message.sourceText).toBe(SOURCE_TEXT);
    expect(message.renditions).toHaveLength(0);
    expect(renditionStatusesOf(state, message)).toEqual([]);
  });

  it('(9) duplicate send skips floor validation and transcribes once; stale-token fresh send rejects 409 STALE_TURN', async () => {
    const { service, mock, code, join } = await setup();
    const sender = await join('Sender', 'en');
    await join('HindiEar', 'hi');

    const floor = await acquire(sender.session, service);
    const clientId = randomUUID();
    const first = await service.sendMessage(code, sender.token, audioInput(floor.turnToken, clientId));
    expect(first.duplicate).toBe(false);
    expect(first.status).toBe('pending');

    // Floor lease was consumed by the first send; the retry with the same
    // clientId + old turnToken must still be recognised as a duplicate.
    const duplicate = await service.sendMessage(
      code,
      sender.token,
      audioInput(floor.turnToken, clientId),
    );
    expect(duplicate.duplicate).toBe(true);
    expect(duplicate.messageId).toBe(first.messageId);

    // A fresh clientId carrying the stale (consumed) turnToken is rejected.
    await expect(
      service.sendMessage(code, sender.token, audioInput(floor.turnToken, randomUUID())),
    ).rejects.toMatchObject({ statusCode: 409, code: 'STALE_TURN' });

    // A fresh clientId with a token the sender does not hold is also stale:
    // re-acquire a real lease, then send with an incremented token.
    const secondFloor = await acquire(sender.session, service);
    await expect(
      service.sendMessage(
        code,
        sender.token,
        audioInput(secondFloor.turnToken + 999, randomUUID()),
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'STALE_TURN' });

    await service.processPendingMessages();
    expect(mock.transcribe).toHaveBeenCalledTimes(1);

    const state = await stateFor(service, code, sender.token);
    expect(messageOf(state, first.messageId).status).toBe('ready');
  });

  it('(10a) worker recovers a stuck transcribing message with pending renditions', async () => {
    const { service, mock, code, roomId, store, join } = await setup();
    const sender = await join('Sender', 'en');
    await join('HindiEar', 'hi');
    await join('TeluguEar', 'te');

    // Seed via the frozen store surface: a message stuck in 'transcribing'
    // (attempts=1) with frozen pending renditions.
    const extStore = store as unknown as {
      insertMessage: (input: Record<string, unknown>) => Promise<{ id: string }>;
      upsertRendition: (input: Record<string, unknown>) => Promise<unknown>;
    };
    const seeded = await extStore.insertMessage({
      roomId,
      clientId: randomUUID(),
      senderId: sender.memberId,
      sourceLanguage: 'en',
      sourceText: '',
      audio: Buffer.from('fake-wav-bytes'),
      audioContentType: 'audio/wav',
      durationSeconds: null,
      status: 'transcribing',
      attempts: 1,
      createdAt: new Date(Date.now() - 120000).toISOString(),
    });
    for (const language of ['hi', 'te'] as const) {
      await extStore.upsertRendition({
        messageId: seeded.id,
        language,
        text: '',
        textLanguage: 'en',
        status: 'pending',
        audio: null,
      });
    }

    const { processed } = await service.processPendingMessages();
    expect(processed).toBeGreaterThanOrEqual(1);
    expect(mock.transcribe).toHaveBeenCalledTimes(1);

    const state = await stateFor(service, code, sender.token);
    const message = messageOf(state, seeded.id);
    expect(message.status).toBe('ready');
    expect(message.sourceText).toBe(SOURCE_TEXT);
    expect(statusMap(renditionStatusesOf(state, message))).toEqual({
      hi: 'ready',
      te: 'ready',
    });
  });

  it('(10b) repeated transcription failure exhausts attempts and marks the message failed', async () => {
    const failingTranscribe = vi.fn(async () => {
      throw new Error('transcription provider down');
    });
    const { service, mock, code, join } = await setup({ transcribe: failingTranscribe });
    const sender = await join('Sender', 'en');
    await join('HindiEar', 'hi');

    const floor = await acquire(sender.session, service);
    const sent = await service.sendMessage(code, sender.token, audioInput(floor.turnToken));
    expect(sent.status).toBe('pending');

    // Three worker passes: attempts 1, 2, then >=3 -> failed. The worker may
    // either swallow a per-message failure or surface it; the persisted
    // message state is the authoritative assertion either way.
    for (let i = 0; i < 3; i += 1) {
      try {
        await service.processPendingMessages();
      } catch {
        // tolerated: see comment above
      }
    }

    expect(mock.transcribe).toHaveBeenCalledTimes(3);
    expect(mock.translate).not.toHaveBeenCalled();
    expect(mock.convert).not.toHaveBeenCalled();

    const state = await stateFor(service, code, sender.token);
    const message = messageOf(state, sent.messageId);
    expect(message.status).toBe('failed');
    // Attempts is asserted only if the wire/store view exposes it.
    if (message.attempts !== undefined) {
      expect(message.attempts).toBeGreaterThanOrEqual(3);
    }
  });

  it('(14) restarted worker resumes unfinished renditions from the saved transcript without repeating completed work', async () => {
    const { service, mock, code, roomId, store, join } = await setup();
    const sender = await join('Sender', 'en');
    const hi = await join('HindiEar', 'hi');
    await join('TeluguEar', 'te');

    // Simulate a worker that already transcribed and finished 'hi', then died
    // before 'te': message ready with saved transcript, hi ready, te pending.
    const seeded = await store.insertMessage({
      roomId,
      clientId: randomUUID(),
      senderId: sender.memberId,
      sourceLanguage: 'en',
      sourceText: SOURCE_TEXT,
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
    const translateArg = mock.translate.mock.calls[0]![0] as { target_language_code: string };
    expect(translateArg.target_language_code).toBe('te-IN');
    expect(mock.convert).toHaveBeenCalledTimes(1);
    const convertArg = mock.convert.mock.calls[0]![0] as { language_code: string };
    expect(convertArg.language_code).toBe('te-IN');

    const hiState = await stateFor(service, code, hi.token);
    const hiMessage = messageOf(hiState, seeded.id);
    expect(hiMessage.status).toBe('ready');
    expect(hiMessage.renditions).toHaveLength(1);
    expect(hiMessage.renditions[0]!.text).toBe('hi-done-text');
    expect(hiMessage.renditions[0]!.status).toBe('ready');

    const senderState = await stateFor(service, code, sender.token);
    const message = messageOf(senderState, seeded.id);
    expect(message.status).toBe('ready');
    expect(statusMap(renditionStatusesOf(senderState, message))).toEqual({
      hi: 'ready',
      te: 'ready',
    });
  });

  it('(12) translate failure degrades that rendition to text_ready source text; other renditions and message still succeed', async () => {
    const translate = vi.fn(
      async (request: {
        input: string;
        source_language_code: string;
        target_language_code: string;
      }) => {
        if (request.target_language_code === 'te-IN') {
          throw new Error('te translate unavailable');
        }
        return {
          translated_text: `[${request.target_language_code}] ${request.input}`,
          source_language_code: request.source_language_code,
          request_id: 'req_translate',
        };
      },
    );
    const { service, code, join } = await setup({ translate });
    const sender = await join('Sender', 'en');
    const hi = await join('HindiEar', 'hi');
    const te = await join('TeluguEar', 'te');

    const floor = await acquire(sender.session, service);
    const sent = await service.sendMessage(code, sender.token, audioInput(floor.turnToken));
    await service.processPendingMessages();

    const teState = await stateFor(service, code, te.token);
    const teMessage = messageOf(teState, sent.messageId);
    expect(teMessage.renditions).toHaveLength(1);
    expect(teMessage.renditions[0]!.language).toBe('te');
    expect(teMessage.renditions[0]!.status).toBe('text_ready');
    expect(teMessage.renditions[0]!.textLanguage).toBe('en');
    expect(teMessage.renditions[0]!.text).toBe(SOURCE_TEXT);
    expect(teMessage.renditions[0]!.audioReady).toBe(false);

    const hiState = await stateFor(service, code, hi.token);
    const hiMessage = messageOf(hiState, sent.messageId);
    expect(hiMessage.renditions).toHaveLength(1);
    expect(hiMessage.renditions[0]!.language).toBe('hi');
    expect(hiMessage.renditions[0]!.status).toBe('ready');
    expect(hiMessage.renditions[0]!.audioReady).toBe(true);

    // Message itself is ready, not failed, despite the te rendition failure.
    expect(teMessage.status).toBe('ready');
    const senderState = await stateFor(service, code, sender.token);
    const senderMessage = messageOf(senderState, sent.messageId);
    expect(senderMessage.status).toBe('ready');
    expect(statusMap(renditionStatusesOf(senderState, senderMessage))).toEqual({
      hi: 'ready',
      te: 'text_ready',
    });
  });

  it('(13) revision increases after floor acquire and after message send, monotonically non-decreasing', async () => {
    const { service, code, join } = await setup();
    const sender = await join('Sender', 'en');
    await join('HindiEar', 'hi');

    const before = await stateFor(service, code, sender.token);
    expect(typeof before.revision).toBe('number');
    const rev0 = before.revision!;

    const floor = await acquire(sender.session, service);
    const afterAcquire = await stateFor(service, code, sender.token);
    expect(afterAcquire.revision).toBeGreaterThan(rev0);
    expect(floor.revision).toBeGreaterThan(rev0);
    expect(afterAcquire.floor?.memberId).toBe(sender.memberId);

    const sent = await service.sendMessage(code, sender.token, audioInput(floor.turnToken));
    expect(sent.status).toBe('pending');
    const afterSendState = (sent.state ?? afterAcquire) as unknown as RoomStateExt;
    expect(afterSendState.revision).toBeGreaterThan(afterAcquire.revision!);

    const afterSend = await stateFor(service, code, sender.token);
    expect(afterSend.revision).toBeGreaterThanOrEqual(afterSendState.revision!);

    await service.processPendingMessages();
    const afterProcess = await stateFor(service, code, sender.token);
    expect(afterProcess.revision).toBeGreaterThanOrEqual(afterSend.revision!);
  });
});

describe('slice2 listener filtering over HTTP', () => {
  it('(11) each listener sees only their own rendition; sender sees statuses without other-language text', async () => {
    const { service, app, code, join } = await setup();
    const sender = await join('Sender', 'en');
    const hi = await join('HindiEar', 'hi');
    const te = await join('TeluguEar', 'te');

    const floor = await acquire(sender.session, service);
    const sent = await service.sendMessage(code, sender.token, audioInput(floor.turnToken));
    await service.processPendingMessages();

    const httpState = async (token: string): Promise<RoomStateExt> => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${code}`,
        headers: auth(token),
      });
      expect(response.statusCode).toBe(200);
      return response.json<RoomStateExt>();
    };

    const hiMessage = messageOf(await httpState(hi.token), sent.messageId);
    expect(hiMessage.renditions.map((r) => r.language)).toEqual(['hi']);
    expect(hiMessage.renditions[0]!.status).toBe('ready');

    const teMessage = messageOf(await httpState(te.token), sent.messageId);
    expect(teMessage.renditions.map((r) => r.language)).toEqual(['te']);
    expect(teMessage.renditions[0]!.status).toBe('ready');

    const senderHttpState = await httpState(sender.token);
    const senderMessage = messageOf(senderHttpState, sent.messageId);
    const senderRenditionLanguages = senderMessage.renditions.map((r) => r.language);
    expect(senderRenditionLanguages).not.toContain('hi');
    expect(senderRenditionLanguages).not.toContain('te');
    // No other-language rendition text may leak to the sender.
    for (const rendition of senderMessage.renditions) {
      expect(rendition.text).not.toContain('[hi-IN]');
      expect(rendition.text).not.toContain('[te-IN]');
    }
    expect(statusMap(renditionStatusesOf(senderHttpState, senderMessage))).toEqual({
      hi: 'ready',
      te: 'ready',
    });
  });
});
