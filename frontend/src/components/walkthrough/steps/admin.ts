import type { WalkthroughStep } from "../types";
import {
  adminSetupSteps,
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
  welcomeStep,
} from "./shared";

const adminNotesSteps: readonly WalkthroughStep[] = [
  {
    id: "admin-user-notes",
    title: "Review user notes",
    description:
      "Use User Notes to inspect organizational working notes when authorized. Only the note owner can edit its contents. No deletion is required during orientation.",
    page: "notes",
    target: '[data-walkthrough="admin-user-notes"]',
  },
];

const adminSteps: readonly WalkthroughStep[] = [
  {
    id: "admin-alerts",
    title: "System alerts",
    description:
      "The Alerts workspace shows pending system findings. Review proposed facility and insurance names before registering or dismissing them. The navigation bell remains visible while alerts are pending.",
    page: "adminAlerts",
    target: '[data-walkthrough="system-alerts"]',
  },
  {
    id: "admin-users",
    title: "User administration",
    description:
      "Manage user accounts, roles and active status. Users also contains password and MFA management controls and walkthrough restart. Only perform account changes when authorized.",
    page: "adminUsers",
    target: '[data-walkthrough="nav-adminUsers"]',
  },
  {
    id: "admin-audit",
    title: "Audit log",
    description:
      "Review recorded security and workflow activity using action and username filters. Audit entries may contain sensitive operational information.",
    page: "adminAudit",
    target: '[data-walkthrough="nav-adminAudit"]',
  },
  {
    id: "admin-system",
    title: "Application and database health",
    description:
      "System shows the API process status, encrypted database connection readiness and the optional API endpoint inventory. Review these indicators as part of routine administration.",
    page: "adminSystem",
    target: '[data-walkthrough="system-health"]',
  },
  {
    id: "admin-governance",
    title: "Governance attestation",
    description:
      "Review governance attestation requirements and acceptance history. Changes should reflect your organization’s approved governance process.",
    page: "adminSystem",
    target: '[aria-labelledby="governance-attestation-heading"]',
  },
  {
    id: "admin-audit-integrity",
    title: "Audit integrity",
    description:
      "Use the audit integrity section to understand verification results and investigate integrity issues according to your organization’s procedures. Verification is not required during orientation.",
    page: "adminSystem",
    target: '[aria-labelledby="audit-integrity-heading"]',
  },
  {
    id: "admin-security-monitoring",
    title: "Security monitoring",
    description:
      "Review security monitoring findings and suspicious activity in System. Refresh and investigate findings when appropriate.",
    page: "adminSystem",
    target: '[aria-labelledby="security-monitoring-heading"]',
  },
  {
    id: "admin-recovery",
    title: "Encrypted restore points",
    description:
      "System supports encrypted restore points and verification. Do not create or delete a backup merely to finish orientation.",
    page: "adminSystem",
    target: '[data-walkthrough="restore-points"]',
  },
  {
    id: "admin-database-recovery",
    title: "Database recovery",
    description:
      "Staging prepares and validates a recovery copy without replacing the active database. Follow your organization's recovery procedures. No staging is required during orientation.",
    page: "adminSystem",
    target: '[data-walkthrough="database-recovery"]',
  },
];

export const ADMIN_STEPS: readonly WalkthroughStep[] = [
  welcomeStep(
    "This orientation introduces organization setup, utilization review workflows and administrative responsibilities. You can complete every walkthrough step without changing production data or security settings."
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
  ...adminNotesSteps,
  ...settingsOverviewSteps,
  ...adminSetupSteps,
  ...accountSecuritySteps,
  ...adminSteps,
  finishStep(
    "You have reviewed the clinical and administrative workspaces. Use the organization’s approved procedures when changing permissions, security settings, backups or clinical records."
  ),
];
