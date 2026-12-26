"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Language, Role } from "@/lib/types";
import { LANGUAGES } from "@/lib/types";
import { loadProfile, rememberRoom, saveSessionMember, uid } from "@/lib/profile";
import { transport } from "@/lib/transport";

function JoinInner() {
  const router = useRouter();
  const params = useSearchParams();
  const code = (params.get("room") || "MAIN-GATE").toUpperCase();

  const [roomName, setRoomName] = useState(`Room ${code}`);
  const [memberNames, setMemberNames] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [language, setLanguage] = useState<Language>("hi");
  const [role, setRole] = useState<Role>("volunteer");

  useEffect(() => {
    const profile = loadProfile();
    if (profile) {
      setName(profile.name);
      setLanguage(profile.language);
      setRole(profile.role);
    }
    const room = transport.load(code);
    setRoomName(room.name);
    setMemberNames(room.members.map((m) => m.name));
  }, [code]);

  const enter = (e: React.FormEvent) => {
    e.preventDefault();
    const profile = loadProfile();
    const member = {
      // Stable per-tab identity (sessionStorage) so tabs can be different people.
      // Reuse profile id only if this tab is the first join with that profile.
      id: profile && !sessionStorage.getItem(`taalmel:session:${code}`) ? profile.id : uid(),
      name: name.trim() || "You",
      language,
      role,
    };
    saveSessionMember(code, member);
    transport.join(code, member);
    rememberRoom(code, roomName);
    router.push(`/room?room=${code}`);
  };

  return (
    <div>
      <h1>Join channel</h1>
      <div className="card">
        <h2>{roomName}</h2>
        <p className="muted">
          Code <strong>{code}</strong>
          {memberNames.length > 0
            ? ` · already in: ${memberNames.join(", ")}`
            : " · you are the first in"}
        </p>
        <p className="muted">
          Prefilled from your account — changing it here only affects this tab/session,
          which is handy for testing with several tabs open.
        </p>
      </div>

      <form onSubmit={enter} className="card">
        <label>
          Display name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" required />
        </label>
        <label>
          I listen in
          <select value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
            {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
          </select>
        </label>
        <label>
          Role
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="organizer">Organizer</option>
            <option value="volunteer">Volunteer</option>
          </select>
        </label>
        <div className="stack">
          <button type="submit" className="btn btn--primary">Enter channel</button>
        </div>
        <p className="muted">
          Privacy: voice clips will be sent to speech-processing services in the real
          version. This mock build keeps everything in your browser.
        </p>
      </form>
    </div>
  );
}

export default function JoinPage() {
  return (
    <Suspense fallback={<p className="muted">Loading…</p>}>
      <JoinInner />
    </Suspense>
  );
}
