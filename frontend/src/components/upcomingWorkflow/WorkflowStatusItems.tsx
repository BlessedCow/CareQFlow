
import { ChevronRight } from "lucide-react";
import { cn } from "../../utils/cn";

import type { WorkflowStatusItem } from "./workflowModels";

interface WorkflowStatusItemsProps {
  items: WorkflowStatusItem[];
  onSelect: (item: WorkflowStatusItem) => void;
  darkMode: boolean;
  getToneClasses: (
    tone: WorkflowStatusItem["tone"],
    darkMode: boolean
  ) => string;
}

export function WorkflowStatusItems({
  items,
  onSelect,
  darkMode,
  getToneClasses,
}: WorkflowStatusItemsProps) {
  const hasActiveItems = items.some((item) => item.count > 0);

  return (
    <>
      <div className="space-y-2">
        {items.map((item) => {
          const Icon = item.icon;

          return (
            <button
              key={item.label}
              type="button"
              aria-label={`Open ${item.label}: ${item.count}`}
              onClick={() => onSelect(item)}
              className={cn(
                "w-full cursor-pointer rounded-[var(--cqf-radius-sm)] border px-3 py-2 text-left",
                "hover:brightness-95 dark:hover:brightness-110",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--cqf-focus)]",
                item.count > 0
                  ? getToneClasses(item.tone, darkMode)
                  : "border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] text-[color:var(--cqf-text-secondary)]"
              )}
            >
              <span className="flex items-start justify-between gap-3">
                <span className="flex min-w-0 items-start gap-3">
                  <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">{item.label}</span>
                    <span className="mt-1 block text-xs opacity-80">
                      {item.description}
                    </span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="text-xl font-semibold leading-none tabular-nums">
                    {item.count}
                  </span>
                  <ChevronRight aria-hidden="true" className="h-4 w-4" />
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {!hasActiveItems && (
        <p
          className={cn(
            "pt-2 text-center text-sm",
            darkMode ? "text-gray-400" : "text-gray-500"
          )}
        >
          No active follow-up items in the selected workflow filters.
        </p>
      )}
    </>
  );
}
