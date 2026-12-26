"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Language, Role } from "@/lib/types";
import { loadProfile, saveProfile, uid } from "@/lib/profile";
import { speak } from "@/components/MessageItem";
import { CharacterAvatar, MicIcon, VolumeIcon } from "@/components/Icons";

const LANGS: { value: Language; script: string; name: string }[] = [
  { value: "hi", script: "हिन्दी", name: "Hindi" },
  { value: "bn", script: "বাংলা", name: "Bengali" },
  { value: "ta", script: "தமிழ்", name: "Tamil" },
  { value: "te", script: "తెలుగు", name: "Telugu" },
  { value: "mr", script: "मराठी", name: "Marathi" },
  { value: "gu", script: "ગુજરાતી", name: "Gujarati" },
  { value: "kn", script: "ಕನ್ನಡ", name: "Kannada" },
  { value: "ml", script: "മലയാളം", name: "Malayalam" },
  { value: "pa", script: "ਪੰਜਾਬੀ", name: "Punjabi" },
  { value: "or", script: "ଓଡ଼ିଆ", name: "Odia" },
  { value: "en", script: "English", name: "English" },
];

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

  useEffect(() => {
    const p = loadProfile();
    if (p) {
      setId(p.id); setName(p.name); setLanguage(p.language); setRole(p.role);
    } else {
      setId(uid());
    }
  }, []);

  const selected = LANGS.find((l) => l.value === language) ?? LANGS[0];

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    saveProfile({ id: id || uid(), name: name.trim() || "You", language, role });
    setSaved(true);
    window.setTimeout(() => router.push("/"), 350);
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
            >
              {LANGS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.script} · {l.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            Display name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Riya" maxLength={80} required />
          </label>
          <label>
            I am joining as
            <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="organizer">Organizer (sends requests)</option>
              <option value="volunteer">Volunteer (responds)</option>
            </select>
          </label>
          <p className="muted">A profile on this device — no password or login yet.</p>
          <div className="stack">
            <button type="submit" className="btn btn--primary">
              {saved ? "Saved" : "Save"}
            </button>
          </div>
        </form>

        <div className="acct__preview">
          <CharacterAvatar kind={language} size={170} />
          <p className="acct__script">{selected.script}</p>
          <p className="muted" style={{ marginTop: 0 }}>Your character for {selected.name}</p>
        </div>
      </div>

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
