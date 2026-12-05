import { describe, expect, it } from "vitest";
import type { PersonalNote } from "../../../api/notes";
import { emptyNote, filterNotes, noteReminders, validateNote } from "../noteModels";
const note: PersonalNote = { id: 1, revision: 1, title: "Reminder", body: "Synthetic text", pinned: false, completed: false, reminder_date: "2026-12-15", created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-01T12:00:00Z" };
describe("note models", () => {
  it("validates content without modifying the note body", () => {
    expect(validateNote(emptyNote())).not.toBeNull();
    expect(validateNote({ ...emptyNote(), title: "Valid", body: "  text\n  " })).toBeNull();
    expect(validateNote({ ...note, title: "x".repeat(161) })).not.toBeNull();
    expect(validateNote({ ...note, body: "x".repeat(16001) })).not.toBeNull();
    expect(validateNote({ ...note, reminder_date: "2026-02-30" })).not.toBeNull();
  });
  it("searches titles and bodies and sorts pinned notes first", () => {
    const pinned = { ...note, id: 2, pinned: true, title: "Other" };
    expect(filterNotes([note, pinned], "synthetic", "active")).toEqual([pinned, note]);
    expect(filterNotes([note, pinned], "other", "all")).toEqual([pinned]);
    expect(filterNotes([note, { ...pinned, completed: true }], "", "completed")).toEqual([{ ...pinned, completed: true }]);
  });
  it("projects only open, dated reminders and never includes note bodies", () => {
    expect(noteReminders([note, { ...note, id: 2, completed: true }, { ...note, id: 3, reminder_date: null }])).toEqual([{ id: 1, title: "Reminder", dateKey: "2026-12-15" }]);
  });
});
