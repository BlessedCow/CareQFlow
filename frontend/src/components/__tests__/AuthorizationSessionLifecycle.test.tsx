import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import * as authApi from "../../api/authStatus";
import * as notesApi from "../../api/notes";
import {
  fetchRegisteredOptions,
  type RegisteredOption,
} from "../../api/registeredOptions";
import * as eventApi from "../../api/authEvents";
import * as security from "../../api/security";
import type { AuthSession } from "../../api/security";
import type { AuthRequest } from "../../types/auth";
import { localDateKey } from "../../utils/dateRanges";
import type { AuthorizationsPage } from "../../pages/AuthorizationsPage";
import type { LoginPage } from "../LoginPage";
import type { SessionTimeoutManager } from "../SessionTimeoutManager";

vi.mock("../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/client")>()),
  broadcastSessionLogout: vi.fn(),
}));
vi.mock("../../api/authStatus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/authStatus")>()),
  fetchAuthRequests: vi.fn(),
  createAuthRequest: vi.fn(),
  updateAuthRequest: vi.fn(),
  requestAuthDeleteChallenge: vi.fn(),
  deleteAuthRequest: vi.fn(),
  voidAuthRequest: vi.fn(),
}));
vi.mock("../../api/notes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/notes")>()),
  fetchOwnNotes: vi.fn(),
  fetchSystemAlertStatus: vi.fn().mockResolvedValue(false),
  fetchOwnNote: vi.fn(),
  fetchNoteReminders: vi.fn(),
  savePersonalNote: vi.fn(),
}));
vi.mock("../../api/authEvents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/authEvents")>()),
  fetchAuthEvents: vi.fn().mockResolvedValue([]),
  createAuthEvent: vi.fn(),
  updateAuthEvent: vi.fn(),
  deleteAuthEvent: vi.fn(),
}));
vi.mock("../../api/security", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/security")>()),
  fetchCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  recordSessionActivity: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../api/governance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/governance")>()),
  fetchGovernanceStatus: vi.fn().mockResolvedValue({
    current: true,
    required_version: 1,
    required_document_revision: "test",
    attestation: null,
  }),
}));
vi.mock("../../api/registeredOptions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/registeredOptions")>()),
  fetchRegisteredOptions: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../pages/DashboardPage", () => ({ DashboardPage: () => null }));
vi.mock("../SessionTimeoutManager", () => ({
  SessionTimeoutManager: ({
    onSessionExpired,
    onWarningVisibilityChange,
  }: ComponentProps<typeof SessionTimeoutManager>) => (
    <>
      <button onClick={onSessionExpired}>Expire test session</button>
      <button onClick={() => onWarningVisibilityChange(true)}>
        Show test session warning
      </button>
    </>
  ),
}));
vi.mock("../LoginPage", () => ({
  LoginPage: ({ onLogin }: ComponentProps<typeof LoginPage>) => (
    <button onClick={() => onLogin(session(2))}>Sign into next session</button>
  ),
}));
vi.mock("../../pages/AuthorizationsPage", () => ({
  AuthorizationsPage: (props: ComponentProps<typeof AuthorizationsPage>) => (
    <>
      {props.authsError && <p role="alert">{props.authsError}</p>}
      {props.filteredData.map((record) => (
        <div key={record.id}>
          <p>{record.patientId}</p>
          <button onClick={() => props.onDeleteAuth(record)}>
            Request delete {record.id}
          </button>
          <button onClick={() => props.onVoidAuth(record)}>
            Request void {record.id}
          </button>
          <button onClick={() => props.onEditAuth(record)}>
            Edit test record {record.id}
          </button>
          <button onClick={() => props.onManageDenialFollowUp(record)}>
            Manage test follow-up {record.id}
          </button>
          <button
            onClick={() => props.onEditAuth({ ...record, isVoided: true })}
          >
            Edit voided test record {record.id}
          </button>
        </div>
      ))}
      <button onClick={props.onShowAddAuthForm}>Open test form</button>
      <form aria-label="Direct write callback" onSubmit={props.onSubmitAuth}>
        <button>Invoke write callback</button>
      </form>
      <button onClick={() => void props.onAddTimelineEvent()}>
        Invoke timeline create
      </button>
      <button onClick={() => void props.onAddTimelineEventAndReturn()}>
        Invoke timeline create and return
      </button>
      <button
        onClick={() =>
          void props.onUpdateTimelineEvent(1, { notes: "Synthetic" })
        }
      >
        Invoke timeline update
      </button>
      <button
        onClick={() =>
          void props.onUpdateTimelineEventAndReturn(1, { notes: "Synthetic" })
        }
      >
        Invoke timeline update and return
      </button>
      <button onClick={() => void props.onConfirmDeleteTimelineEvent(1)}>
        Invoke timeline delete
      </button>
      {props.showAddAuthForm && (
        <form aria-label="Test authorization" onSubmit={props.onSubmitAuth}>
          <label>
            Test patient
            <input
              value={props.newAuthForm.clientName}
              onChange={(event) =>
                props.onFieldChange("clientName", event.target.value)
              }
            />
          </label>
          <button disabled={props.isCreatingAuth}>
            Save test authorization
          </button>
        </form>
      )}
    </>
  ),
}));

