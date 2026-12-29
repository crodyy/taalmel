'use client';

import { useEffect, useRef, useState } from 'react';
import { LANGUAGES, LANGUAGE_NAMES, type Language, type Member, type Role } from '@/lib/types';
import {
  loadAvatarVariant,
  loadProfile,
  loadRecapLanguage,
  loadSession,
  loadVoicePreset,
  saveAvatarVariant,
  saveProfile,
  saveRecapLanguage,
  saveVoicePreset,
  uid,
  type AvatarVariant,
  type RecapLanguage,
  type VoicePreset,
} from '@/lib/profile';
import { fetchGuestSessionMe, previewVoiceAudio } from '@/lib/api';
import { transport } from '@/lib/transport';
import { speak } from '@/components/MessageItem';
import { CharacterAvatar, MicIcon, VolumeIcon } from '@/components/Icons';
import LanguagePicker, { LanguageStep, pickerLabel } from '@/components/LanguagePicker';
import { GREETINGS, nativeName, shortGreeting } from '@/lib/greetings';
import {
  copyCrewCardImage,
  createCrewCardPngCache,
  downloadPng,
  exportCrewCardPng,
  shareCrewCardImage,
  type CrewCardPngCache,
  type ShareCardOutcome,
} from '@/lib/shareCard';

type View = 'language' | 'name' | 'portrait' | 'overview' | 'edit' | 'voice' | 'sound';

