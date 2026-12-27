"use client";

import { useEffect, useRef, useState } from "react";
import { MicIcon, XIcon } from "@/components/Icons";

interface Props {
  onSendText: (text: string) => void;
  onSendVoice: (audio: Blob, durationSeconds: number) => void;
  /** e.g. "English" — rendered as "You are listening in English" under the button */
  listeningLanguage?: string;
  /** Messaging pipeline not wired yet (Milestone 4): controls render disabled. */
  disabled?: boolean;
}

const MAX_SECONDS = 15;

/**
 * Hold-to-talk (MediaRecorder; audio upload arrives with the messaging milestone)
 * plus a typed fallback for no-mic / laptop testing.
 * Cancel: press the Cancel button while recording, or drag pointer off.
 */
export default function TalkBar({ onSendText, onSendVoice, listeningLanguage, disabled }: Props) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [typed, setTyped] = useState("");
  const [cancelArmed, setCancelArmed] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const startedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cancelRef = useRef(false);

  const cleanup = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
    recorderRef.current = null;
    setRecording(false);
    setCancelArmed(false);
  };

  useEffect(() => cleanup, []); // stop mic on unmount

  const start = async () => {
    if (disabled) return;
    setError("");
    cancelRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onstop = () => {
        const duration = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
        if (!cancelRef.current) {
          onSendVoice(new Blob(chunks, { type: rec.mimeType }), Math.min(duration, MAX_SECONDS));
        }
        cleanup();
      };
      recorderRef.current = rec;
      startedAtRef.current = Date.now();
      setSeconds(0);
      setRecording(true);
      rec.start();
      timerRef.current = setInterval(() => {
        const s = Math.round((Date.now() - startedAtRef.current) / 1000);
        setSeconds(Math.min(s, MAX_SECONDS));
        if (s >= MAX_SECONDS) stop(false);
      }, 250);
    } catch {
      setError("Microphone blocked. You can still listen, respond, and type below.");
    }
  };

  const stop = (cancel: boolean) => {
    cancelRef.current = cancel;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    else cleanup();
  };

  const sendTyped = () => {
    const text = typed.trim();
    if (!text) return;
    onSendText(text);
    setTyped("");
  };

  return (
    <div className="talkbar">
      {error && <p className="talkbar__error" role="alert">{error}</p>}
      {recording && (
        <p className="talkbar__status" role="status">
          <span className="recdot" aria-hidden /> Recording {seconds}/{MAX_SECONDS}s — release to send, slide off to cancel
          <button type="button" className="linkbtn icontext" onClick={() => stop(true)}><XIcon width={13} height={13} /> Cancel</button>
        </p>
      )}
      <div className="talkbar__row">
        <button
          type="button"
          disabled={disabled}
          className={`talkbtn ${recording ? "talkbtn--recording" : ""} ${cancelArmed ? "talkbtn--cancel" : ""}`}
          onPointerDown={(e) => { e.preventDefault(); if (!recording) void start(); }}
          onPointerUp={() => { if (recording) stop(cancelArmed); }}
          onPointerLeave={() => { if (recording) setCancelArmed(true); }}
          onPointerEnter={() => setCancelArmed(false)}
          aria-label="Hold to talk"
        >
          {recording ? (cancelArmed ? "Release to cancel" : "Release to send") : <span className="icontext"><MicIcon width={20} height={20} /> Hold to talk</span>}
        </button>
      </div>
      {listeningLanguage && (
        <p className="talkbar__listen">You are listening in {listeningLanguage}</p>
      )}
      <form
        className="talkbar__type"
        onSubmit={(e) => { e.preventDefault(); sendTyped(); }}
      >
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="…or type a message"
          aria-label="Type a message"
          disabled={disabled}
        />
        <button type="submit" className="btn btn--primary" disabled={!typed.trim() || disabled}>Send</button>
      </form>
    </div>
  );
}
