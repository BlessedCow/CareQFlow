import type { NoteContent, PersonalNote } from "../../api/notes";
import { parseDateOnly } from "../../utils/authSchedule";

export function emptyNote(): NoteContent {
  return { title: "", body: "", reminder_date: null, pinned: false, completed: false };
}

export function noteContent(note: PersonalNote): NoteContent {
  return { title: note.title, body: note.body, reminder_date: note.reminder_date,
    pinned: note.pinned, completed: note.completed };
}

export function validateNote(content: NoteContent): string | null {
  if (!content.title.trim() || Array.from(content.title.trim()).length > 160) return "Enter a title of 1–160 characters.";
  if (Array.from(content.body).length > 16000) return "Note content must be 16,000 characters or fewer.";
  if (content.reminder_date !== null && !parseDateOnly(content.reminder_date)) return "Enter a valid reminder date.";
  return null;
}

export function filterNotes(notes: readonly PersonalNote[], query: string, state: "all" | "active" | "completed") {
  const term = query.trim().toLocaleLowerCase();
  return notes.filter((note) => (state === "all" || note.completed === (state === "completed")) &&
    (!term || note.title.toLocaleLowerCase().includes(term) || note.body.toLocaleLowerCase().includes(term)))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || Date.parse(b.updated_at) - Date.parse(a.updated_at) || b.id - a.id);
}

export interface NoteReminder { id: number; title: string; dateKey: string }

export function noteReminders(notes: readonly PersonalNote[]): NoteReminder[] {
  return notes.flatMap((note) => !note.completed && note.reminder_date && parseDateOnly(note.reminder_date)
    ? [{ id: note.id, title: note.title, dateKey: note.reminder_date }] : []);
}
