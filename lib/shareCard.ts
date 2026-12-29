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

export type ShareCardOutcome = 'shared' | 'cancelled' | 'downloaded' | 'copied' | 'failed';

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
}

export interface ShareCardDeps {
  nav?: ShareCardNav;
  download?: (blob: Blob) => void;
  filename?: string;
  title?: string;
  text?: string;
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

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

function toImageFile(blob: Blob, filename: string): File {
  return new File([blob], filename, { type: 'image/png' });
}

/**
 * Share the card PNG through the native share sheet when the browser can
 * share files; otherwise download it. A cancelled sheet is not an error and
 * never falls through to a download.
 */
export async function shareCrewCardImage(
  getPng: () => Promise<Blob>,
  deps: ShareCardDeps = {},
): Promise<ShareCardOutcome> {
  let blob: Blob;
  try {
    blob = await getPng();
  } catch {
    return 'failed';
  }
  const filename = deps.filename ?? CREW_CARD_FILENAME;
  const file = toImageFile(blob, filename);
  const nav = deps.nav ?? defaultNav();
  const download = deps.download ?? ((b: Blob) => downloadPng(b, filename));

  const shareFn = nav?.share;
  let canShareFiles = false;
  if (shareFn && typeof shareFn === 'function' && nav) {
    if (typeof nav.canShare !== 'function') {
      // No canShare: attempt the share and fall back if the browser rejects it.
      canShareFiles = true;
    } else {
      try {
        canShareFiles = nav.canShare({ files: [file] });
      } catch {
        canShareFiles = false;
      }
    }
  }

  if (canShareFiles && shareFn) {
    try {
      await shareFn({ files: [file], title: deps.title, text: deps.text });
      return 'shared';
    } catch (err) {
      if (isAbortError(err)) return 'cancelled';
      // fall through to download
    }
  }

  try {
    download(blob);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}

/**
 * Copy the card PNG to the clipboard via ClipboardItem; fall back to a
 * download when clipboard image writing is unavailable or rejected.
 */
export async function copyCrewCardImage(
  getPng: () => Promise<Blob>,
  deps: ShareCardDeps = {},
): Promise<ShareCardOutcome> {
  let blob: Blob;
  try {
    blob = await getPng();
  } catch {
    return 'failed';
  }
  const filename = deps.filename ?? CREW_CARD_FILENAME;
  const nav = deps.nav ?? defaultNav();
  const download = deps.download ?? ((b: Blob) => downloadPng(b, filename));

  const clipboard = nav?.clipboard;
  const ClipboardItemCtor = (
    globalThis as { ClipboardItem?: typeof ClipboardItem }
  ).ClipboardItem;
  const supportsPng =
    typeof ClipboardItemCtor === 'function' &&
    (typeof ClipboardItemCtor.supports !== 'function' || ClipboardItemCtor.supports('image/png'));

  if (clipboard && typeof clipboard.write === 'function' && supportsPng && ClipboardItemCtor) {
    try {
      await clipboard.write([new ClipboardItemCtor({ 'image/png': blob })]);
      return 'copied';
    } catch {
      // fall through to download
    }
  }

  try {
    download(blob);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}
