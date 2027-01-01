import { API_BASE_URL, authenticatedFetch } from "./client";
import { parseDateOnly } from "../utils/authSchedule";

export interface NoteContent {
  title: string;
  body: string;
  reminder_date: string | null;
  pinned: boolean;
  completed: boolean;
}

export interface PersonalNote extends NoteContent {
  id: number;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface NoteList {
  notes: PersonalNote[];
  limit: number;
}

export interface NoteOwner {
  id: number;
  username: string;
  role: string;
  is_active: boolean;
}

const INVALID_RESPONSE = "Invalid Notes response.";
const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;

export class NotesAccessError extends Error {}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function validString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && (value.length <= maxLength || Array.from(value).length <= maxLength);
}

export function parsePersonalNote(value: unknown): PersonalNote {
  if (!record(value) || !positiveInteger(value.id) || !positiveInteger(value.revision) ||
      !validString(value.title, 160) || !value.title.trim() || !validString(value.body, 16000) ||
      (value.reminder_date !== null && (typeof value.reminder_date !== "string" || !parseDateOnly(value.reminder_date))) ||
      typeof value.pinned !== "boolean" || typeof value.completed !== "boolean" ||
      typeof value.created_at !== "string" || !Number.isFinite(Date.parse(value.created_at)) ||
      typeof value.updated_at !== "string" || !Number.isFinite(Date.parse(value.updated_at))) {
    throw new Error(INVALID_RESPONSE);
  }
  return { id: value.id, revision: value.revision, title: value.title, body: value.body,
    reminder_date: value.reminder_date, pinned: value.pinned, completed: value.completed,
    created_at: value.created_at, updated_at: value.updated_at };
}

export function parseNoteList(value: unknown): NoteList {
  if (!record(value) || value.limit !== 100 || !Array.isArray(value.notes) || value.notes.length > value.limit) {
    throw new Error(INVALID_RESPONSE);
  }
  const notes = value.notes.map(parsePersonalNote);
  if (new Set(notes.map((note) => note.id)).size !== notes.length) throw new Error(INVALID_RESPONSE);
  return { notes, limit: value.limit };
}

