import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Notice } from "../Notice";
import { SectionPanel } from "../SectionPanel";
import { StatusIndicator } from "../StatusIndicator";

describe("Shared display components", () => {
  it("labels each panel with its own heading", () => {
    render(
      <>
        <SectionPanel title="Upcoming Workflow">Review queue</SectionPanel>
        <SectionPanel title="Recent Authorizations">Record list</SectionPanel>
      </>
    );

    const workflow = screen.getByRole("region", { name: "Upcoming Workflow" });
    const recent = screen.getByRole("region", {
      name: "Recent Authorizations",
    });

    expect(workflow).toHaveTextContent("Review queue");
    expect(recent).toHaveTextContent("Record list");
    expect(workflow.getAttribute("aria-labelledby")).not.toBe(
      recent.getAttribute("aria-labelledby")
    );
    expect(
      within(workflow).getByRole("heading", { level: 2 })
    ).toHaveTextContent("Upcoming Workflow");
  });

  it("renders an optional panel description", () => {
    render(
      <SectionPanel title="Review queue" description="Upcoming review dates">
        Records
      </SectionPanel>
    );

    expect(screen.getByText("Upcoming review dates")).toBeInTheDocument();
  });

  it("announces informational notices as status messages", () => {
    render(<Notice>Loading records...</Notice>);
    expect(screen.getByRole("status")).toHaveTextContent("Loading records...");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("announces error notices as alerts", () => {
    render(<Notice tone="danger">Unable to load records.</Notice>);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unable to load records."
    );
  });

  it("keeps the status label visible without creating a live region", () => {
    render(<StatusIndicator label="Approved" tone="success" />);
    const indicator = screen.getByText("Approved");
    expect(indicator).toHaveAttribute("data-tone", "success");
    expect(indicator.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
