import type { SVGProps } from "react";
import type { Language } from "@/lib/types";

/** Monochrome line logos (stroke = currentColor). No emoji anywhere in the UI. */

type P = SVGProps<SVGSVGElement>;

function base(props: P) {
  return {
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    ...props,
  };
}

export function MicIcon(props: P) {
  return (
    <svg {...base(props)}>
      <rect x="9" y="2.5" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
    </svg>
  );
}

export function HomeIcon(props: P) {
  return (
    <svg {...base(props)}>
      <path d="M3.5 10.5 12 3l8.5 7.5M5.5 9v11h13V9M9.5 20v-5.5h5V20" />
    </svg>
  );
}

export function UserIcon(props: P) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="8" r="3.8" />
      <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
    </svg>
  );
}

export function VolumeIcon(props: P) {
  return (
    <svg {...base(props)}>
      <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5H4Z" />
      <path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" />
    </svg>
  );
}

export function PlayIcon(props: P) {
  return (
    <svg {...base({ fill: "currentColor", stroke: "none", ...props })}>
      <path d="M7 4.8v14.4L19 12 7 4.8Z" />
    </svg>
  );
}

export function PinIcon(props: P) {
  return (
    <svg {...base(props)}>
      <path d="M12 21s-6.5-5.3-6.5-10.3A6.5 6.5 0 0 1 12 4a6.5 6.5 0 0 1 6.5 6.7C18.5 15.7 12 21 12 21Z" />
      <circle cx="12" cy="10.5" r="2.3" />
    </svg>
  );
}

export function NoteIcon(props: P) {
  return (
    <svg {...base(props)}>
      <path d="M6 3.5h8L19 8v12.5H6v-17ZM14 3.5V8h5M9 12.5h6M9 16h6" />
    </svg>
  );
}

export function PlusIcon(props: P) {
  return (
    <svg {...base({ strokeWidth: 2.2, ...props })}>
      <path d="M12 4.5v15M4.5 12h15" />
    </svg>
  );
}

export function UsersIcon(props: P) {
  return (
    <svg {...base(props)}>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M3 19.5a6 6 0 0 1 12 0M16 5.8a3.2 3.2 0 0 1 0 5.6M17.5 13.6a6 6 0 0 1 3.5 5.4" />
    </svg>
  );
}

export function XIcon(props: P) {
  return (
    <svg {...base(props)}>
      <path d="M5 5l14 14M19 5 5 19" />
    </svg>
  );
}

/**
 * Flat character avatars per language (PDF design): bust portraits with a
 * distinct palette + accessory per language (glasses for hi, headset for en,
 * turban for pa, veil for bn, hair flowers for ta/te/ml, ...).
 */
const PALETTES: Record<Language, { skin: string; garment: string; bg: string; sash: string }> = {
  hi: { skin: "#d99e67", garment: "#8a6a52", bg: "#ead9c2", sash: "#c9a86a" },
  bn: { skin: "#c98a5a", garment: "#7a8b99", bg: "#dfe8ec", sash: "#a45a72" },
  ta: { skin: "#a96b3f", garment: "#97a06b", bg: "#e6e8d2", sash: "#a45a72" },
  te: { skin: "#b97e4f", garment: "#b39b6d", bg: "#e3e6d2", sash: "#a45a72" },
  mr: { skin: "#c98a5a", garment: "#6f7f8c", bg: "#dde4e6", sash: "#c9a86a" },
  gu: { skin: "#d9a06b", garment: "#a45a72", bg: "#f0dcd8", sash: "#c9a86a" },
  kn: { skin: "#b97e4f", garment: "#8a6a52", bg: "#ead9c2", sash: "#97a06b" },
  ml: { skin: "#8f5a34", garment: "#5f7a5a", bg: "#dde5d8", sash: "#c9a86a" },
  pa: { skin: "#e0aa76", garment: "#7a6a9c", bg: "#e2dff0", sash: "#c9a86a" },
  or: { skin: "#c98a5a", garment: "#a45a72", bg: "#f0dcd8", sash: "#97a06b" },
  en: { skin: "#f0c297", garment: "#b39b6d", bg: "#efe3d0", sash: "#c9a86a" },
};

