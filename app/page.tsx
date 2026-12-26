"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { loadProfile, loadRecentRooms, rememberRoom, roomCode, type RecentRoom } from "@/lib/profile";
import { transport } from "@/lib/transport";

export default function LobbyPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [recent, setRecent] = useState<RecentRoom[]>([]);
  const [roomName, setRoomName] = useState("Main Gate Crew");
  const [joinCode, setJoinCode] = useState("");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!loadProfile()) {
      router.replace("/account");
      return;
    }
    setRecent(loadRecentRooms());
    setReady(true);
  }, [router]);

  if (!ready) return <p className="muted">Loading…</p>;

  const create = () => {
    const code = roomCode();
    transport.load(code, roomName); // seed room record
    rememberRoom(code, roomName.trim() || `Room ${code}`);
    router.push(`/join?room=${code}`);
  };

  const join = () => {
    const code = joinCode.trim().toUpperCase().replace(/.*room=/i, "").split(/[^A-Z0-9]/i)[0];
    if (code) router.push(`/join?room=${code}`);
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
      <p className="muted">Create a crew channel and share the invite, or join one with a code.</p>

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

      <section className="card">
        <h2>Create a channel</h2>
        <label>
          Channel name
          <input value={roomName} onChange={(e) => setRoomName(e.target.value)} />
        </label>
        <div className="stack">
          <button type="button" className="btn btn--primary" onClick={create}>Create &amp; join</button>
        </div>
      </section>

      <section className="card">
        <h2>Join a channel</h2>
        <label>
          Invite code or link
          <input
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
            placeholder="e.g. K7P2QX or paste invite link"
            autoCapitalize="characters"
          />
        </label>
        <div className="stack">
          <button type="button" className="btn btn--primary" disabled={!joinCode.trim()} onClick={join}>
            Continue to join
          </button>
        </div>
      </section>
    </div>
  );
}
