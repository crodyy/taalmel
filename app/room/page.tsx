'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { Language, Member, Message, RoomState, Task } from '@/lib/types';
import { LANGUAGES, LANGUAGE_NAMES } from '@/lib/types';
import { clearSession, loadRecentRooms, loadSession, uid } from '@/lib/profile';
import { transport, type ConnectionStatus } from '@/lib/transport';
import { ApiError, apiErrorMessage } from '@/lib/api';
import MessageItem from '@/components/MessageItem';
import TaskCard from '@/components/TaskCard';
import TalkBar from '@/components/TalkBar';
import { CharacterAvatar, MicIcon } from '@/components/Icons';

function statusLabel(status: ConnectionStatus): string | null {
  if (status === 'connected') return null;
  if (status === 'connecting') return 'Connecting…';
  if (status === 'reconnecting') return 'Reconnecting…';
  return 'Disconnected';
}

function RoomInner() {
  const router = useRouter();
  const params = useSearchParams();
  const code = (params.get('room') || '').trim().toUpperCase();

  const [me, setMe] = useState<Member | null>(null);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [query, setQuery] = useState('');
  const [catchup, setCatchup] = useState('');
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const feedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!code) {
      router.replace('/');
      return;
    }
    const session = loadSession(code);
    if (!session) {
      router.replace(`/join?room=${code}`);
      return;
    }

    setMe(session.member);
    setRoom(null);
    setError('');
    setStatus('connecting');

    let active = true;
    let unsubscribe = () => {};

    void (async () => {
      try {
        const state = await transport.load(code);
        if (!active) return;
        setRoom(state);
        unsubscribe = transport.subscribe(
          code,
          (next) => {
            if (!active) return;
            setRoom(next);
          },
          {
            onStatus: (next) => {
              if (active) setStatus(next);
            },
            onError: (message, errCode) => {
              if (!active) return;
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
      unsubscribe();
    };
  }, [code, router]);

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

  const changeLanguage = async (language: Language) => {
    const previous = me;
    const updated = { ...me, language };
    setMe(updated);
    setError('');
    try {
      const saved = await transport.updateMember(code, updated);
      setMe(saved);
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
      .updateTask(code, {
        id: uid(),
        sourceMessageId: message.id,
        createdBy: me.id,
        action: 'Volunteers needed',
        location: /gate/i.test(message.sourceText) ? 'Main gate' : '',
        headcount: 2,
        status: 'draft',
        responses: [],
      })
      .then(setRoom)
      .catch((err) => setError(apiErrorMessage(err)));
  };

  const runCatchup = () => {
    if (room.messages.length === 0) {
      setCatchup('No messages yet to summarise.');
      return;
    }
    const last = room.messages.slice(-3);
    setCatchup(
      `Last ${last.length} message${last.length === 1 ? '' : 's'}: ` +
        last.map((m) => m.sourceText || '(voice message)').join(' · '),
    );
  };

  const recent = loadRecentRooms();
  const connectionNote = statusLabel(status);

  const taskCard = activeTask ? (
    <TaskCard
      task={activeTask}
      members={room.members}
      me={me}
      onUpdate={(t) => {
        void transport
          .updateTask(code, t)
          .then(setRoom)
          .catch((err) => setError(apiErrorMessage(err)));
      }}
      onRespond={(action) => {
        void transport
          .respond(code, activeTask.id, me.id, action)
          .then(setRoom)
          .catch((err) => setError(apiErrorMessage(err)));
      }}
    />
  ) : null;

  const membersCard = (
    <section className="members-card" aria-label="In this channel">
      <h2>In this channel</h2>
      <ul className="members">
        {room.members.map((m) => (
          <li key={m.id}>
            <CharacterAvatar kind={m.language} size={42} />
            <span className="who">
              <strong>
                {m.name}
                {m.id === me.id ? ' (you)' : ''}
              </strong>
              <span className="muted">{LANGUAGE_NAMES[m.language]}</span>
            </span>
          </li>
        ))}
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
          {recent.map((r) => (
            <li key={r.code}>
              <a href={`/room?room=${r.code}`} aria-current={r.code === code ? 'page' : undefined}>
                {r.name}
              </a>
            </li>
          ))}
          {!recent.some((r) => r.code === code) && (
            <li>
              <a href={`/room?room=${code}`} aria-current="page">
                {room.name}
              </a>
            </li>
          )}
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

        <div className="searchbox" style={{ marginTop: 14 }}>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search messages"
            aria-label="Search messages"
          />
        </div>

        <button type="button" className="catchup" onClick={runCatchup}>
          Catch me up on the last 30 minutes
        </button>
        {catchup && (
          <p className="catchup__note" role="status">
            {catchup}
          </p>
        )}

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
              />
            ))
          )}
        </div>

        <TalkBar
          listeningLanguage={LANGUAGE_NAMES[me.language]}
          onSendText={(text) => {
            void transport
              .sendMessage(code, me, { text })
              .then(setRoom)
              .catch((err) => setError(apiErrorMessage(err)));
          }}
          onSendVoice={(audio, duration) => {
            void transport
              .sendMessage(code, me, { audio, duration })
              .then(setRoom)
              .catch((err) => setError(apiErrorMessage(err)));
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
