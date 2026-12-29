import { describe, expect, it, vi } from 'vitest';
import type { MessageView, StoredMember, TaskView } from '../../src/rooms/types.js';
import {
  MAX_SOURCE_MESSAGES,
  SUMMARY_WINDOW_MINUTES,
  buildSummaryFingerprint,
  emptyActivityText,
  formatTaskStatusLines,
  generateStructuredSummary,
  generateSummaryText,
  selectRecentMessages,
  selectRelevantTasks,
} from '../../src/summaries/service.js';
import { chatCompletion, createMockSarvamClient } from '../helpers/sarvam-mock.js';

const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);

function message(overrides: Partial<MessageView> & { id: string }): MessageView {
  return {
    senderId: 'member-1',
    sourceLanguage: 'en',
    sourceText: 'Default message text',
    status: 'sent',
    createdAt: NOW - 5 * 60 * 1000,
    hasAudio: false,
    renditions: [],
    ...overrides,
  };
}

function member(overrides: Partial<StoredMember> & { memberId: string; name: string }): StoredMember {
  return {
    roomId: 'room-1',
    language: 'hi',
    role: 'volunteer',
    voicePreset: null,
    sessionTokenHash: 'a'.repeat(64),
    joinedAt: '2026-12-28T10:00:00.000Z',
    updatedAt: '2026-12-28T10:00:00.000Z',
    leftAt: null,
    guestId: null,
    listeningLanguage: 'hi',
    historyAfterSeq: 0,
    ...overrides,
  };
}

function task(overrides: Partial<TaskView> & { id: string }): TaskView {
  return {
    sourceMessageId: '',
    createdBy: 'member-1',
    action: 'Volunteers needed',
    location: 'Main gate',
    headcount: 2,
    status: 'published',
    sourceLanguage: 'en',
    textLanguage: 'en',
    localized: false,
    responses: [],
    ...overrides,
  };
}

describe('selectRecentMessages', () => {
  it('filters to the real 30-minute window and ignores empty transcripts', () => {
    const messages: MessageView[] = [
      message({ id: 'old', createdAt: NOW - 31 * 60 * 1000 }),
      message({ id: 'recent', createdAt: NOW - 5 * 60 * 1000 }),
      message({ id: 'empty', sourceText: '   ', createdAt: NOW - 2 * 60 * 1000 }),
      message({ id: 'newest', createdAt: NOW - 10 * 1000 }),
    ];

    const selected = selectRecentMessages(messages, NOW, SUMMARY_WINDOW_MINUTES);
    expect(selected.map((m) => m.id)).toEqual(['recent', 'newest']);
  });

  it('keeps only the most recent 50 messages', () => {
    const messages = Array.from({ length: 60 }, (_, index) =>
      message({
        id: `m${String(index).padStart(2, '0')}`,
        sourceText: `Message ${String(index)}`,
        createdAt: NOW - (60 - index) * 1000,
      }),
    );

    const selected = selectRecentMessages(messages, NOW);
    expect(selected).toHaveLength(MAX_SOURCE_MESSAGES);
    expect(selected[0]?.id).toBe('m10');
    expect(selected[selected.length - 1]?.id).toBe('m59');
  });
});

