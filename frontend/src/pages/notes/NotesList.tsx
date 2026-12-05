import { useMemo, useState } from "react";
import type { PersonalNote } from "../../api/notes";
import { formatUsDate } from "../../utils/dateRanges";
import { cn } from "../../utils/cn";
import { filterNotes } from "./noteModels";

export const noteControlClass = "block w-full min-w-0 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] px-2 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)] disabled:opacity-60";

export function NotesList({ notes, selectedId, disabled = false, onSelect }: {
  notes: PersonalNote[]; selectedId: number | null; disabled?: boolean; onSelect: (note: PersonalNote) => void;
}) {
  const [search, setSearch] = useState("");
  const visible = useMemo(() => filterNotes(notes, search, "all"), [notes, search]);
  return <div className="space-y-2">
    <label className="block space-y-1 text-xs font-medium">Search notes
      <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} className={noteControlClass} />
    </label>
    <p role="status" className="text-xs text-[color:var(--cqf-text-secondary)]">{visible.length} of {notes.length} notes</p>
    <ul className="max-h-[65vh] space-y-1 overflow-y-auto" aria-label="Saved notes">
      {visible.map((note) => <li key={note.id}>
        <button type="button" disabled={disabled} aria-pressed={selectedId === note.id} onClick={() => onSelect(note)}
          className={cn("w-full min-w-0 whitespace-normal [overflow-wrap:anywhere] rounded border p-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)] disabled:opacity-60",
            selectedId === note.id ? "border-[var(--cqf-accent)] bg-[var(--cqf-accent-subtle)]" : "border-[var(--cqf-border)] hover:bg-[var(--cqf-surface-hover)]")}>
          <span className="block break-words font-semibold">{note.title}</span>
          {(note.pinned || (note.reminder_date && !note.completed)) && <span className="block text-xs text-[color:var(--cqf-text-secondary)]">{[note.pinned ? "Pinned" : "", note.reminder_date && !note.completed ? `Reminder ${formatUsDate(note.reminder_date)}` : ""].filter(Boolean).join(" · ")}</span>}
        </button>
      </li>)}
    </ul>
    {!visible.length && <p className="text-sm text-[color:var(--cqf-text-secondary)]">No matching notes.</p>}
  </div>;
}
