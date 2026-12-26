import type { ReactNode } from "react";
import { Inter, Inter_Tight } from "next/font/google";
import "./globals.css";
import { HomeIcon, LogoIcon, UserIcon } from "@/components/Icons";

/**
 * Notion's font system (notion.com): body = "NotionInter", headings = "Die Grotesk".
 * Both are proprietary, so this uses the closest free matches self-hosted via Next:
 * Inter (NotionInter is Inter-based) for body/UI, Inter Tight (grotesk display,
 * Die Grotesk's nearest free equivalent) for headings.
 * Indic scripts fall back per-glyph to the system font stack.
 */
const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});
const display = Inter_Tight({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-display",
  weight: ["500", "600", "700", "800"],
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
    <html lang="en" className={`${inter.variable} ${display.variable}`}>
      <body>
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
