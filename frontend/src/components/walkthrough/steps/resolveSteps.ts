import type { WalkthroughStep } from "../types";
import { ADMIN_STEPS } from "./admin";
import { READ_ONLY_STEPS } from "./readOnly";
import { UR_STEPS } from "./ur";

export function resolveWalkthroughSteps(
  role: string
): readonly WalkthroughStep[] {
  switch (role) {
    case "Admin":
      return ADMIN_STEPS;
    case "UR":
      return UR_STEPS;
    default:
      return READ_ONLY_STEPS;
  }
}
