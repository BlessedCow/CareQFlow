import type { WalkthroughStep } from "../types";

export function welcomeStep(description: string): WalkthroughStep {
  return {
    id: "welcome",
    title: "Welcome to CareQFlow",
    description,
    page: "dashboard",
  };
}

export function finishStep(description: string): WalkthroughStep {
  return {
    id: "finish",
    title: "You're ready to use CareQFlow",
    description,
    page: "dashboard",
  };
}

export const dashboardSteps: readonly WalkthroughStep[] = [
  {
    id: "dashboard",
    title: "Dashboard",
    description:
      "The Dashboard gives you a high-level view of authorization workload, upcoming reviews, trends, and recent activity.",
    page: "dashboard",
    target: '[data-walkthrough="dashboard-workspace"]',
  },
];

export const appearanceSteps: readonly WalkthroughStep[] = [
  {
    id: "appearance",
    title: "Choose your appearance",
    description:
      "Use this control to switch between light and dark mode. Choose whichever appearance is more comfortable for you, then press Next to continue.",
    page: "settings",
    target: '[data-walkthrough="theme-toggle"]',
  },
];

export const settingsOverviewSteps: readonly WalkthroughStep[] = [
  {
    id: "settings",
    title: "Settings",
    description:
      "Settings contains organization options, dashboard preferences, workflow display settings and account security. Available actions depend on your role.",
    page: "settings",
    target: '[data-walkthrough="nav-settings"]',
  },
];

export const registeredOptionSteps: readonly WalkthroughStep[] = [
  {
    id: "facilities",
    preferredCorner: "bottom-left",
    title: "Registered facilities",
    description:
      "Facilities identify where care is provided. Only Admins can add or remove registered facilities. Contact an Admin if a required facility is missing.",
    page: "settings",
    target: '[data-walkthrough="registered-facilities"]',
  },
  {
    id: "insurances",
    preferredCorner: "bottom-left",
    title: "Registered insurances",
    description:
      "Registered insurance names are available for authorization records and filters. Only Admins can manage the registered list.",
    page: "settings",
    target: '[data-walkthrough="registered-insurances"]',
  },
  {
    id: "web-portals",
    title: "Web Portals",
    description:
      "Registered payer portals are available for web portal submissions. Only Admins can manage the list.",
    page: "settings",
    target: '[data-walkthrough="registered-web-portals"]',
  },
];

export const adminSetupSteps: readonly WalkthroughStep[] = [
  {
    id: "facilities",
    preferredCorner: "bottom-left",
    title: "Configure facilities",
    description:
      "Admins can register facilities here. Review this list and add the facilities your organization uses when appropriate. No changes are required to finish the walkthrough.",
    page: "settings",
    target: '[data-walkthrough="registered-facilities"]',
  },
  {
    id: "insurances",
    preferredCorner: "bottom-left",
    title: "Configure insurances",
    description:
      "Admins can manage payer names here. Review the options your organization uses. You do not need to add an insurance during orientation.",
    page: "settings",
    target: '[data-walkthrough="registered-insurances"]',
  },
  {
    id: "web-portals",
    title: "Web Portals",
    description:
      "Admins can register payer web portal options for web portal submissions. This setup is optional.",
    page: "settings",
    target: '[data-walkthrough="registered-web-portals"]',
  },
];

