import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CREW_CARD_FILENAME,
  CREW_CARD_PIXEL_RATIO,
  copyCrewCardImage,
  downloadPng,
  exportCrewCardPng,
  shareCrewCardImage,
  type ShareCardNav,
} from './shareCard';

const mocks = vi.hoisted(() => ({
  toBlob: vi.fn(),
}));

vi.mock('html-to-image', () => ({ toBlob: mocks.toBlob }));

type ShareDataArg = { files?: File[]; title?: string; text?: string };

const pngBlob = () => new Blob(['png-bytes'], { type: 'image/png' });
const okPng = () => Promise.resolve(pngBlob());

function navWith(overrides: ShareCardNav = {}): ShareCardNav {
  return overrides;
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

describe('shareCrewCardImage', () => {
  it('shares the PNG as a File when the browser can share files', async () => {
    const share = vi.fn(async (_data: ShareDataArg) => {});
    const canShare = vi.fn((_data: ShareDataArg) => true);
    const download = vi.fn((_blob: Blob) => {});

    const outcome = await shareCrewCardImage(okPng, {
      nav: navWith({ share, canShare }),
      download,
      title: 'My Taalmel crew card',
      text: 'Taalmel · Asha · listens in Telugu',
    });

    expect(outcome).toBe('shared');
    expect(canShare).toHaveBeenCalledTimes(1);
    const canShareData = canShare.mock.calls[0]?.[0];
    expect(canShareData?.files).toHaveLength(1);
    expect(share).toHaveBeenCalledTimes(1);
    const data = share.mock.calls[0]?.[0];
    const file = data?.files?.[0];
    expect(file).toBeInstanceOf(File);
    expect(file?.name).toBe(CREW_CARD_FILENAME);
    expect(file?.type).toBe('image/png');
    expect(data?.title).toBe('My Taalmel crew card');
    expect(data?.text).toContain('Asha');
    expect(download).not.toHaveBeenCalled();
  });

  it('falls back to downloading the PNG when file sharing is unavailable', async () => {
    const share = vi.fn(async (_data: ShareDataArg) => {});
    const download = vi.fn((_blob: Blob) => {});

    const outcome = await shareCrewCardImage(okPng, {
      nav: navWith({ share, canShare: () => false }),
      download,
    });

    expect(outcome).toBe('downloaded');
    expect(share).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0]?.[0]).toBeInstanceOf(Blob);
  });

  it('falls back to downloading when there is no Web Share API at all', async () => {
    const download = vi.fn();
    const outcome = await shareCrewCardImage(okPng, { nav: navWith({}), download });
    expect(outcome).toBe('downloaded');
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('attempts share when canShare is missing and downloads if share rejects', async () => {
    const share = vi.fn(() => Promise.reject(new Error('share rejected')));
    const download = vi.fn();

    const outcome = await shareCrewCardImage(okPng, { nav: navWith({ share }), download });

    expect(outcome).toBe('downloaded');
    expect(share).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('treats a cancelled share sheet as cancelled, with no download', async () => {
    const abort = new Error('user cancelled');
    abort.name = 'AbortError';
    const share = vi.fn(() => Promise.reject(abort));
    const download = vi.fn();

    const outcome = await shareCrewCardImage(okPng, {
      nav: navWith({ share, canShare: () => true }),
      download,
    });

    expect(outcome).toBe('cancelled');
    expect(download).not.toHaveBeenCalled();
  });

  it('reports failed when PNG export fails, without sharing or downloading', async () => {
    const share = vi.fn(async () => {});
    const download = vi.fn();

    const outcome = await shareCrewCardImage(
      () => Promise.reject(new Error('export broke')),
      { nav: navWith({ share, canShare: () => true }), download },
    );

    expect(outcome).toBe('failed');
    expect(share).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });

  it('reports failed when the fallback download itself fails', async () => {
    const outcome = await shareCrewCardImage(okPng, {
      nav: navWith({ canShare: () => false, share: vi.fn(() => Promise.resolve()) }),
      download: () => {
        throw new Error('download broke');
      },
    });
    expect(outcome).toBe('failed');
  });
});

describe('copyCrewCardImage', () => {
  it('copies the PNG to the clipboard via ClipboardItem when supported', async () => {
    const write = vi.fn(async (_data: ClipboardItem[]) => {});
    const download = vi.fn();

    const outcome = await copyCrewCardImage(okPng, {
      nav: navWith({ clipboard: { write } }),
      download,
    });

    expect(outcome).toBe('copied');
    expect(write).toHaveBeenCalledTimes(1);
    const items = write.mock.calls[0]?.[0] as unknown as FakeClipboardItem[];
    expect(items).toHaveLength(1);
    expect(items?.[0]).toBeInstanceOf(FakeClipboardItem);
    expect(items?.[0]?.data['image/png']).toBeInstanceOf(Blob);
    expect(download).not.toHaveBeenCalled();
  });

  it('falls back to downloading when ClipboardItem does not support PNG', async () => {
    FakeClipboardItem.supportsValue = false;
    const write = vi.fn(async (_data: ClipboardItem[]) => {});
    const download = vi.fn();

    const outcome = await copyCrewCardImage(okPng, {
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
    const download = vi.fn();

    const outcome = await copyCrewCardImage(okPng, {
      nav: navWith({ clipboard: { write } }),
      download,
    });

    expect(outcome).toBe('downloaded');
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('falls back to downloading when ClipboardItem is unavailable', async () => {
    delete (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
    const write = vi.fn(async (_data: ClipboardItem[]) => {});
    const download = vi.fn();

    const outcome = await copyCrewCardImage(okPng, {
      nav: navWith({ clipboard: { write } }),
      download,
    });

    expect(outcome).toBe('downloaded');
    expect(write).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('reports failed when PNG export fails', async () => {
    const write = vi.fn(async (_data: ClipboardItem[]) => {});
    const download = vi.fn();

    const outcome = await copyCrewCardImage(
      () => Promise.reject(new Error('export broke')),
      { nav: navWith({ clipboard: { write } }), download },
    );

    expect(outcome).toBe('failed');
    expect(write).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });
});

describe('downloadPng', () => {
  it('clicks a temporary download link and revokes the object URL', () => {
    const createObjectURL = vi.fn(() => 'blob:fake');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');

    downloadPng(pngBlob());

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    const link = document.querySelector('a[download="taalmel-crew-card.png"]');
    // link is removed after the click; the download URL was wired to it
    expect(link).toBeNull();
    expect(setTimeoutSpy).toHaveBeenCalled();
    const timer = setTimeoutSpy.mock.calls.at(-1)?.[1];
    void timer;
    // run the scheduled revoke callback
    const cb = setTimeoutSpy.mock.calls.at(-1)?.[0];
    cb?.();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake');
  });
});
