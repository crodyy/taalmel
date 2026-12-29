import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createTestContext } from './helpers/test-app.js';
import { chatCompletion, createMockSarvamClient } from './helpers/sarvam-mock.js';

function summaryCompletions(): ReturnType<typeof vi.fn> {
  return vi.fn(async (request: { messages: Array<{ content: string }> }) => {
    const userPrompt = request.messages[1]?.content ?? '';
    const ids = [...userPrompt.matchAll(/- id: ([^ |]+)/g)].map((match) => match[1] ?? '');
    return chatCompletion(
      JSON.stringify({
        headline: 'Crew catch-up',
        overview: 'Recent room updates.',
        key_updates: [],
        decisions: [],
        action_items: [],
        source_message_ids: ids,
      }),
    );
  });
}

describe('release candidate: server roles, voice preset, recap toggle', () => {
  it('assigns organizer only to the room creator; invitees are volunteers regardless of client-sent role', async () => {
    const { app, service } = createTestContext();
    try {
      const creatorGuest = await service.createGuestSession({ name: 'Creator', role: 'volunteer' });
      const code = (await service.createRoom('RC Room', creatorGuest.guest.id)).code;

      const creatorJoin = await service.joinRoomAsGuest(code, creatorGuest.guest, 'en');
      expect(creatorJoin.member.role).toBe('organizer');

      // A guest whose profile claims organizer is still a volunteer here.
      const otherGuest = await service.createGuestSession({ name: 'Other', role: 'organizer' });
      const otherJoin = await service.joinRoomAsGuest(code, otherGuest.guest, 'hi');
      expect(otherJoin.member.role).toBe('volunteer');

      // Creator joining a different room is a volunteer there.
      const otherRoom = (await service.createRoom('Second Room', otherGuest.guest.id)).code;
      const crossJoin = await service.joinRoomAsGuest(otherRoom, creatorGuest.guest, 'en');
      expect(crossJoin.member.role).toBe('volunteer');

      // Creator returning to their own room keeps organizer (preserved role).
      const backJoin = await service.joinRoomAsGuest(code, creatorGuest.guest, 'en');
      expect(backJoin.member.role).toBe('organizer');
    } finally {
      await app.close();
    }
  });

  it('profile updates cannot assign organizer, but do persist voicePreset', async () => {
    const { app, service } = createTestContext();
    try {
      const code = (await service.createRoom('Roles Room')).code;
      const first = await service.joinRoom(
        code,
        { id: randomUUID(), name: 'First', language: 'en', role: 'volunteer' },
        null,
      );
      const second = await service.joinRoom(
        code,
        { id: randomUUID(), name: 'Second', language: 'hi', role: 'organizer' },
        null,
      );
      expect(first.member.role).toBe('organizer');
      expect(second.member.role).toBe('volunteer');

      const updated = await service.updateMember(
        code,
        second.member.id,
        { role: 'organizer', voicePreset: 'female' },
        second.token,
      );
      expect(updated.member.role).toBe('volunteer');
      expect(updated.member.voicePreset).toBe('female');
    } finally {
      await app.close();
    }
  });

  it('renders translations with the sender preset speaker and snapshots it at audio acceptance', async () => {
    const speakers: string[] = [];
    const mock = createMockSarvamClient({
      convert: vi.fn(async (request: { speaker: string }) => {
        speakers.push(request.speaker);
        return {
          audios: [Buffer.from('RIFF-test-wav').toString('base64')],
          request_id: 'req_convert',
        };
      }),
    });
    const { app, service } = createTestContext({}, { sarvamClient: mock.client });
    try {
      const code = (await service.createRoom('Voice Room')).code;
      const sender = await service.joinRoom(
        code,
        { id: randomUUID(), name: 'Sender', language: 'en', role: 'organizer' },
        null,
      );
      await service.joinRoom(
        code,
        { id: randomUUID(), name: 'Telugu', language: 'te', role: 'volunteer' },
        null,
      );
      await service.updateMember(code, sender.member.id, { voicePreset: 'female' }, sender.token);

      // Text path renders synchronously with the sender's female preset.
      await service.sendMessage(code, sender.token ?? '', {
        clientId: randomUUID(),
        text: 'Gate two needs help',
      });
      expect(speakers).toContain('kavitha_te_conversation');

      // Audio path snapshots the preset at acceptance: switching to male
      // afterwards does not change the pending clip's voice.
      const session = await service.authenticateSocketToken(sender.token ?? '');
      const floor = await service.acquireFloor(session.session);
      expect(floor.granted).toBe(true);
      const turnToken = floor.granted ? floor.turnToken : 0;
      speakers.length = 0;
      const sent = await service.sendMessage(code, sender.token ?? '', {
        clientId: randomUUID(),
        turnToken,
        audio: { buffer: Buffer.from('fake-wav'), filename: 'm.wav', contentType: 'audio/wav' },
      });
      expect(sent.status).toBe('pending');
      await service.updateMember(code, sender.member.id, { voicePreset: 'male' }, sender.token);
      await service.processPendingMessages();
      expect(speakers).toEqual(['kavitha_te_conversation']);
      expect(speakers).not.toContain('tarun_te_narration');
    } finally {
      await app.close();
    }
  });

  it('one summarize request returns both the English canonical and the native translation', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app, service } = createTestContext({}, { sarvamClient: mock.client });
    try {
      const code = (await service.createRoom('Recap Room')).code;
      const sender = await service.joinRoom(
        code,
        { id: randomUUID(), name: 'Sender', language: 'en', role: 'organizer' },
        null,
      );
      const hindi = await service.joinRoom(
        code,
        { id: randomUUID(), name: 'Hindi', language: 'hi', role: 'volunteer' },
        null,
      );
      await service.sendMessage(code, sender.token ?? '', {
        clientId: randomUUID(),
        text: 'Stage decoration must finish by 5pm.',
      });
      mock.completionsV2.mockClear();
      mock.translate.mockClear();

      const bilingual = await service.summarize(code, hindi.token);
      expect(bilingual.english.language).toBe('en');
      expect(bilingual.english.text).toContain('Crew catch-up');
      expect(bilingual.native?.language).toBe('hi');
      expect(bilingual.native?.text).toContain('[hi-IN]');
      expect(bilingual.native?.summaryId).not.toBe(bilingual.english.summaryId);
      // English generated once; Hindi is a translation of that exact text.
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
      expect(mock.translate).toHaveBeenCalledTimes(1);

      const again = await service.summarize(code, hindi.token);
      expect(again.english.cached).toBe(true);
      expect(again.native?.cached).toBe(true);
      expect(again.english.summaryId).toBe(bilingual.english.summaryId);
      expect(again.native?.summaryId).toBe(bilingual.native?.summaryId);
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
      expect(mock.translate).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('guest /me includes the active room code', async () => {
    const { app, service } = createTestContext();
    try {
      const { token, guest } = await service.createGuestSession({
        name: 'Me Guest',
        role: 'volunteer',
      });
      const before = await service.getGuestSession(token);
      expect(before.activeRoomCode).toBeNull();

      const code = (await service.createRoom('Me Room', guest.id)).code;
      await service.joinRoomAsGuest(code, guest, 'en');
      const after = await service.getGuestSession(token);
      expect(after.activeRoomCode).toBe(code);
    } finally {
      await app.close();
    }
  });

  it('voice preview requires a guest session and uses the verified preset speaker', async () => {
    const speakers: string[] = [];
    const mock = createMockSarvamClient({
      convert: vi.fn(async (request: { speaker: string }) => {
        speakers.push(request.speaker);
        return {
          audios: [Buffer.from('RIFF-test-wav').toString('base64')],
          request_id: 'req_convert',
        };
      }),
    });
    const { app, service } = createTestContext(
      { SARVAM_API_KEY: 'test-key' },
      { sarvamClient: mock.client },
    );
    try {
      const unauthenticated = await app.inject({
        method: 'POST',
        url: '/api/v1/guest-sessions/voice-preview',
        payload: { language: 'te', voicePreset: 'female' },
      });
      expect(unauthenticated.statusCode).toBe(401);

      const { token } = await service.createGuestSession({ name: 'Previewer', role: 'volunteer' });
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/guest-sessions/voice-preview',
        headers: { cookie: `tm_guest=${token}` },
        payload: { language: 'te', voicePreset: 'female' },
      });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('audio/wav');
      expect(response.rawPayload.toString()).toBe('RIFF-test-wav');
      expect(speakers).toEqual(['kavitha_te_conversation']);
    } finally {
      await app.close();
    }
  });
});
