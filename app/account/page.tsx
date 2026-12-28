"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LANGUAGES, type Language, type Member, type Role } from "@/lib/types";
import {
  loadAvatarVariant,
  loadProfile,
  loadRecapLanguage,
  loadVoicePreset,
  saveAvatarVariant,
  saveProfile,
  saveRecapLanguage,
  saveVoicePreset,
  uid,
  type AvatarVariant,
  type RecapLanguage,
  type VoicePreset,
} from "@/lib/profile";
import { fetchGuestSessionMe, previewVoiceAudio } from "@/lib/api";
import { transport } from "@/lib/transport";
import { speak } from "@/components/MessageItem";
import { CharacterAvatar, MicIcon, VolumeIcon } from "@/components/Icons";

// Derived from the single language list in lib/types.ts ("हिन्दी · Hindi"; English has no separator).
const LANGS = LANGUAGES.map((l) => {
  const [script, name] = l.label.split(" · ");
  return { value: l.value, script: script ?? l.value, name: name ?? script ?? l.value };
});

const SAMPLE: Record<Language, string> = {
  hi: "नमस्ते, Taalmel में आपका स्वागत है",
  bn: "নমস্কার, Taalmel-এ স্বাগতম",
  ta: "வணக்கம், Taalmel-க்கு வரவேற்கிறோம்",
  te: "నమస్కారం, Taalmel కు స్వాగతం",
  mr: "नमस्कार, Taalmel मध्ये स्वागत आहे",
  gu: "નમસ્કાર, Taalmel માં સ્વાગત છે",
  kn: "ನಮಸ್ಕಾರ, Taalmel ಗೆ ಸ್ವಾಗತ",
  ml: "നമസ്കാരം, Taalmel-ലേക്ക് സ്വാഗതം",
  pa: "ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ, Taalmel ਵਿੱਚ ਸਵਾਗਤ ਹੈ",
  or: "ନମସ୍କାର, Taalmel କୁ ସ୍ୱାଗତ",
  en: "Welcome to Taalmel",
};