describe('generateStructuredSummary', () => {
  it('calls Sarvam 105B with structured output and understands mixed-language messages', async () => {
    const completionsV2 = vi.fn(async () =>
      chatCompletion(
        JSON.stringify({
          headline: 'Volunteers needed at main gate',
          overview: 'Riya asked for two volunteers at Main gate. Stage decoration must finish by 5pm.',
          key_updates: [
            'Riya announced two volunteers are needed at Main gate.',
            'Stage decoration must finish by 5pm.',
          ],
          decisions: [],
          action_items: ['Find two volunteers for Main gate.'],
          source_message_ids: ['m1', 'm2', 'm3'],
        }),
      ),
    );
    const client = createMockSarvamClient({ completionsV2 }).client;
    const messages = [
      message({
        id: 'm1',
        senderId: 'm-riya',
        sourceLanguage: 'hi',
        sourceText: 'मुख्य द्वार पर दो स्वयंसेवक चाहिए।',
      }),
      message({
        id: 'm2',
        senderId: 'm-ravi',
        sourceLanguage: 'te',
        sourceText: 'స్టేజ్ అలంకరణ సాయంత్రం 5 గంటలకు పూర్తి కావాలి.',
      }),
      message({
        id: 'm3',
        senderId: 'm-asha',
        sourceLanguage: 'en',
        sourceText: 'Stage decoration must finish by 5pm.',
      }),
    ];

    const result = await generateStructuredSummary(client, {
      messages,
      members: [
        member({ memberId: 'm-riya', name: 'Riya' }),
        member({ memberId: 'm-ravi', name: 'Ravi' }),
        member({ memberId: 'm-asha', name: 'Asha' }),
      ],
      windowMinutes: 30,
    });

    expect(completionsV2).toHaveBeenCalledTimes(1);
    const call = (completionsV2.mock.calls[0] as any)[0];
    expect(call).toMatchObject({
      model: 'sarvam-105b',
      temperature: 0,
      reasoning_effort: null,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'room_summary', strict: true },
      },
    });
    expect(typeof call.max_tokens).toBe('number');
    expect(call.max_tokens).toBeGreaterThan(0);

    const userPrompt = call.messages[1].content as string;
    expect(userPrompt).toContain('मुख्य द्वार पर दो स्वयंसेवक चाहिए।');
    expect(userPrompt).toContain('స్టేజ్ అలంకరణ సాయంత్రం 5 గంటలకు పూర్తి కావాలి.');
    expect(userPrompt).toContain('Stage decoration must finish by 5pm.');
    expect(userPrompt).toContain('Riya');
    expect(userPrompt).toContain('id: m1');
    expect(userPrompt).toContain('id: m2');
    expect(userPrompt).toContain('id: m3');
    expect(userPrompt).toContain('language: hi');
    expect(userPrompt).toContain('language: te');
    expect(userPrompt).toContain('language: en');
    expect(userPrompt).toContain('timestamp:');
    expect(userPrompt).toContain('transcript data only');

    expect(result.headline).toBe('Volunteers needed at main gate');
    expect(result.sourceMessageIds).toEqual(['m1', 'm2', 'm3']);
  });

  it('falls back to json_object mode when structured output fails', async () => {
    const completionsV2 = vi.fn(async (request: any) => {
      if (request.response_format?.type === 'json_schema') {
        throw Object.assign(new Error('structured output unavailable'), {
          statusCode: 400,
          code: 'unsupported',
        });
      }
      return chatCompletion(
        JSON.stringify({
          headline: 'Fallback headline',
          overview: 'Fallback overview.',
          key_updates: [],
          decisions: [],
          action_items: [],
          source_message_ids: ['m1'],
        }),
      );
    });
    const client = createMockSarvamClient({ completionsV2 }).client;

    const result = await generateStructuredSummary(client, {
      messages: [message({ id: 'm1' })],
      members: [member({ memberId: 'member-1', name: 'Riya' })],
      windowMinutes: 30,
    });

    expect(completionsV2).toHaveBeenCalledTimes(2);
    expect((completionsV2.mock.calls[1] as any)[0].response_format).toEqual({
      type: 'json_object',
    });
    expect(result.headline).toBe('Fallback headline');
  });

  it('rejects empty, malformed and schema-invalid model responses', async () => {
    const emptyClient = createMockSarvamClient({
      completionsV2: vi.fn(async () => chatCompletion('')),
    }).client;
    await expect(
      generateStructuredSummary(emptyClient, {
        messages: [message({ id: 'm1' })],
        members: [],
        windowMinutes: 30,
      }),
    ).rejects.toMatchObject({ code: 'SUMMARY_EMPTY', statusCode: 502 });

    const malformedClient = createMockSarvamClient({
      completionsV2: vi.fn(async () => chatCompletion('not json {{')),
    }).client;
    await expect(
      generateStructuredSummary(malformedClient, {
        messages: [message({ id: 'm1' })],
        members: [],
        windowMinutes: 30,
      }),
    ).rejects.toMatchObject({ code: 'SUMMARY_INVALID_JSON', statusCode: 502 });

    const invalidSchemaClient = createMockSarvamClient({
      completionsV2: vi.fn(async () => chatCompletion(JSON.stringify({ headline: 'Only headline' }))),
    }).client;
    await expect(
      generateStructuredSummary(invalidSchemaClient, {
        messages: [message({ id: 'm1' })],
        members: [],
        windowMinutes: 30,
      }),
    ).rejects.toMatchObject({ code: 'SUMMARY_INVALID_SCHEMA', statusCode: 502 });
  });

  it('reproduces SUMMARY_INVALID_SCHEMA for valid JSON over the overview limit and reports field/rule without content', async () => {
    const invalid = {
      headline: 'Headline',
      overview: 'x'.repeat(501),
      key_updates: [],
      decisions: [],
      action_items: [],
      source_message_ids: ['m1'],
    };
    const completionsV2 = vi.fn(async () => chatCompletion(JSON.stringify(invalid)));
    const client = createMockSarvamClient({ completionsV2 }).client;
    const reported: unknown[] = [];

    await expect(
      generateStructuredSummary(client, {
        messages: [message({ id: 'm1' })],
        members: [],
        windowMinutes: 30,
        onInvalidSummary: (info) => reported.push(info),
      }),
    ).rejects.toMatchObject({ code: 'SUMMARY_INVALID_SCHEMA', statusCode: 502 });

    // Structured attempt + one validation retry + JSON fallback.
    expect(completionsV2).toHaveBeenCalledTimes(3);
    expect(reported.length).toBeGreaterThanOrEqual(1);
    expect(reported[0]).toMatchObject({
      code: 'SUMMARY_INVALID_SCHEMA',
      field: 'overview',
      rule: 'too_big:max=500',
    });
    expect(JSON.stringify(reported)).not.toContain('x'.repeat(501));
  });

  it('recovers on the single validation retry when the second response is valid', async () => {
    const tooLong = {
      headline: 'Headline',
      overview: 'y'.repeat(501),
      key_updates: [],
      decisions: [],
      action_items: [],
      source_message_ids: ['m1'],
    };
    const valid = { ...tooLong, overview: 'Short overview.' };
    const completionsV2 = vi
      .fn()
      .mockResolvedValueOnce(chatCompletion(JSON.stringify(tooLong)))
      .mockResolvedValue(chatCompletion(JSON.stringify(valid)));
    const client = createMockSarvamClient({ completionsV2 }).client;
    const reported: unknown[] = [];

    const result = await generateStructuredSummary(client, {
      messages: [message({ id: 'm1' })],
      members: [],
      windowMinutes: 30,
      onInvalidSummary: (info) => reported.push(info),
    });

    expect(result.overview).toBe('Short overview.');
    expect(completionsV2).toHaveBeenCalledTimes(2);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ field: 'overview', rule: 'too_big:max=500', attempt: 1 });
  });

  it('caps each transcript sent to the model at the per-message character limit', async () => {
    const completionsV2 = vi.fn(async () => chatCompletion(JSON.stringify({
      headline: 'Headline',
      overview: 'Overview.',
      key_updates: [],
      decisions: [],
      action_items: [],
      source_message_ids: [],
    })));
    const client = createMockSarvamClient({ completionsV2 }).client;
    const longText = `Keep this name and number: Riya 5pm ${'x'.repeat(2000)}`;

    await generateStructuredSummary(client, {
      messages: [message({ id: 'm1', sourceText: longText })],
      members: [member({ memberId: 'member-1', name: 'Riya' })],
      windowMinutes: 30,
    });

    const request = (completionsV2.mock.calls[0] as any)[0];
    const userPrompt = request.messages[1].content as string;
    const match = userPrompt.match(/text: (.*)$/m);
    expect(match?.[1]).toBeDefined();
    const suppliedText = match?.[1] ?? '';
    expect(suppliedText.length).toBe(1200);
    expect(suppliedText.endsWith('…')).toBe(true);
    expect(suppliedText.startsWith('Keep this name and number: Riya 5pm')).toBe(true);
  });

  it('drops source message IDs that were not supplied to the model (live 105B garbles long ids)', async () => {
    const client = createMockSarvamClient({
      completionsV2: vi.fn(async () =>
        chatCompletion(
          JSON.stringify({
            headline: 'Headline',
            overview: 'Overview.',
            key_updates: [],
            decisions: [],
            action_items: [],
            source_message_ids: ['m1', 'invented-id', 'm1'],
          }),
        ),
      ),
    }).client;

    const summary = await generateStructuredSummary(client, {
      messages: [message({ id: 'm1' })],
      members: [],
      windowMinutes: 30,
    });
    expect(summary.sourceMessageIds).toEqual(['m1']);
  });

  it('keeps a schema-valid summary with zero sources when every id was garbled', async () => {
    const client = createMockSarvamClient({
      completionsV2: vi.fn(async () =>
        chatCompletion(
          JSON.stringify({
            headline: 'Headline',
            overview: 'Overview.',
            key_updates: [],
            decisions: [],
            action_items: [],
            source_message_ids: ['garbled-0000-1111', 'garbled-2222-3333'],
          }),
        ),
      ),
    }).client;

    const summary = await generateStructuredSummary(client, {
      messages: [message({ id: 'm1' })],
      members: [],
      windowMinutes: 30,
    });
    expect(summary.sourceMessageIds).toEqual([]);
  });

  it('deduplicates repeated valid source message IDs', async () => {
    const client = createMockSarvamClient({
      completionsV2: vi.fn(async () =>
        chatCompletion(
          JSON.stringify({
            headline: 'Headline',
            overview: 'Overview.',
            key_updates: [],
            decisions: [],
            action_items: [],
            source_message_ids: ['m1', 'm1'],
          }),
        ),
      ),
    }).client;

    const result = await generateStructuredSummary(client, {
      messages: [message({ id: 'm1' })],
      members: [],
      windowMinutes: 30,
    });

    expect(result.sourceMessageIds).toEqual(['m1']);
  });

  it('reports the validated source message count and ids together', async () => {
    const members = [member({ memberId: 'member-1', name: 'Riya' })];
    const client = createMockSarvamClient({
      completionsV2: vi.fn(async () =>
        chatCompletion(
          JSON.stringify({
            headline: 'Headline',
            overview: 'Overview.',
            key_updates: [],
            decisions: [],
            action_items: [],
            source_message_ids: ['m1'],
          }),
        ),
      ),
    }).client;

    const result = await generateSummaryText({
      client,
      messages: [message({ id: 'm1' }), message({ id: 'm2' })],
      tasks: [],
      members,
      language: 'en',
      windowMinutes: 30,
    });

    expect(result.sourceMessageIds).toEqual(['m1']);
    expect(result.sourceMessageCount).toBe(1);
  });
});

