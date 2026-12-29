"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { loadProfile, rememberRoom } from "@/lib/profile";
import { transport } from "@/lib/transport";
import { apiErrorMessage, fetchGuestSessionMe, pingHealth } from "@/lib/api";
import { roomUrl } from "@/lib/room-resolve";

type Health = "pending" | "ok" | "failed";

export default function LobbyPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [roomName, setRoomName] = useState("Main Gate Crew");
  const [joinCode, setJoinCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<"create" | "join" | null>(null);
  const [health, setHealth] = useState<Health>("pending");
  const [slow, setSlow] = useState(false);
  const [activeRoom, setActiveRoom] = useState<string | null>(null);
  const pingRun = useRef(0);

  const checkHealth = useCallback(async () => {
    const run = ++pingRun.current;
    setHealth("pending");
    setSlow(false);
    const timer = window.setTimeout(() => {
      if (pingRun.current === run) setSlow(true);
    }, 2500);
    try {
      await pingHealth();
      if (pingRun.current !== run) return;
      setHealth("ok");
    } catch {
      if (pingRun.current !== run) return;
      setHealth("failed");
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    if (!loadProfile()) {
      router.replace("/account");
      return;
    }
    setReady(true);
    void checkHealth();
    let active = true;
    fetchGuestSessionMe()
      .then((me) => {
        if (active) setActiveRoom(me.activeRoomCode ?? null);
      })
      .catch(() => {
        if (active) setActiveRoom(null);
      });
    return () => {
      active = false;
      pingRun.current += 1;
    };
  }, [router, checkHealth]);

  if (!ready) return <p className="muted">Loading…</p>;

  const healthPending = health === "pending";
  const showWake = health === "failed" || (healthPending && slow);

  const create = async () => {
    const name = roomName.trim();
    if (!name) {
      setError("Enter a channel name.");
      return;
    }

    setCreating(true);
    setError("");
    try {
      const room = await transport.createRoom(name);
      rememberRoom(room.code, room.name);
      router.push(`/join?room=${room.code}`);
    } catch (err) {
      setError(apiErrorMessage(err));
      setCreating(false);
    }
  };

  const join = () => {
    const code = joinCode
      .trim()
      .toUpperCase()
      .replace(/.*room=/i, "")
      .split(/[^A-Z0-9]/i)[0];
    if (code.length !== 6) {
      setError("Enter a valid 6-character invite code.");
      return;
    }
    setError("");
    router.push(`/join?room=${code}`);
  };

  const toggle = (next: "create" | "join") => {
    setError("");
    setPanel(panel === next ? null : next);
  };

  return (
    <div>
      <h1>Channels</h1>

      {activeRoom && (
        <section className="card" aria-label="Active room">
          <h2>You&apos;re in room {activeRoom}</h2>
          <div className="stack">
            <Link href={activeRoom ? roomUrl(activeRoom) : "/room"} className="btn btn--primary">
              Open room
            </Link>
          </div>
        </section>
      )}

      {showWake && (
        <section className="card" role="status">
          <p style={{ marginTop: 0 }}>
            Free server waking up — this can take about a minute. Your entries stay here.
          </p>
          <div className="stack">
            <button type="button" className="btn" onClick={() => void checkHealth()}>
              Retry connection
            </button>
          </div>
        </section>
      )}

      <section className="card">
        <h2>Organizer</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Create a channel, or join one with a code.
        </p>
        <div className="row">
          <button
            type="button"
            className="btn btn--primary"
            aria-expanded={panel === "create"}
            onClick={() => toggle("create")}
          >
            Create channel
          </button>
          <button
            type="button"
            className="btn"
            aria-expanded={panel === "join"}
            onClick={() => toggle("join")}
          >
            Join with code
          </button>
        </div>
      </section>

      <section className="card">
        <h2>Volunteer or Judge</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Join by invite — enter the code or link your organizer sent you.
        </p>
        <div className="row">
          <button
            type="button"
            className="btn btn--primary"
            aria-expanded={panel === "join"}
            onClick={() => toggle("join")}
          >
            Join by invite
          </button>
        </div>
      </section>

      {panel === "create" && (
        <section className="card">
          <h2>Create a channel</h2>
          <label>
            Channel name
            <input value={roomName} onChange={(e) => setRoomName(e.target.value)} maxLength={80} autoFocus />
          </label>
          <div className="stack">
            <button
              type="button"
              className="btn btn--primary"
              disabled={creating || health !== "ok"}
              onClick={() => void create()}
            >
              {creating ? "Creating…" : "Create & join"}
            </button>
          </div>
          {error && (
            <p className="muted" role="alert">
              {error}
            </p>
          )}
        </section>
      )}

      {panel === "join" && (
        <section className="card">
          <h2>Join a channel</h2>
          <label>
            Invite code or link
            <input
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              placeholder="e.g. K7P2QX or paste invite link"
              autoCapitalize="characters"
              autoFocus
            />
          </label>
          <div className="stack">
            <button
              type="button"
              className="btn btn--primary"
              disabled={!joinCode.trim() || health !== "ok"}
              onClick={join}
            >
              Continue to join
            </button>
          </div>
          {error && (
            <p className="muted" role="alert">
              {error}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
