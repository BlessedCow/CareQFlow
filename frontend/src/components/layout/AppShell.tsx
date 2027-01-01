import {
  Activity,
  BellRing,
  ChevronDown,
  LogOut,
  Menu,
  Moon,
  Sun,
} from "lucide-react";
import { useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import type { AppPage } from "../../types/navigation";
import { cn } from "../../utils/cn";
import type { CurrentUser } from "../../api/security";

interface AppShellProps {
  activePage: AppPage;
  darkMode: boolean;
  currentUser: CurrentUser;
  canManageUsers: boolean;
  hasSystemAlerts?: boolean;
  walkthroughActive?: boolean;
  children: ReactNode;
  workspaceRef?: Ref<HTMLElement>;
  sessionControl?: ReactNode;
  onPageChange: (page: AppPage) => void;
  onToggleDarkMode: () => void;
  onReplayWalkthrough?: () => void;
  onLogout: () => void;
}

interface NavigationItem {
  page: AppPage;
  label: string;
}

const navigationItems: NavigationItem[] = [
  { page: "dashboard", label: "Dashboard" },
  { page: "authorizations", label: "Authorizations" },
  { page: "clinical-assessments", label: "Clinical Assessments" },
  { page: "voided-authorizations", label: "Voided Authorizations" },
  { page: "denials-pipeline", label: "Denials / P2P / Retro" },
  { page: "calendar", label: "Calendar" },
  { page: "notes", label: "Notes" },
];

const denialInsightsNavigationItems: NavigationItem[] = [
  { page: "denial-insights", label: "Denial Insights" },
];

const settingsNavigationItem: NavigationItem = {
  page: "settings",
  label: "Settings",
};

const adminNavigationItems: NavigationItem[] = [
  { page: "adminAlerts", label: "Alerts" },
  { page: "adminUsers", label: "Users" },
  { page: "adminAudit", label: "Audit Log" },
  { page: "adminSystem", label: "System" },
];

const PAGE_TITLES: Record<AppPage, string> = {
  dashboard: "Dashboard",
  authorizations: "Authorizations",
  "clinical-assessments": "Clinical Assessments",
  "voided-authorizations": "Voided Authorizations",
  "denials-pipeline": "Denials / P2P / Retro",
  calendar: "Calendar",
  notes: "Notes",
  settings: "Settings",
  adminAlerts: "Alerts",
  adminUsers: "Users",
  adminAudit: "Audit Log",
  adminSystem: "System",
  "denial-insights": "Denial Insights",
};

const PAGE_DESCRIPTIONS: Record<AppPage, string> = {
  dashboard: "Authorization performance and workload overview",
  authorizations: "View and manage authorization records",
  "clinical-assessments":
    "Review scores and supporting evidence by authorization",
  "voided-authorizations": "Search voided records and review preserved history",
  "denials-pipeline":
    "Track denials, peer reviews, appeals, and retro auth follow-up",
  calendar: "Track review dates, coverage and personal reminders",
  notes: "Manage working notes and personal reminders",
  settings: "Configure CareQFlow preferences",
  adminAlerts: "Review and resolve administrative system alerts",
  adminUsers: "Manage local CareQFlow users and roles",
  adminAudit: "Review recorded security and workflow activity",
  adminSystem: "Monitor health and manage encrypted restore points",
  "denial-insights":
    "Review observed authorization decision patterns and historical associations",
};

export function AppShell({
  activePage,
  darkMode,
  currentUser,
  canManageUsers,
  hasSystemAlerts = false,
  walkthroughActive = false,
  children,
  workspaceRef,
  sessionControl,
  onPageChange,
  onToggleDarkMode,
  onReplayWalkthrough,
  onLogout,
}: AppShellProps) {
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLButtonElement>(null);

  const canViewDenialInsights =
    currentUser.role === "Admin" || currentUser.role === "UR";

  const visibleNavigationItems = [
    ...navigationItems,
    ...(canViewDenialInsights ? denialInsightsNavigationItems : []),
    settingsNavigationItem,
    ...(canManageUsers && currentUser.role === "Admin"
      ? adminNavigationItems
      : []),
  ];

  const headerControlClassName =
    "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 md:min-h-9 " +
    "rounded-[var(--cqf-radius-sm)] px-3 text-sm " +
    "text-[color:var(--cqf-nav-text)] " +
    "hover:bg-[var(--cqf-nav-hover)] " +
    "focus-visible:outline-2 " +
    "focus-visible:outline-offset-[-2px] " +
    "focus-visible:outline-[color:var(--cqf-nav-text)]";

  return (
    <div
      data-cqf-theme={darkMode ? "dark" : "light"}
      className={cn(
        "cqf-app flex h-dvh min-h-0 flex-col overflow-hidden",
        darkMode && "dark"
      )}
    >
      <header className="shrink-0">
        <div
          className={cn(
            "flex min-h-12 flex-wrap items-center justify-between",
            "gap-x-4 gap-y-2 px-3 py-2 sm:px-6",
            "bg-[var(--cqf-nav-primary)]",
            "text-[color:var(--cqf-nav-text)]"
          )}
        >
          <div className="flex shrink-0 items-center gap-2">
            <Activity
              aria-hidden="true"
              className="h-6 w-6 text-[color:var(--cqf-nav-muted)]"
            />

            <span className="text-lg font-semibold">CareQFlow</span>

            <span
              className={cn(
                "ml-2 hidden border-l pl-3 text-xs sm:inline",
                "border-[var(--cqf-nav-hover)]",
                "text-[color:var(--cqf-nav-muted)]"
              )}
            >
              Utilization Review
            </span>
          </div>

          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {sessionControl}

            {onReplayWalkthrough &&
              currentUser.walkthrough_status !== "pending" && (
                <button
                  type="button"
                  aria-label="Replay walkthrough"
                  onClick={onReplayWalkthrough}
                  className={headerControlClassName}
                >
                  Walkthrough
                </button>
              )}
            <button
              type="button"
              data-walkthrough="theme-toggle"
              aria-label={
                darkMode ? "Switch to light mode" : "Switch to dark mode"
              }
              onClick={onToggleDarkMode}
              className={headerControlClassName}
            >
              {darkMode ? (
                <Sun aria-hidden="true" className="h-4 w-4" />
              ) : (
                <Moon aria-hidden="true" className="h-4 w-4" />
              )}
            </button>

            <div
              className={cn(
                "min-w-0 max-w-48 border-l px-3",
                "border-[var(--cqf-nav-hover)]"
              )}
            >
              <p
                className="truncate text-xs font-medium"
                title={currentUser.username}
              >
                {currentUser.username}
              </p>

              <p className="text-xs text-[color:var(--cqf-nav-muted)]">
                {currentUser.role}
              </p>
            </div>

            <button
              type="button"
              onClick={onLogout}
              className={headerControlClassName}
            >
              <LogOut aria-hidden="true" className="h-4 w-4" />
              Logout
            </button>
          </div>
        </div>

        {!walkthroughActive && (
          <button
            ref={mobileMenuRef}
            type="button"
            aria-expanded={mobileNavigationOpen}
            aria-controls="cqf-main-navigation"
            onClick={() => setMobileNavigationOpen((open) => !open)}
            className={cn(
              "flex min-h-11 w-full items-center gap-2 px-3 text-sm font-medium md:hidden",
              "border-b border-[var(--cqf-nav-hover)] bg-[var(--cqf-nav-secondary)]",
              "text-[color:var(--cqf-nav-text)] focus-visible:outline-2"
            )}
          >
            <Menu aria-hidden="true" className="h-5 w-5 shrink-0" />
            Navigation
            {canManageUsers &&
              currentUser.role === "Admin" &&
              hasSystemAlerts && (
                <BellRing
                  aria-label="Pending system alerts"
                  role="img"
                  className="h-4 w-4 shrink-0 text-amber-300"
                />
              )}
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "ml-auto h-4 w-4 shrink-0",
                mobileNavigationOpen && "rotate-180"
              )}
            />
          </button>
        )}
        <nav
          id="cqf-main-navigation"
          aria-label="Main navigation"
          onKeyDown={(event) => {
            if (event.key === "Escape" && mobileNavigationOpen) {
              setMobileNavigationOpen(false);
              mobileMenuRef.current?.focus();
            }
          }}
          className={cn(
            "items-stretch px-2 sm:px-4 md:flex md:flex-wrap md:overflow-visible md:max-h-none",
            walkthroughActive
              ? "flex flex-nowrap overflow-x-auto"
              : mobileNavigationOpen
              ? "flex max-h-[40dvh] flex-col overflow-y-auto md:flex-row"
              : "hidden md:flex",
            "border-b border-[var(--cqf-nav-hover)]",
            "bg-[var(--cqf-nav-secondary)]"
          )}
        >
          {visibleNavigationItems.map((item) => {
            const isActive = activePage === item.page;
            const showAlertIndicator =
              item.page === "adminAlerts" &&
              currentUser.role === "Admin" &&
              hasSystemAlerts;

            return (
              <button
                key={item.page}
                type="button"
                data-walkthrough={`nav-${item.page}`}
                aria-current={isActive ? "page" : undefined}
                aria-label={
                  showAlertIndicator
                    ? "Alerts Pending system alerts"
                    : undefined
                }
                onClick={() => {
                  setMobileNavigationOpen(false);
                  onPageChange(item.page);
                  if (
                    mobileNavigationOpen &&
                    mobileMenuRef.current?.getClientRects().length
                  ) {
                    mobileMenuRef.current.focus();
                  }
                }}
                className={cn(
                  "flex min-h-11 shrink-0 items-center md:min-h-10",
                  "whitespace-nowrap border-b-[3px] px-3",
                  "text-[13px]",
                  "focus-visible:outline-2",
                  "focus-visible:outline-offset-[-3px]",
                  "focus-visible:outline-[color:var(--cqf-nav-text)]",
                  isActive
                    ? cn(
                        "border-b-[color:var(--cqf-nav-muted)]",
                        "bg-[var(--cqf-nav-active)]",
                        "font-semibold",
                        "text-[color:var(--cqf-nav-text)]"
                      )
                    : cn(
                        "border-b-transparent",
                        "font-medium",
                        "text-[color:var(--cqf-nav-muted)]",
                        "hover:bg-[var(--cqf-nav-hover)]",
                        "hover:text-[color:var(--cqf-nav-text)]"
                      )
                )}
              >
                {item.label}
                {showAlertIndicator && (
                  <span
                    aria-hidden="true"
                    className="ml-2 inline-flex text-amber-300"
                    title="Pending system alerts"
                  >
                    <BellRing aria-hidden="true" className="h-4 w-4" />
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main ref={workspaceRef} className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="w-full space-y-4 px-3 py-4 sm:px-4 lg:px-6">
          <div className="min-w-0">
            <h1 className="text-[22px] font-semibold leading-tight">
              {PAGE_TITLES[activePage]}
            </h1>

            <p
              className={cn(
                "mt-1 text-[13px]",
                "text-[color:var(--cqf-text-secondary)]"
              )}
            >
              {PAGE_DESCRIPTIONS[activePage]}
            </p>
          </div>

          {children}
        </div>
      </main>
    </div>
  );
}
