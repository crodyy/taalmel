'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { loadProfile, rememberRoom } from '@/lib/profile';
import { transport } from '@/lib/transport';
import { apiErrorMessage, fetchGuestSessionMe, pingHealth } from '@/lib/api';
import { extractRoomCode, roomUrl } from '@/lib/room-resolve';
import type { RoomPreview } from '@/lib/api';

type Health = 'pending' | 'ok' | 'failed';

const RETRY_WINDOW_MS = 60_000;
const RETRY_GAP_MS = 4_000;

export default function LobbyPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [profileLang, setProfileLang] = useState<string>('');
  const [roomName, setRoomName] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [confirmSwitch, setConfirmSwitch] = useState(false);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<'create' | 'join' | null>(null);
  const [health, setHealth] = useState<Health>('pending');
  const [slow, setSlow] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [readyAnnounced, setReadyAnnounced] = useState(false);
  const [activeRoom, setActiveRoom] = useState<string | null>(null);
  const [preview, setPreview] = useState<RoomPreview | null>(null);
  const [previewState, setPreviewState] = useState<'idle' | 'checking' | 'bad'>('idle');
  const pingRun = useRef(0);
  const retryTimer = useRef<number | null>(null);
  const startAt = useRef(0);
  const createOnce = useRef(false);
  const previewRun = useRef(0);

  const checkHealth = useCallback(async () => {
    const run = ++pingRun.current;
    setHealth('pending');
    setSlow(false);
    const slowTimer = window.setTimeout(() => {
      if (pingRun.current === run) setSlow(true);
    }, 2500);
    try {
      await pingHealth();
      if (pingRun.current !== run) return;
      setHealth('ok');
      setGaveUp(false);
      setReadyAnnounced(true);
    } catch {
      if (pingRun.current !== run) return;
      // Transient retry without overlap for up to 60s, then offer Retry connection.
      if (Date.now() - startAt.current < RETRY_WINDOW_MS) {
        setHealth('pending');
        retryTimer.current = window.setTimeout(() => {
          if (pingRun.current === run) void checkHealth();
        }, RETRY_GAP_MS);
      } else {
        setHealth('failed');
        setGaveUp(true);
      }
    } finally {
      window.clearTimeout(slowTimer);
    }
  }, []);

  useEffect(() => {
    const profile = loadProfile();
    if (!profile) {
      router.replace('/account');
      return;
    }
    setProfileLang(profile.language);
    setReady(true);
    startAt.current = Date.now();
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
      if (retryTimer.current) window.clearTimeout(retryTimer.current);
    };
  }, [router, checkHealth]);

  // Invite preview while the field stays usable; stale checks never enable submit.
  useEffect(() => {
    const code = extractRoomCode(joinInput);
    if (!code) {
      setPreview(null);
      setPreviewState(joinInput.trim() ? 'bad' : 'idle');
      return;
    }
    setPreviewState('checking');
    const run = ++previewRun.current;
    const timer = window.setTimeout(() => {
      transport
        .previewRoom(code)
        .then((p) => {
          if (previewRun.current !== run) return;
          setPreview(p);
          setPreviewState('idle');
        })
        .catch(() => {
          if (previewRun.current !== run) return;
          // A failed preview is never "you are the first in".
          setPreview(null);
          setPreviewState('bad');
        });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [joinInput]);

  if (!ready) return <p className="muted">Loading…</p>;

  const showWake = slow && health !== 'ok';
  const joinCode = extractRoomCode(joinInput);
  const joinReady = health === 'ok' && joinCode !== null && preview !== null && !joining;
  const nameValid = roomName.trim().length >= 1 && roomName.trim().length <= 80;
  const createReady = health === 'ok' && nameValid && !creating;

  const create = async () => {
    if (!nameValid || creating || createOnce.current) return;
    if (activeRoom && !confirmSwitch) {
      setConfirmSwitch(true);
      return;
    }
    createOnce.current = true;
    setCreating(true);
    setError('');
    try {
      const room = await transport.createRoom(roomName.trim());
      rememberRoom(room.code, room.name);
      router.push(`/join?room=${room.code}`);
    } catch (err) {
      createOnce.current = false;
      setError(apiErrorMessage(err));
      setCreating(false);
    }
  };

  const join = () => {
    if (!joinReady || !joinCode) {
      if (!joinCode) setError('Enter a six-character code or paste your invite link.');
      return;
    }
    setJoining(true);
    setError('');
    router.push(`/join?room=${joinCode}`);
  };

  const toggle = (next: 'create' | 'join') => {
    setError('');
    setConfirmSwitch(false);
    setPanel(panel === next ? null : next);
  };

  return (
    <div className="entry">
      <div className="entry__head">
        <h1>Rooms run on talk, not typing</h1>
        <p className="entry__sub">Join a room or create one for your crew.</p>
      </div>
      <div aria-live="polite" className="meta" style={{ minHeight: '1.5em', textAlign: 'center' }}>
        {readyAnnounced && health === 'ok' ? 'Connected.' : ''}
      </div>

      {activeRoom && (
        <section className="card" aria-label="Active room">
          <h2>You&rsquo;re in room {activeRoom}</h2>
          <div className="stack">
            <a href={roomUrl(activeRoom)} className="btn btn--primary">
              Open room
            </a>
          </div>
        </section>
      )}

      {showWake && (
        <section className="card" role="status">
          <h2>Waking up the server</h2>
          <p className="meta" style={{ marginTop: 0 }}>
            Taalmel uses Render&rsquo;s free hosting, so the server goes to sleep when it&rsquo;s
            idle. Waking it up can take about a minute. You can enter details while you wait.
          </p>
          {gaveUp && (
            <div className="stack">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  startAt.current = Date.now();
                  setGaveUp(false);
                  void checkHealth();
                }}
              >
                Retry connection
              </button>
            </div>
          )}
        </section>
      )}

      <section className="card">
        <h2>Get started</h2>
        <div className="row">
          <button
            type="button"
            className="btn btn--primary"
            aria-expanded={panel === 'create'}
            onClick={() => toggle('create')}
          >
            Create a room
          </button>
          <button
            type="button"
            className="btn"
            aria-expanded={panel === 'join'}
            onClick={() => toggle('join')}
          >
            Join with code
          </button>
        </div>
      </section>

      {panel === 'create' && (
        <section className="card step" aria-label="Create a room">
          <h2>Create a room</h2>
          <label>
            Room name
            <input
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              placeholder="e.g. Main Gate Crew"
              maxLength={80}
              autoFocus
            />
          </label>
          <p className="meta">You listen in {profileLang}. Change it in Profile.</p>
          {activeRoom && !confirmSwitch && (
            <p className="meta" role="note">
              Joining a new room will leave your current room ({activeRoom}) on this browser.
            </p>
          )}
          <div className="stack">
            {activeRoom && !confirmSwitch ? (
              <>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!createReady}
                  onClick={create}
                >
                  Switch rooms
                </button>
                <button type="button" className="btn" onClick={() => toggle('create')}>
                  Stay here
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn--primary"
                disabled={!createReady}
                onClick={() => void create()}
              >
                {creating ? 'Creating…' : 'Create & join'}
              </button>
            )}
          </div>
          {error && (
            <p className="meta" role="alert">
              {error}
            </p>
          )}
        </section>
      )}

      {panel === 'join' && (
        <section className="card step" aria-label="Join a room">
          <h2>Join a room</h2>
          <label>
            Invite code or link
            <input
              value={joinInput}
              onChange={(e) => setJoinInput(e.target.value)}
              placeholder="e.g. K7P2QX or paste invite link"
              autoCapitalize="characters"
              autoFocus
            />
          </label>
          {preview && (
            <p className="meta" role="status">
              {preview.name} · {preview.memberCount}{' '}
              {preview.memberCount === 1 ? 'member' : 'members'} in the room
            </p>
          )}
          {previewState === 'checking' && <p className="meta">Checking code…</p>}
          {previewState === 'bad' && joinInput.trim() && (
            <p className="meta" role="alert">
              {joinCode
                ? 'Check code — that room was not found. The code stays editable.'
                : 'Enter a six-character code or paste your invite link.'}
            </p>
          )}
          <div className="stack">
            <button type="button" className="btn btn--primary" disabled={!joinReady} onClick={join}>
              {joining ? 'Joining…' : 'Continue to join'}
            </button>
          </div>
          {error && (
            <p className="meta" role="alert">
              {error}
            </p>
          )}
        </section>
      )}
      <p className="meta" style={{ textAlign: 'center', marginTop: 24 }}>
        Private by invite · No login · Works on any phone.
      </p>
    </div>
  );
}
