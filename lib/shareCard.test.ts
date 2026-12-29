import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CREW_CARD_FILENAME,
  CREW_CARD_PIXEL_RATIO,
  copyCrewCardImage,
  createCrewCardPngCache,
  downloadPng,
  exportCrewCardPng,
  getLastShareDiagnostics,
  shareCrewCardImage,
  type ShareCardNav,
} from './shareCard';

const mocks = vi.hoisted(() => ({
  toBlob: vi.fn(),
}));

vi.mock('html-to-image', () => ({ toBlob: mocks.toBlob }));

type ShareDataArg = { files?: File[]; title?: string; text?: string };

const pngBlob = () => new Blob(['png-bytes'], { type: 'image/png' });

function navWith(overrides: ShareCardNav = {}): ShareCardNav {
  return overrides;
}

function namedError(name: string): Error {
  const err = new Error(name);
  err.name = name;
  return err;
}

class FakeClipboardItem {
  static supportsValue = true;
  static instances: FakeClipboardItem[] = [];
  static supports(type: string): boolean {
    return type === 'image/png' ? FakeClipboardItem.supportsValue : false;
  }
  data: Record<string, Blob>;
  constructor(data: Record<string, Blob>) {
    this.data = data;
    FakeClipboardItem.instances.push(this);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  FakeClipboardItem.instances = [];
  FakeClipboardItem.supportsValue = true;
  (globalThis as { ClipboardItem?: unknown }).ClipboardItem = FakeClipboardItem;
});