function session(id: number, role = "Admin"): AuthSession {
  return {
    user: {
      id,
      username: `test-user-${id}`,
      role,
      is_active: true,
      last_login_at: null,
      password_changed_at: "2026-01-01",
      must_change_password: false,
      mfa_enabled: true,
      walkthrough_status: "completed",
    },
    session: { expires_at: new Date(Date.now() + 600_000).toISOString() },
  };
}

function record(id: string, patientId: string): AuthRequest {
  const date = new Date(Date.now() - 86_400_000);
  return {
    id,
    patientId,
    memberId: "",
    authNumber: "",
    groupNumber: "",
    dateOfBirth: "",
    date,
    dateStr: date.toISOString().slice(0, 10),
    facility: "Test Facility",
    payer: "Test Payer",
    loc: "RTC",
    status: "Approved",
    requestedDays: 5,
    approvedDays: 5,
    urSpecialist: "Unassigned",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function clickAndFlush(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
}

async function openList() {
  await clickAndFlush(
    await screen.findByRole("button", { name: "Authorizations" })
  );
}
async function openDelete(id: string) {
  fireEvent.click(
    await screen.findByRole("button", { name: `Request delete ${id}` })
  );
  return within(screen.getByRole("dialog", { name: "delete authorization" }));
}

function fillDelete(dialog: ReturnType<typeof within>) {
  fireEvent.change(dialog.getByLabelText("Reason"), {
    target: { value: "Synthetic reason" },
  });
  fireEvent.change(dialog.getByLabelText("Six-digit authenticator code"), {
    target: { value: "123456" },
  });
}

async function nextSession() {
  await clickAndFlush(
    screen.getByRole("button", { name: "Expire test session" })
  );
  vi.mocked(authApi.fetchAuthRequests).mockResolvedValue([
    record("2", "New session patient"),
  ]);
  await clickAndFlush(
    await screen.findByRole("button", { name: "Sign into next session" })
  );
  await openList();
  await screen.findByText("New session patient");
}

describe("authorization session boundaries", () => {
  beforeEach(() => {
    const storage = new Map<string, string>();

    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, String(value));
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
      clear: () => {
        storage.clear();
      },
      key: (index: number) => Array.from(storage.keys())[index] ?? null,
      get length() {
        return storage.size;
      },
    });

    vi.clearAllMocks();
    vi.mocked(security.fetchCurrentUser).mockResolvedValue(session(1));
    vi.mocked(security.logoutUser).mockResolvedValue(undefined);
    vi.mocked(notesApi.fetchOwnNotes)
      .mockReset()
      .mockResolvedValue({ notes: [], limit: 100 });
    vi.mocked(notesApi.savePersonalNote).mockReset();
    vi.mocked(notesApi.fetchOwnNote).mockReset();
    vi.mocked(notesApi.fetchNoteReminders).mockReset().mockResolvedValue([]);
    vi.mocked(authApi.fetchAuthRequests).mockResolvedValue([
      record("1", "Old session patient"),
    ]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute("data-cqf-theme");
  });

  it("clears an open deletion confirmation, reason and MFA code on logout", async () => {
    render(<App />);
    await openList();
    fillDelete(await openDelete("1"));
    await clickAndFlush(screen.getByRole("button", { name: "Logout" }));
    vi.mocked(authApi.fetchAuthRequests).mockResolvedValue([
      record("2", "New session patient"),
    ]);
    await clickAndFlush(
      await screen.findByRole("button", { name: "Sign into next session" })
    );
    await openList();
    expect(
      screen.queryByRole("dialog", { name: "delete authorization" })
    ).not.toBeInTheDocument();
    const dialog = await openDelete("2");
    expect(dialog.getByLabelText("Reason")).toHaveValue("");
    expect(dialog.getByLabelText("Six-digit authenticator code")).toHaveValue(
      ""
    );
    expect(screen.queryByText("Old session patient")).not.toBeInTheDocument();
  });

  it("does not submit a late deletion challenge under a new session", async () => {
    const challenge = deferred<{
      challenge_token: string;
      expires_at: string;
    }>();
    vi.mocked(authApi.requestAuthDeleteChallenge).mockReturnValueOnce(
      challenge.promise
    );
    render(<App />);
    await openList();
    const dialog = await openDelete("1");
    fillDelete(dialog);
    fireEvent.click(
      dialog.getByRole("button", { name: "Verify MFA and delete" })
    );
    expect(authApi.requestAuthDeleteChallenge).toHaveBeenCalledWith("1");
    await nextSession();
    const newDialog = await openDelete("2");
    fireEvent.change(newDialog.getByLabelText("Reason"), {
      target: { value: "New draft" },
    });
    await act(async () =>
      challenge.resolve({
        challenge_token: "old-test-challenge",
        expires_at: "2026-12-04",
      })
    );
    expect(authApi.deleteAuthRequest).not.toHaveBeenCalled();
    expect(newDialog.getByLabelText("Reason")).toHaveValue("New draft");
  });

  it("ignores an old authorization refresh that finishes in a new session", async () => {
    render(<App />);
    await openList();
    fireEvent.click(
      await screen.findByRole("button", { name: "Request void 1" })
    );
    const dialog = within(
      screen.getByRole("dialog", { name: "void authorization" })
    );
    fireEvent.change(dialog.getByLabelText("Reason"), {
      target: { value: "Synthetic reason" },
    });
    const refresh = deferred<AuthRequest[]>();
    vi.mocked(authApi.fetchAuthRequests).mockReturnValueOnce(refresh.promise);
    vi.mocked(authApi.voidAuthRequest).mockResolvedValueOnce(undefined);
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Confirm void" }));
    });
    expect(authApi.fetchAuthRequests).toHaveBeenCalledTimes(2);
    await nextSession();
    await act(async () =>
      refresh.resolve([record("1", "Old refresh patient")])
    );
    expect(screen.queryByText("Old refresh patient")).not.toBeInTheDocument();
    expect(screen.getByText("New session patient")).toBeVisible();
  });

  it("does not overwrite a new session draft or release its save indicator on old save completion", async () => {
    const oldSave = deferred<AuthRequest>();
    const newSave = deferred<AuthRequest>();
    vi.mocked(authApi.createAuthRequest)
      .mockReturnValueOnce(oldSave.promise)
      .mockReturnValueOnce(newSave.promise);
    render(<App />);
    await openList();
    fireEvent.click(screen.getByRole("button", { name: "Open test form" }));
    fireEvent.change(screen.getByLabelText("Test patient"), {
      target: { value: "Old draft" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save test authorization" })
    );
    expect(
      screen.getByRole("button", { name: "Save test authorization" })
    ).toBeDisabled();
    await nextSession();
    fireEvent.click(screen.getByRole("button", { name: "Open test form" }));
    fireEvent.change(screen.getByLabelText("Test patient"), {
      target: { value: "New draft" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save test authorization" })
    );
    expect(authApi.createAuthRequest).toHaveBeenCalledTimes(2);
    await act(async () => oldSave.resolve(record("3", "Old saved patient")));
    expect(screen.getByLabelText("Test patient")).toHaveValue("New draft");
    expect(
      screen.getByRole("button", { name: "Save test authorization" })
    ).toBeDisabled();
    expect(screen.queryByText("Old saved patient")).not.toBeInTheDocument();
    await act(async () => newSave.resolve(record("4", "New saved patient")));
    expect(
      screen.queryByRole("form", { name: "Test authorization" })
    ).not.toBeInTheDocument();
    expect(screen.getByText("New saved patient")).toBeVisible();
  });

  it("rejects write callbacks for a read-only user even if invoked by a child", async () => {
    vi.mocked(security.fetchCurrentUser).mockResolvedValue(
      session(1, "Read Only")
    );
    render(<App />);
    await openList();
    fireEvent.click(
      await screen.findByRole("button", { name: "Request delete 1" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Request void 1" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open test form" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit test record 1" }));
    expect(
      screen.queryByRole("form", { name: "Test authorization" })
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Invoke write callback" })
    );
    expect(authApi.createAuthRequest).not.toHaveBeenCalled();
    expect(eventApi.fetchAuthEvents).not.toHaveBeenCalled();
    expect(authApi.requestAuthDeleteChallenge).not.toHaveBeenCalled();
    expect(authApi.voidAuthRequest).not.toHaveBeenCalled();
  });

  it("does not open the editor for a voided authorization", async () => {
    render(<App />);
    await openList();
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit voided test record 1" })
    );
    expect(
      screen.queryByRole("form", { name: "Test authorization" })
    ).not.toBeInTheDocument();
    expect(eventApi.fetchAuthEvents).not.toHaveBeenCalled();
  });

  it("blocks authorization and timeline writes during a session warning", async () => {
    render(<App />);
    await openList();
    await act(async () => {
      fireEvent.click(
        await screen.findByRole("button", { name: "Edit test record 1" })
      );
    });
    expect(eventApi.fetchAuthEvents).toHaveBeenCalledWith("1");
    expect(
      screen.getByRole("form", { name: "Test authorization" })
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Show test session warning" })
    );
    for (const name of [
      "Invoke timeline create",
      "Invoke timeline create and return",
      "Invoke timeline update",
      "Invoke timeline update and return",
      "Invoke timeline delete",
      "Invoke write callback",
    ]) {
      fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(eventApi.createAuthEvent).not.toHaveBeenCalled();
    expect(eventApi.updateAuthEvent).not.toHaveBeenCalled();
    expect(eventApi.deleteAuthEvent).not.toHaveBeenCalled();
    expect(authApi.createAuthRequest).not.toHaveBeenCalled();
    expect(authApi.updateAuthRequest).not.toHaveBeenCalled();
    expect(
      screen.getByRole("form", { name: "Test authorization" })
    ).toBeVisible();
  });

  it("preserves an existing authorization when registered options arrive late", async () => {
    const options = deferred<RegisteredOption[]>();

    const existingRecord: AuthRequest = {
      ...record("1", "Existing patient"),
      facility: "Previous Facility",
      payer: "Previous Payer",
      portalName: "Previous Portal",
      submissionMethods: "Web Portal",
    };

    vi.mocked(fetchRegisteredOptions).mockReturnValueOnce(options.promise);

    vi.mocked(authApi.fetchAuthRequests).mockResolvedValue([existingRecord]);

    vi.mocked(authApi.updateAuthRequest).mockResolvedValue(existingRecord);

    render(<App />);
    await openList();

    await act(async () => {
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Edit test record 1",
        })
      );
    });

    await act(async () => {
      options.resolve([
        {
          id: 1,
          category: "facility",
          name: "New Facility",
          is_protected: false,
          created_at: "2026-01-01",
          updated_at: "2026-01-01",
        },
        {
          id: 2,
          category: "insurance",
          name: "New Payer",
          is_protected: false,
          created_at: "2026-01-01",
          updated_at: "2026-01-01",
        },
        {
          id: 3,
          category: "web_portal",
          name: "New Portal",
          is_protected: false,
          created_at: "2026-01-01",
          updated_at: "2026-01-01",
        },
      ]);
    });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Save test authorization",
        })
      );
    });

    expect(authApi.updateAuthRequest).toHaveBeenCalledTimes(1);

    expect(authApi.updateAuthRequest).toHaveBeenCalledWith(
      "1",
      expect.objectContaining({
        facility: "Previous Facility",
        insurance: "Previous Payer",
        portal_name: "Previous Portal",
      })
    );
  });

  it("blocks follow-up writes during a session warning", async () => {
    render(<App />);
    await openList();
    await clickAndFlush(
      await screen.findByRole("button", { name: "Manage test follow-up 1" })
    );
    fireEvent.change(screen.getByLabelText("Reason Notes"), {
      target: { value: "Synthetic draft" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Show test session warning" })
    );
    expect(screen.getByLabelText("Reason Notes")).toBeDisabled();
    fireEvent.submit(
      screen.getByRole("form", { name: "Denial tracking form" })
    );
    expect(authApi.updateAuthRequest).not.toHaveBeenCalled();
  });

  it("ignores a follow-up response from a previous session without disturbing the current save", async () => {
    const oldSave = deferred<AuthRequest>();
    const newSave = deferred<AuthRequest>();
    vi.mocked(authApi.updateAuthRequest)
      .mockReturnValueOnce(oldSave.promise)
      .mockReturnValueOnce(newSave.promise);
    render(<App />);
    await openList();
    await clickAndFlush(
      await screen.findByRole("button", { name: "Manage test follow-up 1" })
    );
    fireEvent.change(screen.getByLabelText("Reason Notes"), {
      target: { value: "Old draft" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save Denial Details" })
    );
    await nextSession();
    await clickAndFlush(
      await screen.findByRole("button", { name: "Manage test follow-up 2" })
    );
    fireEvent.change(screen.getByLabelText("Reason Notes"), {
      target: { value: "New draft" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save Denial Details" })
    );
    expect(authApi.updateAuthRequest).toHaveBeenCalledTimes(2);
    await act(async () => oldSave.resolve(record("1", "Old saved follow-up")));
    expect(screen.getByLabelText("Reason Notes")).toHaveValue("New draft");
    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
    await act(async () =>
      newSave.resolve({
        ...record("2", "New session patient"),
        status: "Denied",
        denialReasonNotes: "New draft",
      })
    );
    expect(screen.getByText("Follow-up details saved.")).toBeVisible();
    expect(screen.getByLabelText("Reason Notes")).toHaveValue("New draft");
  });

  it("hides note contents and aborts saves when a session warning appears", async () => {
    const note: notesApi.PersonalNote = {
      id: 1,
      revision: 1,
      title: "Session reminder",
      body: "Sensitive synthetic body",
      reminder_date: null,
      pinned: false,
      completed: false,
      created_at: "2026-12-01T12:00:00Z",
      updated_at: "2026-12-01T12:00:00Z",
    };
    const pending = deferred<notesApi.PersonalNote>();
    vi.mocked(notesApi.fetchOwnNotes).mockResolvedValue({
      notes: [note],
      limit: 100,
    });
    vi.mocked(notesApi.savePersonalNote).mockReturnValueOnce(pending.promise);
    render(<App />);
    await clickAndFlush(await screen.findByRole("button", { name: "Notes" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /^Session reminder/ })
    );
    fireEvent.change(screen.getByLabelText("Note content"), {
      target: { value: "Unsaved text" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Show test session warning" })
    );
    expect(vi.mocked(notesApi.savePersonalNote).mock.calls[0][2]?.aborted).toBe(
      true
    );
    expect(screen.queryByLabelText("Note content")).not.toBeInTheDocument();
    expect(screen.queryByText(note.title)).not.toBeInTheDocument();
    await act(async () =>
      pending.resolve({ ...note, revision: 2, body: "Unsaved text" })
    );
    expect(screen.queryByText("Note saved.")).not.toBeInTheDocument();
  });

  it("does not display notes returned by a previous session", async () => {
    const pending = deferred<notesApi.NoteList>();
    vi.mocked(notesApi.fetchOwnNotes)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ notes: [], limit: 100 });
    render(<App />);
    await clickAndFlush(await screen.findByRole("button", { name: "Notes" }));
    await nextSession();
    await clickAndFlush(screen.getByRole("button", { name: "Notes" }));
    await screen.findByText("No matching notes.");
    await act(async () =>
      pending.resolve({
        notes: [
          {
            id: 1,
            revision: 1,
            title: "Previous session note",
            body: "Synthetic",
            reminder_date: null,
            pinned: false,
            completed: false,
            created_at: "2026-12-01T12:00:00Z",
            updated_at: "2026-12-01T12:00:00Z",
          },
        ],
        limit: 100,
      })
    );
    expect(vi.mocked(notesApi.fetchOwnNotes).mock.calls[0][0]?.aborted).toBe(
      true
    );
    expect(screen.queryByText("Previous session note")).not.toBeInTheDocument();
  });

  it("opens a personal calendar reminder without leaving the Calendar", async () => {
    vi.mocked(security.fetchCurrentUser).mockResolvedValue(
      session(1, "Read Only")
    );
    const note: notesApi.PersonalNote = {
      id: 7,
      revision: 1,
      title: "Personal task",
      body: "Synthetic private body",
      reminder_date: localDateKey(new Date()),
      pinned: false,
      completed: false,
      created_at: "2026-12-01T12:00:00Z",
      updated_at: "2026-12-01T12:00:00Z",
    };
    vi.mocked(notesApi.fetchNoteReminders).mockResolvedValue([
      { id: note.id, title: note.title, dateKey: localDateKey(new Date()) },
    ]);
    vi.mocked(notesApi.fetchOwnNote).mockResolvedValue(note);
    render(<App />);
    await clickAndFlush(
      await screen.findByRole("button", { name: "Calendar" })
    );
    const calendar = await screen.findByRole("region", {
      name: "Authorization Calendar",
    });
    const reminder = await within(calendar).findByRole("button", {
      name: /Note reminder: Personal task/,
    });
    expect(screen.queryByText(note.body)).not.toBeInTheDocument();
    fireEvent.click(reminder);
    const dialog = await screen.findByRole("dialog", { name: "Note reminder" });
    expect(await within(dialog).findByText(note.body)).toBeInTheDocument();
    expect(notesApi.fetchOwnNote).toHaveBeenCalledWith(
      7,
      expect.any(AbortSignal)
    );
    expect(notesApi.fetchOwnNotes).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(
      screen.queryByRole("dialog", { name: "Note reminder" })
    ).not.toBeInTheDocument();
    expect(calendar).toBeVisible();
  });

  it("closes the reminder and discards a late response during a session warning", async () => {
    const note: notesApi.PersonalNote = {
      id: 8,
      revision: 1,
      title: "Private reminder",
      body: "Late note contents",
      reminder_date: localDateKey(new Date()),
      pinned: false,
      completed: false,
      created_at: "2026-12-01T12:00:00Z",
      updated_at: "2026-12-01T12:00:00Z",
    };
    const pending = deferred<notesApi.PersonalNote>();
    vi.mocked(notesApi.fetchNoteReminders).mockResolvedValue([
      { id: note.id, title: note.title, dateKey: localDateKey(new Date()) },
    ]);
    vi.mocked(notesApi.fetchOwnNote).mockReturnValueOnce(pending.promise);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Calendar" }));
    const warning = screen.getByRole("button", {
      name: "Show test session warning",
    });
    const calendar = await screen.findByRole("region", {
      name: "Authorization Calendar",
    });
    fireEvent.click(
      await within(calendar).findByRole("button", {
        name: /Note reminder: Private reminder/,
      })
    );
    expect(
      await screen.findByRole("dialog", { name: "Note reminder" })
    ).toBeInTheDocument();
    fireEvent.click(warning);
    expect(vi.mocked(notesApi.fetchOwnNote).mock.calls[0][1]?.aborted).toBe(
      true
    );
    expect(
      screen.queryByRole("dialog", { name: "Note reminder" })
    ).not.toBeInTheDocument();
    await act(async () => pending.resolve(note));
    expect(screen.queryByText(note.body)).not.toBeInTheDocument();
  });
});
