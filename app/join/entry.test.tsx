import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JoinPage from './page';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  previewRoom: vi.fn(),
  join: vi.fn(),
  joinRoomAsGuest: vi.fn(),
  updateMember: vi.fn(),
  fetchGuestSessionMe: vi.fn(),
  pingHealth: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams('room=K7P2QX'),
}));

vi.mock('@/lib/transport', () => ({
  transport: {
    previewRoom: mocks.previewRoom,
    join: mocks.join,
    updateMember: mocks.updateMember,
  },
}));

import type * as Api from '@/lib/api';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof Api;
  return {
    ...actual,
    joinRoomAsGuest: mocks.joinRoomAsGuest,
    fetchGuestSessionMe: mocks.fetchGuestSessionMe,
    pingHealth: mocks.pingHealth,
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function flush(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function renderPage(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(createElement(JoinPage));
  });
  await flush();
}

function text(): string {
  return container?.textContent ?? '';
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  mocks.pingHealth.mockResolvedValue(undefined);
  mocks.fetchGuestSessionMe.mockRejectedValue(new Error('no guest'));
  mocks.previewRoom.mockResolvedValue({ code: 'K7P2QX', name: 'Main Gate Crew', memberCount: 3 });
});

afterEach(() => {
  root?.unmount();
  container?.remove();
  root = null;
  container = null;
});

describe('join entry flow', () => {
  it('restores a missing tab session using the active membership language', async () => {
    mocks.fetchGuestSessionMe.mockResolvedValue({
      activeRoomCode: 'K7P2QX',
      activeMembership: { language: 'te' },
    });
    mocks.joinRoomAsGuest.mockResolvedValue({ member: { id: 'guest' }, token: 'fresh' });
    await renderPage();
    await act(async () => container!.querySelector('button')!.click());
    expect(mocks.joinRoomAsGuest).toHaveBeenCalledWith('K7P2QX', 'te');
    expect(sessionStorage.getItem('taalmel:session:K7P2QX')).toContain('fresh');
    expect(mocks.replace).toHaveBeenCalledWith('/room?room=K7P2QX');
  });
  it('starts at language selection with Continue disabled and the code preserved', async () => {
    await renderPage();
    expect(text()).toContain('Which language do you listen in?');
    expect(text()).toContain('K7P2QX');
    const continueBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Continue'),
    );
    expect(continueBtn?.disabled).toBe(true);
  });

  it('a failed preview never reads as first-in and never enables submit', async () => {
    mocks.previewRoom.mockRejectedValue(new Error('not found'));
    await renderPage();
    await flush();
    expect(text()).not.toContain('first in');
    // Pick a language via the sheet, continue, and confirm submit stays gated.
    const picker = container!.querySelector('.picker-btn') as HTMLButtonElement;
    await act(async () => {
      picker.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush();
    const hindi = Array.from(document.querySelectorAll('.langrow')).find((b) =>
      b.textContent?.includes('Hindi'),
    ) as HTMLButtonElement;
    await act(async () => {
      hindi.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush();
    const continueBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Continue'),
    ) as HTMLButtonElement;
    await act(async () => {
      continueBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush(10);
    expect(text()).toContain('Join Room K7P2QX');
    expect(text()).toContain('not found');
    const joinBtn = container!.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(joinBtn.disabled).toBe(true);
    expect(mocks.join).not.toHaveBeenCalled();
    mocks.previewRoom.mockResolvedValue({ code: 'K7P2QX', name: 'Main Gate Crew', memberCount: 2 });
    const retry = Array.from(container!.querySelectorAll('button')).find(
      (button) => button.textContent === 'Retry invite',
    );
    await act(async () => retry!.click());
    await flush();
    expect(text()).toContain('Join Main Gate Crew');
    expect(text()).toContain('Hindi');
  });

  it('warns before switching away from a different active room', async () => {
    mocks.fetchGuestSessionMe.mockResolvedValue({
      guest: { id: 'g1', name: 'Asha', role: 'volunteer' },
      activeRoomCode: 'OTHER1',
      activeMembership: null,
      expiresAt: new Date().toISOString(),
    });
    await renderPage();
    await flush(10);
    // Move to confirm step first.
    const picker = container!.querySelector('.picker-btn') as HTMLButtonElement;
    await act(async () => {
      picker.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush();
    const hindi = Array.from(document.querySelectorAll('.langrow')).find((b) =>
      b.textContent?.includes('Hindi'),
    ) as HTMLButtonElement;
    await act(async () => {
      hindi.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush();
    const continueBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Continue'),
    ) as HTMLButtonElement;
    await act(async () => {
      continueBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush(10);
    expect(text()).toContain('leave your current room');
    expect(text()).toContain('OTHER1');
  });
});
