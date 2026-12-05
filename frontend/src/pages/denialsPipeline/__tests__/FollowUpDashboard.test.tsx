import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { AuthRequest } from "../../../types/auth";
import { FollowUpDashboard } from "../FollowUpDashboard";
import { getFollowUpItems, type FollowUpListItem } from "../followUpModels";

function auth(
  overrides: Partial<AuthRequest> & Pick<AuthRequest, "id" | "patientId">
): AuthRequest {
  const { id, patientId, ...rest } = overrides;

  return {
    memberId: `MEM-${id}`,
    authNumber: `AUTH-${id}`,
    groupNumber: "",
    dateOfBirth: "1990-01-01",
    date: new Date("2026-09-01T00:00:00"),
    dateStr: "2026-09-01",
    facility: "Default Facility",
    payer: "Default Insurance",
    loc: "RTC",
    status: "Approved",
    requestedDays: 5,
    approvedDays: 5,
    urSpecialist: "Test User",
    ...rest,
    id,
    patientId,
  };
}

const deniedAuth = auth({
  id: "1",
  patientId: "Denial Client",
  facility: "Clearpath Recovery Institute",
  payer: "Aetna Behavioral Health",
  loc: "RTC",
  status: "Denied",
  approvedDays: 0,
  denialDate: "2026-09-10",
  denialThroughDate: "2026-09-12",
  denialReasonCategory: "Not Medically Necessary",
  denialSource: "Concurrent Auth",
});

const p2pAuth = auth({
  id: "2",
  patientId: "P2P Client",
  facility: "Aura Horizon Recovery Center",
  payer: "Optum Behavioral Health",
  insurancePlan: "Optum Choice",
  loc: "DTX",
  status: "Approved",
  p2pRequested: true,
  p2pScheduledAt: "2026-09-15T14:00:00",
  p2pDeadline: "2026-09-16",
  p2pOutcome: "Overturned",
});

const appealAuth = auth({
  id: "3",
  patientId: "Appeal Client",
  facility: "Pinecrest Behavioral Health",
  payer: "Carelon Behavioral Health",
  loc: "PHP",
  status: "Denied",
  approvedDays: 0,
  denialDate: "2026-09-17",
  denialReasonCategory: "Lower LOC Recommended",
  denialSource: "Concurrent Auth",
  appealSubmitted: true,
  appealDeadline: "2026-09-20",
  appealOutcome: "Pending",
});

const retroAuth = auth({
  id: "4",
  patientId: "Retro Client",
  facility: "Serenoa Healing Center",
  payer: "Humana Behavioral Health",
  loc: "IOP",
  status: "Approved",
  retroRequested: true,
  retroDeadline: "2026-09-25",
  retroOutcome: "Pending",
});

const data = [deniedAuth, p2pAuth, appealAuth, retroAuth];

function renderDashboard(
  followUpItems: FollowUpListItem[] = getFollowUpItems(data)
) {
  const onSelectAuth = vi.fn();

  render(
    <FollowUpDashboard
      data={data}
      darkMode={false}
      selectedAuth={null}
      followUpItems={followUpItems}
      onSelectAuth={onSelectAuth}
    />
  );

  return { onSelectAuth };
}

