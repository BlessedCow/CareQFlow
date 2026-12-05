import type { WalkthroughStep } from "../types";
import {
  archiveSteps,
  calendarSteps,
  personalNotesSteps,
  finishStep,
  dashboardSteps,
  appearanceSteps,
  settingsOverviewSteps,
  displayPreferenceSteps,
  accountSecuritySteps,
  readOnlyFollowUpSteps,
  readOnlyRecordSteps,
  registeredOptionSteps,
  welcomeStep,
} from "./shared";

export const READ_ONLY_STEPS: readonly WalkthroughStep[] = [
  welcomeStep(
    "This orientation introduces the workspaces available to Read Only users. You can review records and use personal preferences without changing clinical or administrative information."
  ),
  ...dashboardSteps,
  ...displayPreferenceSteps,
  ...appearanceSteps,
  ...readOnlyRecordSteps,
  ...archiveSteps,
  ...readOnlyFollowUpSteps,
  ...calendarSteps,
  ...personalNotesSteps,
  ...settingsOverviewSteps,
  ...registeredOptionSteps,
  ...accountSecuritySteps,
  finishStep(
    "You can now navigate the available workspaces and review existing authorization information. Your Read Only permissions remain unchanged."
  ),
];
