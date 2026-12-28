import type { Language } from './types';

export interface PlaybackItem {
  key: string;
  messageId: string;
  language: Language;
}

export type PlayFn = (item: PlaybackItem) => Promise<void>;

export function playbackKey(roomCode: string, messageId: string, language: string): string {
  return `${roomCode}:${messageId}:${language}`;
}

/**
 * Serial, opt-in autoplay queue. Items are played strictly one at a time;
 * while disabled, muted, or paused they wait (never dropped). A key is
 * played at most once: enqueue dedupes against pending, current, played,
 * failed, and seen keys.
 */
export class PlaybackQueue {
  private readonly playFn: PlayFn;
  private readonly onError?: (item: PlaybackItem, error: unknown) => void;
  private readonly queue: PlaybackItem[] = [];
  private readonly queuedKeys = new Set<string>();
  private readonly doneKeys = new Set<string>();
  private current: PlaybackItem | null = null;
  private enabled = false;
  private muted = false;
  private paused = false;
  private draining = false;

  constructor(opts: {
    play: PlayFn;
    onError?: (item: PlaybackItem, error: unknown) => void;
    seenKeys?: Iterable<string>;
  }) {
    this.playFn = opts.play;
    this.onError = opts.onError;
    if (opts.seenKeys) {
      for (const key of opts.seenKeys) this.doneKeys.add(key);
    }
  }

  enqueue(item: PlaybackItem): boolean {
    if (
      this.doneKeys.has(item.key) ||
      this.queuedKeys.has(item.key) ||
      this.current?.key === item.key
    ) {
      return false;
    }
    this.queue.push(item);
    this.queuedKeys.add(item.key);
    this.drain();
    return true;
  }

  setEnabled(v: boolean): void {
    this.enabled = v;
    if (v) this.drain();
  }

  setMuted(v: boolean): void {
    this.muted = v;
    if (!v) this.drain();
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    this.drain();
  }

  clear(): void {
    this.queue.length = 0;
    this.queuedKeys.clear();
  }

  isPlaying(key?: string): boolean {
    if (this.current === null) return false;
    return key === undefined ? true : this.current.key === key;
  }

  pendingCount(): number {
    return this.queue.length;
  }

  markSeen(key: string): void {
    this.doneKeys.add(key);
    const idx = this.queue.findIndex((i) => i.key === key);
    if (idx >= 0) {
      this.queue.splice(idx, 1);
      this.queuedKeys.delete(key);
    }
  }

  hasPlayed(key: string): boolean {
    return this.doneKeys.has(key);
  }

  private canAdvance(): boolean {
    return this.enabled && !this.muted && !this.paused;
  }

  private drain(): void {
    if (this.draining) return;
    this.draining = true;
    void (async () => {
      try {
        while (this.canAdvance() && this.queue.length > 0) {
          const item = this.queue.shift()!;
          this.queuedKeys.delete(item.key);
          this.current = item;
          try {
            await this.playFn(item);
          } catch (error) {
            try {
              this.onError?.(item, error);
            } catch {
              // A throwing error handler must not stall the queue.
            }
          } finally {
            this.doneKeys.add(item.key);
            if (this.current === item) this.current = null;
          }
        }
      } finally {
        this.draining = false;
        // Gates may have opened reentrantly during the last play()
        // (e.g. enqueue/play callback calling resume) while draining
        // was still true; re-check so nothing waits stranded.
        if (this.canAdvance() && this.queue.length > 0) this.drain();
      }
    })();
  }
}
