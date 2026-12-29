'use client';

import { Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { Language, Member, Message, RoomState, Task } from '@/lib/types';
import { LANGUAGES, LANGUAGE_NAMES } from '@/lib/types';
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
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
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
  const snapshotPhaseRef = useRef(true);
  const reconnectSnapshotRef = useRef(false);
  const playedKeysRef = useRef<Set<string>>(new Set());

  const persistPlayed = useCallback((key: string) => {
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
  }, [code]);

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
  const applyState = useCallback((next: RoomState) => {
    if (typeof next.revision === 'number') {
      if (next.revision < lastRevisionRef.current) return;
      lastRevisionRef.current = next.revision;
    }
    if (next.floor !== undefined) {
      setFloorHolderId(next.floor?.memberId ?? null);
    }
    setRoom(next);
    observeForPlayback(next);
  }, [observeForPlayback]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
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
          await new Promise<void>((resolve) => {
            const audio = new Audio(url);
            audio.onended = () => resolve();
            audio.onerror = () => resolve();
            void audio.play().catch(() => resolve());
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
                clearSession(code);
                setRoom(null);
                setMe(null);
                setFloorHolderId(null);
                setStatus('disconnected');
                void fetchGuestSessionMe()
                  .then((me) => {
                    if (!active) return;
                    setSwitchedTo(me.activeRoomCode && me.activeRoomCode !== code ? me.activeRoomCode : '');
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
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: 'smooth' });
  }, [visibleMessages.length]);

  const activeTask = useMemo<Task | undefined>(() => {
    if (!room || !me) return undefined;
    const visible = room.tasks.filter(
      (t) => t.status !== 'cancelled' && (t.status !== 'draft' || t.createdBy === me.id),
    );
    return visible[visible.length - 1];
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

  const changeLanguage = async (language: Language) => {
    const previous = me;
    const updated = { ...me, language };
    setMe(updated);
    setError('');
    try {
      const saved = await transport.updateMember(code, updated);
      setMe(saved);
      // A new listening language has a different summary cache key, so the
      // summary and its audio are discarded after the profile update lands.
      clearSummary();
    } catch (err) {
      setMe(previous);
      setError(apiErrorMessage(err));
    }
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

  const createTaskFrom = (message: Message) => {
    void transport
      .createTask(code, {
        sourceMessageId: message.id,
        action: 'Volunteers needed',
        location: /gate/i.test(message.sourceText) ? 'Main gate' : '',
        headcount: 2,
      })
      .then(applyState)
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
    queueRef.current?.setMuted(next);
  };

  const changeRecapPref = (pref: 'en' | 'self') => {
    setRecapPref(pref);
    try {
      window.localStorage.setItem('taalmel:recapLanguage', pref);
    } catch {
      // ignore storage failures
    }
  };

  const taskCard = activeTask ? (
    <TaskCard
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
  ) : null;

  const floorHolder = floorHolderId
    ? room.members.find((m) => m.id === floorHolderId) ?? null
    : null;

  const membersCard = (
    <section className="members-card" aria-label="In this channel">
      <h2>In this channel</h2>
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
      <aside className="sidebar" aria-label="Channels">
        <a className="sidebar__brand" href="/">
          Taalmel
        </a>
        <ul className="channelnav">
          <li>
            <a href={`/room?room=${code}`} aria-current="page">
              {room.name}
            </a>
          </li>
        </ul>
      </aside>

      <div className="room-main">
        <div className="room__head">
          <div>
            <h1>{room.name}</h1>
            <span className="muted">
              {code} · {me.name} · listening in {LANGUAGE_NAMES[me.language]}
            </span>
          </div>
          <div className="row" style={{ marginTop: 0 }}>
            <label style={{ margin: 0, fontWeight: 400 }}>
              <span className="muted">I listen in</span>{' '}
              <select
                value={me.language}
                onChange={(e) => void changeLanguage(e.target.value as Language)}
                style={{
                  width: 'auto',
                  display: 'inline-block',
                  marginTop: 0,
                  padding: '7px 10px',
                }}
                aria-label="Listening language"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            {!audioEnabled && (
              <button
                type="button"
                className="btn btn--primary btn--small"
                onClick={enableAudio}
              >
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
            <button
              type="button"
              className="btn btn--ghost btn--small"
              disabled={leaving}
              onClick={() => void leave()}
            >
              {leaving ? 'Leaving…' : 'Leave'}
            </button>
          </div>
        </div>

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
              onClick={() => setRenditionFailures((prev) => prev.filter((f) => f.key !== failure.key))}
            >
              Dismiss
            </button>
          </p>
        ))}

        <div className="searchbox" style={{ marginTop: 14 }}>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search messages"
            aria-label="Search messages"
          />
        </div>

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
        {summaryState.summary && (() => {
          const summary = summaryState.summary;
          const meta = summaryMeta(summary, LANGUAGE_NAMES[summary.language as Language]);
          return (
            <section className="summary-card" aria-label="Catch-up summary" aria-live="polite">
              <header className="summary-card__head">
                <div>
                  <p className="task__label">
                    Catch-up · last {summary.windowMinutes} minutes
                  </p>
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
                  <PlayIcon width={13} height={13} />{' '}
                  {summaryAudioButtonLabel(summaryState)}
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

        <div className="members-mobile">{membersCard}</div>

        {/* task + members stack here on phones; on wide screens they also appear in the right rail via CSS order of .room-shell children */}
        <div className="room-main__task">{taskCard}</div>

        <div className="feed" ref={feedRef}>
          {visibleMessages.length === 0 ? (
            <div className="empty">
              <p>
                <MicIcon width={30} height={30} />
              </p>
              <p>{query ? 'No messages match your search.' : 'No messages yet.'}</p>
              <p>Hold the talk button and say: “Main gate pe do volunteers chahiye”.</p>
            </div>
          ) : (
            visibleMessages.map((m) => (
              <MessageItem
                key={m.id}
                message={m}
                members={room.members}
                me={me}
                onCreateTask={createTaskFrom}
                resolveAudioUrl={(msg, kind) => transport.fetchAudioUrl(code, msg.id, kind)}
                isPlaying={playingKey === playbackKey(code, m.id, me.language)}
                meAvatarVariant={meAvatarVariant}
                onManualPlayStart={() => queueRef.current?.pause()}
                onManualPlayEnd={() => queueRef.current?.resume()}
              />
            ))
          )}
        </div>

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

      <aside className="rightrail" aria-label="Task and members">
        {/* On phones the task card also renders in the main column; the rail duplicates it on wide screens only via CSS below */}
        <div className="rightrail__task">{taskCard}</div>
        {membersCard}
      </aside>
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
