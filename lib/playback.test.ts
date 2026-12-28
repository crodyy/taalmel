import { describe, expect, it, vi } from 'vitest';
import { PlaybackQueue, playbackKey, type PlaybackItem } from './playback';
import type { Language } from './types';

function deferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = () => res();
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(times = 10) {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
  await new Promise((r) => setTimeout(r, 0));
  await Promise.resolve();
}

const item = (id: string, language: Language = 'hi'): PlaybackItem => ({
  key: playbackKey('ROOM', id, language),
  messageId: id,
  language,
});

/** Play stub whose items block until the test settles them. */
function blockingPlay() {
  const started: string[] = [];
  const gates = new Map<string, ReturnType<typeof deferred>>();
  let active = 0;
  let maxActive = 0;
  const play = vi.fn(async (it: PlaybackItem) => {
    started.push(it.key);
    active += 1;
    maxActive = Math.max(maxActive, active);
    const gate = deferred();
    gates.set(it.key, gate);
    try {
      await gate.promise;
    } finally {
      active -= 1;
    }
  });
  return { play, started, gates, maxActive: () => maxActive };
}

describe('playbackKey', () => {
  it('formats `${room}:${messageId}:${language}`', () => {
    expect(playbackKey('ABC123', 'm1', 'hi')).toBe('ABC123:m1:hi');
    expect(playbackKey('ABC123', 'm1', 'en')).toBe('ABC123:m1:en');
  });
});

