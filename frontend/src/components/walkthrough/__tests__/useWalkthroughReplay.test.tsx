import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { CurrentUser } from "../../../api/security";
import { useWalkthroughReplay } from "../useWalkthroughReplay";

type ReplayUser = Pick<CurrentUser, "id" | "role" | "walkthrough_status">;

interface ReplayProps {
  user: ReplayUser | null;
  workspaceReady: boolean;
}

const completedUser: ReplayUser = {
  id: 1,
  role: "UR",
  walkthrough_status: "completed",
};

function renderReplay(initialProps: ReplayProps) {
  return renderHook(
    ({ user, workspaceReady }) => useWalkthroughReplay(user, workspaceReady),
    { initialProps }
  );
}

describe("useWalkthroughReplay", () => {
  it.each(["completed", "skipped"] as const)(
    "allows a %s walkthrough to be replayed and reopened",
    async (status) => {
      const { result } = renderReplay({
        user: { ...completedUser, walkthrough_status: status },
        workspaceReady: true,
      });

      expect(result.current.canReplay).toBe(true);
      expect(result.current.isReplaying).toBe(false);

      act(() => {
        result.current.startReplay();
      });
      expect(result.current.isReplaying).toBe(true);

      await act(async () => {
        await result.current.closeReplay();
      });
      expect(result.current.isReplaying).toBe(false);
      expect(result.current.canReplay).toBe(true);

      act(() => {
        result.current.startReplay();
      });
      expect(result.current.isReplaying).toBe(true);
    }
  );

  it("does not offer replay during initial onboarding", () => {
    const { result } = renderReplay({
      user: { ...completedUser, walkthrough_status: "pending" },
      workspaceReady: true,
    });

    act(() => {
      result.current.startReplay();
    });

    expect(result.current.canReplay).toBe(false);
    expect(result.current.isReplaying).toBe(false);
  });

  const changes: [string, ReplayProps][] = [
    [
      "another account",
      { user: { ...completedUser, id: 2 }, workspaceReady: true },
    ],
    [
      "a changed role",
      { user: { ...completedUser, role: "Read Only" }, workspaceReady: true },
    ],
    [
      "a pending walkthrough",
      {
        user: { ...completedUser, walkthrough_status: "pending" },
        workspaceReady: true,
      },
    ],
    [
      "loss of workspace access",
      { user: completedUser, workspaceReady: false },
    ],
    ["logout", { user: null, workspaceReady: false }],
  ];

  it.each(changes)("clears replay on %s", (_description, changedProps) => {
    const originalProps: ReplayProps = {
      user: completedUser,
      workspaceReady: true,
    };
    const { result, rerender } = renderReplay(originalProps);

    act(() => {
      result.current.startReplay();
    });
    expect(result.current.isReplaying).toBe(true);

    rerender(changedProps);
    expect(result.current.isReplaying).toBe(false);

    rerender(originalProps);
    expect(result.current.isReplaying).toBe(false);
  });
});
