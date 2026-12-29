"use client";

import type { Member, Task } from "@/lib/types";
import { LANGUAGE_NAMES } from "@/lib/types";
import { NoteIcon, PinIcon } from "@/components/Icons";

interface Props {
  task: Task;
  members: Member[];
  me: Member;
  onUpdate: (task: Task) => void;
  onRespond: (action: "accept" | "undo" | "done") => void;
}

export default function TaskCard({ task, members, me, onUpdate, onRespond }: Props) {
  const isCreator = task.createdBy === me.id;
  const accepted = task.responses.filter((r) => r.accepted);
  const filled = accepted.length >= task.headcount;
  const myResponse = task.responses.find((r) => r.memberId === me.id);

  if (task.status === "draft") {
    if (!isCreator) return null;
    return (
      <section className="task task--draft" aria-label="Request draft — only you can see this">
        <h2 className="icontext"><NoteIcon width={18} height={18} /> Request draft <span className="muted">(only you)</span></h2>
        <label>
          Action
          <input value={task.action} onChange={(e) => onUpdate({ ...task, action: e.target.value })} />
        </label>
        <label>
          Location
          <input value={task.location} placeholder="e.g. Main gate" onChange={(e) => onUpdate({ ...task, location: e.target.value })} />
        </label>
        <label>
          Volunteers needed
          <input
            type="number" min={1} max={50} value={task.headcount}
            onChange={(e) => onUpdate({ ...task, headcount: Math.max(1, Number(e.target.value) || 1) })}
          />
        </label>
        <div className="row">
          <button type="button" className="btn btn--primary" onClick={() => onUpdate({ ...task, status: "published" })}>
            Publish request
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => onUpdate({ ...task, status: "cancelled" })}>
            Dismiss
          </button>
        </div>
      </section>
    );
  }

  if (task.status === "cancelled") return null;

  const creator = members.find((m) => m.id === task.createdBy);

  return (
    <section className={`task ${task.status === "closed" ? "task--closed" : ""}`} aria-label="Suggested task">
      <p className="task__label">Suggested task</p>
      {task.sourceLanguage !== undefined && !task.localized && task.sourceLanguage !== me.language && (
        <p className="muted">Showing original {LANGUAGE_NAMES[task.sourceLanguage]} text</p>
      )}
      <div className="task__head">
        <h2>{task.action || "Volunteers needed"}</h2>
        <span className={`chip ${filled ? "chip--sent" : ""}`}>
          {accepted.length} of {task.headcount} confirmed
        </span>
      </div>
      <p className="muted" style={{ marginBottom: 0 }}>
        {task.location ? `${task.location}, ` : ""}{task.headcount} volunteer{task.headcount === 1 ? "" : "s"}
        {" · "}{filled ? "Fully confirmed" : "Waiting for a reply"}
        {creator ? ` · by ${creator.name}` : ""}
      </p>
      {task.location && <p className="muted icontext" style={{ marginTop: 4 }}><PinIcon width={15} height={15} /> {task.location}</p>}

      <div className="slots" aria-hidden>
        {Array.from({ length: task.headcount }).map((_, i) => (
          <span key={i} className={`slot ${i < accepted.length ? "slot--filled" : ""}`} />
        ))}
      </div>

      <ul className="task__people">
        {members.map((m) => {
          const r = task.responses.find((x) => x.memberId === m.id);
          return (
            <li key={m.id}>
              <span>{m.name}{m.id === me.id ? " (you)" : ""}</span>
              <span className="muted">{r?.done ? "Done" : r?.accepted ? "Accepted" : "—"}</span>
            </li>
          );
        })}
      </ul>

      {task.status === "published" && (
        <div className="row">
          {!myResponse?.accepted ? (
            <button type="button" className="btn btn--primary" disabled={filled} onClick={() => onRespond("accept")}>
              {filled ? "Filled" : "Accept"}
            </button>
          ) : (
            <>
              <button type="button" className="btn btn--primary" onClick={() => onRespond("done")}>
                {myResponse.done ? "Done (undo)" : "Mark done"}
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => onRespond("undo")}>
                Withdraw
              </button>
            </>
          )}
          {isCreator && (
            <button type="button" className="btn btn--ghost" onClick={() => onUpdate({ ...task, status: "closed" })}>
              Close request
            </button>
          )}
        </div>
      )}
      {task.status === "closed" && <p className="muted">Closed by {creator?.name ?? "organizer"}. Thank you!</p>}
    </section>
  );
}
