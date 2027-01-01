import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { CurrentUser } from "../../../api/security";
import type { AppPage } from "../../../types/navigation";
import { AppShell } from "../AppShell";

function userWithRole(role: string): CurrentUser {
  return {
    id: 1,
    username: "user@example.com",
    role,
    is_active: true,
    last_login_at: null,
    password_changed_at: "2026-09-01T00:00:00+00:00",
    must_change_password: false,
    mfa_enabled: false,
    walkthrough_status: "completed",
    walkthrough_step: null,
  };
}

function renderShell(
  role: string,
  activePage: AppPage = "dashboard",
  darkMode = false,
  walkthroughStatus: CurrentUser["walkthrough_status"] = "completed",
  onReplayWalkthrough?: () => void,
  hasSystemAlerts = false,
  walkthroughActive = false
) {
  const onPageChange = vi.fn();
  const onToggleDarkMode = vi.fn();
  const onLogout = vi.fn();

  render(
    <AppShell
      activePage={activePage}
      darkMode={darkMode}
      currentUser={{
        ...userWithRole(role),
        walkthrough_status: walkthroughStatus,
      }}
      canManageUsers={role === "Admin"}
      hasSystemAlerts={hasSystemAlerts}
      walkthroughActive={walkthroughActive}
      onPageChange={onPageChange}
      onToggleDarkMode={onToggleDarkMode}
      onReplayWalkthrough={onReplayWalkthrough}
      onLogout={onLogout}
    >
      <div>Page content</div>
    </AppShell>
  );

  return {
    onPageChange,
    onToggleDarkMode,
    onLogout,
  };
}

describe("AppShell system alert indicator", () => {
  it.each(["Admin", "UR", "Read Only"])(
    "limits pending alert indicators to Admin (%s)",
    (role) => {
      renderShell(role, "dashboard", false, "completed", undefined, true);
      expect(
        screen.getByRole("button", { name: "Notes" })
      ).toHaveAccessibleName("Notes");
      if (role === "Admin") {
        expect(
          screen.getByRole("button", { name: "Alerts Pending system alerts" })
        ).toBeInTheDocument();
      } else {
        expect(
          screen.queryByRole("button", { name: /^Alerts/ })
        ).not.toBeInTheDocument();
      }
    }
  );
});

describe("AppShell alerts navigation", () => {
  it("opens the separate administrative alerts workspace without a pending indicator", () => {
    const { onPageChange } = renderShell("Admin");
    fireEvent.click(screen.getByRole("button", { name: "Alerts" }));
    expect(onPageChange).toHaveBeenCalledWith("adminAlerts");
  });
});

describe("AppShell denial insights navigation", () => {
  it("shows Denial Insights to Admin users", () => {
    renderShell("Admin");

    expect(
      screen.getByRole("button", {
        name: /Denial Insights/i,
      })
    ).toBeInTheDocument();
  });

  it("shows Denial Insights to UR users", () => {
    renderShell("UR");

    expect(
      screen.getByRole("button", {
        name: /Denial Insights/i,
      })
    ).toBeInTheDocument();
  });

  it("hides Denial Insights from Read Only users", () => {
    renderShell("Read Only");

    expect(
      screen.queryByRole("button", {
        name: /Denial Insights/i,
      })
    ).not.toBeInTheDocument();
  });

  it("navigates to the Denial Insights page", () => {
    const { onPageChange } = renderShell("UR");

    fireEvent.click(
      screen.getByRole("button", {
        name: /Denial Insights/i,
      })
    );

    expect(onPageChange).toHaveBeenCalledWith("denial-insights");
  });
});

