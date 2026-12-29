'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { HomeIcon, LogoIcon, UserIcon } from '@/components/Icons';
import { fetchGuestSessionMe } from '@/lib/api';
import { roomUrl } from '@/lib/room-resolve';

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

function RoomTab({ active }: { active: boolean }) {
  const [href, setHref] = useState('/room');
  useEffect(() => {
    let live = true;
    fetchGuestSessionMe()
      .then((me) => {
        if (live && me.activeRoomCode) setHref(roomUrl(me.activeRoomCode));
      })
      .catch(() => {
        // No guest session: the Room page shows the "No room joined" empty state.
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <Link
      href={href}
      className="appnav__item"
      aria-label="Room"
      title="Room"
      aria-current={active ? 'page' : undefined}
    >
      <LogoIcon width={19} height={19} aria-hidden="true" />
      <span>Room</span>
    </Link>
  );
}

export default function AppNav() {
  const pathname = usePathname();
  const roomActive = pathname === '/room' || pathname?.startsWith('/room/') === true;
  return (
    <nav className="appnav" aria-label="Main">
      <ul className="appnav__list">
        <li>
          <Link
            href="/"
            className="appnav__item"
            aria-label="Home"
            title="Home"
            aria-current={isActive(pathname, '/') ? 'page' : undefined}
          >
            <HomeIcon width={19} height={19} aria-hidden="true" />
            <span>Home</span>
          </Link>
        </li>
        <li>
          <RoomTab active={roomActive} />
        </li>
        <li>
          <Link
            href="/account"
            className="appnav__item"
            aria-label="Profile"
            title="Profile"
            aria-current={isActive(pathname, '/account') ? 'page' : undefined}
          >
            <UserIcon width={19} height={19} aria-hidden="true" />
            <span>Profile</span>
          </Link>
        </li>
      </ul>
    </nav>
  );
}