describe("FollowUpDashboard", () => {
  it("shows current workflow counts", () => {
    renderDashboard();

    expect(
      screen.getByRole("button", { name: /Denials 2/i })
    ).toBeInTheDocument();

    expect(screen.getByRole("button", { name: /P2P 1/i })).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: /Appeals 1/i })
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: /Retro Auths 1/i })
    ).toBeInTheDocument();
  });

  it("shows active counts separately from historical totals", () => {
    renderDashboard();
    expect(screen.getByRole("button", { name: "Denials 2" })).toHaveTextContent("2 active");
    expect(screen.getByRole("button", { name: "P2P 1" })).toHaveTextContent("0 active");
  });

  it("prioritizes overdue work and supports original ordering", () => {
    const denial = { ...deniedAuth, denialDate: "1999-12-31" };
    const resolved = {
      ...p2pAuth,
      p2pScheduledAt: "1999-01-01T14:00:00",
      p2pDeadline: "1999-01-02",
    };
    const overdue = { ...retroAuth, retroDeadline: "2000-01-01" };
    renderDashboard(getFollowUpItems([denial, resolved, overdue]));
    const workflowButtons = () => screen.getAllByRole("button", { name: /^(Denial|P2P|Retro Auth):/ });
    const expectOrder = (order: string[]) => {
      const buttons = workflowButtons();
      expect(buttons).toHaveLength(order.length);
      order.forEach((label, index) => expect(buttons[index]).toHaveTextContent(label));
    };
    const priorityOrder = ["Retro Auth: Retro Client", "Denial: Denial Client", "P2P: P2P Client"];
    expectOrder(priorityOrder);
    expect(screen.getByRole("button", { name: "Retro Auths 1" })).toHaveTextContent("1 overdue");
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "original" } });
    expectOrder(["Denial: Denial Client", "Retro Auth: Retro Client", "P2P: P2P Client"]);
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "date" } });
    expectOrder(["P2P: P2P Client", "Denial: Denial Client", "Retro Auth: Retro Client"]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expectOrder(priorityOrder);
  });

  it("filters by one summary card and deselects it on second click", () => {
    renderDashboard();

    const denialCard = screen.getByRole("button", {
      name: /Denials 2/i,
    });

    fireEvent.click(denialCard);

    expect(denialCard).toHaveAttribute("aria-pressed", "true");

    expect(screen.getByText("Denial: Denial Client")).toBeInTheDocument();
    expect(screen.getByText("Denial: Appeal Client")).toBeInTheDocument();

    expect(screen.queryByText("P2P: P2P Client")).not.toBeInTheDocument();
    expect(screen.queryByText("Appeal: Appeal Client")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Retro Auth: Retro Client")
    ).not.toBeInTheDocument();

    fireEvent.click(denialCard);

    expect(denialCard).toHaveAttribute("aria-pressed", "false");

    expect(screen.getByText("P2P: P2P Client")).toBeInTheDocument();
    expect(screen.getByText("Appeal: Appeal Client")).toBeInTheDocument();
    expect(screen.getByText("Retro Auth: Retro Client")).toBeInTheDocument();
  });

  it("supports selecting multiple summary cards", () => {
    renderDashboard();

    fireEvent.click(
      screen.getByRole("button", {
        name: /P2P 1/i,
      })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: /Appeals 1/i,
      })
    );

    expect(screen.getByText("P2P: P2P Client")).toBeInTheDocument();
    expect(screen.getByText("Appeal: Appeal Client")).toBeInTheDocument();

    expect(screen.queryByText("Denial: Denial Client")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Retro Auth: Retro Client")
    ).not.toBeInTheDocument();
  });

  it("searches client, facility, insurance, insurance plan, and LOC", () => {
    renderDashboard();

    const search = screen.getByPlaceholderText(
      "Search client, facility, insurance, or LOC"
    );

    fireEvent.change(search, {
      target: { value: "P2P Client" },
    });

    expect(screen.getByText("P2P: P2P Client")).toBeInTheDocument();
    expect(screen.queryByText("Denial: Denial Client")).not.toBeInTheDocument();

    fireEvent.change(search, {
      target: { value: "Clearpath" },
    });

    expect(screen.getByText("Denial: Denial Client")).toBeInTheDocument();
    expect(screen.queryByText("P2P: P2P Client")).not.toBeInTheDocument();

    fireEvent.change(search, {
      target: { value: "Optum Choice" },
    });

    expect(screen.getByText("P2P: P2P Client")).toBeInTheDocument();
    expect(screen.queryByText("Denial: Denial Client")).not.toBeInTheDocument();

    fireEvent.change(search, {
      target: { value: "IOP" },
    });

    expect(screen.getByText("Retro Auth: Retro Client")).toBeInTheDocument();
    expect(screen.queryByText("P2P: P2P Client")).not.toBeInTheDocument();
  });

  it("filters follow-up work by due-date range", () => {
    renderDashboard();

    const dateInputs = screen.getAllByDisplayValue("");

    const startDate = dateInputs.find(
      (input) => input.getAttribute("type") === "date"
    );

    const endDate = dateInputs
      .filter((input) => input.getAttribute("type") === "date")
      .at(1);

    expect(startDate).toBeDefined();
    expect(endDate).toBeDefined();

    fireEvent.change(startDate!, {
      target: { value: "2026-09-15" },
    });

    fireEvent.change(endDate!, {
      target: { value: "2026-09-20" },
    });

    expect(screen.getByText("P2P: P2P Client")).toBeInTheDocument();
    expect(screen.getByText("Denial: Appeal Client")).toBeInTheDocument();
    expect(screen.getByText("Appeal: Appeal Client")).toBeInTheDocument();

    expect(screen.queryByText("Denial: Denial Client")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Retro Auth: Retro Client")
    ).not.toBeInTheDocument();
  });

  it("shows the empty filtered state when nothing matches", () => {
    renderDashboard();

    fireEvent.change(
      screen.getByPlaceholderText("Search client, facility, insurance, or LOC"),
      {
        target: { value: "does not exist" },
      }
    );

    expect(screen.getByText("No matching items")).toBeInTheDocument();
    expect(
      screen.getByText("No follow-up items match the current filters.")
    ).toBeInTheDocument();
  });

  it("opens the authorization selected from the work queue", () => {
    const { onSelectAuth } = renderDashboard();

    fireEvent.click(screen.getByText("P2P: P2P Client"));

    expect(onSelectAuth).toHaveBeenCalledTimes(1);
    expect(onSelectAuth).toHaveBeenCalledWith(p2pAuth, "P2P");
  });

  it("separates resolved work from overdue follow-ups and recorded denial dates", () => {
    renderDashboard();
    fireEvent.change(screen.getByLabelText("Work state"), { target: { value: "resolved" } });
    expect(screen.getByText("P2P: P2P Client")).toBeVisible();
    expect(screen.queryByText("Denial: Denial Client")).not.toBeInTheDocument();
    expect(screen.queryByText("Overdue", { exact: true })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Work state"), { target: { value: "open" } });
    expect(screen.getByText("Denial: Denial Client")).toBeVisible();
    expect(screen.queryByText("P2P: P2P Client")).not.toBeInTheDocument();
    expect(screen.getAllByText("Denial recorded").length).toBeGreaterThan(0);
  });

  it("rejects reversed filter dates and restores all records when cleared", () => {
    renderDashboard();
    fireEvent.change(screen.getByLabelText("From (recorded / due date)"), { target: { value: "2026-09-30" } });
    fireEvent.change(screen.getByLabelText("To (recorded / due date)"), { target: { value: "2026-09-01" } });
    expect(screen.getByRole("alert")).toHaveTextContent("cannot be before");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Denial: Denial Client")).toBeVisible();
    expect(screen.getByText("P2P: P2P Client")).toBeVisible();
  });

  it("paginates the queue and resets the page on search", () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ ...deniedAuth, id: String(index), patientId: `Synthetic ${index}` }));
    renderDashboard(getFollowUpItems(many));
    expect(screen.getByText("Page 1 of 2")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Page 2 of 2")).toBeVisible();
    expect(screen.getByText("Denial: Synthetic 29")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Search follow-up records"), { target: { value: "Synthetic 0" } });
    expect(screen.getByText("Denial: Synthetic 0")).toBeVisible();
    expect(screen.queryByText("Denial: Synthetic 29")).not.toBeInTheDocument();
  });

});
