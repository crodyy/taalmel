'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PlusIcon, UsersIcon } from '@/components/Icons';
import { LANGUAGE_NAMES } from '@/lib/types';
import { useRouter } from 'next/navigation';
import { loadProfile, loadRecentRooms, rememberRoom } from '@/lib/profile';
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
  const [activeName, setActiveName] = useState('');
  const [activeRoom, setActiveRoom] = useState<string | null>(null);
  const [recentRooms, setRecentRooms] = useState<{ code: string; name: string }[]>([]);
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
    setProfileLang(LANGUAGE_NAMES[profile.language]);
    setRecentRooms(loadRecentRooms());
    setReady(true);
    startAt.current = Date.now();
    void checkHealth();
    let active = true;
    fetchGuestSessionMe()
      .then((me) => {
        if (!active) return;
        setActiveRoom(me.activeRoomCode ?? null);
        if (me.activeRoomCode)
          setActiveName(loadRecentRooms().find((r) => r.code === me.activeRoomCode)?.name ?? '');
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
      <h1>Rooms</h1>
      <div className="tiles">
        <button
          className="tile"
          aria-expanded={panel === 'create'}
          onClick={() => toggle('create')}
        >
          <PlusIcon width={36} height={36} />
          <span className="tile__label">Create a room</span>
        </button>
        <button className="tile" aria-expanded={panel === 'join'} onClick={() => toggle('join')}>
          <UsersIcon width={36} height={36} />
          <span className="tile__label">Join a room</span>
        </button>
      </div>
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
      {activeRoom && (
        <section className="active-room">
          <h2>Active room</h2>
          <a href={roomUrl(activeRoom)} className="card">
            <strong>{activeName || 'Open room'}</strong>
            <span>{activeRoom}</span>
          </a>
        </section>
      )}
      {recentRooms.length > 0 && (
        <section className="recent-rooms" aria-label="Recent rooms">
          <h2>Recent rooms</h2>
          <ul className="roomlist">
            {recentRooms.map((room) => (
              <li key={room.code}>
                <a href={roomUrl(room.code)}>
                  <strong>{room.name}</strong>
                  <span>{room.code}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
