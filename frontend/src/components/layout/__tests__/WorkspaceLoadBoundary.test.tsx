import { act, fireEvent, render, screen } from "@testing-library/react";
import { lazy, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceLoadBoundary } from "../WorkspaceLoadBoundary";

function deferredWorkspace() {
  let resolve!: (module: { default: () => ReactElement }) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<{ default: () => ReactElement }>(
    (onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    }
  );
  return { Workspace: lazy(() => promise), resolve, reject };
}

describe("WorkspaceLoadBoundary", () => {
  it("shows a loading state without blocking navigation controls", async () => {
    const { Workspace, resolve } = deferredWorkspace();
    const onNavigate = vi.fn();
    render(
      <>
        <button onClick={onNavigate}>Navigate</button>
        <WorkspaceLoadBoundary>
          <Workspace />
        </WorkspaceLoadBoundary>
      </>
    );

    expect(screen.getByRole("status")).toHaveTextContent("Loading workspace");
    fireEvent.click(screen.getByRole("button", { name: "Navigate" }));
    expect(onNavigate).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolve({ default: () => <p>Workspace content</p> });
    });

    expect(screen.getByText("Workspace content")).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("contains a failed workspace import without removing navigation", async () => {
    const { Workspace, reject } = deferredWorkspace();
    const onNavigate = vi.fn();
    const onCaughtError = vi.fn();
    render(
      <>
        <button onClick={onNavigate}>Navigate</button>
        <WorkspaceLoadBoundary>
          <Workspace />
        </WorkspaceLoadBoundary>
      </>,
      { onCaughtError }
    );

    await act(async () => {
      reject(new Error("Workspace import failed"));
    });

    expect(onCaughtError).toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unable to load this workspace"
    );
    fireEvent.click(screen.getByRole("button", { name: "Navigate" }));
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
});
