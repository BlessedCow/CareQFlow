import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAuthEvent,
  deleteAuthEvent,
  fetchAuthEvents,
  updateAuthEvent,
  type AuthEvent,
} from "../../api/authEvents";
import { useAuthorizationEvents } from "../useAuthorizationEvents";

vi.mock("../../api/authEvents", () => ({
  fetchAuthEvents: vi.fn(),
  createAuthEvent: vi.fn(),
  updateAuthEvent: vi.fn(),
  deleteAuthEvent: vi.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function event(authId: number): AuthEvent {
  return {
    id: authId,
    authId,
    eventType: "Review",
    eventDate: "2026-09-01",
    eventTime: "",
    outcome: "Approved",
    notes: "",
    requestedDays: 5,
    approvedDays: 5,
    authStartDate: "",
    authEndDate: "",
    reviewDueDate: "",
    createdAt: "",
    updatedAt: "",
  };
}

describe("useAuthorizationEvents record navigation", () => {
  beforeEach(() => vi.resetAllMocks());

  it("does not populate the timeline after a record is closed", async () => {
    const pending = deferred<AuthEvent[]>();
    vi.mocked(fetchAuthEvents).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useAuthorizationEvents());
    let load!: Promise<void>;
    act(() => {
      load = result.current.loadAuthEvents("1");
    });
    expect(result.current.isLoadingAuthEvents).toBe(true);
    act(() => result.current.clearAuthEvents());
    expect(result.current.isLoadingAuthEvents).toBe(false);
    await act(async () => {
      pending.resolve([event(1)]);
      await load;
    });
    expect(result.current.authEvents).toEqual([]);
    expect(result.current.authEventsError).toBeNull();
  });

  it("does not let a previous record replace a newer timeline", async () => {
    const first = deferred<AuthEvent[]>();
    const second = deferred<AuthEvent[]>();
    vi.mocked(fetchAuthEvents)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useAuthorizationEvents());
    let older!: Promise<void>;
    let newer!: Promise<void>;
    act(() => {
      older = result.current.loadAuthEvents("1");
    });
    act(() => {
      newer = result.current.loadAuthEvents("2");
    });
    await act(async () => {
      second.resolve([event(2)]);
      await newer;
    });
    await act(async () => {
      first.resolve([event(1)]);
      await older;
    });
    expect(result.current.authEvents).toEqual([event(2)]);
    expect(result.current.isLoadingAuthEvents).toBe(false);
  });

  it("ignores a stale error without stopping the current loading state", async () => {
    const first = deferred<AuthEvent[]>();
    const second = deferred<AuthEvent[]>();
    vi.mocked(fetchAuthEvents)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useAuthorizationEvents());
    let older!: Promise<void>;
    let newer!: Promise<void>;
    act(() => {
      older = result.current.loadAuthEvents("1");
    });
    act(() => {
      newer = result.current.loadAuthEvents("2");
    });
    await act(async () => {
      first.reject(new Error("Old request failed"));
      await older;
    });
    expect(result.current.authEventsError).toBeNull();
    expect(result.current.isLoadingAuthEvents).toBe(true);
    await act(async () => {
      second.resolve([event(2)]);
      await newer;
    });
    expect(result.current.authEvents).toEqual([event(2)]);
    expect(result.current.isLoadingAuthEvents).toBe(false);
  });
});