export default function AccountPage() {
  const [view, setView] = useState<View | null>(null);
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<Language>('hi');
  const [role, setRole] = useState<Role>('volunteer');
  const [chosen, setChosen] = useState<Language | null>(null);
  const [languageLocked, setLanguageLocked] = useState(false);
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
  const [roomName, setRoomName] = useState<string | null>(null);
  const [roomRole, setRoomRole] = useState<Role | null>(null);
  const [guestId, setGuestId] = useState<string | null>(null);
  const [voicePreset, setVoicePreset] = useState<VoicePreset | null>(null);
  const [voiceStatus, setVoiceStatus] = useState('');
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [avatarVariant, setAvatarVariant] = useState<AvatarVariant>('other');
  const [recapLanguage, setRecapLanguage] = useState<RecapLanguage>('self');
  const [micStatus, setMicStatus] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [shareStatus, setShareStatus] = useState('');
  const [shareBusy, setShareBusy] = useState(false);
  const [badgeSettled, setBadgeSettled] = useState(false);
  const [back, setBack] = useState(false);
  const previewReq = useRef(0);
  const previewAudio = useRef<HTMLAudioElement | null>(null);
  const previewUrl = useRef<string | null>(null);
  const micCleanup = useRef<(() => void) | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const cardPngCache = useRef<CrewCardPngCache | null>(null);
  if (!cardPngCache.current) cardPngCache.current = createCrewCardPngCache();
  const shareInFlight = useRef(false);

  useEffect(() => {
    const p = loadProfile();
    if (p) {
      setId(p.id);
      setName(p.name);
      setLanguage(p.language);
      setRole(p.role);
      setView('overview');
    } else {
      setId(uid());
      setView('language');
    }
    setVoicePreset(loadVoicePreset());
    setAvatarVariant(loadAvatarVariant());
    setRecapLanguage(loadRecapLanguage());

    let active = true;
    fetchGuestSessionMe()
      .then((me) => {
        if (!active) return;
        setGuestId(me.guest.id);
        if (me.activeRoomCode) {
          setActiveRoomCode(me.activeRoomCode);
          if (!p) {
            setName(me.guest.name || '');
            setView('overview');
          }
          if (me.activeMembership) setLanguage(me.activeMembership.language);
          setLanguageLocked(true);
          const tabMember = loadSession(me.activeRoomCode)?.member;
          if (tabMember) {
            setRoomRole(tabMember.role);
          }
          transport
            .previewRoom(me.activeRoomCode)
            .then((preview) => {
              if (active) setRoomName(preview.name);
            })
            .catch(() => {});
        } else {
          setActiveRoomCode(null);
          setLanguageLocked(false);
        }
      })
      .catch(() => {
        if (active) {
          setActiveRoomCode(null);
          setLanguageLocked(false);
        }
      });
    return () => {
      active = false;
      micCleanup.current?.();
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewAudio.current?.pause();
    };
  }, []);

  const langLabel = LANGUAGES.find((l) => l.value === language)?.label ?? language;

  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    saveProfile({ id: id || uid(), name: clean, language, role });

    // Sync the name against the actual member when joined.
    if (activeRoomCode) {
      try {
        const session = loadSession(activeRoomCode);
        if (!session) throw new Error('no session');
        await transport.updateMember(activeRoomCode, { ...session.member, name: clean });
        setSaveStatus('Saved.');
      } catch {
        setSaveStatus('Saved on this device only — the room update failed.');
        return; // stay for Retry
      }
    } else {
      setSaveStatus('Saved on this device.');
    }
    setView('overview');
  };

  const selectVoice = async (preset: VoicePreset) => {
    setVoicePreset(preset);
    saveVoicePreset(preset);
    if (!activeRoomCode) {
      setVoiceStatus('Saved on this device.');
      return;
    }
    try {
      const state = await transport.load(activeRoomCode);
      const selfId = guestId ?? loadProfile()?.id;
      const self =
        state.members.find((m) => m.id === selfId) ??
        state.members.find((m) => m.id === loadProfile()?.id);
      if (!self) {
        setVoiceStatus(
          'Saved on this device only — you were not found in the active room, so the room was not updated. Tap the voice again to retry.',
        );
        return;
      }
      await transport.updateMember(activeRoomCode, { ...self, voicePreset: preset } as Member);
      setVoiceStatus('Voice saved for this room.');
    } catch {
      setVoiceStatus(
        'Saved on this device only — the room update failed. Tap the voice again to retry.',
      );
    }
  };

  const stopPreview = () => {
    previewReq.current += 1;
    previewAudio.current?.pause();
    previewAudio.current = null;
    if (previewUrl.current) {
      URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = null;
    }
    setVoiceBusy(false);
  };

  const previewVoice = async () => {
    if (voiceBusy) {
      stopPreview();
      setVoiceStatus('');
      return;
    }
    if (voicePreset === null) {
      setVoiceStatus('Choose Male voice or Female voice first, then preview it.');
      return;
    }
    const req = ++previewReq.current;
    setVoiceBusy(true);
    setVoiceStatus('Loading Sarvam voice preview…');
    try {
      await fetchGuestSessionMe();
    } catch {
      if (req !== previewReq.current) return;
      setVoiceBusy(false);
      setVoiceStatus('Join a room to preview your voice.');
      return;
    }
    try {
      const blob = await previewVoiceAudio(language, voicePreset);
      if (req !== previewReq.current) return;
      const url = URL.createObjectURL(blob);
      previewUrl.current = url;
      const audio = new Audio(url);
      previewAudio.current = audio;
      audio.onended = () => {
        if (req !== previewReq.current) return;
        URL.revokeObjectURL(url);
        previewUrl.current = null;
        previewAudio.current = null;
        setVoiceBusy(false);
        setVoiceStatus('');
      };
      await audio.play();
      if (req !== previewReq.current) return;
      setVoiceStatus('Playing preview… tap Stop to end it early.');
    } catch {
      if (req !== previewReq.current) return;
      setVoiceBusy(false);
      setVoiceStatus(
        'Sarvam voice preview is unavailable right now. Your voice choice is still saved. Tap Preview voice to retry.',
      );
    }
  };

  const selectAvatar = (variant: AvatarVariant) => {
    setAvatarVariant(variant);
    saveAvatarVariant(variant);
  };

  const selectRecap = (value: RecapLanguage) => {
    setRecapLanguage(value);
    saveRecapLanguage(value);
  };

  const testMic = async () => {
    setMicStatus('Recording a 2-second local test — speak now. Nothing uploads.');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      micCleanup.current = () => {
        stream.getTracks().forEach((t) => t.stop());
        micCleanup.current = null;
      };
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        micCleanup.current = null;
        const url = URL.createObjectURL(new Blob(chunks, { type: rec.mimeType }));
        const audio = new Audio(url);
        audio.onended = () => URL.revokeObjectURL(url);
        void audio.play().catch(() => URL.revokeObjectURL(url));
        setMicStatus('Recording played back — microphone works.');
      };
      rec.start();
      window.setTimeout(() => {
        if (rec.state !== 'inactive') rec.stop();
      }, 2000);
    } catch {
      setMicStatus('Microphone blocked. You can still listen and type in the room.');
    }
  };

  // Pre-generate the badge PNG Blob whenever the card content changes, so the
  // tap handler can call navigator.share synchronously (mobile browsers only
  // honour share/clipboard writes inside transient user activation).
  const cardCacheKey = [name, language, avatarVariant, roomRole ?? '', roomName ?? ''].join('|');

  const ensureCardPng = (): Promise<Blob> => {
    const node = cardRef.current;
    const cache = cardPngCache.current;
    if (!node || !cache) return Promise.reject(new Error('crew card not rendered'));
    return cache.get(cardCacheKey, () => exportCrewCardPng(node));
  };

  useEffect(() => {
    if (view !== 'overview') return;
    // Pre-export in the background; failures just clear the cache so a tap retries.
    void ensureCardPng().catch(() => {});
  }, [view, cardCacheKey]);

  const FAILED_SHARE_MESSAGE = "Couldn't share your card. Please try again.";

  // Synchronous click handler: reads the cached Blob and invokes
  // navigator.share/copy in this same task — no await before it.
  const handleShareAction = (kind: 'share' | 'copy') => {
    if (shareInFlight.current) return;
    const blob = cardPngCache.current?.peek(cardCacheKey) ?? null;
    if (!blob) {
      void ensureCardPng().catch(() => {});
      setShareStatus('Preparing your card — tap again in a moment.');
      return;
    }
    shareInFlight.current = true;
    setShareBusy(true);
    setShareStatus('');
    const meta = {
      title: 'My Taalmel crew card',
      text: `Taalmel · ${name.trim() || 'Guest'} · listens in ${langLabel}`,
    };
    const outcomePromise: Promise<ShareCardOutcome> =
      kind === 'share' ? shareCrewCardImage(blob, meta) : copyCrewCardImage(blob, meta);
    void outcomePromise
      .then((outcome) => {
        if (outcome === 'unavailable') {
          // Native file sharing is not supported here: explicit download fallback.
          try {
            downloadPng(blob);
            setShareStatus('Card image downloaded.');
          } catch {
            setShareStatus(FAILED_SHARE_MESSAGE);
          }
        } else if (outcome === 'shared') {
          setShareStatus('Shared');
        } else if (outcome === 'cancelled') {
          setShareStatus('');
        } else if (outcome === 'copied') {
          setShareStatus('Card image copied.');
        } else if (outcome === 'downloaded') {
          setShareStatus('Card image downloaded.');
        } else if (outcome === 'not-allowed') {
          setShareStatus('Your browser blocked the share sheet. Tap Share card again.');
        } else {
          setShareStatus(FAILED_SHARE_MESSAGE);
        }
      })
      .catch(() => setShareStatus(FAILED_SHARE_MESSAGE))
      .finally(() => {
        shareInFlight.current = false;
        setShareBusy(false);
      });
  };

  const go = (next: View, isBack = false) => {
    setSaveStatus('');
    setShareStatus('');
    setBack(isBack);
    setView(next);
  };

  const avatarChoices = (
    <div className="voicegrid" role="radiogroup" aria-label="Avatar">
      {(['female', 'male', 'other'] as const).map((variant) => (
        <button
          key={variant}
          type="button"
          role="radio"
          aria-checked={avatarVariant === variant}
          className="voicecard"
          aria-pressed={avatarVariant === variant}
          onClick={() => selectAvatar(variant)}
        >
          <CharacterAvatar kind={language} variant={variant} size={40} />{' '}
          {`${avatarVariant === variant ? '✓ ' : ''}${variant === 'female' ? 'Female' : variant === 'male' ? 'Male' : 'Other'}`}
        </button>
      ))}
    </div>
  );
  const voiceSummary =
    voicePreset === null
      ? 'Not set yet'
      : `${voicePreset === 'male' ? 'Male' : 'Female'} voice · ${recapLanguage === 'en' ? 'English recap' : `${LANGUAGE_NAMES[language]} recap`}`;

  return (
    <div className="acct">
      {view === 'language' && (
        <LanguageStep
          language={chosen}
          openPicker={() => setPickerOpen(true)}
          onNext={() => go('name')}
          back={back}
        />
      )}
      {view === 'name' && (
        <form
          className="setup step"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) go('portrait');
          }}
        >
          <button type="button" className="linkbtn" onClick={() => go('language', true)}>
            ‹ Back
          </button>
          <h1>What’s your name?</h1>
          <input
            className="field"
            aria-label="Display name"
            placeholder="Your name"
            autoComplete="name"
            maxLength={80}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="btn btn--primary" disabled={!name.trim()}>
            Continue
          </button>
        </form>
      )}
      {view === 'portrait' && (
        <form className="setup step" onSubmit={(e) => void saveName(e)}>
          <button type="button" className="linkbtn" onClick={() => go('name', true)}>
            ‹ Back
          </button>
          <CharacterAvatar kind={language} variant={avatarVariant} size={104} />
          <h1>Choose your avatar</h1>
          {avatarChoices}
          <p className="meta">You can choose your translated voice separately in Profile.</p>
          <button className="btn btn--primary">Continue</button>
        </form>
      )}
      {view === 'overview' && (
        <div className="badge-wrap">
          <div
            className={badgeSettled ? undefined : 'badge--settle'}
            onAnimationEnd={(event) => {
              if (event.animationName === 'badge-settle') setBadgeSettled(true);
            }}
          >
            <div className="badge badge-export" ref={cardRef}>
              <div className="lanyard" aria-hidden="true">
                <span className="lanyard__strap lanyard__strap--left">
                  <span className="lanyard__strap-fill" />
                </span>
                <span className="lanyard__strap lanyard__strap--right">
                  <span className="lanyard__strap-fill" />
                </span>
                <span className="lanyard__clasp" />
              </div>
              <div className="badge">
                <div className="badge__canopy">
                  <img src="/logo.png" alt="Taalmel" width={90} height={44} />
                  <p className="badge__powered">Powered by Sarvam</p>
                </div>
              <div className="badge__body">
                <div className="badge__face">
                  <CharacterAvatar kind={language} size={80} variant={avatarVariant} />
                </div>
                <p className="badge__name">{name.trim() || 'Guest'}</p>
                {roomRole && roomName && (
                  <p className="badge__sub">
                    {roomRole === 'organizer' ? 'Organizer' : 'Volunteer'} · {roomName}
                  </p>
                )}
                <p className="badge__lang" lang={language}>
                  {shortGreeting(language)} · {nativeName(language)}
                </p>
                <p className="badge__caption">
                  I listen in {LANGUAGE_NAMES[language]}. My crew hears their own language.
                </p>
              </div>
              </div>
            </div>
          </div>
          <div className="stack">
            <button
              type="button"
              className="btn btn--primary"
              disabled={shareBusy}
              onClick={() => handleShareAction('share')}
            >
              {shareBusy ? 'Preparing card…' : shareStatus === 'Shared' ? 'Shared' : 'Share card'}
            </button>
            <button
              type="button"
              className="linkbtn"
              disabled={shareBusy}
              onClick={() => handleShareAction('copy')}
            >
              Copy card image
            </button>
            <button type="button" className="linkbtn" onClick={() => go('edit')}>
              Edit profile
            </button>
            {shareStatus && shareStatus !== 'Shared' && (
              <p className="meta" role="status" style={{ textAlign: 'center' }}>
                {shareStatus}
              </p>
            )}
            {saveStatus && (
              <p
                className={`savestate${saveStatus === 'Saved.' ? ' savestate--ok' : ''}`}
                role="status"
                style={{ textAlign: 'center' }}
              >
                {saveStatus}
              </p>
            )}
          </div>
          <div className="card profile-settings">
            <button type="button" className="nvrow" onClick={() => go('voice')}>
              <span className="nvrow__icon" aria-hidden="true">
                <VolumeIcon width={20} height={20} />
              </span>
              <span className="nvrow__text">
                <span className="nvrow__title">Voice &amp; recap</span>
                <span className="nvrow__sub">{voiceSummary}</span>
              </span>
              <span className="nvrow__chev" aria-hidden="true">
                ›
              </span>
            </button>
            <button type="button" className="nvrow" onClick={() => go('sound')}>
              <span className="nvrow__icon" aria-hidden="true">
                <MicIcon width={20} height={20} />
              </span>
              <span className="nvrow__text">
                <span className="nvrow__title">Sound &amp; microphone</span>
                <span className="nvrow__sub">Test this device before speaking.</span>
              </span>
              <span className="nvrow__chev" aria-hidden="true">
                ›
              </span>
            </button>
          </div>
        </div>
      )}

      {view === 'edit' && (
        <div className={`step${back ? ' step--back' : ''}`}>
          <button type="button" className="linkbtn" onClick={() => go('overview', true)}>
            ‹ Profile
          </button>
          <h1>Edit profile</h1>
          <p className="meta">Saved in this browser.</p>
          <form onSubmit={(e) => void saveName(e)}>
            <label>
              Display name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Asha"
                maxLength={80}
                required
              />
            </label>
            <label>Listening language</label>
            {languageLocked ? (
              <>
                <p
                  className="meta"
                  lang={language}
                  style={{ fontWeight: 700, color: 'var(--ink)' }}
                >
                  {langLabel}
                </p>
                <p className="meta">Locked for this room.</p>
              </>
            ) : (
              <button type="button" className="picker-btn" onClick={() => setPickerOpen(true)}>
                <CharacterAvatar kind={language} size={32} variant="other" />
                <span lang={language}>{pickerLabel(language)}</span>
                <span className="picker-btn__chev" aria-hidden="true">
                  ▾
                </span>
              </button>
            )}
            <h2 style={{ marginTop: 24 }}>Avatar</h2>
            <p className="meta" style={{ marginTop: 0 }}>
              Choose how you appear on this device. Your avatar and voice are separate.
            </p>
            {avatarChoices}
            <div className="stack">
              <button type="submit" className="btn btn--primary" disabled={!name.trim()}>
                {activeRoomCode ? 'Save name' : 'Save profile'}
              </button>
            </div>
            {saveStatus && (
              <p className="meta" role="status">
                {saveStatus}{' '}
                {saveStatus.includes('device only') && (
                  <button type="button" className="linkbtn" onClick={(e) => void saveName(e)}>
                    Retry
                  </button>
                )}
              </p>
            )}
          </form>
        </div>
      )}

      {view === 'voice' && (
        <div className={`step${back ? ' step--back' : ''}`}>
          <button
            type="button"
            className="linkbtn"
            onClick={() => {
              stopPreview();
              go('overview', true);
            }}
          >
            ‹ Profile
          </button>
          <h1>Voice &amp; recap</h1>
          <section aria-label="My translated voice">
            <h2>My translated voice</h2>
            <p className="meta" style={{ marginTop: 0 }}>
              Others hear this voice in their own listening language.
            </p>
            <div className="seg" role="group" aria-label="Translated voice preset">
              <button
                type="button"
                className="seg__opt"
                aria-pressed={voicePreset === 'male'}
                onClick={() => void selectVoice('male')}
              >
                {voicePreset === 'male' ? '✓ Male voice' : 'Male voice'}
              </button>
              <button
                type="button"
                className="seg__opt"
                aria-pressed={voicePreset === 'female'}
                disabled={language === 'pa'}
                onClick={() => void selectVoice('female')}
              >
                {voicePreset === 'female' ? '✓ Female voice' : 'Female voice'}
              </button>
            </div>
            {language === 'pa' && (
              <p className="meta">Punjabi uses the default voice when Female is unavailable.</p>
            )}
            <div className="stack">
              <button type="button" className="btn" onClick={() => void previewVoice()}>
                <VolumeIcon width={16} height={16} /> {voiceBusy ? 'Stop' : 'Preview voice'}
              </button>
            </div>
            {voiceStatus && (
              <p className="meta" role="status">
                {voiceStatus}
              </p>
            )}
          </section>
          <section aria-label="Recap language" style={{ marginTop: 24 }}>
            <h2>Recap language</h2>
            {language === 'en' ? (
              <p className="meta" style={{ marginTop: 0 }}>
                Recaps are in English.
              </p>
            ) : (
              <>
                <p className="meta" style={{ marginTop: 0 }}>
                  This changes your written recap. You&rsquo;ll still hear messages in{' '}
                  {LANGUAGE_NAMES[language]}.
                </p>
                <div className="seg" role="group" aria-label="Recap language">
                  <button
                    type="button"
                    className="seg__opt"
                    aria-pressed={recapLanguage === 'en'}
                    onClick={() => selectRecap('en')}
                  >
                    {recapLanguage === 'en' ? '✓ English' : 'English'}
                  </button>
                  <button
                    type="button"
                    className="seg__opt"
                    aria-pressed={recapLanguage === 'self'}
                    onClick={() => selectRecap('self')}
                  >
                    {recapLanguage === 'self' ? '✓ My language' : 'My language'}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {view === 'sound' && (
        <div className={`step${back ? ' step--back' : ''}`}>
          <button type="button" className="linkbtn" onClick={() => go('overview', true)}>
            ‹ Profile
          </button>
          <h1>Sound &amp; microphone</h1>
          <p className="meta">Test this device before speaking.</p>
          <div className="stack">
            <button
              type="button"
              className="btn"
              onClick={() => speak(GREETINGS[language], language)}
            >
              <VolumeIcon width={16} height={16} /> Enable &amp; test sound
            </button>
            <button type="button" className="btn" onClick={() => void testMic()}>
              <MicIcon width={16} height={16} /> Test microphone
            </button>
          </div>
          {micStatus && (
            <p className="meta" role="status">
              {micStatus}
            </p>
          )}
        </div>
      )}

      <LanguagePicker
        open={pickerOpen}
        selected={view === 'language' ? chosen : language}
        onSelect={(l) => {
          setLanguage(l);
          setChosen(l);
        }}
        onClose={() => setPickerOpen(false)}
        title="Listening language"
      />
    </div>
  );
}
