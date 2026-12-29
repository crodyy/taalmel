'use client';

import { useEffect, useState } from 'react';
import { LANGUAGES, type Language } from '@/lib/types';
import { CharacterAvatar } from '@/components/Icons';
import { shortGreeting } from '@/lib/greetings';

const ROTATE: Language[] = ['hi', 'ta', 'te'];

/**
 * Eleven stationary portraits in a broken ring around one greeting.
 * The ring is decorative (aria-hidden); the picker is the keyboard stop.
 * Before a selection, three greetings appear in sequence, then the ring rests.
 */
export default function AvatarRing({ selected }: { selected: Language | null }) {
  const [slot, setSlot] = useState(0);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    if (selected) return;
    if (
      slot === ROTATE.length - 1 ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )
      return;
    let swap: number | undefined;
    const timer = window.setTimeout(() => {
      setFading(true);
      swap = window.setTimeout(() => {
        setSlot(slot + 1);
        setFading(false);
      }, 180);
    }, 1600);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(swap);
    };
  }, [selected, slot]);

  const greeting = selected ? shortGreeting(selected) : shortGreeting(ROTATE[slot]!);

  return (
    <div className="avatar-ring welcome-in" aria-hidden="true">
      <div
        key={selected}
        className={`avatar-ring__greet${selected ? ' welcome-in' : fading ? ' is-fading' : ''}`}
        lang={selected ?? ROTATE[slot]}
      >
        {greeting}
      </div>
      {LANGUAGES.map((l, i) => (
        <span
          key={l.value}
          className={`avatar-ring__item${selected === l.value ? ' is-selected' : ''}`}
          style={{ ['--i' as string]: i }}
        >
          <CharacterAvatar
            kind={l.value}
            size={46}
            variant={i % 3 === 0 ? 'female' : i % 3 === 1 ? 'male' : 'other'}
          />
        </span>
      ))}
    </div>
  );
}
