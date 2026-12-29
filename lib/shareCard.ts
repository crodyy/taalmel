import { toBlob } from 'html-to-image';

/**
 * Export + sharing for the existing crew card (the `.badge` DOM node rendered
 * by the Account page). The card itself is unchanged: html-to-image clones
 * that node, embeds its fonts/images and rasterises it to a PNG — no second
 * card implementation.
 */

export const CREW_CARD_FILENAME = 'taalmel-crew-card.png';
/** Badge is ~336 CSS px wide; 3x gives a ~1000px PNG, sharp enough to share. */
export const CREW_CARD_PIXEL_RATIO = 3;

export type ShareCardOutcome =
  | 'shared'
  | 'cancelled'
  | 'unavailable'
  | 'not-allowed'
  | 'downloaded'
  | 'copied'
  | 'failed';

type ShareDataLike = {
  files?: File[];
  title?: string;
  text?: string;
};

export interface ShareCardNav {
  share?: (data: ShareDataLike) => Promise<void>;
  canShare?: (data: ShareDataLike) => boolean;
  clipboard?: {
    write?: (data: ClipboardItem[]) => Promise<void>;
  };
  userActivation?: { isActive: boolean };
}

export interface ShareCardDeps {
  nav?: ShareCardNav;
  download?: (blob: Blob) => void;
  filename?: string;
  title?: string;
  text?: string;
}

/** Temporary diagnostics recorded on every share attempt (remove once verified on devices). */
export interface ShareCardDiagnostics {
  isSecureContext: boolean | undefined;
  hasShare: boolean;
  hasCanShare: boolean;
  canShareFiles: boolean | null;
  userActivationIsActive: boolean | null;
  errorName?: string;
  errorMessage?: string;
  outcome?: ShareCardOutcome;
}

let lastShareDiagnostics: ShareCardDiagnostics | null = null;

export function getLastShareDiagnostics(): ShareCardDiagnostics | null {
  return lastShareDiagnostics;
}

function errorName(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'name' in err
    ? String((err as { name?: unknown }).name)
    : undefined;
}

function errorMessage(err: unknown): string | undefined {
  return err instanceof Error ? err.message : undefined;
}

function recordShareDiagnostics(diag: ShareCardDiagnostics, outcome: ShareCardOutcome): void {
  diag.outcome = outcome;
  lastShareDiagnostics = diag;
  // eslint-disable-next-line no-console
  console.debug('[taalmel:share-card]', diag);
}

/** Rasterise the rendered badge node to a PNG Blob (transparent outside the card). */
export async function exportCrewCardPng(node: HTMLElement): Promise<Blob> {
  const blob = await toBlob(node, {
    pixelRatio: CREW_CARD_PIXEL_RATIO,
    waitForFonts: true,
    cacheBust: false,
  });
  if (!blob) throw new Error('crew card export produced no image');
  return blob;
}

/** Download a PNG Blob via a temporary object URL, revoked after the click. */
export function downloadPng(blob: Blob, filename: string = CREW_CARD_FILENAME): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    // Let the browser start the download before releasing the URL.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function defaultNav(): ShareCardNav | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator;
}

function toImageFile(blob: Blob, filename: string): File {
  return new File([blob], filename, { type: 'image/png' });
}

function outcomeForError(err: unknown): ShareCardOutcome {
  const name = errorName(err);
  if (name === 'AbortError') return 'cancelled';
  if (name === 'NotAllowedError') return 'not-allowed';
  return 'failed';
}

/**
 * Cache for the pre-generated card PNG Blob. Keyed by card content: a new key
 * invalidates the previous Blob. `peek` is synchronous and never triggers
 * generation, so the click handler can share without awaiting anything.
 */
export interface CrewCardPngCache {
  peek(key: string): Blob | null;
  get(key: string, generate: () => Promise<Blob>): Promise<Blob>;
  invalidate(): void;
}