describe("AppShell horizontal navigation", () => {
  it("provides access to administrative pages for Admin users", () => {
    renderShell("Admin");

    const navigation = screen.getByRole("navigation", {
      name: "Main navigation",
    });

    for (const label of ["Users", "Audit Log", "System"]) {
      expect(
        within(navigation).getByRole("button", {
          name: label,
        })
      ).toBeInTheDocument();
    }
  });

  it.each(["UR", "Read Only"])(
    "hides administrative navigation from %s users",
    (role) => {
      renderShell(role);

      const navigation = screen.getByRole("navigation", {
        name: "Main navigation",
      });

      for (const label of ["Users", "Audit Log", "System"]) {
        expect(
          within(navigation).queryByRole("button", {
            name: label,
          })
        ).not.toBeInTheDocument();
      }
    }
  );

  it("preserves permitted navigation for Read Only users", () => {
    renderShell("Read Only");

    const navigation = screen.getByRole("navigation", {
      name: "Main navigation",
    });

    for (const label of [
      "Dashboard",
      "Authorizations",
      "Clinical Assessments",
      "Voided Authorizations",
      "Denials / P2P / Retro",
      "Calendar",
      "Notes",
      "Settings",
    ]) {
      expect(
        within(navigation).getByRole("button", {
          name: label,
        })
      ).toBeInTheDocument();
    }
  });

  it("identifies the active page and navigates to another page", () => {
    const { onPageChange } = renderShell("UR", "authorizations");

    const navigation = screen.getByRole("navigation", {
      name: "Main navigation",
    });

    const activeButton = within(navigation).getByRole("button", {
      name: "Authorizations",
    });

    expect(activeButton).toHaveAttribute("aria-current", "page");

    const calendarButton = within(navigation).getByRole("button", {
      name: "Calendar",
    });

    expect(calendarButton).not.toHaveAttribute("aria-current");

    fireEvent.click(calendarButton);

    expect(onPageChange).toHaveBeenCalledWith("calendar");
  });

  it("preserves navigation and theme walkthrough targets", () => {
    renderShell("Admin");

    const navigation = screen.getByRole("navigation", {
      name: "Main navigation",
    });

    const expectedTargets: Record<string, AppPage> = {
      Dashboard: "dashboard",
      Authorizations: "authorizations",
      "Clinical Assessments": "clinical-assessments",
      "Voided Authorizations": "voided-authorizations",
      "Denials / P2P / Retro": "denials-pipeline",
      Calendar: "calendar",
      Notes: "notes",
      Alerts: "adminAlerts",
      "Denial Insights": "denial-insights",
      Settings: "settings",
      Users: "adminUsers",
      "Audit Log": "adminAudit",
      System: "adminSystem",
    };

    for (const [label, page] of Object.entries(expectedTargets)) {
      expect(
        within(navigation).getByRole("button", {
          name: label,
        })
      ).toHaveAttribute("data-walkthrough", `nav-${page}`);
    }

    expect(
      screen.getByRole("button", {
        name: "Switch to dark mode",
      })
    ).toHaveAttribute("data-walkthrough", "theme-toggle");
  });

  it("preserves theme switching and logout callbacks", () => {
    const { onToggleDarkMode, onLogout } = renderShell("Admin");

    fireEvent.click(
      screen.getByRole("button", {
        name: "Switch to dark mode",
      })
    );

    expect(onToggleDarkMode).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Logout",
      })
    );

    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it("renders the active workspace using the selected theme", () => {
    const { onToggleDarkMode } = renderShell("Admin", "adminSystem", true);

    const main = screen.getByRole("main");
    const shell = main.closest("[data-cqf-theme]");

    expect(shell).toHaveAttribute("data-cqf-theme", "dark");

    expect(
      within(main).getByRole("heading", {
        level: 1,
        name: "System",
      })
    ).toBeInTheDocument();

    expect(within(main).getByText("Page content")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Switch to light mode",
      })
    );

    expect(onToggleDarkMode).toHaveBeenCalledTimes(1);
  });
});

describe("AppShell walkthrough replay", () => {
  it.each(["Admin", "UR", "Read Only"])(
    "allows %s users to replay a completed walkthrough",
    (role) => {
      const onReplay = vi.fn();
      renderShell(role, "dashboard", false, "completed", onReplay);

      fireEvent.click(
        screen.getByRole("button", { name: "Replay walkthrough" })
      );

      expect(onReplay).toHaveBeenCalledTimes(1);
    }
  );

  it("allows replay after a walkthrough was skipped", () => {
    const onReplay = vi.fn();
    renderShell("Read Only", "dashboard", false, "skipped", onReplay);

    fireEvent.click(screen.getByRole("button", { name: "Replay walkthrough" }));

    expect(onReplay).toHaveBeenCalledTimes(1);
  });

  it("does not offer replay while onboarding is pending", () => {
    renderShell("UR", "dashboard", false, "pending", vi.fn());

    expect(
      screen.queryByRole("button", { name: "Replay walkthrough" })
    ).not.toBeInTheDocument();
  });

  it("does not offer replay when the callback is unavailable", () => {
    renderShell("UR");

    expect(
      screen.queryByRole("button", { name: "Replay walkthrough" })
    ).not.toBeInTheDocument();
  });

  describe("AppShell session controls", () => {
    it("renders the session control in the header outside the workspace", () => {
      render(
        <AppShell
          activePage="authorizations"
          darkMode={false}
          currentUser={userWithRole("UR")}
          canManageUsers={false}
          onPageChange={vi.fn()}
          onToggleDarkMode={vi.fn()}
          onLogout={vi.fn()}
          sessionControl={<span>Session: 10:00</span>}
        >
          <button type="button">Next page</button>
        </AppShell>
      );

      const header = screen.getByRole("banner");
      const workspace = screen.getByRole("main");

      expect(within(header).getByText("Session: 10:00")).toBeInTheDocument();

      expect(
        within(workspace).queryByText("Session: 10:00")
      ).not.toBeInTheDocument();

      expect(
        within(workspace).getByRole("button", {
          name: "Next page",
        })
      ).toBeEnabled();
    });
  });
});

describe("AppShell mobile navigation", () => {
  it("opens the mobile menu, preserves role restrictions, and closes after navigation", () => {
    const { onPageChange } = renderShell("UR");
    const toggle = screen.getByRole("button", { name: /^Navigation/ });
    const navigation = screen.getByRole("navigation", {
      name: "Main navigation",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("aria-controls", navigation.id);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      within(navigation).queryByRole("button", { name: "Users" })
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(navigation).getByRole("button", { name: "Calendar" })
    );
    expect(onPageChange).toHaveBeenCalledWith("calendar");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the menu with Escape", () => {
    renderShell("Admin");
    const toggle = screen.getByRole("button", { name: /^Navigation/ });
    fireEvent.click(toggle);
    fireEvent.keyDown(screen.getByRole("button", { name: "Dashboard" }), {
      key: "Escape",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
  });

  it("keeps walkthrough navigation targets available without a collapsed menu", () => {
    renderShell("Admin", "dashboard", false, "pending", undefined, false, true);
    expect(
      screen.queryByRole("button", { name: /^Navigation/ })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Users" })).toHaveAttribute(
      "data-walkthrough",
      "nav-adminUsers"
    );
  });
});
