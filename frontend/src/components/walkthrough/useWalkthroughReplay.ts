import { useCallback, useEffect, useState } from "react";
import type { CurrentUser } from "../../api/security";

type ReplayUser = Pick<CurrentUser, "id" | "role" | "walkthrough_status">;

export function useWalkthroughReplay(
  user: ReplayUser | null,
  workspaceReady: boolean
) {
  const ownerKey =
    workspaceReady &&
    user &&
    (user.walkthrough_status === "completed" ||
      user.walkthrough_status === "skipped")
      ? JSON.stringify([user.id, user.role, user.walkthrough_status])
      : null;

  const [replayOwner, setReplayOwner] = useState<string | null>(null);

  useEffect(() => {
    setReplayOwner(null);
  }, [ownerKey]);

  const startReplay = useCallback(() => {
    if (ownerKey !== null) {
      setReplayOwner(ownerKey);
    }
  }, [ownerKey]);

  const closeReplay = useCallback(async () => {
    setReplayOwner(null);
  }, []);

  return {
    canReplay: ownerKey !== null,
    isReplaying: ownerKey !== null && replayOwner === ownerKey,
    startReplay,
    closeReplay,
  };
}