export const authorizationEntrySteps: readonly WalkthroughStep[] = [
  {
    id: "authorizations",
    title: "Authorizations",
    description:
      "The Authorizations page is your work queue. Use facility, payer, level of care, date and workload filters to locate records, or start a new authorization.",
    page: "authorizations",
    target: '[data-walkthrough="nav-authorizations"]',
  },
  {
    id: "add-authorization",
    title: "Add an authorization",
    description:
      "You may open Add Authorization to explore the form. If a record or form is already open, return to the list first. Opening or saving a record is not required to continue.",
    page: "authorizations",
    target: '[data-walkthrough="add-authorization"], [data-walkthrough="close-authorization-form"]',
  },
  {
    id: "authorization-form",
    preferredCorner: "top-right",
    title: "Authorization form",
    description:
      "The form contains client, facility, payer, level of care, authorization dates and submission information. Open a new form if you want to follow along; otherwise continue to the next walkthrough step.",
    page: "authorizations",
    target: '[data-walkthrough="authorization-form"], [data-walkthrough="add-authorization"]',
  },
  {
    id: "client-information",
    preferredCorner: "top-right",
    title: "Client information",
    description:
      "Client identifying information belongs here. Required fields must be completed before saving a real record. Do not enter patient information for training.",
    page: "authorizations",
    target: '[data-walkthrough="auth-client-name"]',
  },
  {
    id: "facility",
    preferredCorner: "top-right",
    title: "Facility",
    description:
      "Select the facility associated with the authorization. If a required name is missing, review any suggested match or confirm the unregistered name for administrative review when saved.",
    page: "authorizations",
    target: '[data-walkthrough="auth-facility"]',
  },
  {
    id: "level-of-care",
    preferredCorner: "top-right",
    title: "Level of care",
    description:
      "Choose the appropriate level of care for the authorization, using the options provided in the form.",
    page: "authorizations",
    target: '[data-walkthrough="auth-loc"]',
  },
  {
    id: "insurance",
    title: "Insurance",
    description:
      "Select the payer from registered insurance options, or confirm an unregistered name after reviewing any suggested match. Review payer contact details before saving.",
    page: "authorizations",
    target: '[data-walkthrough="auth-insurance"]',
  },
  {
    id: "authorization-type",
    title: "Authorization type",
    description:
      "Choose the authorization type. Initial is used for a new authorization, LOC Change creates a level of care change workflow, and Retro is used for retro authorization work.",
    page: "authorizations",
    target: '[data-walkthrough="auth-type"]',
  },
  {
    id: "submission-method",
    title: "Submission method",
    description:
      "Choose how the authorization was submitted. CareQFlow can show additional fields for web portals, phone calls, voicemail, or fax depending on this selection.",
    page: "authorizations",
    target: '[data-walkthrough="auth-submission-method"]',
  },
  {
    id: "pdf-intake",
    title: "PDF intake",
    description:
      "For a new initial authorization, you can optionally select a supported PDF and ask CareQFlow to propose values for the form. The PDF is processed in memory and you review the extracted values before applying them.",
    page: "authorizations",
    target: '[data-walkthrough="pdf-intake"]',
  },
  {
    id: "save-authorization",
    title: "Save the authorization",
    description:
      "Save only when you intend to create a real authorization and have verified the required information. You can close the form without saving; no record is required for training.",
    page: "authorizations",
    target: '[data-walkthrough="auth-submit"]',
  },
];

export const recordReviewSteps: readonly WalkthroughStep[] = [
  {
    id: "record-review",
    title: "Review an existing authorization",
    description:
      "Close any open entry form without saving if appropriate. When records exist, use the work queue to open an authorization and review its details, documents, decision history and timeline. You can continue even when the work queue is empty.",
    page: "authorizations",
    target: '[data-walkthrough="authorization-record"], [data-walkthrough="authorization-record-list"], [data-walkthrough="close-authorization-form"]',
  },
  {
    id: "concurrent-reviews",
    title: "Concurrent reviews and level of care changes",
    description:
      "Open an existing authorization and use its Timeline tab to review later payer decisions. Continued-stay reviews and level-of-care changes use their respective workflows. No clinical update is required during orientation.",
    page: "authorizations",
    target: '[data-walkthrough="record-timeline"], [data-walkthrough="auth-timeline"]',
  },
];

export const readOnlyRecordSteps: readonly WalkthroughStep[] = [
  {
    id: "authorizations",
    title: "Authorizations",
    description:
      "Use the authorization work queue to filter and review existing records. Your Read Only role cannot create, edit or void authorizations.",
    page: "authorizations",
    target: '[data-walkthrough="nav-authorizations"]',
  },
  {
    id: "record-review",
    title: "Review an existing authorization",
    description:
      "When a record is available, open its details to review patient and payer information, documents and preserved decision history. If the work queue is empty, you can still continue.",
    page: "authorizations",
    target: '[data-walkthrough="authorization-record"], [data-walkthrough="authorization-record-list"], [data-walkthrough="close-authorization-form"]',
  },
  {
    id: "concurrent-reviews",
    title: "Review authorization history",
    description:
      "Open an existing record and select Timeline to review concurrent reviews and level-of-care changes. You can view recorded information but cannot add or modify events.",
    page: "authorizations",
    target: '[data-walkthrough="record-timeline"]',
  },
];