export function CharacterAvatar({
  kind,
  size = 44,
}: {
  kind: Language;
  size?: number;
}) {
  const { skin, garment, bg, sash } = PALETTES[kind];
  const hair = kind === "en" ? "#5a3a26" : "#2e2119";
  const hasFlower = kind === "ta" || kind === "te" || kind === "ml" || kind === "or";
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={`${kind} character`} style={{ borderRadius: "50%", flex: "none" }}>
      <rect width="64" height="64" fill={bg} />
      <path d="M10 64c1-13 9-20 22-20s21 7 22 20Z" fill={garment} />
      <path d="M18 50l16 14h-8L16 54Z" fill={sash} opacity="0.85" />
      <rect x="28" y="36" width="8" height="9" rx="3" fill={skin} />
      <ellipse cx="32" cy="26" rx="11.5" ry="12.5" fill={skin} />
      <path d="M20.5 25C20 13 26 9.5 32 9.5c7 0 12 4.5 11.5 15.5-3-5.5-6.5-8-11.5-8-5.5 0-8.5 3-11.5 8Z" fill={hair} />
      <circle cx="27.5" cy="27.5" r="1.4" fill="#2e2119" />
      <circle cx="36.5" cy="27.5" r="1.4" fill="#2e2119" />
      <circle cx="24" cy="32" r="2.6" fill="#e08a63" opacity="0.45" />
      <circle cx="40" cy="32" r="2.6" fill="#e08a63" opacity="0.45" />
      <path d="M28.5 34.5Q32 37 35.5 34.5" fill="none" stroke="#7a3b26" strokeWidth="1.6" strokeLinecap="round" />
      {kind === "hi" && (
        <>
          <circle cx="27.5" cy="27.5" r="5" fill="none" stroke="#2e2119" strokeWidth="1.8" />
          <circle cx="36.5" cy="27.5" r="5" fill="none" stroke="#2e2119" strokeWidth="1.8" />
          <path d="M32.5 27.5h-1M23 25.5l-3-1M41 25.5l3-1" stroke="#2e2119" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M24 36.5Q32 32.5 40 36.5Q32 40 24 36.5Z" fill="#2e2119" />
        </>
      )}
      {hasFlower && (
        <>
          <circle cx="43.5" cy="20" r="2.2" fill="#fffaf2" />
          <circle cx="44.5" cy="25" r="2.2" fill="#fffaf2" />
          <circle cx="43.5" cy="30" r="2.2" fill="#fffaf2" />
          <circle cx="21.5" cy="33" r="1.8" fill="#e3b23c" />
          <circle cx="42.5" cy="33" r="1.8" fill="#e3b23c" />
        </>
      )}
      {kind === "en" && (
        <>
          <path d="M20 27a12 12 0 0 1 24 0" fill="none" stroke="#b98a5e" strokeWidth="3.4" strokeLinecap="round" />
          <rect x="17.5" y="25.5" width="5.5" height="10" rx="2.6" fill="#c49a68" />
          <rect x="41" y="25.5" width="5.5" height="10" rx="2.6" fill="#c49a68" />
        </>
      )}
      {kind === "pa" && (
        <>
          <path d="M20 22c1-9 6-12.5 12-12.5S43 13 44 22c-3.5-4-7.5-5.5-12-5.5S23.5 18 20 22Z" fill="#6b7fa3" />
          <path d="M43 20c3 3.5 4 8 3 12l-4-2c1-3 1-6 1-10Z" fill="#6b7fa3" />
        </>
      )}
      {kind === "bn" && (
        <path d="M20.5 30C18 14 25 8 32 8s14 6 11.5 22l-3.5-1C41 19 38 15 32 15s-9 4-8 14Z" fill="#7a8b99" opacity="0.9" />
      )}
      {(kind === "mr" || kind === "gu" || kind === "kn" || kind === "or") && (
        <circle cx="32" cy="13.5" r="2" fill="#e3b23c" />
      )}
    </svg>
  );
}

/** Taalmel brand mark: voice waveform bars. */
export function LogoIcon(props: P) {
  return (
    <svg
      {...base({ strokeWidth: 2.6, ...props })}
    >
      <path d="M4 10v4M8 7v10M12 4.5v15M16 7.5v9M20 10v4" />
    </svg>
  );
}
