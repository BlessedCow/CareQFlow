import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "../client";
import { fetchSystemAlertStatus, registerReviewedName, deleteInspectedNote, fetchOwnNote, fetchNoteReminders, deletePersonalNote, fetchNoteOwners, fetchOwnNotes, inspectUserNotes, NotesAccessError, savePersonalNote, type PersonalNote } from "../notes";

vi.mock("../client", () => ({ API_BASE_URL: "https://example.test", authenticatedFetch: vi.fn() }));
const fetchMock = vi.mocked(authenticatedFetch);
const note: PersonalNote = { id: 1, revision: 2, title: "Review reminder", body: "Synthetic text", reminder_date: "2026-12-15", pinned: true, completed: false, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-02T10:00:00Z" };
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

describe("personal notes API", () => {
  beforeEach(() => { fetchMock.mockReset(); });
  it("loads a boolean pending status without requesting alert names", async () => {
    fetchMock.mockResolvedValueOnce(json({ pending: true })).mockResolvedValueOnce(json({ pending: "true" }));
    await expect(fetchSystemAlertStatus()).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("https://example.test/api/notes/registered-name-reviews/status", expect.objectContaining({ cache: "no-store" }));
    await expect(fetchSystemAlertStatus()).rejects.toThrow("Invalid Notes response.");
  });
  it("uses the existing registered-options endpoint to resolve an alert", async () => {
    const alert = { id: 4, category: "insurance" as const, name: "Synthetic Payer", created_at: note.created_at };
    fetchMock.mockResolvedValueOnce(json({ id: 2, category: alert.category, name: alert.name }, 201));
    await registerReviewedName(alert);
    expect(fetchMock).toHaveBeenCalledWith("https://example.test/api/registered-options", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ category: alert.category, name: alert.name });
  });
  it("loads only the authenticated owner's notes and disables caching and redirects", async () => {
    fetchMock.mockResolvedValueOnce(json({ notes: [{ ...note, extra: "ignored" }], limit: 100 }));
    await expect(fetchOwnNotes()).resolves.toEqual({ notes: [note], limit: 100 });
    expect(fetchMock).toHaveBeenCalledWith("https://example.test/api/notes", expect.objectContaining({ cache: "no-store", redirect: "error", signal: expect.any(AbortSignal) }));
  });
  it("uses the explicit inspection endpoint and does not send an owner in personal writes", async () => {
    fetchMock.mockResolvedValueOnce(json({ notes: [note], limit: 100 })).mockResolvedValueOnce(json({ ...note, revision: 3 }));
    await inspectUserNotes(3);
    await savePersonalNote(note, note);
    expect(fetchMock.mock.calls[0][0]).toBe("https://example.test/api/notes/users/3");
    expect(fetchMock.mock.calls[1][0]).toBe("https://example.test/api/notes/1");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ title: note.title, body: note.body, reminder_date: note.reminder_date, pinned: true, completed: false, revision: 2 });
  });
  it("uses POST for creation and includes a revision when deleting", async () => {
    fetchMock.mockResolvedValueOnce(json(note, 201)).mockResolvedValueOnce(json({ deleted: true }));
    await savePersonalNote(note, null);
    expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).not.toHaveProperty("revision");
    await deletePersonalNote(note);
    expect(fetchMock).toHaveBeenLastCalledWith("https://example.test/api/notes/1?revision=2", expect.objectContaining({ method: "DELETE" }));
  });
  it.each([401, 403, 428])("rejects access failures (%s) without exposing server details", async (status) => {
    fetchMock.mockResolvedValueOnce(json({ detail: "Private error content" }, status));
    await expect(fetchOwnNotes()).rejects.toBeInstanceOf(NotesAccessError);
  });
  it("rejects invalid note dates, duplicate IDs and unexpected record types", async () => {
    for (const notes of [[{ ...note, reminder_date: "2026-02-30" }], [note, note], [{ ...note, revision: "2" }]]) {
      fetchMock.mockResolvedValueOnce(json({ notes, limit: 100 }));
      await expect(fetchOwnNotes()).rejects.toThrow("Invalid Notes response.");
    }
  });
  it("rejects an unexpected update result", async () => {
    fetchMock.mockResolvedValueOnce(json({ ...note, id: 9, revision: 3 }));
    await expect(savePersonalNote(note, note)).rejects.toThrow("Invalid Notes response.");
  });
  it("cancels a superseded request and ignores late responses", async () => {
    const controller = new AbortController();
    let resolve!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const pending = fetchOwnNotes(controller.signal);
    const rejection = expect(pending).rejects.toBeDefined();
    controller.abort();
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    resolve(json({ notes: [note], limit: 100 }));
    await rejection;
  });
  it("loads reminder summaries without note bodies and fetches one owned note", async () => {
    fetchMock.mockResolvedValueOnce(json({ reminders: [{ id: 1, title: note.title, reminder_date: note.reminder_date, body: "ignored" }] })).mockResolvedValueOnce(json(note));
    await expect(fetchNoteReminders()).resolves.toEqual([{ id: 1, title: note.title, dateKey: note.reminder_date }]);
    expect(fetchMock.mock.calls[0][0]).toBe("https://example.test/api/notes/reminders");
    await expect(fetchOwnNote(1)).resolves.toEqual(note);
    expect(fetchMock.mock.calls[1][0]).toBe("https://example.test/api/notes/1");
    fetchMock.mockResolvedValueOnce(json({ ...note, id: 2 }));
    await expect(fetchOwnNote(1)).rejects.toThrow("Invalid Notes response.");
  });
  it("uses the dedicated administrative deletion endpoint with the owner and revision", async () => {
    fetchMock.mockResolvedValueOnce(json({ deleted: true }));
    await deleteInspectedNote(3, note);
    expect(fetchMock).toHaveBeenCalledWith("https://example.test/api/notes/users/3/1?revision=2", expect.objectContaining({ method: "DELETE", cache: "no-store" }));
  });
  it("keeps only account selector fields from the admin user list", async () => {
    fetchMock.mockResolvedValueOnce(json({ users: [{ id: 3, username: "disabled@example.test", role: "UR", is_active: false, extra: "unused" }] }));
    await expect(fetchNoteOwners()).resolves.toEqual([{ id: 3, username: "disabled@example.test", role: "UR", is_active: false }]);
  });
});