describe('generateSummaryText', () => {
  const members = [
    member({ memberId: 'member-1', name: 'Riya', language: 'hi' }),
    member({ memberId: 'member-2', name: 'Ravi', language: 'te' }),
  ];

  it('preserves names, numbers and timings in the English canonical summary', async () => {
    const mock = createMockSarvamClient({
      completionsV2: vi.fn(async () =>
        chatCompletion(
          JSON.stringify({
            headline: 'Main gate and stage updates',
            overview: 'Riya requested 2 volunteers at Main gate. Stage work is due at 5pm.',
            key_updates: [
              'Riya requested 2 volunteers at Main gate.',
              'Stage decoration must finish by 5pm.',
            ],
            decisions: ['Keep Main gate open until 6pm.'],
            action_items: ['Assign 2 volunteers to Main gate by 4pm.'],
            source_message_ids: ['m1'],
          }),
        ),
      ),
    });

    const result = await generateSummaryText({
      client: mock.client,
      messages: [message({ id: 'm1', sourceText: 'Riya: 2 volunteers at Main gate by 4pm.' })],
      tasks: [],
      members,
      language: 'en',
      windowMinutes: 30,
    });

    expect(mock.translate).not.toHaveBeenCalled();
    expect(result.sourceMessageCount).toBe(1);
    expect(result.sourceMessageIds).toEqual(['m1']);
    expect(result.text).toContain('Summary of the last 30 minutes');
    expect(result.text).toContain('Riya requested 2 volunteers at Main gate.');
    expect(result.text).toContain('5pm');
    expect(result.text).toContain('6pm');
    expect(result.text).toContain('Key updates:');
    expect(result.text).toContain('Decisions:');
    expect(result.text).toContain('Action items:');
  });

  it('translates the assembled canonical summary for non-English members', async () => {
    const mock = createMockSarvamClient({
      completionsV2: vi.fn(async () =>
        chatCompletion(
          JSON.stringify({
            headline: 'Headline',
            overview: 'Overview.',
            key_updates: ['Update one.'],
            decisions: [],
            action_items: [],
            source_message_ids: ['m1'],
          }),
        ),
      ),
      translate: vi.fn(async (request: any) => ({
        translated_text: `अनुवादित सारांश: ${request.input}`,
        source_language_code: request.source_language_code,
        request_id: 'req_t',
      })),
    });

    const result = await generateSummaryText({
      client: mock.client,
      messages: [message({ id: 'm1', sourceLanguage: 'hi', sourceText: 'नमस्ते' })],
      tasks: [],
      members,
      language: 'hi',
      windowMinutes: 30,
    });

    expect(mock.translate).toHaveBeenCalledTimes(1);
    const translateCall = (mock.translate.mock.calls[0] as any)[0];
    expect(translateCall).toMatchObject({
      source_language_code: 'en-IN',
      target_language_code: 'hi-IN',
      model: 'sarvam-translate:v1',
      mode: 'formal',
    });
    expect(translateCall.input).toContain('Headline');
    expect(translateCall.input).toContain('Update one.');
    expect(result.text).toContain('अनुवादित सारांश');
  });

  it('propagates translation failures', async () => {
    const mock = createMockSarvamClient({
      completionsV2: vi.fn(async () =>
        chatCompletion(
          JSON.stringify({
            headline: 'Headline',
            overview: 'Overview.',
            key_updates: [],
            decisions: [],
            action_items: [],
            source_message_ids: [],
          }),
        ),
      ),
      translate: vi.fn(async () => {
        throw Object.assign(new Error('rate limited'), { statusCode: 429 });
      }),
    });

    await expect(
      generateSummaryText({
        client: mock.client,
        messages: [message({ id: 'm1' })],
        tasks: [],
        members,
        language: 'hi',
        windowMinutes: 30,
      }),
    ).rejects.toMatchObject({ code: 'SARVAM_RATE_LIMITED' });
  });

  it('rejects an oversized canonical summary instead of silently truncating it', async () => {
    const hugeSummary = JSON.stringify({
      headline: 'H'.repeat(160),
      overview: 'O'.repeat(500),
      key_updates: Array.from({ length: 6 }, () => 'K'.repeat(240)),
      decisions: Array.from({ length: 4 }, () => 'D'.repeat(240)),
      action_items: Array.from({ length: 6 }, () => 'A'.repeat(240)),
      source_message_ids: ['m1'],
    });
    const hindiMock = createMockSarvamClient({
      completionsV2: vi.fn(async () => chatCompletion(hugeSummary)),
    });
    await expect(
      generateSummaryText({
        client: hindiMock.client,
        messages: [message({ id: 'm1' })],
        tasks: [],
        members,
        language: 'hi',
        windowMinutes: 30,
      }),
    ).rejects.toMatchObject({ code: 'SUMMARY_TOO_LONG', statusCode: 502 });
    expect(hindiMock.translate).not.toHaveBeenCalled();

    const englishMock = createMockSarvamClient({
      completionsV2: vi.fn(async () => chatCompletion(hugeSummary)),
    });
    await expect(
      generateSummaryText({
        client: englishMock.client,
        messages: [message({ id: 'm1' })],
        tasks: [],
        members,
        language: 'en',
        windowMinutes: 30,
      }),
    ).rejects.toMatchObject({ code: 'SUMMARY_TOO_LONG', statusCode: 502 });
  });

  it('returns an empty-activity response without any provider request', async () => {
    const mock = createMockSarvamClient();

    const result = await generateSummaryText({
      client: mock.client,
      messages: [],
      tasks: [],
      members,
      language: 'hi',
      windowMinutes: 30,
    });

    expect(mock.completionsV2).not.toHaveBeenCalled();
    expect(mock.translate).not.toHaveBeenCalled();
    expect(mock.convert).not.toHaveBeenCalled();
    expect(result).toEqual({
      text: emptyActivityText('hi', 30),
      sourceMessageIds: [],
      sourceMessageCount: 0,
    });
  });

  it('generates task-only summaries without an LLM request', async () => {
    const englishMock = createMockSarvamClient();
    const english = await generateSummaryText({
      client: null,
      messages: [],
      tasks: [
        task({
          id: 't1',
          action: 'Main gate volunteers',
          location: '',
          headcount: 2,
          responses: [{ memberId: 'member-1', accepted: true, done: false }],
        }),
      ],
      members,
      language: 'en',
      windowMinutes: 30,
    });

    expect(englishMock.completionsV2).not.toHaveBeenCalled();
    expect(english.text).toContain('Main gate volunteers — 1 of 2 positions accepted, 1 pending.');
    expect(english.text).toContain('Riya has accepted.');
    expect(english.sourceMessageCount).toBe(0);

    const hindiMock = createMockSarvamClient();
    const hindi = await generateSummaryText({
      client: hindiMock.client,
      messages: [],
      tasks: [task({ id: 't1' })],
      members,
      language: 'hi',
      windowMinutes: 30,
    });
    expect(hindiMock.completionsV2).not.toHaveBeenCalled();
    expect(hindiMock.translate).toHaveBeenCalledTimes(1);
    expect(hindi.text).toContain('[hi-IN]');
  });
});

