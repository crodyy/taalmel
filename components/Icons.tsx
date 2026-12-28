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
 * Supplied portrait artwork per language x variant, cropped from the
 * 33-portrait sheet into public/avatars/<language>-<variant>.png.
 * Variant is the person's own avatar choice, independent of voice preset.
 */
export type AvatarVariant = "female" | "male" | "other";

export function CharacterAvatar({
  kind,
  size = 44,
  variant = "other",
}: {
  kind: Language;
  size?: number;
  variant?: AvatarVariant;
}) {
  return (
    <img
      src={`/avatars/${kind}-${variant}.png`}
      alt=""
      role="img"
      aria-label={`${kind} character`}
      width={size}
      height={size}
      style={{ borderRadius: "50%", flex: "none", objectFit: "cover" }}
    />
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
