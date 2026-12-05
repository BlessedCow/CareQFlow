import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Walkthrough } from "../Walkthrough";
import type { AppPage } from "../../../types/navigation";

function renderWalkthrough({
  role = "UR",
  initialStepId,
  onStepChange,
  onComplete = vi.fn().mockResolvedValue(undefined),
  onSkip = vi.fn().mockResolvedValue(undefined),
  onPageChange = vi.fn(),
}: {
  role?: string;
  initialStepId?: string | null;
  onStepChange?: (stepId: string) => Promise<void>;
  onComplete?: () => Promise<void>;
  onSkip?: () => Promise<void>;
  onPageChange?: (page: AppPage) => void;
} = {}) {
  render(
    <Walkthrough
      darkMode={false}
      role={role}
      activePage="dashboard"
      initialStepId={initialStepId}
      onStepChange={onStepChange}
      onPageChange={onPageChange}
      onComplete={onComplete}
      onSkip={onSkip}
    />
  );

  return {
    initialStepId,
    onStepChange,
    onComplete,
    onSkip,
    onPageChange,
  };
}

describe("Walkthrough", () => {
  it("starts with the welcome step", () => {
    renderWalkthrough();

    expect(
      screen.getByRole("heading", {
        name: "Welcome to CareQFlow",
      })
    ).toBeInTheDocument();

    expect(screen.getByText("Step 1 of 32")).toBeInTheDocument();
  });

  it("resumes from a saved walkthrough step", () => {
    renderWalkthrough({
      initialStepId: "pdf-intake",
    });

    expect(
      screen.getByRole("heading", {
        name: "PDF intake",
      })
    ).toBeInTheDocument();

    expect(screen.getByText("Step 16 of 32")).toBeInTheDocument();
  });

  it("falls back to the welcome step for an unknown saved step", () => {
    renderWalkthrough({
      initialStepId: "removed-step",
    });

    expect(
      screen.getByRole("heading", {
        name: "Welcome to CareQFlow",
      })
    ).toBeInTheDocument();

    expect(screen.getByText("Step 1 of 32")).toBeInTheDocument();
  });

  it("saves the destination step before moving forward", async () => {
    const onStepChange = vi.fn().mockResolvedValue(undefined);

    renderWalkthrough({
      onStepChange,
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Next",
      })
    );

    await waitFor(() => {
      expect(onStepChange).toHaveBeenCalledWith("dashboard");
    });

    expect(
      screen.getByRole("heading", {
        name: "Dashboard",
      })
    ).toBeInTheDocument();
  });

  it("saves the destination step before moving backward", async () => {
    const onStepChange = vi.fn().mockResolvedValue(undefined);

    renderWalkthrough({
      initialStepId: "dashboard",
      onStepChange,
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Back",
      })
    );

    await waitFor(() => {
      expect(onStepChange).toHaveBeenCalledWith("welcome");
    });

    expect(
      screen.getByRole("heading", {
        name: "Welcome to CareQFlow",
      })
    ).toBeInTheDocument();
  });

  it("stays on the current step when progress cannot be saved", async () => {
    const onStepChange = vi
      .fn()
      .mockRejectedValue(new Error("Unable to save walkthrough progress."));

    renderWalkthrough({
      onStepChange,
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Next",
      })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to save walkthrough progress."
    );

    expect(
      screen.getByRole("heading", {
        name: "Welcome to CareQFlow",
      })
    ).toBeInTheDocument();
  });

  it("moves forward and backward through steps", () => {
    renderWalkthrough();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Next",
      })
    );

    expect(
      screen.getByRole("heading", {
        name: "Dashboard",
      })
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Back",
      })
    );

    expect(
      screen.getByRole("heading", {
        name: "Welcome to CareQFlow",
      })
    ).toBeInTheDocument();
  });

  it("requests the page required by the current step", () => {
    const onPageChange = vi.fn();

    renderWalkthrough({
      onPageChange,
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Next",
      })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Next",
      })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Next",
      })
    );

    expect(onPageChange).toHaveBeenCalledWith("settings");
  });

  it("allows the walkthrough to be skipped", async () => {
    const onSkip = vi.fn().mockResolvedValue(undefined);

    renderWalkthrough({
      onSkip,
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Skip walkthrough",
      })
    );

    await waitFor(() => {
      expect(onSkip).toHaveBeenCalledTimes(1);
    });
  });

  it("shows skip errors without closing the walkthrough", async () => {
    const onSkip = vi
      .fn()
      .mockRejectedValue(new Error("Unable to skip walkthrough."));

    renderWalkthrough({
      onSkip,
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Skip walkthrough",
      })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to skip walkthrough."
    );

    expect(
      screen.getByRole("heading", {
        name: "Welcome to CareQFlow",
      })
    ).toBeInTheDocument();
  });

  it.each(["Admin", "UR", "Read Only"])(
    "allows %s to continue without registered facilities",
    (role) => {
      renderWalkthrough({ role, initialStepId: "facilities" });

      fireEvent.click(screen.getByRole("button", { name: "Next" }));

      expect(
        screen.getByRole("heading", {
          name:
            role === "Admin" ? "Configure insurances" : "Registered insurances",
        })
      ).toBeInTheDocument();
    }
  );

  it.each(["Admin", "UR"])(
    "allows %s to continue without opening the authorization form",
    (role) => {
      renderWalkthrough({ role, initialStepId: "add-authorization" });

      fireEvent.click(screen.getByRole("button", { name: "Next" }));

      expect(
        screen.getByRole("heading", { name: "Authorization form" })
      ).toBeInTheDocument();
    }
  );

  it("resets unavailable legacy steps for Read Only users", () => {
    renderWalkthrough({
      role: "Read Only",
      initialStepId: "add-authorization",
    });

    expect(
      screen.getByRole("heading", { name: "Welcome to CareQFlow" })
    ).toBeInTheDocument();
  });

  it.each([
    ["Admin", 42],
    ["UR", 32],
    ["Read Only", 21],
  ] as const)(
    "allows %s to finish every lesson without any target elements",
    async (role, count) => {
      const onComplete = vi.fn().mockResolvedValue(undefined);
      const onStepChange = vi.fn().mockResolvedValue(undefined);
      const { onPageChange } = renderWalkthrough({
        role,
        onComplete,
        onStepChange,
      });

      for (let index = 1; index < count; index += 1) {
        expect(
          screen.getByText(`Step ${index} of ${count}`)
        ).toBeInTheDocument();
        const next = screen.getByRole("button", { name: "Next" });
        expect(next).toBeEnabled();
        await act(async () => {
          fireEvent.click(next);
        });
        expect(screen.getByText(`Step ${index + 1} of ${count}`)).toBeInTheDocument();
      }

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Finish" }));
      });
      expect(onComplete).toHaveBeenCalledTimes(1);
      expect(onStepChange).toHaveBeenCalledTimes(count - 1);
      expect(onStepChange).toHaveBeenLastCalledWith("finish");

      if (role !== "Admin") {
        for (const page of ["adminUsers", "adminAudit", "adminSystem", "adminAlerts"]) {
          expect(onPageChange).not.toHaveBeenCalledWith(page);
        }
      }
      if (role === "Read Only") {
        expect(onPageChange).not.toHaveBeenCalledWith("denial-insights");
        expect(onStepChange).not.toHaveBeenCalledWith("add-authorization");
      }
    }
  );

  it("completes the walkthrough from the final step", async () => {
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const onStepChange = vi.fn().mockResolvedValue(undefined);

    renderWalkthrough({
      initialStepId: "finish",
      onComplete,
      onStepChange,
    });

    expect(screen.getByText("Step 32 of 32")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Finish",
      })
    );

    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledTimes(1);
    });

    expect(onStepChange).not.toHaveBeenCalled();
  });

  it("allows completion to be retried when the request fails", async () => {
    const onComplete = vi
      .fn()
      .mockRejectedValueOnce(new Error("Unable to complete walkthrough."))
      .mockResolvedValueOnce(undefined);

    renderWalkthrough({
      initialStepId: "finish",
      onComplete,
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Finish",
      })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to complete walkthrough."
    );

    expect(screen.getByText("Step 32 of 32")).toBeInTheDocument();

    const finishButton = screen.getByRole("button", {
      name: "Finish",
    });

    await waitFor(() => {
      expect(finishButton).toBeEnabled();
    });

    fireEvent.click(finishButton);

    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("reselects the sequence when the role changes while mounted", () => {
    const props = {
      darkMode: false,
      activePage: "dashboard" as const,
      initialStepId: "admin-users",
      onPageChange: vi.fn(),
      onComplete: vi.fn().mockResolvedValue(undefined),
      onSkip: vi.fn().mockResolvedValue(undefined),
    };
    const { rerender } = render(<Walkthrough {...props} role="Admin" />);

    expect(
      screen.getByRole("heading", { name: "User administration" })
    ).toBeInTheDocument();

    rerender(<Walkthrough {...props} role="Read Only" />);

    expect(
      screen.getByRole("heading", { name: "Welcome to CareQFlow" })
    ).toBeInTheDocument();
  });

  it("allows the panel to be minimized and expanded without losing progress", () => {
    renderWalkthrough({ initialStepId: "dashboard" });

    fireEvent.click(
      screen.getByRole("button", { name: "Minimize walkthrough" })
    );

    const expand = screen.getByRole("button", { name: "Expand walkthrough" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("button", { name: "Next" })
    ).not.toBeInTheDocument();

    fireEvent.click(expand);

    expect(
      screen.getByRole("heading", { name: "Dashboard" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Minimize walkthrough" })
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("allows navigation away from a lesson and explicitly returns to it", () => {
    const onPageChange = vi.fn();
    const props = {
      darkMode: false,
      role: "UR",
      initialStepId: "dashboard",
      onPageChange,
      onComplete: vi.fn().mockResolvedValue(undefined),
      onSkip: vi.fn().mockResolvedValue(undefined),
    };
    const { rerender } = render(
      <Walkthrough {...props} activePage="dashboard" />
    );

    rerender(<Walkthrough {...props} activePage="calendar" />);

    expect(onPageChange).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Dashboard" })
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Return to walkthrough page" })
    );
    expect(onPageChange).toHaveBeenCalledWith("dashboard");

    rerender(<Walkthrough {...props} activePage="dashboard" />);
    expect(
      screen.queryByRole("button", { name: "Return to walkthrough page" })
    ).not.toBeInTheDocument();
  });

  it("highlights a visible target and removes the shade when minimized", () => {
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return this.dataset.walkthrough === "nav-dashboard"
          ? new DOMRect(0, 0, 20, 20)
          : new DOMRect(30, 40, 120, 50);
      });
    try {
      render(<>
        <button data-walkthrough="nav-dashboard">Dashboard navigation</button>
        <div data-walkthrough="dashboard-workspace">Dashboard content</div>
        <Walkthrough
          darkMode={false}
          role="UR"
          activePage="dashboard"
          initialStepId="dashboard"
          onPageChange={vi.fn()}
          onComplete={vi.fn().mockResolvedValue(undefined)}
          onSkip={vi.fn().mockResolvedValue(undefined)}
        />
      </>);
      const highlight = screen.getByTestId("walkthrough-highlight");
      expect(highlight).toHaveClass("pointer-events-none", "border-[3px]");
      expect(highlight.style.boxShadow).toContain("100vmax");
      expect(highlight).toHaveStyle({ top: "36px", left: "26px", width: "128px", height: "58px" });
      fireEvent.click(screen.getByRole("button", { name: "Minimize walkthrough" }));
      expect(screen.queryByTestId("walkthrough-highlight")).not.toBeInTheDocument();
    } finally {
      bounds.mockRestore();
    }
  });

  it("blocks shaded controls but permits the highlighted control and active dialogs", () => {
    const onTarget = vi.fn();
    const onShaded = vi.fn();
    const onDialog = vi.fn();
    const onTheme = vi.fn();
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(30, 40, 120, 50));
    try {
      render(<>
        <button data-walkthrough="dashboard-workspace" onClick={onTarget}>Dashboard target</button>
        <button onClick={onShaded}>Shaded action</button>
        <button data-walkthrough="theme-toggle" onClick={onTheme}>
          <span>Switch theme</span>
        </button>
        <div role="dialog" aria-modal="true">
          <button onClick={onDialog}>Extend session</button>
        </div>
        <Walkthrough
          darkMode={false}
          role="UR"
          activePage="dashboard"
          initialStepId="dashboard"
          onPageChange={vi.fn()}
          onComplete={vi.fn().mockResolvedValue(undefined)}
          onSkip={vi.fn().mockResolvedValue(undefined)}
        />
      </>);
      fireEvent.click(screen.getByRole("button", { name: "Shaded action" }));
      expect(onShaded).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText("Switch theme"));
      expect(onTheme).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "Dashboard target" }));
      expect(onTarget).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "Extend session" }));
      expect(onDialog).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "Minimize walkthrough" }));
      fireEvent.click(screen.getByRole("button", { name: "Shaded action" }));
      expect(onShaded).toHaveBeenCalledTimes(1);
    } finally {
      bounds.mockRestore();
    }
  });

  it("retains dimming as a target scrolls out of view and back", async () => {
    const target = document.createElement("button");
    target.dataset.walkthrough = "dashboard-workspace";
    document.body.appendChild(target);
    const bounds = vi.spyOn(target, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(30, 40, 120, 50));
    try {
      renderWalkthrough({ initialStepId: "dashboard" });
      expect(screen.getByTestId("walkthrough-highlight")).toBeInTheDocument();
      bounds.mockReturnValue(new DOMRect(30, -100, 120, 50));
      fireEvent.scroll(window);
      await waitFor(() => expect(screen.getByTestId("walkthrough-shade")).toBeInTheDocument());
      expect(screen.queryByTestId("walkthrough-highlight")).not.toBeInTheDocument();
      bounds.mockReturnValue(new DOMRect(30, 80, 120, 50));
      fireEvent.scroll(window);
      await waitFor(() => expect(screen.getByTestId("walkthrough-highlight")).toBeInTheDocument());
      expect(screen.queryByTestId("walkthrough-shade")).not.toBeInTheDocument();
    } finally {
      target.remove();
      bounds.mockRestore();
    }
  });

  it.each([
    ["facilities", "bottom-left"],
    ["insurances", "bottom-left"],
    ["authorization-form", "top-right"],
    ["client-information", "top-right"],
    ["facility", "top-right"],
    ["level-of-care", "top-right"],
  ])("positions the panel for %s", (initialStepId, corner) => {
    renderWalkthrough({ role: "Admin", initialStepId });
    expect(screen.getByRole("region", { name: "CareQFlow walkthrough" }))
      .toHaveAttribute("data-corner", corner);
  });

  it("moves the panel using the drag handle", () => {
    renderWalkthrough({ initialStepId: "dashboard" });
    const panel = screen.getByRole("region", { name: "CareQFlow walkthrough" });
    const handle = screen.getByRole("button", { name: "Move walkthrough panel" });
    const bounds = vi.spyOn(panel, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(16, 16, 300, 250));
    const capture = vi.fn();
    const release = vi.fn();
    Object.defineProperties(handle, {
      setPointerCapture: { configurable: true, value: capture },
      hasPointerCapture: { configurable: true, value: () => true },
      releasePointerCapture: { configurable: true, value: release },
    });
    try {
      fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 30, clientY: 30 });
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 90, clientY: 100 });
      expect(panel).toHaveAttribute("data-corner", "custom");
      expect(panel).toHaveStyle({ left: "76px", top: "86px" });
      fireEvent.pointerUp(handle, { pointerId: 1 });
      expect(capture).toHaveBeenCalledWith(1);
      expect(release).toHaveBeenCalledWith(1);
    } finally {
      bounds.mockRestore();
    }
  });

  it("preserves a custom position across lessons without closing on Escape", () => {
    const { onSkip, onComplete } = renderWalkthrough({ initialStepId: "dashboard" });
    const panel = screen.getByRole("region", { name: "CareQFlow walkthrough" });
    const handle = screen.getByRole("button", { name: "Move walkthrough panel" });
    const bounds = vi.spyOn(panel, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(16, 16, 300, 250));
    try {
      fireEvent.keyDown(handle, { key: "ArrowRight" });
      expect(panel).toHaveAttribute("data-corner", "custom");
      expect(panel).toHaveStyle({ left: "32px", top: "16px" });
      fireEvent.keyDown(handle, { key: "Escape" });
      expect(panel).toBeInTheDocument();
      expect(onSkip).not.toHaveBeenCalled();
      expect(onComplete).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      expect(panel).toHaveAttribute("data-corner", "custom");
      expect(panel).toHaveStyle({ left: "32px", top: "16px" });
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(panel).toHaveStyle({ left: "32px", top: "16px" });
    } finally {
      bounds.mockRestore();
    }
  });

  it("waits for System loading before presenting the health lesson", async () => {
    const props = {
      darkMode: false,
      role: "Admin",
      activePage: "adminSystem" as const,
      initialStepId: "admin-system",
      onPageChange: vi.fn(),
      onComplete: vi.fn().mockResolvedValue(undefined),
      onSkip: vi.fn().mockResolvedValue(undefined),
    };
    const { rerender } = render(<>
      <div aria-busy="true" data-walkthrough-loading="true">Loading workspace...</div>
      <Walkthrough {...props} />
    </>);
    expect(screen.getByRole("heading", { name: "Loading system information" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    rerender(<>
      <div data-walkthrough="system-health">System ready</div>
      <Walkthrough {...props} />
    </>);
    expect(await screen.findByRole("heading", { name: "Application and database health" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("offers a non-blocking fallback when a lesson control is unavailable", () => {
    renderWalkthrough({ initialStepId: "dashboard" });

    expect(
      screen.getByText(
        "The highlighted control may be offscreen or unavailable. You can continue without it or minimize the walkthrough to navigate."
      )
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });
});

describe("Walkthrough replay", () => {
  it("advances without saving onboarding progress and closes on request", async () => {
    const onStepChange = vi.fn().mockResolvedValue(undefined);
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const onSkip = vi.fn().mockResolvedValue(undefined);

    render(
      <Walkthrough
        isReplay
        darkMode={false}
        role="Read Only"
        activePage="dashboard"
        onPageChange={vi.fn()}
        onStepChange={onStepChange}
        onComplete={onComplete}
        onSkip={onSkip}
      />
    );

    expect(
      screen.getByText("CareQFlow walkthrough replay")
    ).toBeInTheDocument();
    expect(screen.getByText("Step 1 of 21")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Step 2 of 21")).toBeInTheDocument();
    expect(onStepChange).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Skip walkthrough" })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close walkthrough" }));
    await waitFor(() => expect(onSkip).toHaveBeenCalledTimes(1));
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("finishes a replay using the supplied completion callback", async () => {
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const onSkip = vi.fn().mockResolvedValue(undefined);

    render(
      <Walkthrough
        isReplay
        darkMode={false}
        role="Admin"
        activePage="dashboard"
        initialStepId="finish"
        onPageChange={vi.fn()}
        onComplete={onComplete}
        onSkip={onSkip}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(onSkip).not.toHaveBeenCalled();
  });
});
