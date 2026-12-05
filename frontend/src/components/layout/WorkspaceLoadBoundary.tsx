import { Component, Suspense, type ReactNode } from "react";
import { Notice } from "../ui/Notice";

interface WorkspaceLoadBoundaryProps {
  children: ReactNode;
}

export class WorkspaceLoadBoundary extends Component<
  WorkspaceLoadBoundaryProps,
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <Notice tone="danger">
          Unable to load this workspace. Reload CareQFlow to try again. You can
          still navigate to another workspace or log out. Reloading discards
          unsaved changes.
        </Notice>
      );
    }

    return (
      <Suspense
        fallback={
          <div aria-busy="true" data-walkthrough-loading="true">
            <Notice>Loading workspace...</Notice>
          </div>
        }
      >
        {this.props.children}
      </Suspense>
    );
  }
}
