import type { ReactNode } from "react";
import { Poppins } from "next/font/google";
import "./globals.css";
import { HomeIcon, LogoIcon, UserIcon } from "@/components/Icons";

/**
 * Typeface: Poppins — the closest free match to Google Sans (geometric,
 * rounded letterforms). Google Sans itself is proprietary and cannot be
 * embedded/hosted by third parties, so it is not used directly.
 * Indic scripts fall back per-glyph to the system font stack.
 */
const sans = Poppins({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-sans",
  weight: ["400", "500", "600", "700"],
});
const display = Poppins({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-display",
  weight: ["600", "700"],
});

export const metadata = {
  title: "Taalmel — multilingual push-to-talk for event crews",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${display.variable}`}>
      <body>
        <header className="topbar">
          <a className="topbar__brand" href="/" aria-label="Taalmel home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="topbar__logo" src="/logo.png" alt="Taalmel" width={1543} height={753} />
          </a>
        </header>
        <main className="main">{children}</main>
        <nav className="dock" aria-label="Main">
          <a className="dock__item" href="/" aria-label="Channels">
            <HomeIcon className="dock__icon" width={19} height={19} />
          </a>
          <a className="dock__brand" href="/" aria-label="Taalmel home">
            <LogoIcon width={17} height={17} />
          </a>
          <a className="dock__item" href="/account" aria-label="Account">
            <UserIcon className="dock__icon" width={19} height={19} />
          </a>
        </nav>
      </body>
    </html>
  );
}