export function createCrewCardPngCache(): CrewCardPngCache {
  let blob: Blob | null = null;
  let blobKey = '';
  let pending: Promise<Blob> | null = null;
  let pendingKey = '';

  return {
    peek(key) {
      return blob && blobKey === key ? blob : null;
    },
    get(key, generate) {
      if (blob && blobKey === key) return Promise.resolve(blob);
      if (pending && pendingKey === key) return pending;
      blob = null;
      blobKey = key;
      pendingKey = key;
      let generated: Promise<Blob>;
      try {
        generated = Promise.resolve(generate());
      } catch (err) {
        generated = Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
      const tracked = generated.then((next) => {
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
    invalidate() {
      blob = null;
      blobKey = '';
      pending = null;
      pendingKey = '';
    },
  };
}

/**
 * Share an already-generated PNG Blob via the native share sheet.
 *
 * Must be called synchronously from the click handler: `nav.share` is invoked
 * (as a method on `nav`, never detached) in the same task, before any await,
 * so transient user activation is intact on mobile browsers. Never downloads:
 * returns 'unavailable' when file sharing is not supported (caller may then
 * download explicitly), 'cancelled' for AbortError, 'not-allowed' for
 * NotAllowedError, and 'failed' for anything else.
 */
export function shareCrewCardImage(
  blob: Blob,
  deps: ShareCardDeps = {},
): Promise<ShareCardOutcome> {
  const nav = deps.nav ?? defaultNav();
  const diag: ShareCardDiagnostics = {
    isSecureContext:
      typeof window !== 'undefined' && typeof window.isSecureContext === 'boolean'
        ? window.isSecureContext
        : typeof globalThis.isSecureContext === 'boolean'
          ? globalThis.isSecureContext
          : undefined,
    hasShare: typeof nav?.share === 'function',
    hasCanShare: typeof nav?.canShare === 'function',
    canShareFiles: null,
    userActivationIsActive: nav?.userActivation ? nav.userActivation.isActive : null,
  };
  const finish = (outcome: ShareCardOutcome): ShareCardOutcome => {
    recordShareDiagnostics(diag, outcome);
    return outcome;
  };

  if (!nav || typeof nav.share !== 'function') {
    return Promise.resolve(finish('unavailable'));
  }

  const file = toImageFile(blob, deps.filename ?? CREW_CARD_FILENAME);

  if (typeof nav.canShare === 'function') {
    try {
      diag.canShareFiles = nav.canShare({ files: [file] });
    } catch (err) {
      diag.errorName = errorName(err);
      diag.errorMessage = errorMessage(err);
      return Promise.resolve(finish('unavailable'));
    }
    if (!diag.canShareFiles) {
      return Promise.resolve(finish('unavailable'));
    }
  }

  let pending: Promise<void>;
  try {
    pending = nav.share({ files: [file], title: deps.title, text: deps.text });
  } catch (err) {
    diag.errorName = errorName(err);
    diag.errorMessage = errorMessage(err);
    return Promise.resolve(finish(outcomeForError(err)));
  }
  return Promise.resolve(pending).then(
    () => finish('shared'),
    (err: unknown) => {
      diag.errorName = errorName(err);
      diag.errorMessage = errorMessage(err);
      return finish(outcomeForError(err));
    },
  );
}

/**
 * Copy an already-generated PNG Blob to the clipboard via ClipboardItem,
 * invoking `clipboard.write` synchronously; fall back to a download when
 * clipboard image writing is unavailable or rejected.
 */
export function copyCrewCardImage(
  blob: Blob,
  deps: ShareCardDeps = {},
): Promise<ShareCardOutcome> {
  const filename = deps.filename ?? CREW_CARD_FILENAME;
  const nav = deps.nav ?? defaultNav();
  const download = deps.download ?? ((b: Blob) => downloadPng(b, filename));
  const downloadFallback = (): ShareCardOutcome => {
    try {
      download(blob);
      return 'downloaded';
    } catch {
      return 'failed';
    }
  };

  const clipboard = nav?.clipboard;
  const ClipboardItemCtor = (
    globalThis as { ClipboardItem?: typeof ClipboardItem }
  ).ClipboardItem;
  const supportsPng =
    typeof ClipboardItemCtor === 'function' &&
    (typeof ClipboardItemCtor.supports !== 'function' || ClipboardItemCtor.supports('image/png'));

  if (clipboard && typeof clipboard.write === 'function' && supportsPng && ClipboardItemCtor) {
    let pending: Promise<void>;
    try {
      pending = clipboard.write([new ClipboardItemCtor({ 'image/png': blob })]);
    } catch {
      return Promise.resolve(downloadFallback());
    }
    return Promise.resolve(pending).then(
      () => 'copied',
      () => downloadFallback(),
    );
  }

  return Promise.resolve(downloadFallback());
}
