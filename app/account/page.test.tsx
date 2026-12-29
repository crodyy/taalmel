import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AccountPage from './page';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  fetchGuestSessionMe: vi.fn(),
  load: vi.fn(),
  previewRoom: vi.fn(),
  updateMember: vi.fn(),
}));

const shareMocks = vi.hoisted(() => {
  const pngBlob = new Blob(['png'], { type: 'image/png' });
  type ShareOutcome = 'shared' | 'cancelled' | 'unavailable' | 'not-allowed' | 'failed';
  return {
    pngBlob,
    exportCrewCardPng: vi.fn(async (_node: HTMLElement): Promise<Blob> => pngBlob),
    shareCrewCardImage: vi.fn(
      async (_blob: Blob, _meta?: { title?: string; text?: string }): Promise<ShareOutcome> =>
        'shared',
    ),
    copyCrewCardImage: vi.fn(
      async (
        _blob: Blob,
        _meta?: { title?: string; text?: string },
      ): Promise<'copied' | 'downloaded' | 'failed'> => 'copied',
    ),
    downloadPng: vi.fn((_blob: Blob) => {}),
    createCrewCardPngCache: vi.fn(() => {
      let blob: Blob | null = null;
      let blobKey = '';
      let pending: Promise<Blob> | null = null;
      let pendingKey = '';
      return {
        peek(key: string): Blob | null {
          return blob && blobKey === key ? blob : null;
        },
        get(key: string, generate: () => Promise<Blob>): Promise<Blob> {
          if (blob && blobKey === key) return Promise.resolve(blob);
          if (pending && pendingKey === key) return pending;
          blob = null;
          blobKey = key;
          pendingKey = key;
          const tracked = generate().then((next) => {
            if (pendingKey === key) {
              blob = next;
              blobKey = key;
            }
            return next;
          });
          pending = tracked;
          tracked.then(
            () => {
              if (pending === tracked) {
                pending = null;
                pendingKey = '';
              }
            },
            () => {
              if (pending === tracked) {
                pending = null;
                pendingKey = '';
                blob = null;
                blobKey = '';
              }
            },
          );
          return tracked;
        },
        invalidate(): void {
          blob = null;
          blobKey = '';
          pending = null;
          pendingKey = '';
        },
      };
    }),
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock('@/lib/api', () => ({
  fetchGuestSessionMe: mocks.fetchGuestSessionMe,
  previewVoiceAudio: vi.fn(async () => new Blob(['x'])),
}));

vi.mock('@/lib/transport', () => ({
  transport: {
    load: mocks.load,
    previewRoom: mocks.previewRoom,
    updateMember: mocks.updateMember,
  },
}));

vi.mock('@/lib/shareCard', () => ({
  CREW_CARD_FILENAME: 'taalmel-crew-card.png',
  CREW_CARD_PIXEL_RATIO: 3,
  exportCrewCardPng: shareMocks.exportCrewCardPng,
  shareCrewCardImage: shareMocks.shareCrewCardImage,
  copyCrewCardImage: shareMocks.copyCrewCardImage,
  downloadPng: shareMocks.downloadPng,
  createCrewCardPngCache: shareMocks.createCrewCardPngCache,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderPage(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(createElement(AccountPage));
  });
  await flush();
  await flush();
}

function buttonByText(text: string, index = 0): HTMLButtonElement {
  const btns = Array.from(document.querySelectorAll('button')).filter((b) =>
    b.textContent?.includes(text),
  );
  const btn = btns[index];
  if (!btn) throw new Error(`button not found: ${text} [${index}]`);
  return btn;
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await flush();
}

function statusText(): string {
  return document.querySelector('[role="status"]')?.textContent ?? '';
}

const selfMember = {
  id: 'guest-1',
  name: 'Judge',
  language: 'hi',
  role: 'organizer',
  voicePreset: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  shareMocks.exportCrewCardPng.mockResolvedValue(shareMocks.pngBlob);
  shareMocks.shareCrewCardImage.mockResolvedValue('shared');
  shareMocks.copyCrewCardImage.mockResolvedValue('copied');
  localStorage.clear();
  mocks.fetchGuestSessionMe.mockResolvedValue({
    guest: { id: 'guest-1' },
    activeRoomCode: 'ABC123',
    activeMembership: null,
    expiresAt: '2099-01-01T00:00:00.000Z',
  });
  mocks.previewRoom.mockResolvedValue({ code: 'ABC123', name: 'Main Gate Crew', memberCount: 2 });
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
});

it('starts a new profile with language, name and avatar before showing the badge', async () => {
  mocks.fetchGuestSessionMe.mockRejectedValue(new Error('no guest'));
  await renderPage();
  expect(buttonByText('Continue').disabled).toBe(true);
  await click(buttonByText('Select a language'));
  await click(buttonByText('Telugu'));
  await click(buttonByText('Continue'));
  const input = container!.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Asha');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(buttonByText('Continue'));
  await click(buttonByText('Female'));
  await click(buttonByText('Continue'));
  expect(container!.querySelector('.badge__name')?.textContent).toBe('Asha');
  expect(JSON.parse(localStorage.getItem('taalmel:profile')!).language).toBe('te');
  expect(localStorage.getItem('taalmel:voicePreset')).toBeNull();
});

describe('Account voice save', () => {
  async function openVoice(): Promise<void> {
    await click(buttonByText('Voice & recap'));
  }

  it('does not claim a room save when self is not in the active room', async () => {
    mocks.load.mockResolvedValue({
      members: [{ ...selfMember, id: 'someone-else' }],
    });
    mocks.updateMember.mockResolvedValue(selfMember);
    await renderPage();
    await openVoice();

    await click(buttonByText('Female voice'));

    expect(mocks.updateMember).not.toHaveBeenCalled();
    expect(statusText()).toContain('not found in the active room');
    expect(statusText()).not.toContain('Voice saved for this room.');
  });

  it('claims a room save only after updateMember succeeds, with the preset', async () => {
    mocks.load.mockResolvedValue({ members: [selfMember] });
    mocks.updateMember.mockImplementation(
      async (_code: string, member: { voicePreset?: string }) => ({
        ...selfMember,
        voicePreset: member.voicePreset ?? null,
      }),
    );
    await renderPage();
    await openVoice();

    await click(buttonByText('Male voice'));

    expect(mocks.updateMember).toHaveBeenCalledTimes(1);
    expect(mocks.updateMember.mock.calls[0]?.[1]).toMatchObject({ voicePreset: 'male' });
    expect(statusText()).toBe('Voice saved for this room.');
    expect(localStorage.getItem('taalmel:voicePreset')).toBe('male');
  });

  it('reports device-only save honestly when the room update fails', async () => {
    mocks.load.mockRejectedValue(new Error('network down'));
    await renderPage();
    await openVoice();

    await click(buttonByText('Male voice'));

    expect(statusText()).toContain('room update failed');
    expect(statusText()).not.toContain('Voice saved for this room.');
  });

  it('avatar choice never sets a voice preset', async () => {
    mocks.load.mockResolvedValue({ members: [selfMember] });
    await renderPage();
    await click(buttonByText('Edit profile'));
    await click(buttonByText('Male'));

    expect(mocks.updateMember).not.toHaveBeenCalled();
    expect(localStorage.getItem('taalmel:voicePreset')).toBeNull();
    expect(localStorage.getItem('taalmel:avatarVariant')).toBe('male');
  });

  it('disables Female voice for Punjabi with an honest fallback note', async () => {
    localStorage.setItem(
      'taalmel:profile',
      JSON.stringify({ id: 'guest-1', name: 'Asha', language: 'pa', role: 'volunteer' }),
    );
    await renderPage();
    await openVoice();

    const female = buttonByText('Female voice');
    expect(female.disabled).toBe(true);
    expect(document.body.textContent).toContain('Punjabi uses the default voice');
  });
});

describe('Account crew card sharing', () => {
  it('pre-exports the badge PNG and shares the cached Blob through the native sheet path', async () => {
    await renderPage();

    expect(shareMocks.exportCrewCardPng).toHaveBeenCalled();
    const node = shareMocks.exportCrewCardPng.mock.calls[0]?.[0];
    expect(node).toBeInstanceOf(HTMLElement);
    expect((node as HTMLElement).classList.contains('badge')).toBe(true);

    await click(buttonByText('Share card'));

    expect(shareMocks.shareCrewCardImage).toHaveBeenCalledTimes(1);
    const [blob, meta] = shareMocks.shareCrewCardImage.mock.calls[0]!;
    expect(blob).toBe(shareMocks.pngBlob);
    expect(meta?.title).toBe('My Taalmel crew card');
    expect(meta?.text).toContain('listens in');
    expect(shareMocks.downloadPng).not.toHaveBeenCalled();
    expect(buttonByText('Shared')).toBeTruthy();
  });

  it('invokes share synchronously during the click dispatch, reusing the cached Blob', async () => {
    localStorage.setItem(
      'taalmel:profile',
      JSON.stringify({ id: 'guest-1', name: 'Asha', language: 'hi', role: 'volunteer' }),
    );
    mocks.fetchGuestSessionMe.mockRejectedValue(new Error('no guest'));
    await renderPage();
    const exportCallsBefore = shareMocks.exportCrewCardPng.mock.calls.length;
    expect(exportCallsBefore).toBeGreaterThan(0);

    const shareButton = buttonByText('Share card');
    let callsDuringDispatch = 0;
    act(() => {
      shareButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      callsDuringDispatch = shareMocks.shareCrewCardImage.mock.calls.length;
    });
    expect(callsDuringDispatch).toBe(1);
    await flush();

    await click(buttonByText('Shared'));
    expect(shareMocks.shareCrewCardImage).toHaveBeenCalledTimes(2);
    expect(shareMocks.shareCrewCardImage.mock.calls[0]?.[0]).toBe(shareMocks.pngBlob);
    expect(shareMocks.shareCrewCardImage.mock.calls[1]?.[0]).toBe(shareMocks.pngBlob);
    expect(shareMocks.exportCrewCardPng.mock.calls.length).toBe(exportCallsBefore);
  });

  it('waits for the PNG when the cache is not ready yet, then shares on the next tap', async () => {
    let resolveExport: (b: Blob) => void = () => {};
    shareMocks.exportCrewCardPng.mockImplementation(
      () =>
        new Promise<Blob>((resolve) => {
          resolveExport = resolve;
        }),
    );
    await renderPage();

    await click(buttonByText('Share card'));
    expect(shareMocks.shareCrewCardImage).not.toHaveBeenCalled();
    expect(statusText()).toContain('Preparing your card');

    await act(async () => {
      resolveExport(shareMocks.pngBlob);
    });
    await flush();

    await click(buttonByText('Share card'));
    expect(shareMocks.shareCrewCardImage).toHaveBeenCalledTimes(1);
    expect(shareMocks.shareCrewCardImage.mock.calls[0]?.[0]).toBe(shareMocks.pngBlob);
  });

  it('downloads explicitly only when native file sharing is unavailable', async () => {
    shareMocks.shareCrewCardImage.mockResolvedValue('unavailable');
    await renderPage();
    await click(buttonByText('Share card'));
    expect(shareMocks.downloadPng).toHaveBeenCalledTimes(1);
    expect(shareMocks.downloadPng.mock.calls[0]?.[0]).toBe(shareMocks.pngBlob);
    expect(statusText()).toBe('Card image downloaded.');
  });

  it('copies the cached Blob via the separate copy option', async () => {
    await renderPage();
    await click(buttonByText('Copy card image'));
    expect(shareMocks.copyCrewCardImage).toHaveBeenCalledTimes(1);
    expect(shareMocks.copyCrewCardImage.mock.calls[0]?.[0]).toBe(shareMocks.pngBlob);
    expect(statusText()).toBe('Card image copied.');
  });

  it('shows no error and does not download when the share sheet is cancelled', async () => {
    shareMocks.shareCrewCardImage.mockResolvedValue('cancelled');
    await renderPage();
    await click(buttonByText('Share card'));
    expect(statusText()).toBe('');
    expect(shareMocks.downloadPng).not.toHaveBeenCalled();
    expect(buttonByText('Share card')).toBeTruthy();
  });

  it('reports a blocked share sheet separately, without downloading', async () => {
    shareMocks.shareCrewCardImage.mockResolvedValue('not-allowed');
    await renderPage();
    await click(buttonByText('Share card'));
    expect(statusText()).toBe('Your browser blocked the share sheet. Tap Share card again.');
    expect(shareMocks.downloadPng).not.toHaveBeenCalled();
    expect(buttonByText('Share card').disabled).toBe(false);
  });

  it('shows a generic failure message when sharing fails, without downloading', async () => {
    shareMocks.shareCrewCardImage.mockResolvedValue('failed');
    await renderPage();
    await click(buttonByText('Share card'));
    expect(statusText()).toBe("Couldn't share your card. Please try again.");
    expect(shareMocks.downloadPng).not.toHaveBeenCalled();
    expect(buttonByText('Share card').disabled).toBe(false);
  });

  it('prevents duplicate share attempts while one is in flight', async () => {
    let resolveShare: (value: 'shared') => void = () => {};
    shareMocks.shareCrewCardImage.mockImplementation(
      () =>
        new Promise<'shared'>((resolve) => {
          resolveShare = resolve;
        }),
    );
    await renderPage();

    const shareButton = buttonByText('Share card');
    await click(shareButton);

    expect(buttonByText('Preparing card…').disabled).toBe(true);
    expect(buttonByText('Copy card image').disabled).toBe(true);

    await click(shareButton);
    expect(shareMocks.shareCrewCardImage).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveShare('shared');
    });
    await flush();

    expect(shareMocks.shareCrewCardImage).toHaveBeenCalledTimes(1);
    expect(buttonByText('Shared').disabled).toBe(false);
  });
});
