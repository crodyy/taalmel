import type { ReactNode } from 'react';
import { Poppins } from 'next/font/google';
import './globals.css';
import AppNav from '@/components/AppNav';
import AppBackground from '@/components/AppBackground';

/**
 * Typeface: Poppins — the closest free match to Google Sans (geometric,
 * rounded letterforms). Google Sans itself is proprietary and cannot be
 * embedded/hosted by third parties, so it is not used directly.
 * Indic scripts fall back per-glyph to the system font stack.
 */
const sans = Poppins({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
  weight: ['400', '500', '600', '700'],
});
const display = Poppins({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-display',
  weight: ['600', '700'],
});

export const metadata = {
  title: 'Taalmel — multilingual push-to-talk for event crews',
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${display.variable}`}>
      <body>
        <AppBackground />
        <header className="canopy">
          <a className="canopy__brand" href="/" aria-label="Taalmel home">
            <img className="canopy__logo" src="/logo.png" alt="Taalmel" width={1543} height={753} />
          </a>
        </header>
        <AppNav />
        <main className="main">{children}</main>
      </body>
    </html>
  );
}
