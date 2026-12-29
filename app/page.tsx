'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PlusIcon, UsersIcon } from '@/components/Icons';
import { LANGUAGE_NAMES } from '@/lib/types';
import { useRouter } from 'next/navigation';
import { loadProfile, rememberRoom } from '@/lib/profile';
import { transport } from '@/lib/transport';
import {
  apiErrorMessage,
  deleteRoom,
  fetchGuestSessionMe,
  listMyRooms,
  pingHealth,
  type MyRooms,
} from '@/lib/api';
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
  const [activeRoom, setActiveRoom] = useState<string | null>(null);
  const [myRooms, setMyRooms] = useState<MyRooms | null>(null);
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);
  const [deletingCode, setDeletingCode] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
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

  const loadMyRooms = useCallback(async () => {
    try {
      const rooms = await listMyRooms();
      setMyRooms({
        created: rooms.created ?? [],
        active: rooms.active ?? null,
        past: rooms.past ?? [],
      });
    } catch {
      setMyRooms(null);
    }
  }, []);

  useEffect(() => {
    const profile = loadProfile();
    if (!profile) {
      router.replace('/account');
      return;
    }
    setProfileLang(LANGUAGE_NAMES[profile.language]);
    setReady(true);
    startAt.current = Date.now();
    void checkHealth();
    void loadMyRooms();
    let active = true;
    fetchGuestSessionMe()
      .then((me) => {
        if (!active) return;
        setActiveRoom(me.activeRoomCode ?? null);
      })
      .catch(() => {
        if (active) setActiveRoom(null);
      });
    return () => {
      active = false;
      pingRun.current += 1;
      if (retryTimer.current) window.clearTimeout(retryTimer.current);
    };
  }, [router, checkHealth, loadMyRooms]);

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

  const confirmDelete = async (code: string) => {
    setDeletingCode(code);
    setDeleteError('');
    try {
      await deleteRoom(code);
      setConfirmDeleteCode(null);
      await loadMyRooms();
    } catch (err) {
      setDeleteError(apiErrorMessage(err));
    } finally {
      setDeletingCode(null);
    }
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
      {myRooms && myRooms.created.length > 0 && (
        <section className="my-rooms" aria-label="Created rooms">
          <h2>Created rooms</h2>
          <ul className="roomlist">
            {myRooms.created.map((room) => (
              <li key={room.code} className="card my-room">
                <div className="my-room__row">
                  <span className="my-room__info">
                    <strong>{room.name}</strong>
                    <span>{room.code}</span>
                  </span>
                  <span className="my-room__actions">
                    <a href={roomUrl(room.code)} className="btn btn--small">
                      Open
                    </a>
                    {confirmDeleteCode !== room.code && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--small my-room__delete"
                        aria-expanded={false}
                        onClick={() => {
                          setDeleteError('');
                          setConfirmDeleteCode(room.code);
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </span>
                </div>
                {confirmDeleteCode === room.code && (
                  <div className="my-room__confirm" role="group" aria-label="Confirm delete room">
                    <p>Delete permanently?</p>
                    <p className="meta">
                      Messages, audio, tasks and recaps in this room will be deleted and everyone
                      in it will be disconnected. This cannot be undone.
                    </p>
                    {deleteError && (
                      <p className="meta" role="alert">
                        {deleteError}
                      </p>
                    )}
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn--primary btn--small my-room__delete-confirm"
                        disabled={deletingCode === room.code}
                        onClick={() => void confirmDelete(room.code)}
                      >
                        {deletingCode === room.code ? 'Deleting…' : 'Confirm delete'}
                      </button>
                      <button
                        type="button"
                        className="btn btn--small"
                        disabled={deletingCode === room.code}
                        onClick={() => {
                          setConfirmDeleteCode(null);
                          setDeleteError('');
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {myRooms?.active && (
        <section className="my-rooms" aria-label="Active room">
          <h2>Active</h2>
          <ul className="roomlist">
            <li className="card my-room">
              <div className="my-room__row">
                <span className="my-room__info">
                  <strong>{myRooms.active.name}</strong>
                  <span>{myRooms.active.code}</span>
                </span>
                <span className="my-room__actions">
                  <a href={roomUrl(myRooms.active.code)} className="btn btn--small">
                    Open
                  </a>
                </span>
              </div>
            </li>
          </ul>
        </section>
      )}
      {myRooms && myRooms.past.length > 0 && (
        <section className="my-rooms" aria-label="Past rooms">
          <h2>Past rooms</h2>
          <ul className="roomlist">
            {myRooms.past.map((room) => (
              <li key={room.code} className="card my-room">
                <div className="my-room__row">
                  <span className="my-room__info">
                    <strong>{room.name}</strong>
                    <span>{room.code}</span>
                  </span>
                  <span className="my-room__actions">
                    <a href={`/join?room=${room.code}`} className="btn btn--small">
                      Rejoin
                    </a>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
