import { useEffect, useState } from "react";

import { AuthRequest } from "../types/auth";
import { cn } from "../utils/cn";
import { DatedWorkflowItems } from "./upcomingWorkflow/DatedWorkflowItems";

import { WorkflowStatusItems } from "./upcomingWorkflow/WorkflowStatusItems";

import { WorkflowFilterControls } from "./upcomingWorkflow/WorkflowFilterControls";

import {
  getDatedWorkflowItems,
  getWorkflowItems,
  type DatedWorkflowItem,
  type WorkflowFilterKey,
  type WorkflowFocus,
  type WorkflowFilterSettings,
  type WorkflowStatusItem,
} from "./upcomingWorkflow/workflowModels";

interface UpcomingWorkflowCardProps {
  data: AuthRequest[];
  darkMode: boolean;
  onOpenWorkflowFocus: (focus: WorkflowFocus) => void;
}

const DEFAULT_WORKFLOW_FILTER_SETTINGS: WorkflowFilterSettings = {
  reviewDue: true,
  lcd: true,
  pending: true,
  p2p: true,
  appeals: true,
  denied: true,
  approved: true,
};

const WORKFLOW_FILTER_STORAGE_KEY = "carequeue.upcomingWorkflowFilters";

function loadWorkflowFilterSettings(): WorkflowFilterSettings {
  try {
    const storedValue = window.localStorage.getItem(
      WORKFLOW_FILTER_STORAGE_KEY
    );

    if (!storedValue) {
      return DEFAULT_WORKFLOW_FILTER_SETTINGS;
    }

    const parsedValue = JSON.parse(
      storedValue
    ) as Partial<WorkflowFilterSettings>;

    return {
      ...DEFAULT_WORKFLOW_FILTER_SETTINGS,
      ...parsedValue,
    };
  } catch {
    return DEFAULT_WORKFLOW_FILTER_SETTINGS;
  }
}

function getToneClasses(
  tone: WorkflowStatusItem["tone"] | DatedWorkflowItem["tone"]
) {
  switch (tone) {
    case "overdue":
    case "denied":
      return "cqf-tone-panel cqf-tone-danger";
    case "due":
    case "pending":
      return "cqf-tone-panel cqf-tone-warning";
    case "p2p":
    case "appeal":
      return "cqf-tone-panel cqf-tone-info";
    default:
      return "cqf-tone-panel cqf-tone-success";
  }
}

export function UpcomingWorkflowCard({
  data,
  darkMode,
  onOpenWorkflowFocus,
}: UpcomingWorkflowCardProps) {
  const [workflowFilters, setWorkflowFilters] =
    useState<WorkflowFilterSettings>(loadWorkflowFilterSettings);

  useEffect(() => {
    window.localStorage.setItem(
      WORKFLOW_FILTER_STORAGE_KEY,
      JSON.stringify(workflowFilters)
    );
  }, [workflowFilters]);

  const datedWorkflowItems = getDatedWorkflowItems(data, workflowFilters);
  const workflowItems = getWorkflowItems(
    data,
    datedWorkflowItems,
    workflowFilters
  );

  const handleToggleWorkflowFilter = (filterKey: WorkflowFilterKey) => {
    setWorkflowFilters((currentFilters) => ({
      ...currentFilters,
      [filterKey]: !currentFilters[filterKey],
    }));
  };

  const handleResetWorkflowFilters = () => {
    setWorkflowFilters(DEFAULT_WORKFLOW_FILTER_SETTINGS);
  };

  if (data.length === 0) {
    return (
      <div className="flex h-80 items-center justify-center">
        <p
          className={cn(
            "text-sm",
            darkMode ? "text-gray-400" : "text-gray-500"
          )}
        >
          No workflow items found for the selected filters.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <WorkflowFilterControls
        workflowFilters={workflowFilters}
        darkMode={darkMode}
        onToggleFilter={handleToggleWorkflowFilter}
        onResetFilters={handleResetWorkflowFilters}
      />

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        {datedWorkflowItems.length > 0 && (
          <DatedWorkflowItems
            items={datedWorkflowItems}
            darkMode={darkMode}
            getToneClasses={getToneClasses}
          />
        )}

        <div
          className={
            datedWorkflowItems.length === 0
              ? "xl:col-span-2"
              : undefined
          }
        >
          <WorkflowStatusItems
            items={workflowItems}
            darkMode={darkMode}
            getToneClasses={getToneClasses}
            onSelect={(item) =>
              onOpenWorkflowFocus({
                tone: item.tone,
                reviewDue: workflowFilters.reviewDue,
                lcd: workflowFilters.lcd,
              })
            }
          />
        </div>
      </div>
    </div>
  );
}
