"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { loadProfile, loadRecentRooms, rememberRoom, type RecentRoom } from "@/lib/profile";
import { transport } from "@/lib/transport";
import { apiErrorMessage } from "@/lib/api";
import { PlusIcon, UsersIcon } from "@/components/Icons";

export default function LobbyPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [recent, setRecent] = useState<RecentRoom[]>([]);
  const [roomName, setRoomName] = useState("Main Gate Crew");
  const [joinCode, setJoinCode] = useState("");
  const [copied, setCopied] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<"create" | "join" | null>(null);

  useEffect(() => {
    if (!loadProfile()) {
      router.replace("/account");
      return;
    }
    setRecent(loadRecentRooms());
    setReady(true);
  }, [router]);

  if (!ready) return <p className="muted">Loading…</p>;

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

  const copyInvite = async (code: string) => {
    const link = `${window.location.origin}/join?room=${code}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(code);
    } catch {
      setCopied("");
      window.prompt("Copy this invite link:", link);
    }
  };

  return (
    <div>
      <h1>Channels</h1>

      <div className="tiles">
        <button
          type="button"
          className={`tile ${panel === "create" ? "tile--active" : ""}`}
          aria-expanded={panel === "create"}
          onClick={() => { setError(""); setPanel(panel === "create" ? null : "create"); }}
        >
          <PlusIcon width={46} height={46} />
          <span className="tile__label">Create channel</span>
        </button>
        <button
          type="button"
          className={`tile ${panel === "join" ? "tile--active" : ""}`}
          aria-expanded={panel === "join"}
          onClick={() => { setError(""); setPanel(panel === "join" ? null : "join"); }}
        >
          <UsersIcon width={42} height={42} />
          <span className="tile__label">Join channel</span>
        </button>
      </div>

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
              disabled={creating}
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
              disabled={!joinCode.trim()}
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

      {recent.length > 0 && (
        <>
          <h2 style={{ marginTop: 20 }}>Recent</h2>
          <ul className="roomlist">
            {recent.map((r) => (
              <li key={r.code}>
                <a href={`/room?room=${r.code}`}>
                  <span>{r.name}</span>
                  <span className="muted">{r.code} →</span>
                </a>
                <button type="button" className="linkbtn" onClick={() => void copyInvite(r.code)}>
                  {copied === r.code ? "Invite link copied" : "Copy invite link"}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
