import type { Language, Member, Message, RoomState, Task } from "./types";
import { uid } from "./profile";

/**
 * Transport seam: UI talks only to this interface.
 * MockTransport now (localStorage + BroadcastChannel across tabs).
 * Backend engineer: implement the same shape over Socket.IO/REST — see frontend.md.
 */
export interface Transport {
  load(code: string, name?: string): RoomState;
  subscribe(code: string, cb: (s: RoomState) => void): () => void;
  join(code: string, member: Member): void;
  updateMember(code: string, member: Member): void;
  sendMessage(
    code: string,
    sender: Member,
    input: { text?: string; duration?: number },
  ): void;
  updateTask(code: string, task: Task): void;
  respond(code: string, taskId: string, memberId: string, action: "accept" | "undo" | "done"): void;
}

const key = (code: string) => `taalmel:room:${code}:v1`;
const channels = new Map<string, BroadcastChannel>();

function channel(code: string): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  let ch = channels.get(code);
  if (!ch) {
    ch = new BroadcastChannel(`taalmel:room:${code}`);
    channels.set(code, ch);
  }
  return ch;
}

function read(code: string, name?: string): RoomState {
  try {
    const raw = localStorage.getItem(key(code));
    if (raw) return JSON.parse(raw) as RoomState;
  } catch { /* fall through */ }
  return { code, name: name?.trim() || `Room ${code}`, members: [], messages: [], tasks: [] };
}

function write(code: string, state: RoomState, broadcast = true) {
  localStorage.setItem(key(code), JSON.stringify(state));
  if (broadcast) channel(code)?.postMessage({ type: "state" });
}

function mutate(code: string, name: string | undefined, fn: (s: RoomState) => RoomState) {
  const next = fn(read(code, name));
  write(code, next);
  return next;
}

/* ---------- mock Sarvam pipeline (replaced by real backend later) ---------- */

/** The one demo sentence, in every supported language (mock dictionary only —
 *  arbitrary typed text falls back to itself in every rendition). */
const GATE_TEXT: Record<Language, string> = {
  hi: "Main gate pe do volunteers chahiye",
  bn: "প্রধান ফটকে দুজন স্বেচ্ছাসেবক পাঠান",
  ta: "பிரதான வாயிலுக்கு இரண்டு தன்னார்வலர்களை அனுப்புங்கள்",
  te: "ప్రధాన ద్వారం వద్ద ఇద్దరు వాలంటీర్లు కావాలి",
  mr: "मुख्य दरवाजावर दोन स्वयंसेवक पाठवा",
  gu: "મુખ્ય દરવાજે બે સ્વયંસેવકો મોકલો",
  kn: "ಮುಖ್ಯ ದ್ವಾರಕ್ಕೆ ಇಬ್ಬರು ಸ್ವಯಂಸೇವಕರನ್ನು ಕಳುಹಿಸಿ",
  ml: "പ്രധാന കവാടത്തിലേക്ക് രണ്ട് സന്നദ്ധപ്രവർത്തകരെ അയയ്ക്കുക",
  pa: "ਮੁੱਖ ਗੇਟ ਉੱਤੇ ਦੋ ਵਲੰਟੀਅਰ ਭੇਜੋ",
  or: "ମୁଖ୍ୟ ଗେଟ୍‌କୁ ଦୁଇଜଣ ସ୍ୱେଚ୍ଛାସେବୀ ପଠାନ୍ତୁ",
  en: "Two volunteers are needed at the main gate",
};

const MOCK_TRANSCRIPTS: Record<Language, string> = GATE_TEXT;

/** Any gate-sentence variant maps to the full per-language set. */
const MOCK_TRANSLATIONS: Record<string, Record<Language, string>> =
  Object.fromEntries(Object.values(GATE_TEXT).map((s) => [s, GATE_TEXT])) as Record<
    string,
    Record<Language, string>
  >;
// The typed English variant used in earlier demos:
MOCK_TRANSLATIONS["I need two volunteers at the main gate"] = GATE_TEXT;

function translationsFor(text: string, source: Language, memberLangs: Language[]): Message["renditions"] {
  const dict = MOCK_TRANSLATIONS[text];
  const langs = [...new Set(memberLangs)];
  return langs.map((language) => ({
    language,
    text: dict?.[language] ?? (language === source ? text : text),
    audioReady: true,
  }));
}

const TASK_HINT =
  /volunteer|chahiye|gate|द्वार|వాలంటీర్|need|madad|ফটক|வாயில்|दरवाजा|દરવાજ|ದ್ವಾರ|കവാട|ਗੇਟ|ଗେଟ/i;

