"use client";

import { useEffect, useRef, useState } from "react";
import { MicIcon, XIcon } from "@/components/Icons";
import { transport } from "@/lib/transport";
import { uid } from "@/lib/profile";
import type { Member } from "@/lib/types";

interface VoiceMeta {
  clientId: string;
  turnToken?: number;
}

interface Props {
  onSendText: (text: string) => void;
  onSendVoice: (audio: Blob, durationSeconds: number, meta: VoiceMeta) => Promise<void> | void;
  /** e.g. "English" — rendered as "You are listening in English" under the button */
  listeningLanguage?: string;
  /** Messaging pipeline not wired yet (Milestone 4): controls render disabled. */
  disabled?: boolean;
  /** When set, hold-to-talk acquires the room floor before recording. */
  roomCode?: string;
  /** Used to name the current floor holder ("X is speaking"). */
  members?: Member[];
  /** Notified when recording actually starts/stops (autoplay pause). */
  onRecordingChange?: (recording: boolean) => void;
}

const MAX_SECONDS = 15;

/**
 * Hold-to-talk (MediaRecorder; audio upload arrives with the messaging milestone)
 * plus a typed fallback for no-mic / laptop testing.
 * Cancel: press the Cancel button while recording, or drag pointer off.
 */
export default function TalkBar({ onSendText, onSendVoice, listeningLanguage, disabled, roomCode, members, onRecordingChange }: Props) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [typed, setTyped] = useState("");
  const [cancelArmed, setCancelArmed] = useState(false);
  const [acquiring, setAcquiring] = useState(false);
  const [heldNote, setHeldNote] = useState("");
  const [sendFailed, setSendFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const startedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cancelRef = useRef(false);
  const turnTokenRef = useRef<number | null>(null);
  const clientIdRef = useRef<string | null>(null);
  const pendingRef = useRef<{ audio: Blob; duration: number; clientId: string; turnToken: number | null } | null>(null);
  const releasedWhileAcquiringRef = useRef(false);
  const startInFlightRef = useRef(false);
  const roomCodeRef = useRef(roomCode);
  useEffect(() => {
    roomCodeRef.current = roomCode;
  }, [roomCode]);

  const cleanup = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
    recorderRef.current = null;
    setRecording(false);
    onRecordingChange?.(false);
    setCancelArmed(false);
  };

  useEffect(() => cleanup, []); // stop mic on unmount

  // If unmounted while holding the floor without sending, give it back.
  useEffect(() => () => {
    releasedWhileAcquiringRef.current = true;
    const code = roomCodeRef.current;
    if (code && turnTokenRef.current !== null) {
      void transport.cancelFloor(code, turnTokenRef.current).catch(() => {});
    }
  }, []);

  const holderName = (memberId: string) => members?.find((m) => m.id === memberId)?.name ?? "Someone";

  const clearTurn = () => {
    turnTokenRef.current = null;
    clientIdRef.current = null;
  };

  const sendVoice = async (audio: Blob, duration: number, clientId: string, turnToken: number | null) => {
    try {
      await onSendVoice(audio, duration, {
        clientId,
        ...(turnToken !== null ? { turnToken } : {}),
      });
      // Floor is consumed server-side on acceptance; never release after send.
      pendingRef.current = null;
      setSendFailed(false);
      clearTurn();
    } catch {
      pendingRef.current = { audio, duration, clientId, turnToken };
      setSendFailed(true);
      setError("Message didn't send. You can retry it below.");
    }
  };

  const start = async () => {
    // startInFlightRef covers the whole attempt (floor acquire + microphone
    // permission): a second press while pending is ignored entirely — no new
    // lease, no new mic request, and no reset of the first attempt's release.
    if (disabled || recording || startInFlightRef.current) return;
    startInFlightRef.current = true;
    setError("");
    setHeldNote("");
    setSendFailed(false);
    pendingRef.current = null;
    cancelRef.current = false;

    let turnToken: number | null = null;
    if (roomCode) {
      setAcquiring(true);
      releasedWhileAcquiringRef.current = false;
      try {
        const res = await transport.acquireFloor(roomCode);
        if ("held" in res) {
          startInFlightRef.current = false;
          setHeldNote(`${holderName(res.holderMemberId)} is speaking`);
          return;
        }
        turnToken = res.turnToken;
      } catch {
        startInFlightRef.current = false;
        setError("Could not take the floor. Please try again.");
        return;
      } finally {
        setAcquiring(false);
      }
      if (releasedWhileAcquiringRef.current) {
        // Pointer already released while acquiring: hand the floor back, don't record.
        startInFlightRef.current = false;
        if (turnToken !== null) void transport.cancelFloor(roomCode, turnToken).catch(() => {});
        return;
      }
    }
    turnTokenRef.current = turnToken;
    clientIdRef.current = uid(); // minted once per recording; retries reuse it

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (releasedWhileAcquiringRef.current) {
        // Released (or unmounted) while the permission prompt was open: stop
        // the just-granted tracks and return this attempt's lease. The cancel
        // carries this attempt's token, so a newer turn is never cleared.
        startInFlightRef.current = false;
        stream.getTracks().forEach((t) => t.stop());
        if (roomCode && turnToken !== null) void transport.cancelFloor(roomCode, turnToken).catch(() => {});
        clearTurn();
        return;
      }
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onstop = () => {
        const duration = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
        const token = turnTokenRef.current;
        const clientId = clientIdRef.current ?? uid();
        cleanup();
        if (cancelRef.current) {
          if (roomCode && token !== null) void transport.cancelFloor(roomCode, token).catch(() => {});
          clearTurn();
          return;
        }
        void sendVoice(new Blob(chunks, { type: rec.mimeType }), Math.min(duration, MAX_SECONDS), clientId, token);
      };
      recorderRef.current = rec;
      startedAtRef.current = Date.now();
      startInFlightRef.current = false;
      setSeconds(0);
      setRecording(true);
      onRecordingChange?.(true);
      rec.start();
      timerRef.current = setInterval(() => {
        const s = Math.round((Date.now() - startedAtRef.current) / 1000);
        setSeconds(Math.min(s, MAX_SECONDS));
        if (s >= MAX_SECONDS) stop(false);
      }, 250);
    } catch {
      startInFlightRef.current = false;
      if (roomCode && turnTokenRef.current !== null) {
        void transport.cancelFloor(roomCode, turnTokenRef.current).catch(() => {});
      }
      clearTurn();
      setError("Microphone blocked. You can still listen, respond, and type below.");
    }
  };

  const retrySend = async () => {
    const pending = pendingRef.current;
    if (!pending || retrying) return;
    setError("");
    setHeldNote("");
    let turnToken: number | null = pending.turnToken;
    if (roomCode) {
      setRetrying(true);
      try {
        // Give back a possibly still-held token from the failed attempt, then
        // take a fresh one; the server duplicate-checks clientId first.
        if (pending.turnToken !== null) {
          await transport.cancelFloor(roomCode, pending.turnToken).catch(() => {});
        }
        const res = await transport.acquireFloor(roomCode);
        if ("held" in res) {
          setHeldNote(`${holderName(res.holderMemberId)} is speaking`);
          return;
        }
        turnToken = res.turnToken;
        turnTokenRef.current = turnToken;
      } catch {
        setError("Could not take the floor. Please try again.");
        return;
      } finally {
        setRetrying(false);
      }
    }
    await sendVoice(pending.audio, pending.duration, pending.clientId, turnToken);
  };

  const discardPending = () => {
    const pending = pendingRef.current;
    if (roomCode && pending?.turnToken !== null && pending?.turnToken !== undefined) {
      void transport.cancelFloor(roomCode, pending.turnToken).catch(() => {});
    }
    pendingRef.current = null;
    setSendFailed(false);
    setError("");
    clearTurn();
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
      {heldNote && <p className="talkbar__status" role="status">{heldNote}</p>}
      {sendFailed && (
        <p className="talkbar__status" role="status">
          Recording kept.{" "}
          <button type="button" className="linkbtn" disabled={retrying} onClick={() => void retrySend()}>
            {retrying ? "Retrying…" : "Retry send"}
          </button>{" "}
          <button type="button" className="linkbtn icontext" onClick={discardPending}>
            <XIcon width={13} height={13} /> Discard
          </button>
        </p>
      )}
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
          onPointerUp={() => { if (startInFlightRef.current) releasedWhileAcquiringRef.current = true; if (recording) stop(cancelArmed); }}
          onPointerLeave={() => { if (recording) setCancelArmed(true); }}
          onPointerEnter={() => setCancelArmed(false)}
          aria-label="Hold to talk"
        >
          {recording ? (cancelArmed ? "Release to cancel" : "Release to send") : acquiring ? "Taking the floor…" : <span className="icontext"><MicIcon width={20} height={20} /> Hold to talk</span>}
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
