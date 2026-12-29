'use client';

import { useEffect, useRef, useState } from 'react';
import type { Language, Member, Message } from '@/lib/types';
import { LANGUAGE_NAMES } from '@/lib/types';
import { CharacterAvatar, PlayIcon, type AvatarVariant } from '@/components/Icons';

const LOCALES: Record<string, string> = {
  hi: 'hi-IN',
  bn: 'bn-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  mr: 'mr-IN',
  gu: 'gu-IN',
  kn: 'kn-IN',
  ml: 'ml-IN',
  pa: 'pa-IN',
  or: 'or-IN',
  en: 'en-IN',
};

export function renditionStatusLabel(status: string): string {
  switch (status) {
    case 'pending':
      return 'Sending…';
    case 'transcribing':
    case 'translating':
      return 'Translating…';
    case 'synthesizing':
      return 'Creating audio…';
    case 'ready':
    case 'sent':
      return 'Ready';
    case 'text_ready':
      return 'Original text';
    case 'failed':
      return 'Failed';
    default:
      return status;
  }
}

/** Explicitly labeled local read-aloud; never a substitute for failed audio. */
export function speak(text: string, language: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = LOCALES[language] ?? 'en-IN';
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith(language));
  if (voice) u.voice = voice;
  window.speechSynthesis.speak(u);
}

interface Props {
  message: Message;
  members: Member[];
  me: Member;
  onCreateTask?: (message: Message) => void;
  resolveAudioUrl?: (message: Message, kind: 'original' | Language) => Promise<string>;
  /** Autoplay (playback queue) is currently playing this message. */
  isPlaying?: boolean;
  /** Label shown while `isPlaying` (e.g. "Playing in Hindi"). */
  playingLabel?: string;
  /** Manual playback started (autoplay queue should pause). */
  onManualPlayStart?: () => void;
  /** Manual playback ended (autoplay queue may resume). */
  onManualPlayEnd?: () => void;
  /** Current user's own avatar variant (device-local, default "other"). */
  meAvatarVariant?: AvatarVariant;
  /** Newly arrived live message: fade and rise 4px once. */
  live?: boolean;
}

