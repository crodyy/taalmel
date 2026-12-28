import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AccountPage from './page';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  fetchGuestSessionMe: vi.fn(),
  load: vi.fn(),
  updateMember: vi.fn(),
}));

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
    updateMember: mocks.updateMember,
  },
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

function buttonByText(text: string): HTMLButtonElement {
  const btn = Array.from(document.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text),
  );
  if (!btn) throw new Error(`button not found: ${text}`);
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
  localStorage.clear();
  mocks.fetchGuestSessionMe.mockResolvedValue({
    guest: { id: 'guest-1' },
    activeRoomCode: 'ABC123',
    activeMembership: null,
    expiresAt: '2099-01-01T00:00:00.000Z',
  });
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

describe('Account voice save', () => {
  it('does not claim a room save when self is not in the active room', async () => {
    mocks.load.mockResolvedValue({
      members: [{ ...selfMember, id: 'someone-else' }],
    });
    mocks.updateMember.mockResolvedValue(selfMember);
    await renderPage();

    await click(buttonByText('Female voice'));

    expect(mocks.updateMember).not.toHaveBeenCalled();
    expect(statusText()).toContain('not found in the active room');
    expect(statusText()).not.toContain('Voice saved for this room.');
  });

  it('claims a room save only after updateMember succeeds, with the preset', async () => {
    mocks.load.mockResolvedValue({ members: [selfMember] });
    mocks.updateMember.mockImplementation(async (_code: string, member: { voicePreset?: string }) => ({
      ...selfMember,
      voicePreset: member.voicePreset ?? null,
    }));
    await renderPage();

    await click(buttonByText('Male voice'));

    expect(mocks.updateMember).toHaveBeenCalledTimes(1);
    expect(mocks.updateMember.mock.calls[0]?.[1]).toMatchObject({ voicePreset: 'male' });
    expect(statusText()).toBe('Voice saved for this room.');
    expect(localStorage.getItem('taalmel:voicePreset')).toBe('male');
  });

  it('reports device-only save honestly when the room update fails', async () => {
    mocks.load.mockRejectedValue(new Error('network down'));
    await renderPage();

    await click(buttonByText('Male voice'));

    expect(statusText()).toContain('room update failed');
    expect(statusText()).not.toContain('Voice saved for this room.');
  });
});