export default function AccountPage() {
  const router = useRouter();
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [language, setLanguage] = useState<Language>("hi");
  const [role, setRole] = useState<Role>("volunteer");
  const [saved, setSaved] = useState(false);
  const [micStatus, setMicStatus] = useState("");
  const [hasProfileRole, setHasProfileRole] = useState(false);
  const [languageLocked, setLanguageLocked] = useState(false);
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
  const [guestId, setGuestId] = useState<string | null>(null);
  const [voicePreset, setVoicePreset] = useState<VoicePreset | null>(null);
  const [voiceStatus, setVoiceStatus] = useState("");
  const [avatarVariant, setAvatarVariant] = useState<AvatarVariant>("other");
  const [recapLanguage, setRecapLanguage] = useState<RecapLanguage>("self");

  useEffect(() => {
    const p = loadProfile();
    if (p) {
      setId(p.id); setName(p.name); setLanguage(p.language); setRole(p.role);
      setHasProfileRole(true);
    } else {
      setId(uid());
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
          setLanguageLocked(true);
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
    };
  }, []);

  const selected = LANGS.find((l) => l.value === language) ?? LANGS[0];

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    saveProfile({ id: id || uid(), name: name.trim() || "You", language, role });
    setSaved(true);
    window.setTimeout(() => router.push("/"), 350);
  };

  const selectVoice = async (preset: VoicePreset) => {
    setVoicePreset(preset);
    saveVoicePreset(preset);
    if (!activeRoomCode) {
      setVoiceStatus("Saved on this device.");
      return;
    }
    try {
      const state = await transport.load(activeRoomCode);
      const selfId = guestId ?? loadProfile()?.id;
      const self =
        state.members.find((m) => m.id === selfId) ??
        state.members.find((m) => m.id === loadProfile()?.id);
      if (!self) {
        // Do not claim a room save that did not happen.
        setVoiceStatus(
          "Saved on this device only — you were not found in the active room, so the room was not updated. Tap the voice again to retry.",
        );
        return;
      }
      await transport.updateMember(activeRoomCode, { ...self, voicePreset: preset } as Member);
      setVoiceStatus("Voice saved for this room.");
    } catch {
      setVoiceStatus(
        "Saved on this device only — the room update failed. Tap the voice again to retry.",
      );
    }
  };

  const selectAvatar = (variant: AvatarVariant) => {
    setAvatarVariant(variant);
    saveAvatarVariant(variant);
  };

  const previewVoice = async () => {
    if (voicePreset === null) {
      setVoiceStatus("Choose Male voice or Female voice first, then preview it.");
      return;
    }
    setVoiceStatus("Loading Sarvam voice preview…");
    try {
      const blob = await previewVoiceAudio(language, voicePreset);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
      setVoiceStatus("");
    } catch {
      setVoiceStatus("Sarvam voice preview is unavailable right now. Your voice choice is still saved.");
    }
  };

  const selectRecap = (value: RecapLanguage) => {
    setRecapLanguage(value);
    saveRecapLanguage(value);
  };

  const testMic = async () => {
    setMicStatus("Requesting microphone…");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const url = URL.createObjectURL(new Blob(chunks, { type: rec.mimeType }));
        void new Audio(url).play();
        setMicStatus("Recording played back above — microphone works");
      };
      rec.start();
      setMicStatus("Recording 2 seconds… speak now");
      window.setTimeout(() => rec.stop(), 2000);
    } catch {
      setMicStatus("Microphone blocked. You can still listen and type in the room.");
    }
  };

  return (
    <div className="acct">
      <h1>Choose your language</h1>
      <p className="muted">Voice languages can be heard. Caption languages are read on screen.</p>

      <div className="acct__layout">
        <form onSubmit={save}>
          <label>
            Listening language
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
              aria-label="Listening language"
              disabled={languageLocked}
            >
              {LANGS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.script} · {l.name}
                </option>
              ))}
            </select>
          </label>
          {languageLocked && <p className="muted">Locked for this room</p>}

          <label>
            Display name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Riya" maxLength={80} required />
          </label>
          {hasProfileRole && (
            <p className="muted">
              Role: {role === "organizer" ? "Organizer" : "Volunteer"} — assigned by the server
              for your room.
            </p>
          )}
          <p className="muted">A profile on this device — no password or login yet.</p>
          <div className="stack">
            <button type="submit" className="btn btn--primary">
              {saved ? "Saved" : "Save"}
            </button>
          </div>
        </form>

        <div className="acct__preview">
          <CharacterAvatar kind={language} variant={avatarVariant} size={170} />
          <p className="acct__script">{selected.script}</p>
          <p className="muted" style={{ marginTop: 0 }}>Your character for {selected.name}</p>
          <div className="row" role="group" aria-label="Avatar" style={{ marginTop: 8 }}>
            {(["female", "male", "other"] as const).map((variant) => (
              <button
                key={variant}
                type="button"
                className={`btn btn--small ${avatarVariant === variant ? "btn--primary" : "btn--ghost"}`}
                aria-pressed={avatarVariant === variant}
                aria-label={`Avatar: ${variant}`}
                onClick={() => selectAvatar(variant)}
              >
                <CharacterAvatar kind={language} variant={variant} size={28} />{" "}
                {variant === "other" ? "Other" : variant === "female" ? "Female" : "Male"}
              </button>
            ))}
          </div>
          <p className="muted" style={{ marginTop: 4 }}>
            Your avatar is separate from your translated voice.
          </p>
        </div>
      </div>

      <section className="acct__checks" aria-label="My translated voice">
        <h2 style={{ marginBottom: 4 }}>My translated voice</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Other people hear this preset in their own listening language.
        </p>
        <div className="voicegrid" role="group" aria-label="Translated voice preset">
          <button
            type="button"
            className="voicecard"
            aria-pressed={voicePreset === "male"}
            onClick={() => void selectVoice("male")}
          >
            Male voice
          </button>
          <button
            type="button"
            className="voicecard"
            aria-pressed={voicePreset === "female"}
            disabled={language === "pa"}
            onClick={() => void selectVoice("female")}
          >
            Female voice
          </button>
        </div>
        {language === "pa" && (
          <p className="muted">
            Female voice isn&apos;t available for Punjabi yet — translations will use the
            default voice.
          </p>
        )}
        <div className="row">
          <button type="button" className="btn" onClick={() => void previewVoice()}>
            <VolumeIcon width={16} height={16} /> Preview voice
          </button>
        </div>
        {voiceStatus && <p role="status">{voiceStatus}</p>}
      </section>

      <section className="acct__checks" aria-label="Recap language">
        <h2 style={{ marginBottom: 4 }}>Recap language</h2>
        {language === "en" ? (
          <p className="muted" style={{ marginTop: 0 }}>
            Your listening language is English, so recaps have one version.
          </p>
        ) : (
          <>
            <p className="muted" style={{ marginTop: 0 }}>
              Choose the language for written room recaps.
            </p>
            <div className="row" role="group" aria-label="Recap language">
              <button
                type="button"
                className="btn"
                aria-pressed={recapLanguage === "en"}
                onClick={() => selectRecap("en")}
              >
                English
              </button>
              <button
                type="button"
                className="btn"
                aria-pressed={recapLanguage === "self"}
                onClick={() => selectRecap("self")}
              >
                My language
              </button>
            </div>
          </>
        )}
      </section>

      <section className="acct__checks">
        <h2 style={{ marginBottom: 4 }}>Sound &amp; microphone checks</h2>
        <p className="muted" style={{ marginTop: 0 }}>Do these once on a new phone/browser.</p>
        <div className="row">
          <button type="button" className="btn" onClick={() => speak(SAMPLE[language], language)}>
            <VolumeIcon width={16} height={16} /> Enable &amp; test sound
          </button>
          <button type="button" className="btn" onClick={() => void testMic()}>
            <MicIcon width={16} height={16} /> Test microphone
          </button>
        </div>
        {micStatus && <p role="status">{micStatus}</p>}
      </section>
    </div>
  );
}