export default function MessageItem({
  message,
  members,
  me,
  onCreateTask,
  resolveAudioUrl,
  isPlaying,
  playingLabel,
  onManualPlayStart,
  onManualPlayEnd,
  meAvatarVariant,
  live,
}: Props) {
  const [manual, setManual] = useState<'mine' | 'original' | 'aloud' | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const sender = members.find((m) => m.id === message.senderId);
  const own = message.senderId === me.id;

  const mine = message.renditions.find((r) => r.language === me.language);
  const primaryText = mine?.text ?? message.sourceText;
  // True language of the primary text (source language when translation failed).
  const primaryLanguage = mine?.textLanguage ?? mine?.language ?? message.sourceLanguage;
  const showSourceLine = !!message.sourceText && message.sourceText !== primaryText;
  const chipStatus = mine?.status ?? message.status;
  const chipLabel = renditionStatusLabel(chipStatus);
  const chipClass =
    chipStatus === 'ready' || chipStatus === 'sent' || chipStatus === 'text_ready'
      ? 'chip--sent'
      : `chip--${chipStatus}`;

  const canReplay =
    !!mine && mine.audioReady && (mine.status === 'ready' || mine.status === undefined);
  const canPlayOriginal = !!message.hasAudio;

  const stopManual = () => {
    audioRef.current?.pause();
    audioRef.current = null;
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setManual(null);
    onManualPlayEnd?.();
  };

  useEffect(
    () => () => {
      audioRef.current?.pause();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const playUrl = async (which: 'mine' | 'original', url: string) => {
    onManualPlayStart?.();
    setManual(which);
    const audio = new Audio(url);
    audioRef.current = audio;
    urlRef.current = url;
    audio.onended = () => {
      if (audioRef.current !== audio) return;
      audioRef.current = null;
      urlRef.current = null;
      setManual(null);
      onManualPlayEnd?.();
    };
    audio.onerror = () => {
      if (audioRef.current !== audio) return;
      URL.revokeObjectURL(url);
      audioRef.current = null;
      urlRef.current = null;
      setManual(null);
      onManualPlayEnd?.();
    };
    try {
      await audio.play();
    } catch {
      // Rejected play (autoplay policy, teardown): clear state, no fake timer.
      if (audioRef.current !== audio) return;
      URL.revokeObjectURL(url);
      audioRef.current = null;
      urlRef.current = null;
      setManual(null);
      onManualPlayEnd?.();
    }
  };

  const play = async (which: 'mine' | 'original' | 'aloud') => {
    if (manual !== null || isPlaying) {
      if (manual !== null) stopManual();
      return;
    }
    if (which === 'aloud') {
      onManualPlayStart?.();
      setManual('aloud');
      speak(primaryText, primaryLanguage);
      // Speech synthesis has no reliable completion here; clear on next tap or unmount.
      window.setTimeout(() => {
        setManual((current) => {
          if (current === 'aloud') {
            onManualPlayEnd?.();
            return null;
          }
          return current;
        });
      }, 5000);
      return;
    }
    if (!resolveAudioUrl) return;
    try {
      if (which === 'original' && canPlayOriginal) {
        await playUrl('original', await resolveAudioUrl(message, 'original'));
      } else if (which === 'mine' && mine) {
        await playUrl('mine', await resolveAudioUrl(message, mine.language));
      }
    } catch {
      // Failed fetch: clear state; the failure notice stays on the message.
      setManual(null);
      onManualPlayEnd?.();
    }
  };

  return (
    <div className={`message-row${live ? ' message-row--live' : ''}`}>
      <CharacterAvatar
        kind={sender?.language ?? message.sourceLanguage}
        variant={message.senderId === me.id ? (meAvatarVariant ?? 'other') : 'other'}
        size={38}
      />
      <article className={`message ${own ? 'message--own' : ''}`}>
        <header className="message__head">
          <span className="muted">
            {sender?.name ?? 'Unknown'}, {LANGUAGE_NAMES[message.sourceLanguage]}
            {message.duration !== undefined ? ` · ${message.duration}s voice` : ''}
          </span>

          <span className={`chip ${chipClass}`}>{chipLabel}</span>
        </header>

        {(message.status === 'pending' || message.status === 'transcribing') &&
        !message.sourceText ? (
          <p className="message__text">Listening and translating…</p>
        ) : (
          <>
            <p className="message__text" lang={primaryLanguage}>
              {primaryText || (message.hasAudio ? 'Voice message' : '')}
            </p>
            {mine && (
              <p className="message__original muted">
                {LANGUAGE_NAMES[primaryLanguage]}
                {mine.status === 'text_ready' ? ' · original text' : ''}
              </p>
            )}
            {showSourceLine && (
              <p className="message__original muted" lang={message.sourceLanguage}>
                {message.sourceText}
              </p>
            )}
          </>
        )}

        {own && message.renditionStatuses && message.renditionStatuses.length > 0 && (
          <p className="message__original muted">
            {message.renditionStatuses
              .map(
                (s) =>
                  `${LANGUAGE_NAMES[s.language] ?? s.language}: ${renditionStatusLabel(s.status)}`,
              )
              .join(' · ')}
          </p>
        )}

        <div className="row" aria-live="polite">
          {canReplay ? (
            <button
              type="button"
              className="linkbtn icontext"
              onClick={() => void play('mine')}
              disabled={isPlaying}
              aria-pressed={manual === 'mine' || !!isPlaying}
              style={{
                minHeight: 44,
                ...(isPlaying ? { color: 'var(--accent)', fontWeight: 700 } : {}),
              }}
            >
              <PlayIcon width={13} height={13} />{' '}
              {manual === 'mine'
                ? 'Playing… tap to stop'
                : isPlaying
                  ? (playingLabel ?? 'Playing…')
                  : 'Replay'}
            </button>
          ) : (
            (message.status === 'ready' || message.status === 'sent') && (
              <button
                type="button"
                className="linkbtn icontext"
                onClick={() => void play('aloud')}
                disabled={isPlaying}
                style={{ minHeight: 44 }}
              >
                <PlayIcon width={13} height={13} />{' '}
                {manual === 'aloud' ? 'Reading aloud… tap to stop' : 'Read aloud'}
              </button>
            )
          )}
          {canPlayOriginal && (
            <button
              type="button"
              className="linkbtn icontext"
              onClick={() => void play('original')}
              disabled={isPlaying}
              style={{ minHeight: 44 }}
              aria-label="Play original"
            >
              <PlayIcon width={13} height={13} />{' '}
              {manual === 'original' ? 'Playing… tap to stop' : 'Play original'}
            </button>
          )}
          {own &&
            !message.taskId &&
            (message.status === 'sent' || message.status === 'ready') &&
            onCreateTask && (
              <button
                type="button"
                className="btn btn--small btn--ghost"
                onClick={() => onCreateTask(message)}
              >
                + Create request
              </button>
            )}
          <time className="muted">
            {new Date(message.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </time>
        </div>
      </article>
    </div>
  );
}
