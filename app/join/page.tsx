'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { Language, Member } from '@/lib/types';
import { LANGUAGES } from '@/lib/types';
import { loadProfile, loadSession, loadVoicePreset, rememberRoom, uid } from '@/lib/profile';
import { transport } from '@/lib/transport';
import { apiErrorMessage } from '@/lib/api';
import { roomUrl } from '@/lib/room-resolve';

function JoinInner() {
  const router = useRouter();
  const params = useSearchParams();
  const code = (params.get('room') || '').trim().toUpperCase();

  const [roomName, setRoomName] = useState(`Room ${code}`);
  const [memberCount, setMemberCount] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<Language>('hi');
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const profile = loadProfile();
    const existing = loadSession(code);
    const source = existing?.member ?? profile;
    if (source) {
      setName(source.name);
      setLanguage(source.language);
    }

    let active = true;
    setLoadingPreview(true);
    setError('');
    transport
      .previewRoom(code)
      .then((preview) => {
        if (!active) return;
        setRoomName(preview.name);
        setMemberCount(preview.memberCount);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setRoomName(`Room ${code}`);
        setError(apiErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoadingPreview(false);
      });

    return () => {
      active = false;
    };
  }, [code]);

  const enter = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');

    const existing = loadSession(code);
    const voicePreset = loadVoicePreset();
    const member = {
      // Reuse this tab's session across refreshes; a new tab gets a new identity.
      id: existing?.member.id ?? uid(),
      name: name.trim() || 'You',
      language,
      // Role is assigned by the server (creator = organizer, invitee = volunteer).
      role: existing?.member.role ?? loadProfile()?.role ?? 'volunteer',
      ...(voicePreset ? { voicePreset } : {}),
    } as Member;

    try {
      let saved = await transport.join(code, member);
      const presetWanted = voicePreset ?? null;
      if (saved.name !== member.name || (saved.voicePreset ?? null) !== presetWanted) {
        // Reconcile name/preset against the server-assigned member identity
        // (server role and locked language win); start from the returned
        // member so the member ID, role and locked language are preserved.
        saved = await transport.updateMember(code, {
          ...saved,
          name: member.name,
          ...(presetWanted ? { voicePreset: presetWanted } : {}),
        });
      }
      rememberRoom(code, roomName);
      router.push(roomUrl(code));
    } catch (err) {
      setError(apiErrorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <div>
      <h1>Join channel</h1>
      <div className="card">
        <h2>{roomName}</h2>
        <p className="muted">
          Code <strong>{code || '—'}</strong>
          {loadingPreview
            ? ' · loading invite…'
            : memberCount !== null && memberCount > 0
              ? ` · ${memberCount} ${memberCount === 1 ? 'member' : 'members'} already in`
              : ' · you are the first in'}
        </p>
        <p className="muted">
          Prefilled from your account — changing it here only affects this tab/session, which is
          handy for testing with several tabs open.
        </p>
      </div>

      <form onSubmit={(e) => void enter(e)} className="card">
        <label>
          Display name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            maxLength={80}
            required
          />
        </label>
        <label>
          I listen in
          <select value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <p className="muted">Your role is assigned by the server when you join.</p>
        <div className="stack">
          <button type="submit" className="btn btn--primary" disabled={submitting}>
            {submitting ? 'Joining…' : 'Enter channel'}
          </button>
        </div>
        {error && (
          <p className="muted" role="alert">
            {error}
          </p>
        )}
        <p className="muted">
          Privacy: voice clips will be sent to speech-processing services in a later milestone. No
          audio is uploaded in this build.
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
