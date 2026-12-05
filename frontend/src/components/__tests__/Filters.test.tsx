import type { ComponentProps } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Filters from "../Filters";

function renderFilters(overrides: Partial<ComponentProps<typeof Filters>> = {}) {
  const props: ComponentProps<typeof Filters> = {
    dateRange: "30d",
    setDateRange: vi.fn(),
    selectedFacility: "All",
    setSelectedFacility: vi.fn(),
    facilities: ["All", "Sample Facility"],
    selectedInsurance: "All",
    setSelectedInsurance: vi.fn(),
    insurances: ["All", "Sample Insurance"],
    selectedLoc: "All",
    setSelectedLoc: vi.fn(),
    selectedWorkQueue: "All",
    setSelectedWorkQueue: vi.fn(),
    darkMode: false,
    onClearFilters: vi.fn(),
    ...overrides,
  };

  render(<Filters {...props} />);
  return props;
}

describe("Filters", () => {
  it("allows clearing a list-only workflow focus with default base filters", () => {
    const props = renderFilters({ hasExtraFilters: true });
    const clear = screen.getByRole("button", { name: "Clear Filters" });
    expect(clear).toBeEnabled();
    fireEvent.click(clear);
    expect(props.onClearFilters).toHaveBeenCalledTimes(1);
  });

  it("renders the current filter selections with accessible labels", () => {
    renderFilters({
      dateRange: "90d",
      selectedFacility: "Sample Facility",
      selectedInsurance: "Sample Insurance",
      selectedLoc: "RTC",
      selectedWorkQueue: "Completed",
    });

    const region = screen.getByRole("region", { name: "Authorization filters" });
    expect(within(region).getByRole("combobox", { name: "Date Range" })).toHaveValue("90d");
    expect(within(region).getByRole("combobox", { name: "Facility" })).toHaveValue("Sample Facility");
    expect(within(region).getByRole("combobox", { name: "Insurance" })).toHaveValue("Sample Insurance");
    expect(within(region).getByRole("combobox", { name: "Level of Care" })).toHaveValue("RTC");
    expect(within(region).getByRole("combobox", { name: "Work Queue" })).toHaveValue("Completed");
  });

  it("forwards changes to all five existing callbacks", () => {
    const props = renderFilters();

    fireEvent.change(screen.getByLabelText("Date Range"), { target: { value: "7d" } });
    fireEvent.change(screen.getByLabelText("Facility"), { target: { value: "Sample Facility" } });
    fireEvent.change(screen.getByLabelText("Insurance"), { target: { value: "Sample Insurance" } });
    fireEvent.change(screen.getByLabelText("Level of Care"), { target: { value: "PHP" } });
    fireEvent.change(screen.getByLabelText("Work Queue"), { target: { value: "Discharged" } });

    expect(props.setDateRange).toHaveBeenCalledWith("7d");
    expect(props.setSelectedFacility).toHaveBeenCalledWith("Sample Facility");
    expect(props.setSelectedInsurance).toHaveBeenCalledWith("Sample Insurance");
    expect(props.setSelectedLoc).toHaveBeenCalledWith("PHP");
    expect(props.setSelectedWorkQueue).toHaveBeenCalledWith("Discharged");
  });

  it("disables clearing when the default filters are selected", () => {
    const props = renderFilters();
    const clear = screen.getByRole("button", { name: "Clear Filters" });
    expect(clear).toBeDisabled();
    fireEvent.click(clear);
    expect(props.onClearFilters).not.toHaveBeenCalled();
  });

  it("shows the correct all-dates summary and permits clearing", () => {
    const props = renderFilters({ dateRange: "all" });
    expect(screen.getByText(/Date: All dates/)).toBeInTheDocument();
    const clear = screen.getByRole("button", { name: "Clear Filters" });
    expect(clear).toBeEnabled();
    fireEvent.click(clear);
    expect(props.onClearFilters).toHaveBeenCalledTimes(1);
  });
});