export const followUpSteps: readonly WalkthroughStep[] = [
  {
    id: "denials-workspace",
    title: "Denials, P2P, appeals, and retro follow-up",
    description:
      "CareQFlow includes a dedicated workspace for denial follow-up, peer-to-peer reviews, appeals, and retro authorization work.",
    page: "denials-pipeline",
    target: '[data-walkthrough="denials-workspace-header"]',
  },
  {
    id: "denials-summary",
    title: "Follow-up summary",
    description:
      "These summary cards show how many authorization records currently have denial, P2P, appeal, or retro authorization work associated with them.",
    page: "denials-pipeline",
    target: '[data-walkthrough="denials-summary"]',
  },
  {
    id: "denials-dashboard",
    title: "Follow-up dashboard",
    description:
      "Items requiring denial, P2P, appeal, or retro follow-up appear here. Selecting an item opens its detailed workflow so dates, outcomes, notes, and follow-up information can be updated.",
    page: "denials-pipeline",
    target: '[data-walkthrough="denials-follow-up-dashboard"]',
  },
];

export const readOnlyFollowUpSteps: readonly WalkthroughStep[] = [
  {
    id: "denials-workspace",
    title: "Denials, P2P, appeals, and retro follow-up",
    description:
      "CareQFlow includes a dedicated workspace for denial follow-up, peer-to-peer reviews, appeals, and retro authorization work.",
    page: "denials-pipeline",
    target: '[data-walkthrough="denials-workspace-header"]',
  },
  {
    id: "denials-summary",
    title: "Follow-up summary",
    description:
      "These summary cards show how many authorization records currently have denial, P2P, appeal, or retro authorization work associated with them.",
    page: "denials-pipeline",
    target: '[data-walkthrough="denials-summary"]',
  },
  {
    id: "denials-dashboard",
    title: "Follow-up dashboard",
    description:
      "Use the follow-up dashboard to locate denial, P2P, appeal and retro authorization activity. Open an available item to review the recorded details without changing its workflow.",
    page: "denials-pipeline",
    target: '[data-walkthrough="denials-follow-up-dashboard"]',
  },
];

export const calendarSteps: readonly WalkthroughStep[] = [
  {
    id: "calendar",
    title: "Calendar",
    description:
      "The Calendar helps you track review dates, LCDs, and upcoming authorization activity across your work queue.",
    page: "calendar",
    target: '[data-walkthrough="nav-calendar"]',
  },
];

export const personalNotesSteps: readonly WalkthroughStep[] = [
  {
    id: "personal-notes",
    title: "Personal notes and reminders",
    description:
      "Create and manage your own working notes. Set a reminder date to display the note in Calendar. No note needs to be saved during orientation.",
    page: "notes",
    target: '[data-walkthrough="personal-notes"]',
  },
];

export const archiveSteps: readonly WalkthroughStep[] = [
  {
    id: "voided-authorizations",
    title: "Voided authorizations",
    description:
      "Search archived authorizations and review preserved history. Only Admins can restore or permanently delete voided records.",
    page: "voided-authorizations",
    target: '[data-walkthrough="nav-voided-authorizations"]',
  },
];

export const insightSteps: readonly WalkthroughStep[] = [
  {
    id: "denial-insights",
    title: "Denial Insights",
    description:
      "Review observed decision outcomes and historical associations using the available dimensions and filters. These patterns are descriptive, not predictions or proof of causation.",
    page: "denial-insights",
    target: '[data-walkthrough="nav-denial-insights"]',
  },
];

export const displayPreferenceSteps: readonly WalkthroughStep[] = [
  {
    id: "display-preferences",
    title: "Display preferences",
    description:
      "Choose a relaxed or detailed workflow view in Settings to control the operational detail shown in your work queues.",
    page: "settings",
    target: '[data-walkthrough="display-preferences"]',
  },
  {
    id: "session-display",
    title: "Session display",
    description:
      "Choose whether the header shows the remaining session time. Hiding the countdown does not disable session security warnings.",
    page: "settings",
    target: '[data-walkthrough="session-display"]',
  },
  {
    id: "dashboard-cards",
    title: "Dashboard cards",
    description:
      "Choose which cards appear on your Dashboard. Use Reset to restore the default selection.",
    page: "settings",
    target: '[data-walkthrough="dashboard-cards"]',
  },
];

export const accountSecuritySteps: readonly WalkthroughStep[] = [
  {
    id: "account-security",
    title: "Account security",
    description:
      "Open Account Security in Settings to manage your password, MFA and trusted devices. You do not need to change any security setting during orientation.",
    page: "settings",
    target: '[data-walkthrough="account-security"]',
  },
];
