'use client';

import { useEffect, useRef } from 'react';
import { LANGUAGES, type Language } from '@/lib/types';
import AvatarRing from './AvatarRing';
import { CharacterAvatar } from '@/components/Icons';

/**
 * Bilingual listening-language picker in a native modal dialog styled as a
 * phone sheet (bounded scroll, explicit close, Escape + focus return).
 * Single keyboard stop; options are a radio group with portrait + check.
 */
export default function LanguagePicker({
  open,
  selected,
  onSelect,
  onClose,
  title = 'I listen in',
}: {
  open: boolean;
  selected: Language | null;
  onSelect: (l: Language) => void;
  onClose: () => void;
  title?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const returnToRef = useRef<Element | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      returnToRef.current = document.activeElement;
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
      }
      dialog.querySelector<HTMLButtonElement>('[data-autofocus]')?.focus();
      const onCancel = (e: Event) => {
        e.preventDefault();
        onClose();
      };
      dialog.addEventListener('cancel', onCancel);
      return () => dialog.removeEventListener('cancel', onCancel);
    }
    if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    if (returnToRef.current instanceof HTMLElement) returnToRef.current.focus();
  }, [open, onClose]);

  return (
    <dialog
      ref={dialogRef}
      className="langsheet"
      aria-label={title}
      onClick={(e) => {
        // Scrim tap closes.
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="langsheet__head">
        <h2>{title}</h2>
        <button type="button" className="btn btn--small" onClick={onClose} data-autofocus>
          Close
        </button>
      </div>
      <ul className="langsheet__list" role="radiogroup" aria-label={title}>
        {LANGUAGES.map((l) => {
          const [script, name] = l.label.split(' · ');
          const checked = selected === l.value;
          return (
            <li key={l.value}>
              <button
                type="button"
                role="radio"
                aria-checked={checked}
                className="langrow"
                onClick={() => {
                  onSelect(l.value);
                  onClose();
                }}
              >
                <CharacterAvatar kind={l.value} size={40} variant="other" />
                <span className="langrow__label">
                  <strong lang={l.value}>{script ?? l.value}</strong>
                  {name && <span>{name}</span>}
                </span>
                <span className="langrow__check" aria-hidden="true">
                  {checked ? '✓' : ''}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </dialog>
  );
}

/** Label for the compact picker button: "हिन्दी · Hindi" or "Select a language". */
export function pickerLabel(selected: Language | null): string {
  if (!selected) return 'Select a language';
  return LANGUAGES.find((l) => l.value === selected)?.label ?? selected;
}

export function LanguageStep({
  language,
  openPicker,
  onNext,
  back = false,
}: {
  language: Language | null;
  openPicker: () => void;
  onNext: () => void;
  back?: boolean;
}) {
  return (
    <div className={`language-step step${back ? ' step--back' : ''}`}>
      <AvatarRing selected={language} />
      <div className="stack">
        <h1>Which language do you listen in?</h1>
        <button type="button" className="picker-btn" aria-haspopup="dialog" onClick={openPicker}>
          <span>{pickerLabel(language)}</span>
          <span aria-hidden="true">▾</span>
        </button>
        <button type="button" className="btn btn--primary" disabled={!language} onClick={onNext}>
          Continue
        </button>
      </div>
    </div>
  );
}
