import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { DataTable } from "../../components/DataTable";
import { AuthorizationReturnActions } from "../../components/authorizations/AuthorizationReturnActions";
import type { AuthRequest } from "../../types/auth";
import {
  authorizationWorkspaceLabels,
  useAuthorizationNavigation,
  type AuthorizationOrigin,
} from "../useAuthorizationNavigation";

const origins: AuthorizationOrigin[] = [
  "dashboard",
  "authorizations",
  "voided-authorizations",
  "calendar",
];
const records: AuthRequest[] = Array.from(
  { length: 60 },
  (_, index): AuthRequest => ({
    id: String(index),
    patientId: `Sample ${index}`,
    memberId: "",
    authNumber: "",
    groupNumber: "",
    dateOfBirth: "",
    date: new Date(2026, 8, 1),
    dateStr: "2026-09-01",
    facility: "Sample Facility",
    payer: "Sample Payer",
    loc: "RTC",
    status: "Approved",
    requestedDays: 5,
    approvedDays: 5,
    urSpecialist: "Unassigned",
  })
);

const navigationRecords = records.slice(0, 5);

function NavigationHarness({
  data = navigationRecords,
}: {
  data?: AuthRequest[];
}) {
  const navigation = useAuthorizationNavigation();
  const [viewing, setViewing] = useState(false);
  const open = () => {
    navigation.openDetails();
    setViewing(true);
  };
  const back = (destination?: AuthorizationOrigin) => {
    setViewing(false);
    navigation.returnFromDetails(destination);
  };
  return (
    <>
      <nav aria-label="Workspaces">
        {origins.map((page) => (
          <button
            key={page}
            onClick={() => {
              setViewing(false);
              navigation.setActivePage(page);
            }}
          >
            {authorizationWorkspaceLabels[page]}
          </button>
        ))}
      </nav>
      <main ref={navigation.workspaceRef}>
        {origins.map(
          (page) =>
            navigation.shouldMountWorkspace(page, viewing) && (
              <div
                key={page}
                hidden={navigation.activePage !== page || viewing}
              >
                <h2>{authorizationWorkspaceLabels[page]}</h2>
                <label>
                  Workspace selection
                  <input defaultValue="" />
                </label>
                <DataTable
                  data={data}
                  darkMode={false}
                  onView={open}
                  onDelete={() => {}}
                />
              </div>
            )
        )}
        {viewing && (
          <section aria-label="Record details">
            <AuthorizationReturnActions
              origin={navigation.detailsReturnPage}
              onBack={() => back()}
              onOpenAuthorizationList={() => back("authorizations")}
            />
          </section>
        )}
      </main>
    </>
  );
}

function selectWorkspace(page: AuthorizationOrigin) {
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "Workspaces" })).getByRole(
      "button",
      { name: authorizationWorkspaceLabels[page] }
    )
  );
}

function openFirstRecord() {
  fireEvent.click(
    screen.getAllByRole("button", {
      name: /View authorization record for Sample/,
    })[0]
  );
}

const returnCases: [AuthorizationOrigin, string, boolean][] = [
  ["dashboard", "Back to Dashboard", true],
  ["authorizations", "Back to List", false],
  ["voided-authorizations", "Back to Voided List", false],
  ["calendar", "Back to Calendar", true],
];

describe("authorization workspace navigation", () => {
  it.each(returnCases)(
    "returns from %s to the originating workspace",
    (origin, label, hasListAction) => {
      render(<NavigationHarness />);
      selectWorkspace(origin);
      const main = screen.getByRole("main");
      main.scrollTop = 120;
      fireEvent.change(
        screen.getByRole("textbox", { name: "Workspace selection" }),
        { target: { value: "retained" } }
      );
      openFirstRecord();
      expect(main.scrollTop).toBe(0);
      expect(
        screen.queryByRole("textbox", { name: "Workspace selection" })
      ).not.toBeInTheDocument();
      const actions = screen.getByRole("navigation", {
        name: "Authorization record navigation",
      });
      const secondary = within(actions).queryByRole("button", {
        name: "Authorization List",
      });
      if (hasListAction) expect(secondary).toBeInTheDocument();
      else expect(secondary).not.toBeInTheDocument();
      fireEvent.click(within(actions).getByRole("button", { name: label }));
      expect(
        screen.getByRole("heading", {
          name: authorizationWorkspaceLabels[origin],
        })
      ).toBeVisible();
      expect(
        screen.getByRole("textbox", { name: "Workspace selection" })
      ).toHaveValue("retained");
      expect(main.scrollTop).toBe(120);
      expect(
        screen.queryByRole("navigation", {
          name: "Authorization record navigation",
        })
      ).not.toBeInTheDocument();
    }
  );

  it.each(["dashboard", "calendar"] as const)(
    "opens the active authorization list from %s",
    (origin) => {
      render(<NavigationHarness />);
      selectWorkspace(origin);
      screen.getByRole("main").scrollTop = 140;
      openFirstRecord();
      fireEvent.click(
        screen.getByRole("button", { name: "Authorization List" })
      );
      expect(
        screen.getByRole("heading", { name: "Authorizations" })
      ).toBeVisible();
      expect(screen.getByRole("main").scrollTop).toBe(0);
      expect(
        screen.queryByRole("heading", {
          name: authorizationWorkspaceLabels[origin],
        })
      ).not.toBeInTheDocument();
      openFirstRecord();
      expect(
        screen.getByRole("button", { name: "Back to List" })
      ).toBeVisible();
    }
  );

  it("retains the real DataTable search, page size, sorting and pagination", () => {
    render(<NavigationHarness data={records} />);
    selectWorkspace("authorizations");
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "Sample" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Rows per page" }), {
      target: { value: "25" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Patient / Payer" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Page 2 of 3")).toBeVisible();
    openFirstRecord();
    fireEvent.click(screen.getByRole("button", { name: "Back to List" }));
    expect(screen.getByRole("searchbox")).toHaveValue("Sample");
    expect(screen.getByRole("combobox", { name: "Rows per page" })).toHaveValue(
      "25"
    );
    expect(
      screen.getByRole("columnheader", { name: "Patient / Payer" })
    ).toHaveAttribute("aria-sort", "descending");
    expect(screen.getByText("Page 2 of 3")).toBeVisible();
  });

  it("clears an inline delete confirmation before viewing a record", () => {
    render(<NavigationHarness />);
    selectWorkspace("authorizations");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete authorization record for Sample 0",
      })
    );
    expect(
      screen.getByRole("button", {
        name: "Confirm delete authorization record for Sample 0",
      })
    ).toBeVisible();
    openFirstRecord();
    fireEvent.click(screen.getByRole("button", { name: "Back to List" }));
    expect(
      screen.queryByRole("button", {
        name: "Confirm delete authorization record for Sample 0",
      })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Delete authorization record for Sample 0",
      })
    ).toBeVisible();
  });

  it("discards the previous origin when leaving a record via workspace navigation", () => {
    render(<NavigationHarness />);
    openFirstRecord();
    selectWorkspace("calendar");
    openFirstRecord();
    expect(
      screen.getByRole("button", { name: "Back to Calendar" })
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Back to Dashboard" })
    ).not.toBeInTheDocument();
  });
});
