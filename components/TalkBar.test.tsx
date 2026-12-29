import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TalkBar from './TalkBar';

interface VoiceMeta {
  clientId: string;
  turnToken?: number;
}

const mocks = vi.hoisted(() => ({
  acquireFloor: vi.fn(),
  cancelFloor: vi.fn(),
  releaseFloor: vi.fn(),
}));

vi.mock('@/lib/transport', () => ({
  transport: {
    acquireFloor: mocks.acquireFloor,
    cancelFloor: mocks.cancelFloor,
    releaseFloor: mocks.releaseFloor,
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class MockMediaRecorder {
  static instances: MockMediaRecorder[] = [];
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start = vi.fn(() => {
    this.state = 'recording';
  });
  stop = vi.fn(() => {
    this.state = 'inactive';
    this.onstop?.();
  });
  constructor(readonly stream: unknown) {
    MockMediaRecorder.instances.push(this);
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flush(times = 10) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('TalkBar hold-to-talk floor + microphone permission race', () => {
  let container: HTMLDivElement;
  let root: Root;
  let onSendVoice: ReturnType<
    typeof vi.fn<(audio: Blob, durationSeconds: number, meta: VoiceMeta) => Promise<void>>
  >;
  let trackStop: ReturnType<typeof vi.fn>;
  let getUserMedia: ReturnType<typeof vi.fn>;

  const button = () => container.querySelector<HTMLButtonElement>('.talkbtn')!;
  const pointer = (type: string, clientX = 120, clientY = 120) =>
    button().dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY }),
    );

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockImplementation(() => {});
    MockMediaRecorder.instances = [];
    vi.stubGlobal('MediaRecorder', MockMediaRecorder);
    mocks.acquireFloor.mockReset().mockResolvedValue({
      turnToken: 7,
      expiresAt: new Date(Date.now() + 20000).toISOString(),
      revision: 3,
    });
    mocks.cancelFloor.mockReset().mockResolvedValue({ released: true });
    mocks.releaseFloor.mockReset().mockResolvedValue({ released: true });
    trackStop = vi.fn();
    getUserMedia = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    });
    onSendVoice = vi.fn<(audio: Blob, durationSeconds: number, meta: VoiceMeta) => Promise<void>>(
      async () => undefined,
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        createElement(TalkBar, {
          onSendText: vi.fn(),
          onSendVoice,
          roomCode: 'ABC123',
          members: [],
        }),
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(['pointermove', 'pointercancel', 'lostpointercapture'])(
    'discards on left slide or interruption (%s)',
    async (type) => {
      getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: trackStop }] });
      await act(async () => {
        pointer('pointerdown');
      });
      await act(async () => {
        pointer(type, 30);
        pointer('pointerup');
      });
      expect(trackStop).toHaveBeenCalledOnce();
      expect(mocks.cancelFloor).toHaveBeenCalledWith('ABC123', 7);
      expect(onSendVoice).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])('locks until explicit send or discard (send=%s)', async (send) => {
    getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: trackStop }] });
    await act(async () => {
      pointer('pointerdown');
    });
    await act(async () => {
      pointer('pointermove', 120, 40);
    });
    await act(async () => {
      pointer('pointerup');
    });
    expect(trackStop).not.toHaveBeenCalled();
    expect(onSendVoice).not.toHaveBeenCalled();
    await act(async () => {
      container.querySelectorAll<HTMLButtonElement>('.talkbar__row button')[send ? 1 : 0]!.click();
    });
    expect(trackStop).toHaveBeenCalledOnce();
    expect(onSendVoice).toHaveBeenCalledTimes(send ? 1 : 0);
    expect(mocks.cancelFloor).toHaveBeenCalledTimes(send ? 0 : 1);
  });

  it('release during the microphone permission prompt stops tracks, returns the lease, and never records or sends', async () => {
    const permission = deferred<{ getTracks: () => { stop: typeof trackStop }[] }>();
    getUserMedia.mockImplementation(() => permission.promise);

    await act(async () => {
      pointer('pointerdown');
    });
    await flush();
    expect(mocks.acquireFloor).toHaveBeenCalledWith('ABC123');
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    // User lets go while the permission prompt is still open.
    await act(async () => {
      pointer('pointerup');
    });

    await act(async () => {
      permission.resolve({ getTracks: () => [{ stop: trackStop }] });
      await Promise.resolve();
    });
    await flush();

    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(MockMediaRecorder.instances).toHaveLength(0);
    expect(onSendVoice).not.toHaveBeenCalled();
    expect(mocks.cancelFloor).toHaveBeenCalledWith('ABC123', 7);
  });

  it('second press while the first attempt is pending is ignored; fresh press works after cleanup', async () => {
    const permission = deferred<{ getTracks: () => { stop: typeof trackStop }[] }>();
    getUserMedia.mockImplementation(() => permission.promise);

    await act(async () => {
      pointer('pointerdown');
    });
    await flush();
    expect(mocks.acquireFloor).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    // Release while permission is pending, then press again before it resolves.
    await act(async () => {
      pointer('pointerup');
    });
    await act(async () => {
      pointer('pointerdown');
    });
    await flush();

    expect(mocks.acquireFloor).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    await act(async () => {
      permission.resolve({ getTracks: () => [{ stop: trackStop }] });
      await Promise.resolve();
    });
    await flush();

    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(MockMediaRecorder.instances).toHaveLength(0);
    expect(onSendVoice).not.toHaveBeenCalled();
    expect(mocks.cancelFloor).toHaveBeenCalledTimes(1);
    expect(mocks.cancelFloor).toHaveBeenCalledWith('ABC123', 7);

    // A fresh press after cleanup records and sends normally.
    await act(async () => {
      pointer('pointerdown');
    });
    await flush();
    expect(MockMediaRecorder.instances).toHaveLength(1);
    expect(MockMediaRecorder.instances[0]!.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      pointer('pointerup');
    });
    await flush();
    expect(onSendVoice).toHaveBeenCalledTimes(1);
  });

  it('records and sends normally when the microphone resolves while still holding', async () => {
    getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: trackStop }] });

    await act(async () => {
      pointer('pointerdown');
    });
    await flush();
    expect(MockMediaRecorder.instances).toHaveLength(1);
    expect(MockMediaRecorder.instances[0]!.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      pointer('pointerup');
    });
    await flush();

    expect(onSendVoice).toHaveBeenCalledTimes(1);
    const meta = onSendVoice.mock.calls[0]![2] as { clientId: string; turnToken?: number };
    expect(meta.turnToken).toBe(7);
    expect(typeof meta.clientId).toBe('string');
    expect(meta.clientId.length).toBeGreaterThan(0);
    // Floor is consumed on acceptance: no release/cancel after a send.
    expect(mocks.cancelFloor).not.toHaveBeenCalledWith('ABC123', 7);
    expect(mocks.releaseFloor).not.toHaveBeenCalled();
  });
});