describe('task status reconstruction', () => {
  const names = new Map([
    ['riya', 'Riya'],
    ['ravi', 'Ravi'],
    ['asha', 'Asha'],
  ]);

  it('uses factual acceptance and done fields, excludes cancelled/drafts and distinguishes closed tasks', () => {
    const tasks: TaskView[] = [
      task({
        id: 'pending',
        action: 'Main gate volunteers',
        location: 'Main gate',
        headcount: 2,
        status: 'published',
        responses: [{ memberId: 'riya', accepted: true, done: false }],
      }),
      task({
        id: 'full',
        action: 'Sound system',
        location: '',
        headcount: 2,
        status: 'published',
        responses: [
          { memberId: 'riya', accepted: true, done: true },
          { memberId: 'ravi', accepted: true, done: false },
          { memberId: 'asha', accepted: false, done: false },
        ],
      }),
      task({
        id: 'closed',
        action: 'Stage setup',
        location: 'Stage',
        headcount: 1,
        status: 'closed',
        responses: [{ memberId: 'ravi', accepted: true, done: true }],
      }),
      task({ id: 'cancelled', status: 'cancelled' }),
      task({ id: 'draft', status: 'draft' }),
    ];

    expect(selectRelevantTasks(tasks).map((t) => t.id)).toEqual(['pending', 'full', 'closed']);
    const lines = formatTaskStatusLines(tasks, names);

    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      'Main gate volunteers at Main gate — 1 of 2 positions accepted, 1 pending. Riya has accepted.',
    );
    expect(lines[1]).toContain('Sound system — 2 of 2 positions accepted (fully accepted).');
    expect(lines[1]).toContain('Accepted: Ravi, Riya.');
    expect(lines[1]).toContain('Riya has completed.');
    expect(lines[1]).not.toContain('Asha has accepted');
    expect(lines[2]).toContain('Stage setup at Stage — closed (1 of 1 position accepted, 1 completed).');
    expect(lines.join('\n')).not.toContain('cancelled');
    expect(lines.join('\n')).not.toContain('draft');
  });

  it('does not mark accepted volunteers as completed', () => {
    const lines = formatTaskStatusLines(
      [
        task({
          id: 't1',
          headcount: 1,
          responses: [{ memberId: 'riya', accepted: true, done: false }],
        }),
      ],
      names,
    );

    expect(lines[0]).toContain('Riya has accepted.');
    expect(lines[0]).not.toContain('completed');
  });
});

describe('buildSummaryFingerprint', () => {
  const base = {
    messages: [message({ id: 'm1', sourceText: 'Hello' })],
    tasks: [task({ id: 't1' })],
    members: [member({ memberId: 'member-1', name: 'Test' })],
    windowMinutes: 30,
  };

  it('changes when messages or task acceptance change; language-independent (shared English canonical)', () => {
    const original = buildSummaryFingerprint(base);
    expect(buildSummaryFingerprint({ ...base })).toBe(original);

    expect(
      buildSummaryFingerprint({
        ...base,
        messages: [message({ id: 'm2', sourceText: 'Hello' })],
      }),
    ).not.toBe(original);

    expect(
      buildSummaryFingerprint({
        ...base,
        tasks: [
          task({
            id: 't1',
            responses: [{ memberId: 'riya', accepted: true, done: false }],
          }),
        ],
      }),
    ).not.toBe(original);
  });
});