describe("useAuthorizationEvents mutation lifecycle", () => {
  beforeEach(() => vi.resetAllMocks());

  async function setup() {
    vi.mocked(fetchAuthEvents).mockImplementation(async (id) => [event(Number(id))]);
    const hook = renderHook(() => useAuthorizationEvents());
    await act(async () => hook.result.current.loadAuthEvents("1"));
    return hook;
  }

  it("ignores a late create after a new record is opened", async () => {
    const { result } = await setup();
    const pending = deferred<AuthEvent>();
    const afterSave = vi.fn().mockResolvedValue(undefined);
    vi.mocked(createAuthEvent).mockReturnValueOnce(pending.promise);
    let save!: Promise<void>;
    act(() => { save = result.current.handleAddTimelineEvent("1", afterSave); });
    await act(async () => result.current.loadAuthEvents("2"));
    act(() => result.current.handleTimelineEventFieldChange("notes", "New draft"));
    await act(async () => { pending.resolve({ ...event(1), id: 3 }); await save; });
    expect(result.current.authEvents).toEqual([event(2)]);
    expect(result.current.timelineEventForm.notes).toBe("New draft");
    expect(result.current.isSavingAuthEvent).toBe(false);
    expect(afterSave).not.toHaveBeenCalled();
  });

  it("ignores a late update after reopening the same authorization", async () => {
    const { result } = await setup();
    const pending = deferred<AuthEvent>();
    vi.mocked(updateAuthEvent).mockReturnValueOnce(pending.promise);
    let save!: Promise<void>;
    act(() => { save = result.current.handleUpdateTimelineEvent("1", 1, { notes: "Old edit" }); });
    act(() => result.current.clearAuthEvents());
    await act(async () => result.current.loadAuthEvents("1"));
    act(() => result.current.handleStartEditTimelineEvent(event(1)));
    await act(async () => { pending.resolve({ ...event(1), notes: "Old edit" }); await save; });
    expect(result.current.authEvents).toEqual([event(1)]);
    expect(result.current.editingAuthEventId).toBe(1);
  });

  it("ignores an old delete failure without unlocking a newer save", async () => {
    const { result } = await setup();
    const deletion = deferred<void>();
    const creation = deferred<AuthEvent>();
    vi.mocked(deleteAuthEvent).mockReturnValueOnce(deletion.promise);
    vi.mocked(createAuthEvent).mockReturnValueOnce(creation.promise);
    let oldSave!: Promise<void>;
    let newSave!: Promise<void>;
    act(() => { oldSave = result.current.handleConfirmDeleteTimelineEvent("1", 1); });
    await act(async () => result.current.loadAuthEvents("2"));
    act(() => { newSave = result.current.handleAddTimelineEvent("2"); });
    await act(async () => { deletion.reject(new Error("Old failure")); await oldSave; });
    expect(result.current.authEventsError).toBeNull();
    expect(result.current.isSavingAuthEvent).toBe(true);
    await act(async () => { creation.resolve({ ...event(2), id: 3 }); await newSave; });
    expect(result.current.isSavingAuthEvent).toBe(false);
    expect(result.current.authEvents.map((item) => item.id)).toEqual([3, 2]);
  });

  it("does not clear the new record's delete confirmation after a stale success", async () => {
    const { result } = await setup();
    const pending = deferred<void>();
    vi.mocked(deleteAuthEvent).mockReturnValueOnce(pending.promise);
    let save!: Promise<void>;
    act(() => { save = result.current.handleConfirmDeleteTimelineEvent("1", 1); });
    await act(async () => result.current.loadAuthEvents("2"));
    act(() => result.current.handleStartDeleteTimelineEvent(2));
    await act(async () => { pending.resolve(undefined); await save; });
    expect(result.current.confirmingDeleteAuthEventId).toBe(2);
    expect(result.current.authEvents).toEqual([event(2)]);
  });

  it("keeps the draft and does not invoke the return callback on a rejected save", async () => {
    const { result } = await setup();
    const afterSave = vi.fn().mockResolvedValue(undefined);
    vi.mocked(createAuthEvent).mockRejectedValueOnce(new Error("Rejected"));
    act(() => result.current.handleTimelineEventFieldChange("notes", "Retain draft"));
    await act(async () => result.current.handleAddTimelineEvent("1", afterSave));
    expect(result.current.timelineEventForm.notes).toBe("Retain draft");
    expect(result.current.authEventsError).toBe("Rejected");
    expect(afterSave).not.toHaveBeenCalled();
    expect(result.current.isSavingAuthEvent).toBe(false);
  });

  it("blocks duplicate writes through completion of the follow-up refresh", async () => {
    const { result } = await setup();
    const refresh = deferred<void>();
    const pending = deferred<AuthEvent>();
    const afterSave = vi.fn(() => refresh.promise);
    vi.mocked(createAuthEvent).mockReturnValueOnce(pending.promise);
    let save!: Promise<void>;
    act(() => {
      save = result.current.handleAddTimelineEvent("1", afterSave);
      void result.current.handleAddTimelineEvent("1", afterSave);
    });
    expect(createAuthEvent).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve({ ...event(1), id: 3 }); });
    expect(afterSave).toHaveBeenCalledTimes(1);
    expect(result.current.isSavingAuthEvent).toBe(true);
    await act(async () => result.current.handleConfirmDeleteTimelineEvent("1", 1));
    expect(deleteAuthEvent).not.toHaveBeenCalled();
    await act(async () => { refresh.resolve(undefined); await save; });
    expect(result.current.isSavingAuthEvent).toBe(false);
    expect(result.current.authEvents.map((item) => item.id)).toEqual([3, 1]);
  });

  it("invalidates the follow-up refresh guard when the record is cleared", async () => {
    const { result } = await setup();
    const refresh = deferred<void>();
    const observations: boolean[] = [];
    const afterSave = vi.fn(async (isCurrent: () => boolean) => {
      observations.push(isCurrent());
      await refresh.promise;
      observations.push(isCurrent());
    });
    vi.mocked(createAuthEvent).mockResolvedValueOnce({ ...event(1), id: 3 });
    let save!: Promise<void>;
    await act(async () => { save = result.current.handleAddTimelineEvent("1", afterSave); });
    expect(afterSave).toHaveBeenCalledTimes(1);
    act(() => result.current.clearAuthEvents());
    await act(async () => { refresh.resolve(undefined); await save; });
    expect(observations).toEqual([true, false]);
    expect(result.current.authEvents).toEqual([]);
    expect(result.current.isSavingAuthEvent).toBe(false);
  });

  it("distinguishes a saved change from a failed authorization refresh", async () => {
    const { result } = await setup();
    vi.mocked(createAuthEvent).mockResolvedValueOnce({ ...event(1), id: 3 });
    await act(async () => result.current.handleAddTimelineEvent("1", async () => {
      throw new Error("Refresh failed");
    }));
    expect(result.current.authEvents.map((item) => item.id)).toEqual([3, 1]);
    expect(result.current.authEventsError).toMatch(/Timeline change saved/);
    expect(result.current.isSavingAuthEvent).toBe(false);
  });

  it("rejects a mismatched authorization response", async () => {
    const { result } = await setup();
    vi.mocked(createAuthEvent).mockResolvedValueOnce(event(2));
    const afterSave = vi.fn().mockResolvedValue(undefined);
    await act(async () => result.current.handleAddTimelineEvent("1", afterSave));
    expect(result.current.authEvents).toEqual([event(1)]);
    expect(result.current.authEventsError).toMatch(/does not match the authorization/);
    expect(afterSave).not.toHaveBeenCalled();
  });
});
