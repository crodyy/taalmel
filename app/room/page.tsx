'use client';

import { Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { Language, Member, Message, RoomState, Task } from '@/lib/types';
import { LANGUAGE_NAMES } from '@/lib/types';
import {
  canRequestSummary,
  initialSummaryUiState,
  summaryAudioButtonLabel,
  summaryHasRetry,
  summaryMeta,
  summaryLines,
  summaryUiReducer,
} from '@/lib/summary';
import { clearSession, loadAvatarVariant, loadSession } from '@/lib/profile';
import { transport, type ConnectionStatus } from '@/lib/transport';
import { PlaybackQueue, playbackKey } from '@/lib/playback';
import { ApiError, apiErrorMessage, fetchGuestSessionMe } from '@/lib/api';
import { roomUrl } from '@/lib/room-resolve';
import MessageItem from '@/components/MessageItem';
import TaskCard from '@/components/TaskCard';
import TalkBar from '@/components/TalkBar';
import { CharacterAvatar, MicIcon, PlayIcon } from '@/components/Icons';

function statusLabel(status: ConnectionStatus): string | null {
  if (status === 'connected') return null;
  if (status === 'connecting') return 'Connecting…';
  if (status === 'reconnecting') return 'Reconnecting…';
  return 'Disconnected';
}

function readFlag(key: string): boolean {
  try {
    return window.sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function readRecapPref(): 'en' | 'self' {
  try {
    return window.localStorage.getItem('taalmel:recapLanguage') === 'en' ? 'en' : 'self';
  } catch {
    return 'self';
  }
}

function loadPlayedKeys(code: string): Set<string> {
  try {
    const raw = window.sessionStorage.getItem(`taalmel:played:${code}`);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return new Set(
      Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [],
    );
  } catch {
    return new Set();
  }
}

function BareRoom() {
  const router = useRouter();
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    let live = true;
    fetchGuestSessionMe()
      .then((me) => {
        if (!live) return;
        if (me.activeRoomCode) {
          router.replace(roomUrl(me.activeRoomCode));
        } else {
          setChecked(true);
        }
      })
      .catch(() => {
        if (live) setChecked(true);
      });
    return () => {
      live = false;
    };
  }, [router]);
  if (!checked) return <p className="muted">Loading…</p>;
  return (
    <div>
      <h1>Room</h1>
      <p>No room joined</p>
      <p className="muted">
        <a href="/">Go to Home to create a channel or join one with an invite code.</a>
      </p>
    </div>
  );
}

function RoomInner() {
  const router = useRouter();
  const params = useSearchParams();
  const code = (params.get('room') || '').trim().toUpperCase();

  const [me, setMe] = useState<Member | null>(null);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [query, setQuery] = useState('');
  const [summaryState, dispatchSummary] = useReducer(summaryUiReducer, initialSummaryUiState);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const feedRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const audioUrlRef = useRef<string | null>(null);
  const summaryIdRef = useRef<string | null>(null);
  const summaryRequestRef = useRef(0);
  const audioRequestRef = useRef(0);
  const autoPlayRef = useRef(false);
  const mountedRef = useRef(true);
  const lastRevisionRef = useRef(-1);
  const [floorHolderId, setFloorHolderId] = useState<string | null>(null);
  const [renditionFailures, setRenditionFailures] = useState<
    { key: string; language: Language; messageId: string }[]
  >([]);
  const [audioEnabled, setAudioEnabled] = useState(() => readFlag('taalmel:audioEnabled'));
  const [meAvatarVariant] = useState(() => loadAvatarVariant());
  const [muted, setMuted] = useState(() => readFlag('taalmel:muted'));
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [recapPref, setRecapPref] = useState<'en' | 'self'>(() => readRecapPref());
  /** Set when this tab was evicted by a room switch in another tab: the new
   *  active code, or '' when the guest has no active room. Never auto-navigate. */
  const [switchedTo, setSwitchedTo] = useState<string | null>(null);
  const meRef = useRef<{ id: string; language: Language } | null>(null);
  const queueRef = useRef<PlaybackQueue | null>(null);
  const announcedKeysRef = useRef<Set<string>>(new Set());
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const [liveIds, setLiveIds] = useState<Set<string>>(new Set());
  const [showNew, setShowNew] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const autoAudioRef = useRef<HTMLAudioElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const firstFeedRun = useRef(true);
  const snapshotPhaseRef = useRef(true);
  const reconnectSnapshotRef = useRef(false);
  const playedKeysRef = useRef<Set<string>>(new Set());

  const persistPlayed = useCallback(
    (key: string) => {
      playedKeysRef.current.add(key);
      if (!code) return;
      try {
        window.sessionStorage.setItem(
          `taalmel:played:${code}`,
          JSON.stringify([...playedKeysRef.current]),
        );
      } catch {
        // sessionStorage unavailable; in-memory dedup still applies.
      }
    },
    [code],
  );

  /**
   * Autoplay feeding: snapshot/reconnect states only mark keys seen (no stale
   * burst); live states enqueue each new ready rendition in my language once.
   */
  const observeForPlayback = useCallback(
    (next: RoomState) => {
      const meNow = meRef.current;
      const queue = queueRef.current;
      if (meNow === null || queue === null || !code) return;
      const isSnapshot = snapshotPhaseRef.current || reconnectSnapshotRef.current;
      reconnectSnapshotRef.current = false;
      // Entrance runs once per newly arrived live message; history, reconnect
      // snapshots and translation updates never animate.
      if (isSnapshot) {
        for (const message of next.messages) seenMessageIdsRef.current.add(message.id);
        setLiveIds(new Set());
      } else {
        const fresh = new Set<string>();
        for (const message of next.messages) {
          if (!seenMessageIdsRef.current.has(message.id)) {
            seenMessageIdsRef.current.add(message.id);
            fresh.add(message.id);
          }
        }
        if (fresh.size > 0) setLiveIds(fresh);
      }
      for (const message of next.messages) {
        if (message.senderId === meNow.id) continue;
        const rendition = message.renditions.find(
          (r) => r.language === meNow.language && r.status === 'ready' && r.audioReady,
        );
        const key = playbackKey(code, message.id, meNow.language);
        const alreadyAnnounced = announcedKeysRef.current.has(key);
        if (!alreadyAnnounced) {
          announcedKeysRef.current.add(key);
          if (isSnapshot) {
            queue.markSeen(key);
            persistPlayed(key);
            continue;
          }
        }
        if (rendition !== undefined) {
          queue.enqueue({ key, messageId: message.id, language: meNow.language });
        }
      }
      if (snapshotPhaseRef.current) {
        snapshotPhaseRef.current = false;
      }
    },
    [code, persistPlayed],
  );

  /** Revision guard: drop states older than the last one applied; sync floor holder. */
  const applyState = useCallback(
    (next: RoomState) => {
      if (typeof next.revision === 'number') {
        if (next.revision < lastRevisionRef.current) return;
        lastRevisionRef.current = next.revision;
      }
      if (next.floor !== undefined) {
        setFloorHolderId(next.floor?.memberId ?? null);
      }
      setRoom(next);
      observeForPlayback(next);
    },
    [observeForPlayback],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      autoAudioRef.current?.pause();
      autoAudioRef.current = null;
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    audioUrlRef.current = summaryState.audioUrl;
  }, [summaryState.audioUrl]);

  useEffect(() => {
    if (!summaryState.audioUrl || !autoPlayRef.current) return;
    autoPlayRef.current = false;
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = 0;
    void audio.play().catch(() => {
      if (mountedRef.current) {
        dispatchSummary({
          type: 'audio-error',
          message: 'Could not play the summary audio. Press Retry audio to try again.',
        });
      }
    });
  }, [summaryState.audioUrl]);

  useEffect(() => {
    if (!code) {
      // Room tab with no room joined: render the empty state (below), no redirect.
      return;
    }
    const session = loadSession(code);
    if (!session) {
      router.replace(`/join?room=${code}`);
      return;
    }

    setMe(session.member);
    meRef.current = { id: session.member.id, language: session.member.language };
    announcedKeysRef.current = new Set();
    snapshotPhaseRef.current = true;
    reconnectSnapshotRef.current = false;
    playedKeysRef.current = loadPlayedKeys(code);
    const queue = new PlaybackQueue({
      seenKeys: playedKeysRef.current,
      play: async (item) => {
        setPlayingKey(item.key);
        try {
          const url = await transport.fetchAudioUrl(code, item.messageId, item.language);
          autoAudioRef.current?.pause();
          await new Promise<void>((resolve) => {
            const audio = new Audio(url);
            autoAudioRef.current = audio;
            const done = () => {
              if (autoAudioRef.current === audio) autoAudioRef.current = null;
              URL.revokeObjectURL(url);
              resolve();
            };
            audio.onended = done;
            audio.onerror = done;
            void audio.play().catch(done);
          });
          persistPlayed(item.key);
        } finally {
          setPlayingKey((current) => (current === item.key ? null : current));
        }
      },
    });
    queue.setEnabled(readFlag('taalmel:audioEnabled'));
    queue.setMuted(readFlag('taalmel:muted'));
    queueRef.current = queue;
    setRoom(null);
    setError('');
    setStatus('connecting');
    lastRevisionRef.current = -1;
    setFloorHolderId(null);
    setRenditionFailures([]);

    let active = true;
    let unsubscribe = () => {};

    void (async () => {
      try {
        const state = await transport.load(code);
        if (!active) return;
        applyState(state);
        unsubscribe = transport.subscribe(
          code,
          (next) => {
            if (!active) return;
            applyState(next);
          },
          {
            onStatus: (next) => {
              if (next === 'reconnecting') {
                reconnectSnapshotRef.current = true;
              }
              if (active) setStatus(next);
            },
            onFloor: (event) => {
              if (!active) return;
              if (event.revision > lastRevisionRef.current) {
                lastRevisionRef.current = event.revision;
              }
              if (event.kind === 'granted') {
                setFloorHolderId(event.memberId);
              } else {
                setFloorHolderId((prev) => (prev === event.memberId ? null : prev));
              }
            },
            onRenditionFailed: (event) => {
              if (!active) return;
              setRenditionFailures((prev) => [
                ...prev,
                {
                  key: `${event.messageId}:${event.language}:${prev.length}`,
                  language: event.language,
                  messageId: event.messageId,
                },
              ]);
            },
            onError: (message, errCode) => {
              if (!active) return;
              if (errCode === 'MEMBER_LEFT') {
                // This tab was evicted by a room switch in another tab.
                // Stop media, drop stale state, and offer — never force — the move.
                queueRef.current?.clear();
                queueRef.current?.pause();
                autoAudioRef.current?.pause();
                autoAudioRef.current = null;
                clearSession(code);
                setRoom(null);
                setMe(null);
                setFloorHolderId(null);
                setStatus('disconnected');
                void fetchGuestSessionMe()
                  .then((me) => {
                    if (!active) return;
                    setSwitchedTo(
                      me.activeRoomCode && me.activeRoomCode !== code ? me.activeRoomCode : '',
                    );
                  })
                  .catch(() => {
                    if (active) setSwitchedTo('');
                  });
                return;
              }
              if (errCode === 'UNAUTHENTICATED' || errCode === 'FORBIDDEN') {
                clearSession(code);
                router.replace(`/join?room=${code}`);
                return;
              }
              setError(message);
            },
          },
        );
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          clearSession(code);
          router.replace(`/join?room=${code}`);
          return;
        }
        setStatus('disconnected');
        setError(apiErrorMessage(err));
      }
    })();

    return () => {
      active = false;
      queueRef.current = null;
      unsubscribe();
    };
  }, [code, router, applyState]);

  const visibleMessages = useMemo(() => {
    if (!room) return [];
    const q = query.trim().toLowerCase();
    if (!q) return room.messages;
    return room.messages.filter(
      (m) =>
        m.sourceText.toLowerCase().includes(q) ||
        m.renditions.some((r) => r.text.toLowerCase().includes(q)),
    );
  }, [room, query]);

  useEffect(() => {
    if (firstFeedRun.current) {
      firstFeedRun.current = false;
      return;
    }
    // Follow incoming messages only near the bottom; otherwise offer New messages.
    const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 240;
    if (nearBottom) {
      window.scrollTo({
        top: document.body.scrollHeight,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
      setShowNew(false);
    } else {
      setShowNew(true);
    }
  }, [visibleMessages.length]);

  const peopleRef = useRef<HTMLDialogElement>(null);
  const tasksRef = useRef<HTMLDialogElement>(null);
  const tasks = useMemo(() => {
    if (!room || !me) return [];
    const visible = room.tasks.filter(
      (t) => t.status !== 'cancelled' && (t.status !== 'draft' || t.createdBy === me.id),
    );
    return visible.reverse();
  }, [room, me]);

  if (!code) {
    return <BareRoom />;
  }

  if (switchedTo !== null) {
    return (
      <div>
        <h1>Channel</h1>
        <section className="card" role="status">
          <p style={{ marginTop: 0 }}>
            {switchedTo
              ? `You joined room ${switchedTo} in another tab. This tab is no longer in room ${code}.`
              : `You left room ${code}. This tab is no longer in that channel.`}
          </p>
          <div className="stack">
            {switchedTo ? (
              <a href={roomUrl(switchedTo)} className="btn btn--primary">
                Open room {switchedTo}
              </a>
            ) : null}
            <a href="/" className="btn">
              Back to Home
            </a>
          </div>
        </section>
      </div>
    );
  }

  if (!me) return <p className="muted">Loading channel…</p>;

  if (!room) {
    return (
      <div>
        <h1>Channel</h1>
        {error ? (
          <>
            <p className="muted" role="alert">
              {error}
            </p>
            <a href={`/join?room=${code}`}>Back to join</a>
          </>
        ) : (
          <p className="muted">Loading channel…</p>
        )}
      </div>
    );
  }

  const clearSummary = () => {
    summaryRequestRef.current += 1;
    audioRequestRef.current += 1;
    autoPlayRef.current = false;
    summaryIdRef.current = null;
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    dispatchSummary({ type: 'reset' });
  };

  const leave = async () => {
    setLeaving(true);
    setError('');
    try {
      await transport.leave(code, me.id);
      router.push('/');
    } catch (err) {
      setError(apiErrorMessage(err));
      setLeaving(false);
    }
  };

  const copyInvite = async () => {
    const link = `${window.location.origin}/join?room=${code}`;
    setInviteLink(link);
    try {
      await navigator.clipboard.writeText(link);
      setInviteCopied(true);
    } catch {
      // Copying failed: the selectable link below stays visible.
      setInviteCopied(false);
    }
  };

  const scrollFeedBottom = () => {
    window.scrollTo({
      top: document.body.scrollHeight,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
    setShowNew(false);
  };

  const createTaskFrom = (message: Message) => {
    void transport
      .createTask(code, {
        sourceMessageId: message.id,
        action: 'Volunteers needed',
        location: /gate/i.test(message.sourceText) ? 'Main gate' : '',
        headcount: 2,
      })
      .then((state) => {
        applyState(state);
        tasksRef.current?.showModal();
      })
      .catch((err) => setError(apiErrorMessage(err)));
  };

  const runCatchup = async () => {
    if (!canRequestSummary(summaryState)) return;
    const requestId = summaryRequestRef.current + 1;
    summaryRequestRef.current = requestId;
    dispatchSummary({ type: 'request-start' });
    try {
      const result = await transport.summarize(code, recapPref);
      if (!mountedRef.current || requestId !== summaryRequestRef.current) return;
      const sameSummary = summaryIdRef.current === result.summaryId;
      if (!sameSummary) {
        audioRequestRef.current += 1;
        autoPlayRef.current = false;
        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current);
          audioUrlRef.current = null;
        }
      }
      summaryIdRef.current = result.summaryId;
      dispatchSummary({ type: 'request-success', summary: result });
    } catch (err) {
      if (!mountedRef.current || requestId !== summaryRequestRef.current) return;
      dispatchSummary({ type: 'request-error', message: apiErrorMessage(err) });
    }
  };

  const playSummary = async () => {
    const summary = summaryState.summary;
    if (!summary || summaryState.audioLoading) return;

    if (summaryState.audioUrl) {
      const audio = audioRef.current;
      if (!audio) return;
      audio.currentTime = 0;
      try {
        await audio.play();
      } catch {
        dispatchSummary({
          type: 'audio-error',
          message: 'Could not play the summary audio. Press Retry audio to try again.',
        });
      }
      return;
    }

    const requestId = audioRequestRef.current + 1;
    audioRequestRef.current = requestId;
    dispatchSummary({ type: 'audio-start' });
    try {
      const blob = await transport.fetchSummaryAudio(code, summary.summaryId);
      if (
        !mountedRef.current ||
        requestId !== audioRequestRef.current ||
        summaryIdRef.current !== summary.summaryId
      ) {
        return;
      }
      const url = URL.createObjectURL(blob);
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
      audioUrlRef.current = url;
      autoPlayRef.current = true;
      dispatchSummary({ type: 'audio-success', audioUrl: url });
    } catch (err) {
      if (!mountedRef.current || requestId !== audioRequestRef.current) return;
      dispatchSummary({ type: 'audio-error', message: apiErrorMessage(err) });
    }
  };

  const connectionNote = statusLabel(status);

  const enableAudio = () => {
    setAudioEnabled(true);
    try {
      window.sessionStorage.setItem('taalmel:audioEnabled', '1');
    } catch {
      // ignore storage failures
    }
    queueRef.current?.setEnabled(true);
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    try {
      window.sessionStorage.setItem('taalmel:muted', next ? '1' : '0');
    } catch {
      // ignore storage failures
    }
    if (next) {
      // Mute silences current automatic playback and stops advancement.
      autoAudioRef.current?.pause();
      autoAudioRef.current = null;
      queueRef.current?.pause();
    }
    queueRef.current?.setMuted(next);
    if (!next) queueRef.current?.resume();
  };

  const changeRecapPref = (pref: 'en' | 'self') => {
    if (pref === recapPref) return;
    setRecapPref(pref);
    try {
      window.localStorage.setItem('taalmel:recapLanguage', pref);
    } catch {
      // ignore storage failures
    }
    // A new recap language has a different summary cache key.
    clearSummary();
  };

  const taskCard = (activeTask: Task) => (
    <TaskCard
      key={activeTask.id}
      task={activeTask}
      members={room.members}
      me={me}
      onUpdate={(t) => {
        void transport
          .updateTask(code, t)
          .then(applyState)
          .catch((err) => setError(apiErrorMessage(err)));
      }}
      onRespond={(action) => {
        void transport
          .respond(code, activeTask.id, me.id, action)
          .then(applyState)
          .catch((err) => setError(apiErrorMessage(err)));
      }}
    />
  );

  const floorHolder = floorHolderId
    ? (room.members.find((m) => m.id === floorHolderId) ?? null)
    : null;

  const membersCard = (
    <section className="members-card" aria-label="People">
      <h2>People</h2>
      <ul className="members">
        {room.members.map((m) => {
          const speaking = m.id === floorHolderId;
          return (
            <li key={m.id}>
              <span
                style={{
                  display: 'inline-flex',
                  borderRadius: '50%',
                  flex: 'none',
                  boxShadow: speaking ? '0 0 0 3px var(--accent)' : undefined,
                  transition: 'box-shadow 0.12s ease',
                }}
              >
                <CharacterAvatar
                  kind={m.language}
                  variant={m.id === me.id ? meAvatarVariant : 'other'}
                  size={42}
                />
              </span>
              <span className="who">
                <strong>
                  {m.name}
                  {m.id === me.id ? ' (you)' : ''}
                </strong>
                <span className="muted">
                  {LANGUAGE_NAMES[m.language]}
                  {speaking && (
                    <span style={{ color: 'var(--accent)', fontWeight: 600 }}> · speaking</span>
                  )}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <div className="room-shell">
      <aside className="room-panel" aria-label="Room">
        <div className="room-title">
          <h1>{room.name}</h1>
          <button
            className="invite-icon"
            aria-label="Copy invite"
            title="Copy invite"
            onClick={() => void copyInvite()}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M10 13a5 5 0 0 0 7 .1l3-3a5 5 0 0 0-7-7L11 5M14 11a5 5 0 0 0-7-.1l-3 3a5 5 0 0 0 7 7L13 19" />
            </svg>
          </button>
          <button
            className="room-faces"
            aria-label={`People (${room.members.length})`}
            onClick={() => peopleRef.current?.showModal()}
          >
            {room.members.slice(0, 3).map((m) => (
              <CharacterAvatar
                key={m.id}
                kind={m.language}
                variant={m.id === me.id ? meAvatarVariant : 'other'}
                size={34}
              />
            ))}
            {room.members.length > 3 && <span>+{room.members.length - 3}</span>}
          </button>
        </div>
        <p className="muted">
          {code}
          <br />
          Listening in {LANGUAGE_NAMES[me.language]}
        </p>
        <button className="btn room-tasks" onClick={() => tasksRef.current?.showModal()}>
          Tasks ({tasks.filter((t) => t.status !== 'closed').length})
        </button>
        <div className="searchbox" style={{ marginTop: 14 }}>
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search messages"
            aria-label="Search messages"
          />
          {query && (
            <button type="button" className="linkbtn" onClick={() => setQuery('')}>
              Clear search
            </button>
          )}
        </div>

        <div className="room__head">
          <div className="row">
            {!audioEnabled && (
              <button type="button" className="btn btn--primary btn--small" onClick={enableAudio}>
                Enable audio
              </button>
            )}
            <button
              type="button"
              className="btn btn--ghost btn--small"
              aria-pressed={muted}
              onClick={toggleMute}
            >
              {muted ? 'Unmute' : 'Mute'}
            </button>
            <details className="roommenu">
              <summary className="btn btn--ghost btn--small" aria-label="Room menu">
                •••
              </summary>
              <div className="roommenu__panel" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.currentTarget.closest('details')?.removeAttribute('open');
                    void copyInvite();
                  }}
                >
                  Copy invite
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.currentTarget.closest('details')?.removeAttribute('open');
                    searchRef.current?.focus();
                  }}
                >
                  Search messages
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.currentTarget.closest('details')?.removeAttribute('open');
                    peopleRef.current?.showModal();
                  }}
                >
                  People
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.currentTarget.closest('details')?.removeAttribute('open');
                    tasksRef.current?.showModal();
                  }}
                >
                  Requests
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={leaving}
                  onClick={(e) => {
                    e.currentTarget.closest('details')?.removeAttribute('open');
                    void leave();
                  }}
                >
                  {leaving ? 'Leaving…' : 'Leave room'}
                </button>
              </div>
            </details>
          </div>
          {inviteLink && (
            <p className="muted" role="status" style={{ flexBasis: '100%', marginTop: 8 }}>
              {inviteCopied ? (
                'Invite link copied.'
              ) : (
                <>
                  Copying failed — share this link: <a href={inviteLink}>{inviteLink}</a>
                </>
              )}
            </p>
          )}
        </div>

        <details className="room-recap">
          <summary>Catch me up</summary>
          {me.language !== 'en' && (
            <div className="row" role="group" aria-label="Recap language" style={{ marginTop: 12 }}>
              <button
                type="button"
                className={`btn btn--small ${recapPref === 'en' ? 'btn--primary' : 'btn--ghost'}`}
                aria-pressed={recapPref === 'en'}
                onClick={() => changeRecapPref('en')}
              >
                English recap
              </button>
              <button
                type="button"
                className={`btn btn--small ${recapPref === 'self' ? 'btn--primary' : 'btn--ghost'}`}
                aria-pressed={recapPref === 'self'}
                onClick={() => changeRecapPref('self')}
              >
                {LANGUAGE_NAMES[me.language]} recap
              </button>
            </div>
          )}
          <button
            type="button"
            className="catchup"
            disabled={summaryState.loading}
            onClick={() => void runCatchup()}
          >
            {summaryState.loading
              ? 'Summarising the last 30 minutes…'
              : 'Catch me up on the last 30 minutes'}
          </button>
          {summaryState.error && (
            <p className="catchup__error" role="alert">
              {summaryState.error}
            </p>
          )}
          {summaryState.summary &&
            (() => {
              const summary = summaryState.summary;
              const meta = summaryMeta(summary, LANGUAGE_NAMES[summary.language as Language]);
              return (
                <section className="summary-card" aria-label="Catch-up summary" aria-live="polite">
                  <header className="summary-card__head">
                    <div>
                      <p className="task__label">Catch-up · last {summary.windowMinutes} minutes</p>
                      <p className="summary-card__meta muted">
                        {meta.languageLabel} · {meta.sourceCountLabel} · {meta.cacheLabel}
                        {summary.language === 'en' && me.language !== 'en' && recapPref === 'self'
                          ? ' · Showing English recap'
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn--primary btn--small icontext"
                      disabled={summaryState.audioLoading}
                      onClick={() => void playSummary()}
                    >
                      <PlayIcon width={13} height={13} /> {summaryAudioButtonLabel(summaryState)}
                    </button>
                  </header>

                  <div className="summary-card__text">
                    {summaryLines(summary.text).map((line, index) =>
                      line.length === 0 ? (
                        <span key={index} className="summary-card__gap" aria-hidden />
                      ) : index === 0 ? (
                        <h2 key={index} className="summary-card__title">
                          {line}
                        </h2>
                      ) : (
                        <p key={index}>{line}</p>
                      ),
                    )}
                  </div>

                  {summaryState.audioUrl && (
                    <audio
                      ref={audioRef}
                      className="summary-card__audio"
                      controls
                      src={summaryState.audioUrl}
                      onPlay={() => queueRef.current?.pause()}
                      onPause={() => queueRef.current?.resume()}
                      onEnded={() => queueRef.current?.resume()}
                    />
                  )}
                  {summaryState.audioError && (
                    <p className="catchup__error" role="alert">
                      {summaryState.audioError}{' '}
                      {summaryHasRetry(summaryState) && (
                        <button
                          type="button"
                          className="linkbtn"
                          onClick={() => void playSummary()}
                        >
                          Retry audio
                        </button>
                      )}
                    </p>
                  )}
                </section>
              );
            })()}
        </details>
      </aside>
      <div className="room-main">
        {(connectionNote || error) && (
          <p className="muted" role={error ? 'alert' : 'status'}>
            {error || connectionNote}
          </p>
        )}

        {floorHolder && (
          <p
            role="status"
            style={{
              marginTop: 10,
              marginBottom: 0,
              color: 'var(--accent)',
              fontWeight: 600,
            }}
          >
            {floorHolder.id === me.id ? 'You are' : `${floorHolder.name} is`} speaking
          </p>
        )}

        {renditionFailures.map((failure) => (
          <p
            key={failure.key}
            role="alert"
            style={{
              marginTop: 10,
              marginBottom: 0,
              color: 'var(--accent)',
              fontWeight: 600,
            }}
          >
            Translation to {LANGUAGE_NAMES[failure.language] ?? failure.language} failed — listeners
            see the original text.{' '}
            <button
              type="button"
              className="linkbtn"
              onClick={() =>
                setRenditionFailures((prev) => prev.filter((f) => f.key !== failure.key))
              }
            >
              Dismiss
            </button>
          </p>
        ))}

        <div className="feed" ref={feedRef}>
          {visibleMessages.length === 0 ? (
            <div className="empty">
              <p>
                <MicIcon width={30} height={30} />
              </p>
              {query ? (
                <>
                  <p>No messages match your search.</p>
                  <button type="button" className="btn" onClick={() => setQuery('')}>
                    Clear search
                  </button>
                </>
              ) : (
                <p>Hold to talk or type a message.</p>
              )}
            </div>
          ) : (
            visibleMessages.map((m) => (
              <MessageItem
                key={m.id}
                message={m}
                members={room.members}
                me={me}
                live={liveIds.has(m.id)}
                onCreateTask={createTaskFrom}
                resolveAudioUrl={(msg, kind) => transport.fetchAudioUrl(code, msg.id, kind)}
                isPlaying={playingKey === playbackKey(code, m.id, me.language)}
                playingLabel={`Playing in ${LANGUAGE_NAMES[me.language]}`}
                meAvatarVariant={meAvatarVariant}
                onManualPlayStart={() => queueRef.current?.pause()}
                onManualPlayEnd={() => queueRef.current?.resume()}
              />
            ))
          )}
        </div>
        {showNew && visibleMessages.length > 0 && (
          <div className="row" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn btn--small" onClick={scrollFeedBottom}>
              New messages
            </button>
          </div>
        )}

        <TalkBar
          roomCode={code}
          members={room.members}
          listeningLanguage={LANGUAGE_NAMES[me.language]}
          onRecordingChange={(rec) => {
            if (rec) queueRef.current?.pause();
            else queueRef.current?.resume();
          }}
          onSendText={(text) => {
            void transport
              .sendMessage(code, me, { text })
              .then(applyState)
              .catch((err) => setError(apiErrorMessage(err)));
          }}
          onSendVoice={async (audio, duration, meta) => {
            // No catch here: TalkBar owns retry (same clientId, fresh floor token).
            const state = await transport.sendMessage(code, me, {
              audio,
              duration,
              clientId: meta.clientId,
              turnToken: meta.turnToken,
            });
            applyState(state);
          }}
        />
      </div>

      <dialog ref={peopleRef} className="room-dialog" aria-label="People">
        <form method="dialog">
          <button className="btn">Close</button>
        </form>
        {membersCard}
      </dialog>
      <dialog ref={tasksRef} className="room-dialog" aria-label="Tasks">
        <form method="dialog">
          <h2>Tasks</h2>
          <button className="btn">Close</button>
        </form>
        {error && <p role="alert">{error}</p>}
        {tasks.length ? tasks.map(taskCard) : <p>No open tasks.</p>}
      </dialog>
    </div>
  );
}

export default function RoomPage() {
  return (
    <Suspense fallback={<p className="muted">Loading…</p>}>
      <RoomInner />
    </Suspense>
  );
}
