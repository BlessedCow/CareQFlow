import type { SubmitEvent } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Button } from "../Button";
import { SelectField } from "../SelectField";

describe("Button", () => {
  it("does not submit a form by default", () => {
    const onSubmit = vi.fn((event: SubmitEvent<HTMLFormElement>) =>
      event.preventDefault()
    );
    const onClick = vi.fn();

    render(
      <form onSubmit={onSubmit}>
        <Button onClick={onClick}>Clear</Button>
      </form>
    );

    const button = screen.getByRole("button", { name: "Clear" });
    expect(button).toHaveAttribute("type", "button");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("supports explicit submission", () => {
    const onSubmit = vi.fn((event: SubmitEvent<HTMLFormElement>) =>
      event.preventDefault()
    );

    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" variant="primary">
          Save
        </Button>
      </form>
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("preserves native disabled behavior", () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Delete
      </Button>
    );

    const button = screen.getByRole("button", { name: "Delete" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("SelectField", () => {
  it("associates visible labels with unique generated field IDs", () => {
    render(
      <>
        <SelectField label="Facility">
          <option>All</option>
        </SelectField>
        <SelectField label="Insurance">
          <option>All</option>
        </SelectField>
      </>
    );

    const facility = screen.getByRole("combobox", { name: "Facility" });
    const insurance = screen.getByRole("combobox", { name: "Insurance" });
    expect(facility.id).toBeTruthy();
    expect(insurance.id).toBeTruthy();
    expect(facility.id).not.toBe(insurance.id);
    expect(screen.getByLabelText("Facility")).toBe(facility);
    expect(screen.getByLabelText("Insurance")).toBe(insurance);
  });

  it("preserves an explicit ID and native form attributes", () => {
    render(
      <SelectField
        label="Facility"
        id="facility"
        name="facility"
        required
        disabled
      >
        <option value="All">All</option>
      </SelectField>
    );

    const select = screen.getByLabelText("Facility");
    expect(select).toHaveAttribute("id", "facility");
    expect(select).toHaveAttribute("name", "facility");
    expect(select).toBeRequired();
    expect(select).toBeDisabled();
  });

  it("forwards native change events", () => {
    const onChange = vi.fn();
    render(
      <SelectField label="Facility" defaultValue="All" onChange={onChange}>
        <option value="All">All</option>
        <option value="Example">Example</option>
      </SelectField>
    );

    const select = screen.getByRole("combobox", { name: "Facility" });
    fireEvent.change(select, { target: { value: "Example" } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(select).toHaveValue("Example");
  });
});
