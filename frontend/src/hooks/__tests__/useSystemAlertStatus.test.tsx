import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchSystemAlertStatus } from "../../api/notes";
import { useSystemAlertStatus } from "../useSystemAlertStatus";

vi.mock("../../api/notes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/notes")>()),
  fetchSystemAlertStatus: vi.fn(),
}));

const fetchStatus = vi.mocked(fetchSystemAlertStatus);

describe("system alert status", () => {
  beforeEach(() => {
    fetchStatus.mockReset();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  });
  afterEach(() => vi.restoreAllMocks());

  it("does not fetch without authorized access and refreshes pending status on demand", async () => {
    fetchStatus.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const { result, rerender } = renderHook(({ enabled }) => useSystemAlertStatus(enabled, "session", "notes"), {
      initialProps: { enabled: false },
    });
    expect(fetchStatus).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.pending).toBe(true));
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(fetchStatus).toHaveBeenCalledTimes(2);
  });

  it("clears status and ignores an obsolete session response", async () => {
    let resolve!: (value: boolean) => void;
    fetchStatus.mockReturnValueOnce(new Promise((done) => { resolve = done; })).mockResolvedValueOnce(false);
    const { result, rerender } = renderHook(({ session }) => useSystemAlertStatus(true, session, "notes"), {
      initialProps: { session: "first" },
    });
    rerender({ session: "second" });
    expect(fetchStatus.mock.calls[0][0]?.aborted).toBe(true);
    await act(async () => resolve(true));
    expect(result.current.pending).toBe(false);
  });
});
