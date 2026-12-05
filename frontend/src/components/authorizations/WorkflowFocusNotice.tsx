import { Button } from "../ui/Button";
import {
  workflowFocusLabels,
  type WorkflowFocus,
} from "../upcomingWorkflow/workflowModels";

interface WorkflowFocusNoticeProps {
  focus: WorkflowFocus;
  recordCount: number;
  itemCount: number;
  onClear: () => void;
}

export function WorkflowFocusNotice({
  focus,
  recordCount,
  itemCount,
  onClear,
}: WorkflowFocusNoticeProps) {
  const isDateFocus = focus.tone === "overdue" || focus.tone === "due";
  const dateTypes = [focus.reviewDue ? "reviews" : "", focus.lcd ? "LCDs" : ""]
    .filter(Boolean)
    .join(" and ");

  return (
    <section
      aria-label="Workflow focus"
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-accent)] bg-[var(--cqf-accent-subtle)] px-3 py-2"
    >
      <div className="min-w-0" role="status">
        <p className="text-sm font-semibold text-[color:var(--cqf-text)]">
          Workflow focus: {workflowFocusLabels[focus.tone]}
        </p>
        <p className="text-xs text-[color:var(--cqf-text-secondary)]">
          {recordCount} matching authorization{recordCount === 1 ? "" : "s"}
          {isDateFocus && ` · ${itemCount} matching date-based item${itemCount === 1 ? "" : "s"} (${dateTypes})`}
          {" · Existing filters still apply."}
        </p>
      </div>
      <Button onClick={onClear}>Clear workflow focus</Button>
    </section>
  );
}
