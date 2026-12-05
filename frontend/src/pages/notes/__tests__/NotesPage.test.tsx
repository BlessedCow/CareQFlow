import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../../../api/notes";
import type { CurrentUser } from "../../../api/security";
import { NotesPage } from "../../NotesPage";

vi.mock("../../../api/notes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/notes")>()),
  fetchOwnNotes: vi.fn(), fetchNoteOwners: vi.fn(), inspectUserNotes: vi.fn(), savePersonalNote: vi.fn(), deletePersonalNote: vi.fn(), deleteInspectedNote: vi.fn(),
  fetchRegisteredNameReviews: vi.fn(), dismissRegisteredNameReview: vi.fn(), registerReviewedName: vi.fn(),
}));
const note: api.PersonalNote = { id: 1, revision: 1, title: "My reminder", body: "Synthetic body", reminder_date: "2026-12-15", pinned: false, completed: false, created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-01T12:00:00Z" };
const user = (role: string): CurrentUser => ({ id: 1, username: "owner@example.test", role, is_active: true, last_login_at: null, password_changed_at: "2026-01-01", must_change_password: false, mfa_enabled: true, walkthrough_status: "completed" });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
function openPage(role = "UR", initialNoteId: number | null = null) {
  const onDraftStateChange = vi.fn();
  return { ...render(<NotesPage user={user(role)} initialNoteId={initialNoteId} onDraftStateChange={onDraftStateChange} />), onDraftStateChange };
}
async function openNote() { fireEvent.click(await screen.findByRole("button", { name: /^My reminder/ })); }

describe("Notes workspace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.fetchRegisteredNameReviews).mockResolvedValue({ notes: [], has_more: false });
    vi.mocked(api.fetchOwnNotes).mockResolvedValue({ notes: [note], limit: 100 });
    vi.mocked(api.fetchNoteOwners).mockResolvedValue([{ id: 2, username: "disabled@example.test", role: "UR", is_active: false }, { id: 3, username: "reader@example.test", role: "Read Only", is_active: true }]);
    vi.mocked(api.inspectUserNotes).mockResolvedValue({ notes: [], limit: 100 });
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });
  afterEach(() => { vi.restoreAllMocks(); });
  it.each(["Admin", "UR", "Read Only"])("allows %s to edit and save owned notes", async (role) => {
    vi.mocked(api.savePersonalNote).mockResolvedValue({ ...note, body: "Updated", revision: 2 });
    openPage(role);
    await openNote();
    fireEvent.change(screen.getByLabelText("Note content"), { target: { value: "Updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await screen.findByText("Note saved.");
    expect(api.savePersonalNote).toHaveBeenCalledWith(expect.objectContaining({ body: "Updated" }), note, expect.any(AbortSignal));
    if (role !== "Admin") expect(screen.queryByRole("button", { name: "User Notes" })).not.toBeInTheDocument();
  });
  it.each(["Admin", "UR", "Read Only"])("keeps alerts separate from notes for %s", async (role) => {
    openPage(role);
    await openNote();
    expect(screen.queryByRole("button", { name: /System Alerts/ })).not.toBeInTheDocument();
    expect(api.fetchRegisteredNameReviews).not.toHaveBeenCalled();
  });

  it("creates notes with a reminder and pin without a completion control", async () => {
    vi.mocked(api.savePersonalNote).mockResolvedValue({ ...note, id: 2, title: "New reminder", pinned: true, completed: false });
    openPage(); await screen.findByRole("button", { name: /^My reminder/ });
    fireEvent.click(screen.getByRole("button", { name: "New note" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "New reminder" } });
    fireEvent.change(screen.getByLabelText("Reminder date"), { target: { value: "2026-12-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Pin note" }));
    expect(screen.queryByRole("button", { name: "Mark completed" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await screen.findByText("Note saved.");
    expect(api.savePersonalNote).toHaveBeenCalledWith({ title: "New reminder", body: "", reminder_date: "2026-12-15", pinned: true, completed: false }, null, expect.any(AbortSignal));
  });
  it("confirms deletion and preserves an unsaved draft when the user declines to leave", async () => {
    openPage(); await openNote();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Unsaved title" } });
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "New note" }));
    expect(screen.getByLabelText("Title")).toHaveValue("Unsaved title");
    fireEvent.click(screen.getByRole("button", { name: "Delete note" }));
    expect(api.deletePersonalNote).not.toHaveBeenCalled();
    vi.mocked(window.confirm).mockReturnValue(true);
    vi.mocked(api.deletePersonalNote).mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Delete note" }));
    await screen.findByText("Note deleted.");
    expect(screen.queryByRole("button", { name: /^My reminder/ })).not.toBeInTheDocument();
  });
  it("preserves a conflicting draft and prevents a blind retry", async () => {
    vi.mocked(api.savePersonalNote).mockRejectedValue(new Error("The note has changed."));
    openPage(); await openNote();
    fireEvent.change(screen.getByLabelText("Note content"), { target: { value: "Unsaved draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await screen.findByText(/Reload notes before retrying/);
    expect(screen.getByLabelText("Note content")).toHaveValue("Unsaved draft");
    expect(screen.getByRole("button", { name: "Save note" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reload notes" }));
    await screen.findByRole("button", { name: /^My reminder/ });
    expect(screen.queryByLabelText("Note content")).not.toBeInTheDocument();
  });
  it("opens a requested reminder from the owner's list only", async () => {
    openPage("Read Only", 1);
    expect(await screen.findByLabelText("Note content")).toHaveValue(note.body);
    expect(api.inspectUserNotes).not.toHaveBeenCalled();
  });
  it("keeps inspected notes read-only and ignores obsolete account responses", async () => {
    const old = deferred<api.NoteList>();
    const inspected = { ...note, id: 4, title: "Inspected note", body: "<script>synthetic text</script>" };
    vi.mocked(api.inspectUserNotes).mockReturnValueOnce(old.promise).mockResolvedValueOnce({ notes: [inspected], limit: 100 });
    openPage("Admin");
    fireEvent.click(screen.getByRole("button", { name: "User Notes" }));
    await screen.findByRole("option", { name: /disabled@example.test/ });
    fireEvent.change(screen.getByLabelText("User account"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("User account"), { target: { value: "3" } });
    expect(vi.mocked(api.inspectUserNotes).mock.calls[0][1]?.aborted).toBe(true);
    fireEvent.click(await screen.findByRole("button", { name: /^Inspected note/ }));
    const details = screen.getByRole("region", { name: "Read-only note details" });
    expect(within(details).getByText(inspected.body)).toBeInTheDocument();
    expect(details.querySelector("script")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save note" })).not.toBeInTheDocument();
    await act(async () => old.resolve({ notes: [{ ...note, title: "Obsolete inspected note" }], limit: 100 }));
    expect(screen.queryByText("Obsolete inspected note")).not.toBeInTheDocument();
    expect(screen.queryByText(note.title)).not.toBeInTheDocument();
  });
  it("allows audited administrative deletion only after confirmation", async () => {
    vi.mocked(api.inspectUserNotes).mockResolvedValue({ notes: [note], limit: 100 });
    vi.mocked(api.deleteInspectedNote).mockResolvedValue(undefined);
    openPage("Admin");
    fireEvent.click(screen.getByRole("button", { name: "User Notes" }));
    await screen.findByRole("option", { name: /reader@example.test/ });
    fireEvent.change(screen.getByLabelText("User account"), { target: { value: "3" } });
    await openNote();
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete user note" }));
    expect(api.deleteInspectedNote).not.toHaveBeenCalled();
    vi.mocked(window.confirm).mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete user note" }));
    await screen.findByText("No matching notes.");
    expect(api.deleteInspectedNote).toHaveBeenCalledWith(3, note, expect.any(AbortSignal));
    expect(api.deletePersonalNote).not.toHaveBeenCalled();
  });
  it("aborts in-flight saves when the workspace is removed", async () => {
    const pending = deferred<api.PersonalNote>();
    vi.mocked(api.savePersonalNote).mockReturnValueOnce(pending.promise);
    const view = openPage(); await openNote();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Pending title" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    fireEvent.submit(screen.getByRole("form", { name: "Note editor" }));
    expect(api.savePersonalNote).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(vi.mocked(api.savePersonalNote).mock.calls[0][2]?.aborted).toBe(true);
    await act(async () => pending.resolve({ ...note, title: "Pending title", revision: 2 }));
    expect(view.onDraftStateChange).toHaveBeenLastCalledWith({ dirty: false, busy: false });
  });
});