afterEach(() => {
  delete (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
  vi.restoreAllMocks();
});

describe('exportCrewCardPng', () => {
  it('exports the rendered node as a PNG blob at 3x pixel ratio', async () => {
    const blob = pngBlob();
    mocks.toBlob.mockResolvedValue(blob);
    const node = document.createElement('div');

    await expect(exportCrewCardPng(node)).resolves.toBe(blob);
    expect(mocks.toBlob).toHaveBeenCalledTimes(1);
    expect(mocks.toBlob).toHaveBeenCalledWith(
      node,
      expect.objectContaining({ pixelRatio: CREW_CARD_PIXEL_RATIO, waitForFonts: true }),
    );
    expect(CREW_CARD_PIXEL_RATIO).toBe(3);
  });

  it('rejects when the rasteriser produces no blob', async () => {
    mocks.toBlob.mockResolvedValue(null);
    await expect(exportCrewCardPng(document.createElement('div'))).rejects.toThrow();
  });
});

describe('createCrewCardPngCache', () => {
  it('caches the generated Blob and reuses it for the same key', async () => {
    const cache = createCrewCardPngCache();
    const blob = pngBlob();
    const generate = vi.fn(() => Promise.resolve(blob));

    expect(cache.peek('a')).toBeNull();
    await expect(cache.get('a', generate)).resolves.toBe(blob);
    expect(cache.peek('a')).toBe(blob);
    await expect(cache.get('a', generate)).resolves.toBe(blob);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('invalidates the cached Blob when the key changes', async () => {
    const cache = createCrewCardPngCache();
    const first = pngBlob();
    const second = pngBlob();
    const generateFirst = vi.fn(() => Promise.resolve(first));
    const generateSecond = vi.fn(() => Promise.resolve(second));

    await cache.get('a', generateFirst);
    await expect(cache.get('b', generateSecond)).resolves.toBe(second);

    expect(generateSecond).toHaveBeenCalledTimes(1);
    expect(cache.peek('a')).toBeNull();
    expect(cache.peek('b')).toBe(second);
  });

  it('returns the in-flight promise for concurrent same-key generation', async () => {
    const cache = createCrewCardPngCache();
    const blob = pngBlob();
    let resolveGenerate: (b: Blob) => void = () => {};
    const generate = vi.fn(
      () =>
        new Promise<Blob>((resolve) => {
          resolveGenerate = resolve;
        }),
    );

    const first = cache.get('a', generate);
    const second = cache.get('a', generate);
    expect(cache.peek('a')).toBeNull();
    resolveGenerate(blob);
    await expect(first).resolves.toBe(blob);
    await expect(second).resolves.toBe(blob);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(cache.peek('a')).toBe(blob);
  });

  it('clears the cache after a failed generation so a retry regenerates', async () => {
    const cache = createCrewCardPngCache();
    const blob = pngBlob();
    const failing = vi.fn(() => Promise.reject(new Error('export broke')));
    const succeeding = vi.fn(() => Promise.resolve(blob));

    await expect(cache.get('a', failing)).rejects.toThrow('export broke');
    expect(cache.peek('a')).toBeNull();
    await expect(cache.get('a', succeeding)).resolves.toBe(blob);
    expect(succeeding).toHaveBeenCalledTimes(1);
  });

  it('invalidate() forces regeneration for the same key', async () => {
    const cache = createCrewCardPngCache();
    const generate = vi.fn(() => Promise.resolve(pngBlob()));

    await cache.get('a', generate);
    cache.invalidate();
    expect(cache.peek('a')).toBeNull();
    await cache.get('a', generate);
    expect(generate).toHaveBeenCalledTimes(2);
  });
});

describe('shareCrewCardImage', () => {
  it('invokes navigator.share synchronously, inside the caller task', async () => {
    let gestureActive = true;
    let activeAtShareCall: boolean | null = null;
    const share = vi.fn((_data: ShareDataArg) => {
      activeAtShareCall = gestureActive;
      return Promise.resolve();
    });
    const nav = navWith({ share, canShare: () => true });

    const pending = shareCrewCardImage(pngBlob(), { nav, title: 't', text: 'c' });
    // The share call must already have happened before any await yields.
    expect(share).toHaveBeenCalledTimes(1);
    gestureActive = false;

    await expect(pending).resolves.toBe('shared');
    expect(activeAtShareCall).toBe(true);
  });

  it('calls share as a method on navigator (detached calls throw Illegal invocation)', async () => {
    const nav: ShareCardNav = {
      canShare(_data: ShareDataArg) {
        return true;
      },
      share: function (this: unknown, _data: ShareDataArg) {
        if (this !== nav) throw new TypeError('Illegal invocation');
        return Promise.resolve();
      },
    };

    await expect(shareCrewCardImage(pngBlob(), { nav })).resolves.toBe('shared');
  });

  it('checks canShare with the file before sharing files, title and caption', async () => {
    const order: string[] = [];
    const share = vi.fn((_data: ShareDataArg) => {
      order.push('share');
      return Promise.resolve();
    });
    const canShare = vi.fn((_data: ShareDataArg) => {
      order.push('canShare');
      return true;
    });

    const outcome = await shareCrewCardImage(pngBlob(), {
      nav: navWith({ share, canShare }),
      title: 'My Taalmel crew card',
      text: 'Taalmel · Asha · listens in Telugu',
    });

    expect(outcome).toBe('shared');
    expect(order).toEqual(['canShare', 'share']);
    const data = share.mock.calls[0]?.[0];
    const file = data?.files?.[0];
    expect(file).toBeInstanceOf(File);
    expect(file?.name).toBe(CREW_CARD_FILENAME);
    expect(file?.type).toBe('image/png');
    expect(data?.title).toBe('My Taalmel crew card');
    expect(data?.text).toContain('Asha');
    const canShareFile = canShare.mock.calls[0]?.[0]?.files?.[0];
    expect(canShareFile).toBe(file);
  });

  it('returns unavailable without sharing when canShare rejects files', async () => {
    const share = vi.fn((_data: ShareDataArg) => Promise.resolve());
    const outcome = await shareCrewCardImage(pngBlob(), {
      nav: navWith({ share, canShare: () => false }),
    });
    expect(outcome).toBe('unavailable');
    expect(share).not.toHaveBeenCalled();
  });

  it('returns unavailable when there is no Web Share API', async () => {
    await expect(shareCrewCardImage(pngBlob(), { nav: navWith({}) })).resolves.toBe(
      'unavailable',
    );
  });

  it('attempts share when canShare is missing', async () => {
    const share = vi.fn((_data: ShareDataArg) => Promise.resolve());
    await expect(shareCrewCardImage(pngBlob(), { nav: navWith({ share }) })).resolves.toBe(
      'shared',
    );
    expect(share).toHaveBeenCalledTimes(1);
  });

  it('maps AbortError to cancelled', async () => {
    const share = vi.fn((_data: ShareDataArg) => Promise.reject(namedError('AbortError')));
    const outcome = await shareCrewCardImage(pngBlob(), {
      nav: navWith({ share, canShare: () => true }),
    });
    expect(outcome).toBe('cancelled');
  });

  it('maps NotAllowedError to not-allowed (no silent download)', async () => {
    const share = vi.fn((_data: ShareDataArg) =>
      Promise.reject(namedError('NotAllowedError')),
    );
    const outcome = await shareCrewCardImage(pngBlob(), {
      nav: navWith({ share, canShare: () => true }),
    });
    expect(outcome).toBe('not-allowed');
  });

  it('maps other share failures to failed', async () => {
    const share = vi.fn((_data: ShareDataArg) => Promise.reject(new Error('boom')));
    const outcome = await shareCrewCardImage(pngBlob(), {
      nav: navWith({ share, canShare: () => true }),
    });
    expect(outcome).toBe('failed');
  });

  it('handles a synchronous throw from share() by error name', async () => {
    const share = vi.fn((_data: ShareDataArg): Promise<void> => {
      throw namedError('NotAllowedError');
    });
    const outcome = await shareCrewCardImage(pngBlob(), {
      nav: navWith({ share, canShare: () => true }),
    });
    expect(outcome).toBe('not-allowed');
  });

  it('records share diagnostics including context, activation and the actual error', async () => {
    const share = vi.fn((_data: ShareDataArg) =>
      Promise.reject(namedError('NotAllowedError')),
    );
    const nav = navWith({
      share,
      canShare: () => true,
      userActivation: { isActive: true },
    });

    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    try {
      await shareCrewCardImage(pngBlob(), { nav });
    } finally {
      delete (window as { isSecureContext?: boolean }).isSecureContext;
    }

    const diag = getLastShareDiagnostics();
    expect(diag).toMatchObject({
      isSecureContext: true,
      hasShare: true,
      hasCanShare: true,
      canShareFiles: true,
      userActivationIsActive: true,
      errorName: 'NotAllowedError',
      outcome: 'not-allowed',
    });
    // eslint-disable-next-line no-console
    expect(console.debug).toHaveBeenCalledWith('[taalmel:share-card]', diag);
  });
});

describe('copyCrewCardImage', () => {
  it('copies the PNG via ClipboardItem, invoked synchronously', async () => {
    let writeCallsAtSyncPoint = 0;
    const write = vi.fn((_data: ClipboardItem[]) => {
      writeCallsAtSyncPoint = 1;
      return Promise.resolve();
    });

    const pending = copyCrewCardImage(pngBlob(), { nav: navWith({ clipboard: { write } }) });
    expect(writeCallsAtSyncPoint).toBe(1);
    await expect(pending).resolves.toBe('copied');

    const items = write.mock.calls[0]?.[0] as unknown as FakeClipboardItem[];
    expect(items).toHaveLength(1);
    expect(items?.[0]).toBeInstanceOf(FakeClipboardItem);
    expect(items?.[0]?.data['image/png']).toBeInstanceOf(Blob);
  });

  it('falls back to downloading when ClipboardItem does not support PNG', async () => {
    FakeClipboardItem.supportsValue = false;
    const write = vi.fn((_data: ClipboardItem[]) => Promise.resolve());
    const download = vi.fn((_blob: Blob) => {});

    const outcome = await copyCrewCardImage(pngBlob(), {
      nav: navWith({ clipboard: { write } }),
      download,
    });

    expect(outcome).toBe('downloaded');
    expect(write).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('falls back to downloading when clipboard writing rejects', async () => {
    const write = vi.fn((_data: ClipboardItem[]) =>
      Promise.reject(new Error('clipboard denied')),
    );
    const download = vi.fn((_blob: Blob) => {});

    const outcome = await copyCrewCardImage(pngBlob(), {
      nav: navWith({ clipboard: { write } }),
      download,
    });

    expect(outcome).toBe('downloaded');
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('falls back to downloading when ClipboardItem is unavailable', async () => {
    delete (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
    const write = vi.fn((_data: ClipboardItem[]) => Promise.resolve());
    const download = vi.fn((_blob: Blob) => {});

    const outcome = await copyCrewCardImage(pngBlob(), {
      nav: navWith({ clipboard: { write } }),
      download,
    });

    expect(outcome).toBe('downloaded');
    expect(write).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('reports failed when the fallback download itself fails', async () => {
    const outcome = await copyCrewCardImage(pngBlob(), {
      nav: navWith({}),
      download: () => {
        throw new Error('download broke');
      },
    });
    expect(outcome).toBe('failed');
  });
});

describe('downloadPng', () => {
  it('clicks a temporary download link and revokes the object URL', () => {
    const createObjectURL = vi.fn(() => 'blob:fake');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');

    downloadPng(pngBlob());

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    const link = document.querySelector('a[download="taalmel-crew-card.png"]');
    // link is removed after the click; the download URL was wired to it
    expect(link).toBeNull();
    expect(setTimeoutSpy).toHaveBeenCalled();
    const cb = setTimeoutSpy.mock.calls.at(-1)?.[0];
    cb?.();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake');
  });
});
