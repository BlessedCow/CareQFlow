import type { WalkthroughStep } from "../types";
import {
  authorizationEntrySteps,
  archiveSteps,
  calendarSteps,
  personalNotesSteps,
  finishStep,
  followUpSteps,
  insightSteps,
  dashboardSteps,
  appearanceSteps,
  settingsOverviewSteps,
  displayPreferenceSteps,
  accountSecuritySteps,
  recordReviewSteps,
  registeredOptionSteps,
  welcomeStep,
} from "./shared";

export const UR_STEPS: readonly WalkthroughStep[] = [
  welcomeStep(
    "This orientation introduces the UR workflow, from authorization entry to continued-stay reviews and follow-up. All walkthrough steps can be completed without saving patient data."
  ),
  ...dashboardSteps,
  ...displayPreferenceSteps,
  ...appearanceSteps,
  ...authorizationEntrySteps,
  ...recordReviewSteps,
  ...archiveSteps,
  ...followUpSteps,
  ...insightSteps,
  ...calendarSteps,
  ...personalNotesSteps,
  ...settingsOverviewSteps,
  ...registeredOptionSteps,
  ...accountSecuritySteps,
  finishStep(
    "You can now use the authorization work queue, review workflows and follow-up tools. Contact an Admin when organization options need to change."
  ),
];