function maybeCreateDraft(state: RoomState, msg: Message): RoomState {
  if (!TASK_HINT.test(msg.sourceText)) return state;
  if (state.tasks.some((t) => t.sourceMessageId === msg.id)) return state;
  const task: Task = {
    id: uid(),
    sourceMessageId: msg.id,
    createdBy: msg.senderId,
    action: "Volunteers needed",
    location: /gate/i.test(msg.sourceText) ? "Main gate" : "",
    headcount: /two|do|2|ఇద్దరు|दो/i.test(msg.sourceText) ? 2 : 1,
    status: "draft",
    responses: [],
  };
  return {
    ...state,
    tasks: [...state.tasks, task],
    messages: state.messages.map((m) => (m.id === msg.id ? { ...m, taskId: task.id } : m)),
  };
}

/* ------------------------------- implementation ------------------------------ */

class MockTransport implements Transport {
  load(code: string, name?: string): RoomState {
    return read(code.toUpperCase(), name);
  }

  subscribe(code: string, cb: (s: RoomState) => void): () => void {
    const c = code.toUpperCase();
    const ch = channel(c);
    const onStorage = (e: StorageEvent) => { if (e.key === key(c)) cb(read(c)); };
    const onChannel = () => cb(read(c));
    ch?.addEventListener("message", onChannel);
    window.addEventListener("storage", onStorage);
    return () => {
      ch?.removeEventListener("message", onChannel);
      window.removeEventListener("storage", onStorage);
    };
  }

  join(code: string, member: Member) {
    const c = code.toUpperCase();
    mutate(c, undefined, (s) => ({
      ...s,
      members: [...s.members.filter((m) => m.id !== member.id), member],
    }));
  }

  updateMember(code: string, member: Member) {
    this.join(code, member);
  }

  sendMessage(code: string, sender: Member, input: { text?: string; duration?: number }) {
    const c = code.toUpperCase();
    const isVoice = input.duration != null;
    const msg: Message = {
      id: uid(),
      senderId: sender.id,
      sourceLanguage: sender.language,
      sourceText: input.text?.trim() || (isVoice ? "" : "…"),
      status: "pending",
      createdAt: Date.now(),
      duration: input.duration,
      renditions: [],
    };
    mutate(c, undefined, (s) => ({ ...s, messages: [...s.messages, msg] }));

    // Stage 1 (~900ms): transcript arrives (mock STT for voice clips).
    window.setTimeout(() => {
      mutate(c, undefined, (s) => {
        const m = s.messages.find((x) => x.id === msg.id);
        if (!m) return s;
        const sourceText = m.sourceText || MOCK_TRANSCRIPTS[sender.language];
        const updated: Message = {
          ...m,
          sourceText,
          renditions: translationsFor(sourceText, sender.language, s.members.map((x) => x.language)),
        };
        return { ...s, messages: s.messages.map((x) => (x.id === msg.id ? updated : x)) };
      });
    }, 900);

    // Stage 2 (~1600ms): sent + possible task draft (mock extraction).
    window.setTimeout(() => {
      mutate(c, undefined, (s) => {
        const m = s.messages.find((x) => x.id === msg.id);
        if (!m || m.status === "sent") return s;
        const sent: Message = { ...m, status: "sent" };
        return maybeCreateDraft(
          { ...s, messages: s.messages.map((x) => (x.id === msg.id ? sent : x)) },
          sent,
        );
      });
    }, 1600);
  }

  updateTask(code: string, task: Task) {
    mutate(code.toUpperCase(), undefined, (s) => ({
      ...s,
      tasks: s.tasks.some((t) => t.id === task.id)
        ? s.tasks.map((t) => (t.id === task.id ? task : t))
        : [...s.tasks, task],
    }));
  }

  respond(code: string, taskId: string, memberId: string, action: "accept" | "undo" | "done") {
    mutate(code.toUpperCase(), undefined, (s) => ({
      ...s,
      tasks: s.tasks.map((t) => {
        if (t.id !== taskId || t.status !== "published") return t;
        const existing = t.responses.find((r) => r.memberId === memberId);
        if (action === "accept") {
          if (existing) return { ...t, responses: t.responses.map((r) => r.memberId === memberId ? { ...r, accepted: true } : r) };
          const acceptedCount = t.responses.filter((r) => r.accepted).length;
          if (acceptedCount >= t.headcount) return t; // capacity: filled
          return { ...t, responses: [...t.responses, { memberId, accepted: true, done: false }] };
        }
        if (action === "undo") {
          return { ...t, responses: t.responses.map((r) => r.memberId === memberId ? { ...r, accepted: false, done: false } : r) };
        }
        if (!existing?.accepted) return t;
        return { ...t, responses: t.responses.map((r) => r.memberId === memberId ? { ...r, done: !r.done } : r) };
      }),
    }));
  }
}

export const transport: Transport = new MockTransport();
