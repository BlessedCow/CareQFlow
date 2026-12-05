import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DateRangeControl } from "../DateRangeControl";

describe("Date range control", () => {
  it("selects an inclusive range across two adjacent months", () => {
    const onChange = vi.fn();
    render(<DateRangeControl value={{ start: "2026-09-01", end: "2026-10-01" }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose custom date range" }));
    const calendar = within(screen.getByRole("region", { name: "Custom date range" }));
    fireEvent.click(calendar.getByRole("button", { name: "Wednesday, September 30, 2026" }));
    fireEvent.click(calendar.getByRole("button", { name: "Friday, October 2, 2026" }));
    expect(calendar.getByRole("button", { name: "Thursday, October 1, 2026" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(calendar.getByRole("button", { name: "Apply range" }));
    expect(onChange).toHaveBeenCalledWith({ start: "2026-09-30", end: "2026-10-02" });
    expect(screen.queryByRole("region", { name: "Custom date range" })).not.toBeInTheDocument();
  });
  it("validates manual entry and leaves the committed selection unchanged on cancel", () => {
    const onChange = vi.fn();
    render(<DateRangeControl value="all" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose custom date range" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "02/30/2026" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "03/01/2026" } });
    expect(screen.getByRole("button", { name: "Apply range" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "03/02/2026" } });
    expect(screen.getByRole("button", { name: "Apply range" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "03/01/2026" } });
    expect(screen.getByRole("button", { name: "Apply range" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
