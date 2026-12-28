"use client";

import { useState } from "react";
import type { Language, Member, Message } from "@/lib/types";
import { LANGUAGE_NAMES } from "@/lib/types";
import { CharacterAvatar, PlayIcon, type AvatarVariant } from "@/components/Icons";

const LOCALES: Record<string, string> = {
  hi: "hi-IN", bn: "bn-IN", ta: "ta-IN", te: "te-IN", mr: "mr-IN", gu: "gu-IN",
  kn: "kn-IN", ml: "ml-IN", pa: "pa-IN", or: "or-IN", en: "en-IN",
};

export function renditionStatusLabel(status: string): string {
  switch (status) {
    case "pending":
    case "translating":
      return "Translating…";
    case "synthesizing":
      return "Synthesizing…";
    case "ready":
    case "sent":
      return "Ready";
    case "text_ready":
      return "Original text";
    case "failed":
      return "Failed";
    default:
      return status;
  }
}

export function speak(text: string, language: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = LOCALES[language] ?? "en-IN";
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith(language));
  if (voice) u.voice = voice;
  window.speechSynthesis.speak(u);
}

interface Props {
  message: Message;
  members: Member[];
  me: Member;
  onCreateTask?: (message: Message) => void;
  resolveAudioUrl?: (message: Message, kind: "original" | Language) => Promise<string>;
  /** Autoplay (playback queue) is currently playing this message. */
  isPlaying?: boolean;
  /** Label shown while `isPlaying` (defaults to "Playing…"). */
  playingLabel?: string;
  /** Manual playback started (autoplay queue should pause). */
  onManualPlayStart?: () => void;
  /** Manual playback ended (autoplay queue may resume). */
  onManualPlayEnd?: () => void;
  /** Current user's own avatar variant (device-local, default "other"). */
  meAvatarVariant?: AvatarVariant;
}

export default function MessageItem({ message, members, me, onCreateTask, resolveAudioUrl, isPlaying, playingLabel, onManualPlayStart, onManualPlayEnd, meAvatarVariant }: Props) {
  const [playing, setPlaying] = useState<"mine" | "original" | null>(null);
  const sender = members.find((m) => m.id === message.senderId);
  const own = message.senderId === me.id;

  const mine = message.renditions.find((r) => r.language === me.language);
  const others = message.renditions.filter((r) => r.language !== me.language);
  const primaryText = mine?.text ?? message.sourceText;
  // True language of the primary text (source language when translation failed).
  const primaryLanguage = mine?.textLanguage ?? mine?.language ?? message.sourceLanguage;
  const showOriginalLine = message.sourceText && message.sourceText !== primaryText;
  const chipStatus = mine?.status ?? message.status;
  const chipLabel =
    chipStatus === "transcribing"
      ? "Translating…"
      : renditionStatusLabel(chipStatus);
  const chipClass =
    chipStatus === "ready" || chipStatus === "sent" || chipStatus === "text_ready"
      ? "chip--sent"
      : `chip--${chipStatus}`;

  const play = async (which: "mine" | "original") => {
    onManualPlayStart?.();
    setPlaying(which);
    const speakFallback = () => {
      if (which === "original") speak(message.sourceText, message.sourceLanguage);
      else speak(primaryText, primaryLanguage);
    };
    try {
      if (resolveAudioUrl && which === "original" && message.hasAudio) {
        void new Audio(await resolveAudioUrl(message, "original")).play();
      } else if (resolveAudioUrl && which === "mine" && mine?.audioReady) {
        void new Audio(await resolveAudioUrl(message, mine.language)).play();
      } else {
        speakFallback();
      }
    } catch {
      speakFallback();
    }
    window.setTimeout(() => {
      setPlaying(null);
      onManualPlayEnd?.();
    }, 1800);
  };

  return (
    <div className="message-row">
      <CharacterAvatar
        kind={sender?.language ?? message.sourceLanguage}
        variant={message.senderId === me.id ? (meAvatarVariant ?? "other") : "other"}
        size={46}
      />
      <article className={`message ${own ? "message--own" : ""}`}>
        <header className="message__head">
          <span className="muted">
            {sender?.name ?? "Unknown"}, spoke {LANGUAGE_NAMES[message.sourceLanguage]}
            {message.duration !== undefined ? ` · ${message.duration}s voice` : ""}
          </span>
          <time className="muted">
            {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </time>
          <span className={`chip ${chipClass}`}>{chipLabel}</span>
        </header>

        {(message.status === "pending" || message.status === "transcribing") && !message.sourceText ? (
          <p className="message__text">Listening and translating…</p>
        ) : (
          <>
            <p className="message__text">{primaryText}</p>
            {mine && (
              <p className="message__original muted">
                {LANGUAGE_NAMES[primaryLanguage]}
                {mine.status === "text_ready" ? " · original text" : ""}
              </p>
            )}
            {showOriginalLine && <p className="message__original muted">{message.sourceText}</p>}
          </>
        )}

        {message.renditionStatuses && message.renditionStatuses.length > 0 && (
          <p className="message__original muted">
            {message.renditionStatuses
              .map((s) => `${LANGUAGE_NAMES[s.language] ?? s.language}: ${renditionStatusLabel(s.status)}`)
              .join(" · ")}
          </p>
        )}

        <div className="row" aria-live="polite">
          <button
            type="button"
            className="linkbtn icontext"
            onClick={() => void play("mine")}
            disabled={playing !== null || isPlaying}
            aria-pressed={playing === "mine" || !!isPlaying}
            style={{ minHeight: 44, ...(isPlaying ? { color: "var(--accent)", fontWeight: 700 } : {}) }}
          >
            <PlayIcon width={13} height={13} /> {playing === "mine" ? "Playing…" : isPlaying ? (playingLabel ?? "Playing…") : "Play"}
          </button>
          {message.sourceText && (
            <button type="button" className="linkbtn icontext" onClick={() => void play("original")} disabled={playing !== null || isPlaying} style={{ minHeight: 44 }} aria-label="Play original">
              <PlayIcon width={13} height={13} /> {playing === "original" ? "Playing…" : "Play original"}
            </button>
          )}
          {own && !message.taskId && (message.status === "sent" || message.status === "ready") && onCreateTask && (
            <button type="button" className="btn btn--small btn--ghost" onClick={() => onCreateTask(message)}>
              + Create request
            </button>
          )}
        </div>

        {others.length > 0 && (
          <details className="message__others">
            <summary>Other languages ({others.length})</summary>
            {others.map((r) => {
              const textLang = r.textLanguage ?? r.language;
              return (
              <p key={r.language} className="muted">
                <strong>{LANGUAGE_NAMES[textLang]}:</strong> {r.text}{" "}
                {r.status && <span>({renditionStatusLabel(r.status)})</span>}{" "}
                <button
                  type="button"
                  className="linkbtn"
                  aria-label={`Play ${LANGUAGE_NAMES[textLang]}`}
                  onClick={() => speak(r.text, textLang)}
                >
                  <PlayIcon width={13} height={13} />
                </button>
              </p>
              );
            })}
          </details>
        )}
      </article>
    </div>
  );
}
