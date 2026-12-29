'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { Language, Member } from '@/lib/types';
import {
  loadProfile,
  loadSession,
  loadVoicePreset,
  rememberRoom,
  saveProfile,
  saveSession,
  uid,
} from '@/lib/profile';
import { transport } from '@/lib/transport';
import {
  apiErrorMessage,
  fetchGuestSessionMe,
  joinRoomAsGuest,
  pingHealth,
  type RoomPreview,
} from '@/lib/api';
import { extractRoomCode, roomUrl } from '@/lib/room-resolve';
import LanguagePicker, { LanguageStep, pickerLabel } from '@/components/LanguagePicker';
import { CharacterAvatar } from '@/components/Icons';

type Health = 'pending' | 'ok' | 'failed';

function JoinInner() {
  const router = useRouter();
  const params = useSearchParams();
  const rawCode = (params.get('room') || '').trim().toUpperCase();
  const code = extractRoomCode(rawCode) ?? rawCode;

  const [step, setStep] = useState<'language' | 'confirm'>('language');
  const [backTo, setBackTo] = useState(false);
  const [roomName, setRoomName] = useState(`Room ${code}`);
  const [memberCount, setMemberCount] = useState<number | null>(null);
  const [previewOk, setPreviewOk] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<Language | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [alreadyMember, setAlreadyMember] = useState(false);
  const [lockedLanguage, setLockedLanguage] = useState<Language | null>(null);
  const [switchFrom, setSwitchFrom] = useState<string | null>(null);
  const [confirmSwitch, setConfirmSwitch] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [health, setHealth] = useState<Health>('pending');
  const [slow, setSlow] = useState(false);
  const startAt = useRef(0);
  const pingRun = useRef(0);

  const checkHealth = useCallback(async () => {
    const run = ++pingRun.current;
    const slowTimer = window.setTimeout(() => {
      if (pingRun.current === run) setSlow(true);
    }, 2500);
    try {
      await pingHealth();
      if (pingRun.current !== run) return;
      setHealth('ok');
    } catch {
      if (pingRun.current !== run) return;
      if (Date.now() - startAt.current < 60_000) {
        window.setTimeout(() => {
          if (pingRun.current === run) void checkHealth();
        }, 4000);
      } else {
        setHealth('failed');
      }
    } finally {
      window.clearTimeout(slowTimer);
    }
  }, []);

  useEffect(() => {
    startAt.current = Date.now();
    void checkHealth();
    const profile = loadProfile();
    const existing = loadSession(code);
    const initial = existing?.member ?? profile;
    if (initial) {
      setName(initial.name);
      setLanguage(initial.language);
      // Returning guests land on the confirmation screen.
      if (existing) {
        setStep('confirm');
        setLockedLanguage(existing.member.language);
      }
    }

    return () => {
      pingRun.current += 1;
    };
  }, [code, checkHealth]);

  useEffect(() => {
    let active = true;
    setPreviewError('');
    setPreviewOk(false);
    setAlreadyMember(false);
    setSwitchFrom(null);
    setConfirmSwitch(false);
    // Preview starts immediately; a failed preview never enables submit.
    transport
      .previewRoom(code)
      .then((preview: RoomPreview) => {
        if (!active) return;
        setRoomName(preview.name);
        setMemberCount(preview.memberCount);
        setPreviewOk(true);
        setPreviewError('');
      })
      .catch((err: unknown) => {
        if (!active) return;
        setRoomName(`Room ${code}`);
        setPreviewOk(false);
        setPreviewError(apiErrorMessage(err));
      });
    // Already a member of this room? Offer Open room with the locked language.
    // A different active room? Warn before switching.
    fetchGuestSessionMe()
      .then((me) => {
        if (!active) return;
        if (!me.activeRoomCode) return;
        if (me.activeRoomCode === code) {
          setAlreadyMember(true);
          if (me.activeMembership) setLockedLanguage(me.activeMembership.language);
        } else {
          setSwitchFrom(me.activeRoomCode);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [code, attempt]);

  const nameValid = name.trim().length >= 1 && name.trim().length <= 80;
  const canSubmit = health === 'ok' && previewOk && nameValid && language !== null && !submitting;

  const enter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !language) {
      if (!extractRoomCode(rawCode))
        setError('Enter a six-character code or paste your invite link.');
      return;
    }
    if (switchFrom && !confirmSwitch) {
      setConfirmSwitch(true);
      return;
    }
    setSubmitting(true);
    setError('');

    const existing = loadSession(code);
    const voicePreset = loadVoicePreset();
    const member = {
      id: existing?.member.id ?? uid(),
      name: name.trim() || 'You',
      language,
      role: existing?.member.role ?? loadProfile()?.role ?? 'volunteer',
      ...(voicePreset ? { voicePreset } : {}),
    } as Member;

    try {
      let saved = await transport.join(code, member);
      const presetWanted = voicePreset ?? null;
      if (saved.name !== member.name || (saved.voicePreset ?? null) !== presetWanted) {
        saved = await transport.updateMember(code, {
          ...saved,
          name: member.name,
          ...(presetWanted ? { voicePreset: presetWanted } : {}),
        });
      }
      rememberRoom(code, roomName);
      saveProfile({ id: saved.id, name: saved.name, language: saved.language, role: saved.role });
      router.push(roomUrl(code));
    } catch (err) {
      setError(apiErrorMessage(err));
      setSubmitting(false);
    }
  };

  const showWake = health === 'failed' || (slow && health !== 'ok');

  const resume = async () => {
    setSubmitting(true);
    setError('');
    try {
      if (!loadSession(code)) {
        const current = await fetchGuestSessionMe();
        if (current.activeRoomCode !== code || !current.activeMembership) {
          throw new Error('Your active room changed. Return Home to continue.');
        }
        const { member, token } = await joinRoomAsGuest(code, current.activeMembership.language);
        if (!token) throw new Error('Could not restore the room session. Please retry.');
        saveSession(code, { member, token });
      }
      router.replace(roomUrl(code));
    } catch (err) {
      setError(apiErrorMessage(err));
      setSubmitting(false);
    }
  };

  if (alreadyMember) {
    return (
      <div className="entry">
        <p className="eyebrow">
          {code} · {memberCount !== null ? `${memberCount} in the room` : 'invite'}
        </p>
        <div className="entry__head">
          <h1>Join {roomName}</h1>
          <p className="entry__sub">
            You&rsquo;re already in this room
            {pickerLabel(lockedLanguage) !== 'Select a language'
              ? `, listening in ${pickerLabel(lockedLanguage)}`
              : ''}
            .
          </p>
        </div>
        <div className="stack">
          <button className="btn btn--primary" disabled={submitting} onClick={() => void resume()}>
            {submitting ? 'Opening…' : 'Open room'}
          </button>
          {error && <p role="alert">{error}</p>}
          <a href="/" className="btn">
            Back to Home
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="entry">
      <p className="eyebrow">{code} · preview</p>

      {showWake && (
        <section className="card" role="status">
          <h2>Waking up the server</h2>
          <p className="meta" style={{ marginTop: 0 }}>
            Taalmel uses Render&rsquo;s free hosting, so the server goes to sleep when it&rsquo;s
            idle. Waking it up can take about a minute. Your entries stay here.
          </p>
          {health === 'failed' && (
            <div className="stack">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  startAt.current = Date.now();
                  setHealth('pending');
                  setSlow(false);
                  setAttempt((n) => n + 1);
                  void checkHealth();
                }}
              >
                Retry connection
              </button>
            </div>
          )}
        </section>
      )}

      {step === 'language' && (
        <LanguageStep
          language={language}
          openPicker={() => setPickerOpen(true)}
          back={backTo}
          onNext={() => {
            setBackTo(false);
            setStep('confirm');
          }}
        />
      )}

      {step === 'confirm' && (
        <form onSubmit={(e) => void enter(e)} className={`step${backTo ? ' step--back' : ''}`}>
          <button
            type="button"
            className="linkbtn"
            onClick={() => {
              setBackTo(true);
              setStep('language');
            }}
          >
            ‹ Back
          </button>
          <div className="entry__head">
            <h1>Join {roomName}</h1>
            <p className="entry__sub">
              Code <strong>{code || '—'}</strong>
              {previewOk && memberCount !== null
                ? ` · ${memberCount} ${memberCount === 1 ? 'member' : 'members'} in the room`
                : previewError
                  ? ` · ${previewError}`
                  : ' · loading invite…'}
            </p>
            {previewError && (
              <button type="button" className="linkbtn" onClick={() => setAttempt((n) => n + 1)}>
                Retry invite
              </button>
            )}
          </div>
          <div className="card">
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
            <label>I listen in</label>
            <button type="button" className="picker-btn" onClick={() => setPickerOpen(true)}>
              {language && <CharacterAvatar kind={language} size={32} variant="other" />}
              <span lang={language ?? undefined}>{pickerLabel(language)}</span>
              <span className="picker-btn__chev" aria-hidden="true">
                ▾
              </span>
            </button>
            <p className="meta">
              Your listening language stays the same until you leave this room.
            </p>
            {switchFrom && !confirmSwitch && (
              <p className="meta" role="note">
                Joining {roomName} will leave your current room ({switchFrom}) on this browser.
              </p>
            )}
            <div className="stack">
              {switchFrom && !confirmSwitch ? (
                <>
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={!canSubmit}
                    onClick={() => setConfirmSwitch(true)}
                  >
                    Switch rooms
                  </button>
                  {switchFrom && (
                    <a href={roomUrl(switchFrom)} className="btn">
                      Stay here
                    </a>
                  )}
                </>
              ) : (
                <button type="submit" className="btn btn--primary" disabled={!canSubmit}>
                  {submitting ? 'Joining…' : 'Join as guest'}
                </button>
              )}
            </div>
            {error && (
              <p className="meta" role="alert">
                {error}
              </p>
            )}
            <p className="meta">
              Voice clips you send go to Sarvam for transcription and translation.
            </p>
          </div>
        </form>
      )}

      <LanguagePicker
        open={pickerOpen}
        selected={language}
        onSelect={(l) => setLanguage(l)}
        onClose={() => setPickerOpen(false)}
      />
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