async function readJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
      !response.body || Number(response.headers.get("Content-Length")) > MAX_RESPONSE_BYTES) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(INVALID_RESPONSE);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  const chunks: string[] = [];
  let size = 0;
  try {
    signal.throwIfAborted();
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error(INVALID_RESPONSE);
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return JSON.parse(chunks.join("")) as unknown;
  } catch {
    cancel();
    signal.throwIfAborted();
    throw new Error(INVALID_RESPONSE);
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

async function requestJson(path: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await authenticatedFetch(`${API_BASE_URL}${path}`, {
        ...init, cache: "no-store", redirect: "error", signal: controller.signal,
      });
    } catch {
      signal?.throwIfAborted();
      throw new Error("Unable to contact the Notes service.");
    }
    if (!response.ok || controller.signal.aborted) {
      void response.body?.cancel().catch(() => undefined);
      controller.signal.throwIfAborted();
      if ([401, 403, 428].includes(response.status)) throw new NotesAccessError("Notes access is unavailable for this session.");
      if (response.status === 409) throw new Error("The note has changed or the account note limit was reached. Reload before making changes.");
      if (response.status === 404) throw new Error("The requested note or account is no longer available.");
      throw new Error("The Notes request could not be completed.");
    }
    return await readJson(response, controller.signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (controller.signal.aborted) throw new Error("The Notes request timed out.");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export async function fetchOwnNotes(signal?: AbortSignal): Promise<NoteList> {
  return parseNoteList(await requestJson("/api/notes", {}, signal));
}

export async function inspectUserNotes(ownerId: number, signal?: AbortSignal): Promise<NoteList> {
  if (!positiveInteger(ownerId)) throw new Error("Select a valid user account.");
  return parseNoteList(await requestJson(`/api/notes/users/${ownerId}`, {}, signal));
}

export async function fetchNoteOwners(signal?: AbortSignal): Promise<NoteOwner[]> {
  const value = await requestJson("/api/security/users", {}, signal);
  if (!record(value) || !Array.isArray(value.users)) throw new Error(INVALID_RESPONSE);
  return value.users.map((user: unknown) => {
    if (!record(user) || !positiveInteger(user.id) || typeof user.username !== "string" ||
        typeof user.role !== "string" || typeof user.is_active !== "boolean") throw new Error(INVALID_RESPONSE);
    return { id: user.id, username: user.username, role: user.role, is_active: user.is_active };
  });
}

export async function savePersonalNote(content: NoteContent, existing: PersonalNote | null, signal?: AbortSignal): Promise<PersonalNote> {
  const payload: NoteContent = { title: content.title, body: content.body, reminder_date: content.reminder_date,
    pinned: content.pinned, completed: content.completed };
  const response = parsePersonalNote(await requestJson(existing ? `/api/notes/${existing.id}` : "/api/notes", {
    method: existing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(existing ? { ...payload, revision: existing.revision } : payload),
  }, signal));
  if (existing && (response.id !== existing.id || response.revision !== existing.revision + 1)) throw new Error(INVALID_RESPONSE);
  return response;
}

export async function deletePersonalNote(note: PersonalNote, signal?: AbortSignal): Promise<void> {
  const response = await requestJson(`/api/notes/${note.id}?revision=${note.revision}`, { method: "DELETE" }, signal);
  if (!record(response) || response.deleted !== true) throw new Error(INVALID_RESPONSE);
}

export async function fetchOwnNote(noteId: number, signal?: AbortSignal): Promise<PersonalNote> {
  if (!positiveInteger(noteId)) throw new Error(INVALID_RESPONSE);
  const note = parsePersonalNote(await requestJson(`/api/notes/${noteId}`, {}, signal));
  if (note.id !== noteId) throw new Error(INVALID_RESPONSE);
  return note;
}

export async function fetchNoteReminders(signal?: AbortSignal): Promise<{ id: number; title: string; dateKey: string }[]> {
  const value = await requestJson("/api/notes/reminders", {}, signal);
  if (!record(value) || !Array.isArray(value.reminders) || value.reminders.length > 100) throw new Error(INVALID_RESPONSE);
  const reminders = value.reminders.map((item: unknown) => {
    if (!record(item) || !positiveInteger(item.id) || !validString(item.title, 160) || !item.title.trim() ||
        typeof item.reminder_date !== "string" || !parseDateOnly(item.reminder_date)) throw new Error(INVALID_RESPONSE);
    return { id: item.id, title: item.title, dateKey: item.reminder_date };
  });
  if (new Set(reminders.map((item) => item.id)).size !== reminders.length) throw new Error(INVALID_RESPONSE);
  return reminders;
}

export async function deleteInspectedNote(ownerId: number, note: PersonalNote, signal?: AbortSignal): Promise<void> {
  if (!positiveInteger(ownerId) || !positiveInteger(note.id) || !positiveInteger(note.revision)) throw new Error(INVALID_RESPONSE);
  const response = await requestJson(`/api/notes/users/${ownerId}/${note.id}?revision=${note.revision}`, { method: "DELETE" }, signal);
  if (!record(response) || response.deleted !== true) throw new Error(INVALID_RESPONSE);
}

export interface RegisteredNameReview {
  id: number;
  category: "facility" | "insurance";
  name: string;
  created_at: string;
}

export interface RegisteredNameReviewList {
  notes: RegisteredNameReview[];
  has_more: boolean;
}

export async function fetchRegisteredNameReviews(afterId: number, signal?: AbortSignal): Promise<RegisteredNameReviewList> {
  if (afterId !== 0 && !positiveInteger(afterId)) throw new Error(INVALID_RESPONSE);
  const value = await requestJson(`/api/notes/registered-name-reviews?after_id=${afterId}`, {}, signal);
  if (!record(value) || !Array.isArray(value.notes) || value.notes.length > 25 || typeof value.has_more !== "boolean") throw new Error(INVALID_RESPONSE);
  let previousId = afterId;
  const notes = value.notes.map((item: unknown): RegisteredNameReview => {
    if (!record(item) || !positiveInteger(item.id) || item.id <= previousId ||
        (item.category !== "facility" && item.category !== "insurance") ||
        typeof item.name !== "string" || !item.name.trim() || typeof item.created_at !== "string" ||
        !Number.isFinite(Date.parse(item.created_at))) throw new Error(INVALID_RESPONSE);
    previousId = item.id;
    return { id: item.id, category: item.category, name: item.name, created_at: item.created_at };
  });
  if (value.has_more && notes.length !== 25) throw new Error(INVALID_RESPONSE);
  return { notes, has_more: value.has_more };
}

export async function fetchSystemAlertStatus(signal?: AbortSignal): Promise<boolean> {
  const response = await requestJson("/api/notes/registered-name-reviews/status", {}, signal);
  if (!record(response) || typeof response.pending !== "boolean") throw new Error(INVALID_RESPONSE);
  return response.pending;
}

export async function registerReviewedName(note: RegisteredNameReview, signal?: AbortSignal): Promise<void> {
  const response = await requestJson("/api/registered-options", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category: note.category, name: note.name }),
  }, signal);
  if (!record(response) || !positiveInteger(response.id) || response.category !== note.category ||
      typeof response.name !== "string" || !response.name.trim()) throw new Error(INVALID_RESPONSE);
}

export async function dismissRegisteredNameReview(id: number, signal?: AbortSignal): Promise<void> {
  if (!positiveInteger(id)) throw new Error(INVALID_RESPONSE);
  const response = await requestJson(`/api/notes/registered-name-reviews/${id}`, { method: "DELETE" }, signal);
  if (!record(response) || response.deleted !== true) throw new Error(INVALID_RESPONSE);
}
