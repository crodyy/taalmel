'use client';

import { useEffect, useRef, useState } from 'react';
import { LANGUAGES, type Language } from '@/lib/types';
import { CharacterAvatar } from '@/components/Icons';
import { shortGreeting } from '@/lib/greetings';

const ROTATE: Language[] = ['hi', 'ta', 'bn'];

/**
 * Eleven stationary portraits in a broken ring around one greeting.
 * The ring is decorative (aria-hidden); the picker is the keyboard stop.
 * Before a selection, two greetings crossfade once, then the ring rests.
 */
export default function AvatarRing({ selected }: { selected: Language | null }) {
  const [slot, setSlot] = useState(0);
  const [fading, setFading] = useState(false);
  const prevSelected = useRef<Language | null>(null);

  useEffect(() => {
    if (selected && selected !== prevSelected.current) {
      prevSelected.current = selected;
      // Selection crossfades the greeting in a fixed box.
      setFading(true);
      const timer = window.setTimeout(() => setFading(false), 140);
      return () => window.clearTimeout(timer);
    }
  }, [selected]);

  useEffect(() => {
    if (selected) return;
    if (slot >= 1) return; // crossfade once, then rest
    const timer = window.setTimeout(() => {
      setFading(true);
      window.setTimeout(() => {
        setSlot(1);
        setFading(false);
      }, 180);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [selected, slot]);

  const greeting = selected ? shortGreeting(selected) : shortGreeting(ROTATE[slot]!);

  return (
    <div className="avatar-ring welcome-in" aria-hidden="true">
      <div
        className={`avatar-ring__greet${fading ? ' is-fading' : ''}`}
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
          <CharacterAvatar kind={l.value} size={46} variant="other" />
        </span>
      ))}
    </div>
  );
}