describe('PlaybackQueue', () => {
  it('plays FIFO, strictly one at a time, in completion order', async () => {
    const { play, started, gates, maxActive } = blockingPlay();
    const q = new PlaybackQueue({ play });
    q.setEnabled(true);

    const a = item('a');
    const b = item('b');
    const c = item('c');
    expect(q.enqueue(a)).toBe(true);
    expect(q.enqueue(b)).toBe(true);
    expect(q.enqueue(c)).toBe(true);
    await flush();

    expect(started).toEqual([a.key]);
    expect(q.isPlaying()).toBe(true);
    expect(q.isPlaying(a.key)).toBe(true);
    expect(q.isPlaying(b.key)).toBe(false);
    expect(q.pendingCount()).toBe(2);

    gates.get(a.key)!.resolve();
    await flush();
    expect(started).toEqual([a.key, b.key]);
    expect(q.isPlaying(a.key)).toBe(false);
    expect(q.hasPlayed(a.key)).toBe(true);
    expect(q.pendingCount()).toBe(1);

    gates.get(b.key)!.resolve();
    await flush();
    expect(started).toEqual([a.key, b.key, c.key]);

    gates.get(c.key)!.resolve();
    await flush();
    expect(maxActive()).toBe(1);
    expect(q.isPlaying()).toBe(false);
    expect(q.pendingCount()).toBe(0);
    expect(play.mock.calls.map(([i]) => i.messageId)).toEqual(['a', 'b', 'c']);
  });

  it('queues items enqueued synchronously from inside play() next', async () => {
    const gate = deferred();
    const started: string[] = [];
    let enqueueResult: boolean | undefined;
    const q = new PlaybackQueue({
      play: async (it) => {
        started.push(it.messageId);
        if (it.messageId === 'a') {
          enqueueResult = q.enqueue(item('b'));
          // Re-enqueueing the currently-playing key is also deduped.
          expect(q.enqueue(it)).toBe(false);
          await gate.promise;
        }
      },
    });
    q.setEnabled(true);
    expect(q.enqueue(item('a'))).toBe(true);
    await flush();
    expect(enqueueResult).toBe(true);
    expect(started).toEqual(['a']);
    gate.resolve();
    await flush();
    expect(started).toEqual(['a', 'b']);
    expect(q.hasPlayed(item('b').key)).toBe(true);
  });

  it('dedupes by key: double enqueue, after played, seenKeys seed, and markSeen', async () => {
    const { play, started, gates } = blockingPlay();
    const seeded = item('seeded');
    const q = new PlaybackQueue({ play, seenKeys: [seeded.key] });
    q.setEnabled(true);

    const a = item('a');
    expect(q.enqueue(a)).toBe(true);
    expect(q.enqueue(a)).toBe(false);
    expect(q.enqueue(item('a'))).toBe(false); // same key, fresh object
    expect(q.enqueue(seeded)).toBe(false);
    expect(q.hasPlayed(seeded.key)).toBe(true);

    // markSeen on a pending key: never plays, enqueue refused afterwards.
    const pending = item('pending');
    expect(q.enqueue(pending)).toBe(true);
    q.markSeen(pending.key);
    expect(q.enqueue(pending)).toBe(false);
    expect(q.hasPlayed(pending.key)).toBe(true);
    expect(q.pendingCount()).toBe(0);

    gates.get(a.key)!.resolve();
    await flush();
    expect(started).toEqual([a.key]);
    expect(q.enqueue(a)).toBe(false); // after played
  });

  it('does not play until enabled; enabling starts draining', async () => {
    const { play, started, gates } = blockingPlay();
    const q = new PlaybackQueue({ play });
    const a = item('a');
    expect(q.enqueue(a)).toBe(true);
    await flush();
    expect(started).toEqual([]);
    expect(q.isPlaying()).toBe(false);
    expect(q.pendingCount()).toBe(1);

    q.setEnabled(true);
    await flush();
    expect(started).toEqual([a.key]);
    gates.get(a.key)!.resolve();
    await flush();
    expect(q.hasPlayed(a.key)).toBe(true);
  });

  it('mute mid-queue: current finishes, advancement waits until unmute', async () => {
    const { play, started, gates } = blockingPlay();
    const q = new PlaybackQueue({ play });
    q.setEnabled(true);
    const a = item('a');
    const b = item('b');
    q.enqueue(a);
    q.enqueue(b);
    await flush();
    expect(started).toEqual([a.key]);

    q.setMuted(true);
    q.setMuted(true); // repeated calls are safe
    gates.get(a.key)!.resolve();
    await flush();
    expect(started).toEqual([a.key]); // b waits, not dropped
    expect(q.pendingCount()).toBe(1);
    expect(q.isPlaying()).toBe(false);

    q.setMuted(false);
    await flush();
    expect(started).toEqual([a.key, b.key]);
    gates.get(b.key)!.resolve();
    await flush();
    expect(q.hasPlayed(b.key)).toBe(true);
  });

  it('pause stops advancement after current; resume drains', async () => {
    const { play, started, gates } = blockingPlay();
    const q = new PlaybackQueue({ play });
    q.setEnabled(true);
    const a = item('a');
    const b = item('b');
    q.enqueue(a);
    q.enqueue(b);
    await flush();

    q.pause();
    gates.get(a.key)!.resolve();
    await flush();
    expect(started).toEqual([a.key]);
    expect(q.pendingCount()).toBe(1);

    q.resume();
    await flush();
    expect(started).toEqual([a.key, b.key]);
    gates.get(b.key)!.resolve();
    await flush();
    expect(q.isPlaying()).toBe(false);
  });

  it('play() rejection calls onError, marks key attempted, and continues to next', async () => {
    const onError = vi.fn();
    const a = item('a');
    const b = item('b');
    const boom = new Error('audio failed');
    const play = vi.fn(async (it: PlaybackItem) => {
      await Promise.resolve();
      if (it.key === a.key) throw boom;
    });
    const q = new PlaybackQueue({ play, onError });
    q.setEnabled(true);
    q.enqueue(a);
    q.enqueue(b);
    await flush();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(a, boom);
    expect(play.mock.calls.map(([i]) => i.messageId)).toEqual(['a', 'b']);
    expect(q.hasPlayed(a.key)).toBe(true);
    expect(q.enqueue(a)).toBe(false); // not replayed
    expect(q.isPlaying()).toBe(false);
  });

  it('clear() drops pending but keeps played set (and current)', async () => {
    const { play, started, gates } = blockingPlay();
    const q = new PlaybackQueue({ play });
    q.setEnabled(true);
    const a = item('a');
    const b = item('b');
    const c = item('c');
    q.enqueue(a);
    q.enqueue(b);
    q.enqueue(c);
    await flush();
    expect(started).toEqual([a.key]);

    q.clear();
    expect(q.pendingCount()).toBe(0);
    expect(q.isPlaying(a.key)).toBe(true); // current untouched

    gates.get(a.key)!.resolve();
    await flush();
    expect(started).toEqual([a.key]);
    expect(q.hasPlayed(a.key)).toBe(true);
    expect(q.enqueue(a)).toBe(false); // played set kept

    // Cleared keys were dropped, not marked played: they can queue again.
    expect(q.enqueue(b)).toBe(true);
    await flush();
    expect(started).toEqual([a.key, b.key]);
    gates.get(b.key)!.resolve();
    await flush();
  });
});
