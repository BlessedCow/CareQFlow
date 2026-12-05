import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ProgrammingDaysControl } from "../ProgrammingDaysControl";

function Harness({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return <><ProgrammingDaysControl value={value} onChange={setValue} /><output>{value}</output></>;
}

describe("Programming days control", () => {
  it("changes a weekday schedule to Tuesday through Saturday", () => {
    render(<Harness initial="M-F" />);
    fireEvent.click(screen.getByRole("button", { name: "Monday" }));
    fireEvent.click(screen.getByRole("button", { name: "Saturday" }));
    expect(screen.getByRole("button", { name: "Monday" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Saturday" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("T-Sa", { selector: "output" })).toBeVisible();
  });
  it("does not allow deselecting the only selected day", () => {
    render(<Harness initial="Su" />);
    expect(screen.getByRole("button", { name: "Sunday" })).toBeDisabled();
  });
});
