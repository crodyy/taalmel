'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { HomeIcon, MicIcon, UserIcon } from '@/components/Icons';

const ITEMS = [
  { href: '/', label: 'Home', Icon: HomeIcon },
  { href: '/room', label: 'Room', Icon: MicIcon },
  { href: '/account', label: 'Profile', Icon: UserIcon },
] as const;

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AppNav() {
  const pathname = usePathname();
  return (
    <nav className="appnav" aria-label="Main">
      <ul className="appnav__list">
        {ITEMS.map(({ href, label, Icon }) => {
          const active = isActive(pathname, href);
          return (
            <li key={href}>
              <Link
                href={href}
                className="appnav__item"
                aria-label={label}
                aria-current={active ? 'page' : undefined}
              >
                <Icon width={19} height={19} aria-hidden="true" />
                <span>{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
