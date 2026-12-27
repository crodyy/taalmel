"use client";

import { useState } from "react";
import type { Language, Member, Message } from "@/lib/types";
import { LANGUAGE_NAMES } from "@/lib/types";
import { CharacterAvatar, PlayIcon } from "@/components/Icons";

const LOCALES: Record<string, string> = {
  hi: "hi-IN", bn: "bn-IN", ta: "ta-IN", te: "te-IN", mr: "mr-IN", gu: "gu-IN",
  kn: "kn-IN", ml: "ml-IN", pa: "pa-IN", or: "or-IN", en: "en-IN",
};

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
}

export default function MessageItem({ message, members, me, onCreateTask, resolveAudioUrl }: Props) {
  const [playing, setPlaying] = useState<"mine" | "original" | null>(null);
  const sender = members.find((m) => m.id === message.senderId);
  const own = message.senderId === me.id;

  const mine = message.renditions.find((r) => r.language === me.language);
  const others = message.renditions.filter((r) => r.language !== me.language);
  const primaryText = mine?.text ?? message.sourceText;
  const showOriginalLine = message.sourceText && message.sourceText !== primaryText;

  const play = async (which: "mine" | "original") => {
    setPlaying(which);
    const speakFallback = () => {
      if (which === "original") speak(message.sourceText, message.sourceLanguage);
      else speak(primaryText, mine?.language ?? message.sourceLanguage);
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
    window.setTimeout(() => setPlaying(null), 1800);
  };

  return (
    <div className="message-row">
      <CharacterAvatar kind={message.sourceLanguage} size={46} />
      <article className={`message ${own ? "message--own" : ""}`}>
        <header className="message__head">
          <span className="muted">
            {sender?.name ?? "Unknown"}, spoke {LANGUAGE_NAMES[message.sourceLanguage]}
            {message.duration !== undefined ? ` · ${message.duration}s voice` : ""}
          </span>
          <time className="muted">
            {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </time>
          <span className={`chip chip--${message.status}`}>
            {message.status === "pending" ? "Translating…" : message.status === "sent" ? "Ready" : "Failed"}
          </span>
        </header>

        {message.status === "pending" && !message.sourceText ? (
          <p className="message__text">Listening and translating…</p>
        ) : (
          <>
            <p className="message__text">{primaryText}</p>
            {showOriginalLine && <p className="message__original muted">{message.sourceText}</p>}
          </>
        )}

        <div className="row">
          <button type="button" className="linkbtn icontext" onClick={() => void play("mine")} disabled={playing !== null}>
            <PlayIcon width={13} height={13} /> {playing === "mine" ? "Playing…" : "Play"}
          </button>
          {message.sourceText && (
            <button type="button" className="linkbtn icontext" onClick={() => void play("original")} disabled={playing !== null}>
              <PlayIcon width={13} height={13} /> {playing === "original" ? "Playing…" : "Play original"}
            </button>
          )}
          {own && !message.taskId && message.status === "sent" && onCreateTask && (
            <button type="button" className="btn btn--small btn--ghost" onClick={() => onCreateTask(message)}>
              + Create request
            </button>
          )}
        </div>

        {others.length > 0 && (
          <details className="message__others">
            <summary>Other languages ({others.length})</summary>
            {others.map((r) => (
              <p key={r.language} className="muted">
                <strong>{LANGUAGE_NAMES[r.language]}:</strong> {r.text}{" "}
                <button
                  type="button"
                  className="linkbtn"
                  aria-label={`Play ${LANGUAGE_NAMES[r.language]}`}
                  onClick={() => speak(r.text, r.language)}
                >
                  <PlayIcon width={13} height={13} />
                </button>
              </p>
            ))}
          </details>
        )}
      </article>
    </div>
  );
}
